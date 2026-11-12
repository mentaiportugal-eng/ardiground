'use strict';
// Offline work in the desktop app.
//
// Every request the workspace makes to its server passes through here. Online, it goes to the
// server as usual, and what comes back is kept on this computer: the app's own files, and the
// API's answers (who's signed in, the projects, their parts, checks and builds). Offline, those
// copies answer instead, edits to a project are applied to the local copy and queued in an
// outbox, and builds made with the app's own compiler are kept here. When the server is back,
// the outbox is sent: a project that was also changed online keeps its online version, and the
// offline one is saved beside it as a copy, so nothing is lost.
//
// Plain JavaScript with the network passed in, so it can be tested without Electron.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const API = '/api/v1/';
const OFFLINE_CODE = 'offline';

/** Board profiles' FQBNs (backend/app/circuit/board_profiles.py), to compile offline. */
const FQBNS = {
  'arduino-uno-r3': 'arduino:avr:uno',
  'arduino-nano': 'arduino:avr:nano:cpu=atmega328',
  'arduino-mega-2560-r3': 'arduino:avr:mega:cpu=atmega2560',
  'esp32-devkitc-v4-wroom-32e': 'esp32:esp32:esp32',
};

const PROJECT = /^\/api\/v1\/projects\/([0-9a-f-]{36})$/;
const VALIDATE = /^\/api\/v1\/projects\/([0-9a-f-]{36})\/validate$/;
// The main board's instance id; other boards are in spec.boards with their own code.
const MAIN_BOARD = 'board';
/** Where a board's offline build is kept: the main board's under the project id, as before. */
const buildKey = (id, board) => (board === MAIN_BOARD ? id : `${id}:${board}`);
const COMPILE_JOB = /^\/api\/v1\/projects\/([0-9a-f-]{36})\/firmware\/compile-job$/;
const RECORD_BUILD = /^\/api\/v1\/projects\/([0-9a-f-]{36})\/firmware\/builds$/;
const LATEST_BUILD = /^\/api\/v1\/projects\/([0-9a-f-]{36})\/firmware\/build$/;

function sha(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/** The same request whatever order its query parameters come in. */
function keyOf(method, url) {
  const parsed = new URL(url);
  // Angular's development server adds a changing timestamp to each component it serves.
  if (parsed.pathname === '/@ng/component') parsed.searchParams.delete('t');
  const params = [...parsed.searchParams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const query = params.length ? `?${new URLSearchParams(params)}` : '';
  return `${method} ${parsed.pathname}${query}`;
}

function json(status, body, extra = {}) {
  return { status, headers: { 'content-type': 'application/json', 'x-ardiground-offline': '1', ...extra }, body: Buffer.from(JSON.stringify(body)) };
}

function offline(message = "You're offline. This needs an internet connection.") {
  return json(503, { error: { code: OFFLINE_CODE, message } });
}

/** Saved responses, on disk: metadata in .json, the body beside it. */
class OfflineCache {
  constructor(dir) {
    this.dir = dir;
  }

  async get(key) {
    const name = sha(key);
    try {
      const meta = JSON.parse(await fs.readFile(path.join(this.dir, `${name}.json`), 'utf8'));
      const body = await fs.readFile(path.join(this.dir, `${name}.bin`));
      return { status: meta.status, headers: meta.headers, body };
    } catch {
      return null;
    }
  }

  async getJson(key) {
    const entry = await this.get(key);
    if (!entry) return null;
    try {
      return JSON.parse(entry.body.toString('utf8'));
    } catch {
      return null;
    }
  }

  async put(key, entry) {
    await fs.mkdir(this.dir, { recursive: true });
    const name = sha(key);
    // The body first, so a reader never finds metadata without it.
    await fs.writeFile(path.join(this.dir, `${name}.bin`), entry.body);
    await fs.writeFile(path.join(this.dir, `${name}.json`), JSON.stringify({ key, status: entry.status, headers: entry.headers }));
  }

  async putJson(key, value) {
    await this.put(key, { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(value)) });
  }

  /** Forgets every saved API answer (on sign-out), keeping the app's own files. */
  async clearApi() {
    let names = [];
    try {
      names = await fs.readdir(this.dir);
    } catch {
      return;
    }
    for (const name of names.filter((n) => n.endsWith('.json'))) {
      try {
        const meta = JSON.parse(await fs.readFile(path.join(this.dir, name), 'utf8'));
        if (meta.key?.includes(` ${API}`)) {
          await fs.rm(path.join(this.dir, name), { force: true });
          await fs.rm(path.join(this.dir, name.replace(/\.json$/, '.bin')), { force: true });
        }
      } catch {
        // A half-written entry; leave it.
      }
    }
  }
}

/** Edits made offline, waiting to reach the server; and builds made offline. */
class Outbox {
  constructor(file) {
    this.file = file;
    this.data = { projects: {}, builds: {} };
  }

  async load() {
    try {
      const saved = JSON.parse(await fs.readFile(this.file, 'utf8'));
      this.data = { projects: saved.projects ?? {}, builds: saved.builds ?? {} };
    } catch {
      this.data = { projects: {}, builds: {} };
    }
    return this;
  }

  async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.saving`;
    await fs.writeFile(temporary, JSON.stringify(this.data));
    await fs.rename(temporary, this.file);
  }

  /** How many projects have changes waiting. */
  get pending() {
    return Object.keys(this.data.projects).length;
  }
}

/**
 * Handles one request to the server. `request` is { url, method, headers (lower-case keys),
 * body (Buffer or null) }; `online(url, init)` sends it to the server and resolves to
 * { status, headers, body } or throws when the server can't be reached.
 */
function createHandler({ cache, outbox, online, onState = () => {} }) {
  let reachable = true;

  function setReachable(value) {
    if (reachable === value) return;
    reachable = value;
    onState({ online: value, pending: outbox.pending });
  }

  async function passThrough(request) {
    try {
      const response = await online(request.url, { method: request.method, headers: request.headers, body: request.body });
      setReachable(true);
      return response;
    } catch {
      setReachable(false);
      return null;
    }
  }

  async function currentUser() {
    const me = await cache.getJson(`GET ${API}auth/me`);
    return me?.user?.id ?? null;
  }

  /** An edit to a project while offline: applied to the local copy and queued. */
  async function patchProject(id, request) {
    const key = `GET ${API}projects/${id}`;
    const project = await cache.getJson(key);
    if (!project) return offline("This project isn't saved on this computer, so it can't be changed offline.");
    let body;
    try {
      body = JSON.parse(request.body?.toString('utf8') ?? '{}');
    } catch {
      return json(422, { error: { code: 'invalid', message: 'The change could not be read.' } });
    }
    if (body.expected_revision !== project.revision) {
      return json(409, { error: { code: 'revision_conflict', message: 'This project changed. Reload it to see the latest version.' } });
    }
    const { expected_revision: _ignored, ...fields } = body;
    const updated = { ...project, ...fields, revision: project.revision + 1, updated_at: new Date().toISOString() };
    await cache.putJson(key, updated);
    const queued = outbox.data.projects[id];
    outbox.data.projects[id] = {
      user: queued?.user ?? (await currentUser()),
      // The server's revision when the first offline edit was made: what the server must still have.
      base: queued?.base ?? project.revision,
      name: updated.name,
      fields: { ...(queued?.fields ?? {}), ...fields },
    };
    await outbox.save();
    onState({ online: false, pending: outbox.pending });
    return json(200, updated);
  }

  /** One board's slug and code from a project: the main board's, or another board's by id. */
  function boardCode(spec, board) {
    if (!spec) return null;
    if (board === MAIN_BOARD) return spec.board ? { slug: spec.board.slug, firmware: spec.firmware ?? {} } : null;
    const extra = (spec.boards ?? []).find((b) => b.instance_id === board);
    return extra ? { slug: extra.slug, firmware: extra.firmware ?? {} } : null;
  }

  /** The checked code and board for the desktop app's compiler, from the local copy. */
  async function compileJob(id, board) {
    const project = await cache.getJson(`GET ${API}projects/${id}`);
    const code = boardCode(project?.spec, board);
    const fqbn = FQBNS[code?.slug];
    if (!code || !fqbn) return offline("This project's board can't be compiled offline.");
    const files = (code.firmware.files ?? []).map((f) => ({ path: f.path, content: f.content }));
    const sketches = files.filter((f) => f.path.endsWith('.ino'));
    const main = (sketches.find((f) => f.path === 'main.ino') ?? sketches[0])?.path;
    if (!main) return json(200, { job: null, build: { status: 'failed', message: 'There is no .ino sketch file.', output: '', size: null, hex: null, source_hash: null } });
    const libraries = (code.firmware.libraries ?? []).filter((l) => l.added && l.version).map((l) => ({ name: l.name, version: l.version }));
    const source_hash = sha(JSON.stringify(['offline', code.slug, files, libraries]));
    return json(200, { job: { fqbn, main, files, source_hash, libraries }, build: null });
  }

  async function recordBuild(id, request, board) {
    let body;
    try {
      body = JSON.parse(request.body?.toString('utf8') ?? '{}');
    } catch {
      return json(422, { error: { code: 'invalid', message: 'The build could not be read.' } });
    }
    const build = {
      status: body.status,
      message: body.message ?? '',
      output: body.output ?? '',
      size: body.size ?? null,
      hex: body.hex ?? null,
      source_hash: body.source_hash ?? null,
    };
    outbox.data.builds[buildKey(id, board)] = build;
    await outbox.save();
    return json(200, build);
  }

  async function answerOffline(request, path, key) {
    let match;
    // Firmware requests name a board other than the main one with ?board=.
    const board = new URL(request.url).searchParams.get('board') || MAIN_BOARD;
    if (request.method === 'PATCH' && (match = PROJECT.exec(path))) return patchProject(match[1], request);
    if (request.method === 'POST' && (match = COMPILE_JOB.exec(path))) return compileJob(match[1], board);
    if (request.method === 'POST' && (match = RECORD_BUILD.exec(path))) return recordBuild(match[1], request, board);
    if (request.method === 'GET' && (match = LATEST_BUILD.exec(path)) && outbox.data.builds[buildKey(match[1], board)]) {
      return json(200, outbox.data.builds[buildKey(match[1], board)]);
    }
    if (request.method === 'POST' && (match = VALIDATE.exec(path))) {
      // The last checks of this project, which stay right while only the code changes.
      const saved = await cache.get(`POST ${path}`);
      return saved ? { ...saved, headers: { ...saved.headers, 'x-ardiground-offline': '1' } } : offline();
    }
    if (request.method === 'GET') {
      const saved = await cache.get(key);
      if (saved) return { ...saved, headers: { ...saved.headers, 'x-ardiground-offline': '1' } };
    }
    return offline();
  }

  return {
    get online() {
      return reachable;
    },

    async handle(request) {
      const url = new URL(request.url);
      const isApi = url.pathname.startsWith(API);
      const key = keyOf(request.method, request.url);

      // While the outbox has a project's offline edits, keep answering for that project locally,
      // so the page never sees the server's older copy before the sync.
      const project = PROJECT.exec(url.pathname);
      if (project && outbox.data.projects[project[1]] && (request.method === 'GET' || request.method === 'PATCH')) {
        return answerOffline(request, url.pathname, key);
      }

      const response = await passThrough(request);
      if (!response) {
        if (isApi) return answerOffline(request, url.pathname, key);
        const saved = (await cache.get(key)) ?? (request.headers.accept?.includes('text/html') ? await cache.get(`GET /`) : null);
        return saved ?? { status: 503, headers: { 'content-type': 'text/plain' }, body: Buffer.from('Offline') };
      }

      // Keep what's useful offline.
      if (response.status === 200) {
        if (request.method === 'GET') await cache.put(key, response);
        else if (request.method === 'POST' && VALIDATE.test(url.pathname)) await cache.put(`POST ${url.pathname}`, response);
        else if (request.method === 'PATCH' && project) await cache.put(`GET ${url.pathname}`, response);
        if (request.method === 'GET' && !isApi && request.headers.accept?.includes('text/html')) await cache.put('GET /', response);
      }
      if (request.method === 'POST' && url.pathname === `${API}auth/logout` && response.status < 300) await cache.clearApi();
      return response;
    },
  };
}

/**
 * Sends the outbox to the server. Returns what happened: projects synced, and projects saved as
 * copies because they had changed online too.
 */
async function sync({ outbox, cache, online, server }) {
  const result = { synced: 0, copies: [], waiting: false };
  const entries = Object.entries(outbox.data.projects);
  if (!entries.length) return result;
  const call = async (method, path, body) => {
    const response = await online(`${server}${path}`, {
      method,
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: body === undefined ? null : Buffer.from(JSON.stringify(body)),
    });
    let data = null;
    try {
      data = JSON.parse(response.body.toString('utf8'));
    } catch {
      // Not JSON.
    }
    return { status: response.status, data };
  };
  const me = await call('GET', `${API}auth/me`);
  const user = me.data?.user?.id;
  if (!me.data?.authenticated || !user) {
    result.waiting = true;
    return result;
  }
  for (const [id, entry] of entries) {
    if (entry.user && entry.user !== user) continue;
    const sent = await call('PATCH', `${API}projects/${id}`, { ...entry.fields, expected_revision: entry.base });
    if (sent.status === 200) {
      await cache.putJson(`GET ${API}projects/${id}`, sent.data);
      result.synced++;
    } else if (sent.status === 409 || sent.status === 404) {
      // Changed (or removed) online meanwhile: keep that, and save this computer's version beside it.
      const name = `${entry.name ?? 'Project'} (offline copy)`.slice(0, 120);
      const made = await call('POST', `${API}projects`, { name, description: entry.fields.description ?? '' });
      if (made.status !== 201 && made.status !== 200) continue;
      const { name: _name, ...fields } = entry.fields;
      const filled = await call('PATCH', `${API}projects/${made.data.id}`, { ...fields, expected_revision: made.data.revision });
      if (filled.status !== 200) continue;
      result.copies.push(name);
    } else {
      continue;
    }
    delete outbox.data.projects[id];
    await outbox.save();
  }
  return result;
}

module.exports = { OfflineCache, Outbox, createHandler, sync, keyOf, FQBNS, OFFLINE_CODE };
