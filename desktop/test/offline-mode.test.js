'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { OfflineCache, Outbox, createHandler, sync } = require('../src/offline-mode');

const SERVER = 'http://localhost:4200';
const ID = '8552e133-f2a5-42e4-b41a-8e15018ee012';
const USER = 'a1b2c3d4-0000-4000-8000-000000000001';

/** A server that can go away, holding one project. */
function fakeServer() {
  const server = {
    up: true,
    project: { id: ID, name: 'Blink', description: '', revision: 3, spec: { board: { slug: 'arduino-uno-r3' }, firmware: { files: [{ path: 'main.ino', content: 'void setup(){}\nvoid loop(){}\n' }], libraries: [] } } },
    created: [],
    async online(url, init) {
      if (!server.up) throw new TypeError('net::ERR_CONNECTION_REFUSED');
      const { pathname } = new URL(url);
      const body = init.body ? JSON.parse(init.body.toString('utf8')) : null;
      const reply = (status, data, type = 'application/json') => ({ status, headers: { 'content-type': type }, body: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) });
      if (pathname === '/') return reply(200, '<html>app</html>', 'text/html');
      if (pathname === '/main.js') return reply(200, 'console.log(1)', 'text/javascript');
      if (pathname === '/api/v1/auth/me') return reply(200, { authenticated: true, user: { id: USER } });
      if (pathname === `/api/v1/projects/${ID}` && init.method === 'GET') return reply(200, server.project);
      if (pathname === `/api/v1/projects/${ID}` && init.method === 'PATCH') {
        if (body.expected_revision !== server.project.revision) return reply(409, { error: { code: 'revision_conflict' } });
        const { expected_revision: _r, ...fields } = body;
        server.project = { ...server.project, ...fields, revision: server.project.revision + 1 };
        return reply(200, server.project);
      }
      if (pathname === '/api/v1/projects' && init.method === 'POST') {
        const made = { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', revision: 1, ...body };
        server.created.push(made);
        return reply(201, made);
      }
      if (pathname === '/api/v1/projects/ffffffff-ffff-4fff-8fff-ffffffffffff' && init.method === 'PATCH') {
        Object.assign(server.created[0], body);
        return reply(200, server.created[0]);
      }
      if (pathname === `/api/v1/projects/${ID}/validate`) return reply(200, { circuit: { pin_assignments: [{ signal: 'LED' }] } });
      return reply(404, { error: { code: 'not_found' } });
    },
  };
  return server;
}

async function setUp() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ardg-offline-'));
  const server = fakeServer();
  const cache = new OfflineCache(path.join(dir, 'cache'));
  const outbox = await new Outbox(path.join(dir, 'outbox.json')).load();
  const states = [];
  const handler = createHandler({ cache, outbox, online: server.online, onState: (s) => states.push(s) });
  const request = (method, url, body, accept = 'application/json') =>
    handler.handle({ url: `${SERVER}${url}`, method, headers: { accept }, body: body === undefined ? null : Buffer.from(JSON.stringify(body)) });
  return { server, cache, outbox, handler, request, states };
}

const read = (response) => JSON.parse(response.body.toString('utf8'));

test('what was seen online is there offline: the app and the API', async () => {
  const { server, request, handler } = await setUp();
  await request('GET', '/', undefined, 'text/html');
  await request('GET', '/main.js', undefined, '*/*');
  await request('GET', '/api/v1/auth/me');
  await request('GET', `/api/v1/projects/${ID}`);
  server.up = false;
  // Any page of the app opens offline: it's the same single page.
  assert.equal((await request('GET', '/projects', undefined, 'text/html')).body.toString(), '<html>app</html>');
  assert.equal((await request('GET', '/main.js', undefined, '*/*')).status, 200);
  assert.equal(read(await request('GET', `/api/v1/projects/${ID}`)).name, 'Blink');
  assert.equal(handler.online, false);
  // Something never seen, or that needs the server, says so.
  const ai = await request('POST', `/api/v1/projects/${ID}/generate/code`, {});
  assert.equal(ai.status, 503);
  assert.equal(read(ai).error.code, 'offline');
});

test('offline edits are kept locally, then reach the server when it is back', async () => {
  const { server, request, outbox, cache, states } = await setUp();
  await request('GET', '/api/v1/auth/me');
  await request('GET', `/api/v1/projects/${ID}`);
  server.up = false;
  const first = await request('PATCH', `/api/v1/projects/${ID}`, { expected_revision: 3, name: 'Blink offline' });
  assert.equal(first.status, 200);
  assert.equal(read(first).revision, 4);
  const second = await request('PATCH', `/api/v1/projects/${ID}`, { expected_revision: 4, description: 'edited on the train' });
  assert.equal(read(second).revision, 5);
  assert.equal(outbox.pending, 1);
  assert.ok(states.some((s) => s.online === false && s.pending === 1));

  server.up = true;
  // Until it's synced, the project still comes from this computer, not the server's older copy.
  assert.equal(read(await request('GET', `/api/v1/projects/${ID}`)).name, 'Blink offline');
  const result = await sync({ outbox, cache, online: server.online, server: SERVER });
  assert.deepEqual(result, { synced: 1, copies: [], waiting: false });
  assert.equal(server.project.name, 'Blink offline');
  assert.equal(server.project.description, 'edited on the train');
  assert.equal(outbox.pending, 0);
});

test('a project changed online meanwhile keeps that version; the offline one becomes a copy', async () => {
  const { server, request, outbox, cache } = await setUp();
  await request('GET', '/api/v1/auth/me');
  await request('GET', `/api/v1/projects/${ID}`);
  server.up = false;
  await request('PATCH', `/api/v1/projects/${ID}`, { expected_revision: 3, name: 'Mine' });
  server.up = true;
  server.project = { ...server.project, name: 'Changed in the browser', revision: 4 };
  const result = await sync({ outbox, cache, online: server.online, server: SERVER });
  assert.deepEqual(result.copies, ['Mine (offline copy)']);
  assert.equal(server.project.name, 'Changed in the browser');
  assert.equal(server.created[0].name, 'Mine (offline copy)');
  assert.equal(outbox.pending, 0);
});

test('compiling offline: the job comes from the local copy, and the build is kept', async () => {
  const { server, request } = await setUp();
  await request('GET', `/api/v1/projects/${ID}`);
  await request('POST', `/api/v1/projects/${ID}/validate`, {});
  server.up = false;
  const { job } = read(await request('POST', `/api/v1/projects/${ID}/firmware/compile-job`, {}));
  assert.equal(job.fqbn, 'arduino:avr:uno');
  assert.equal(job.main, 'main.ino');
  assert.equal(job.source_hash.length, 64);
  const recorded = await request('POST', `/api/v1/projects/${ID}/firmware/builds`, { source_hash: job.source_hash, status: 'passed', message: 'ok', hex: ':00000001FF' });
  assert.equal(recorded.status, 200);
  assert.equal(read(await request('GET', `/api/v1/projects/${ID}/firmware/build`)).hex, ':00000001FF');
  // The circuit checks the Playground needs come from the last online check.
  assert.equal(read(await request('POST', `/api/v1/projects/${ID}/validate`, {})).circuit.pin_assignments[0].signal, 'LED');
});

test('a stale edit is refused offline, like the server would', async () => {
  const { server, request } = await setUp();
  await request('GET', `/api/v1/projects/${ID}`);
  server.up = false;
  const stale = await request('PATCH', `/api/v1/projects/${ID}`, { expected_revision: 1, name: 'x' });
  assert.equal(stale.status, 409);
});

test("the development server's component timestamps don't stop pages opening offline", () => {
  const { keyOf } = require('../src/offline-mode');
  assert.equal(
    keyOf('GET', 'http://localhost:4200/@ng/component?c=src%2Fapp%2Fx.ts%40X&t=111'),
    keyOf('GET', 'http://localhost:4200/@ng/component?c=src%2Fapp%2Fx.ts%40X&t=222'),
  );
  assert.equal(keyOf('GET', 'http://a/x?b=2&a=1'), keyOf('GET', 'http://a/x?a=1&b=2'));
});

test('compiling offline works for each board of a project', async () => {
  const { server, request } = await setUp();
  server.project.spec.boards = [
    { instance_id: 'board2', slug: 'esp32-devkitc-v4-wroom-32e', firmware: { files: [{ path: 'main.ino', content: '// esp' }], libraries: [] } },
  ];
  await request('GET', `/api/v1/projects/${ID}`);
  server.up = false;
  const main = read(await request('POST', `/api/v1/projects/${ID}/firmware/compile-job`, {})).job;
  const esp = read(await request('POST', `/api/v1/projects/${ID}/firmware/compile-job?board=board2`, {})).job;
  assert.equal(main.fqbn, 'arduino:avr:uno');
  assert.match(esp.fqbn, /^esp32:esp32:/);
  assert.notEqual(esp.source_hash, main.source_hash);
  // Each board keeps its own build.
  await request('POST', `/api/v1/projects/${ID}/firmware/builds?board=board2`, { source_hash: esp.source_hash, status: 'passed', message: 'esp', hex: null });
  await request('POST', `/api/v1/projects/${ID}/firmware/builds`, { source_hash: main.source_hash, status: 'passed', message: 'uno', hex: ':00' });
  assert.equal(read(await request('GET', `/api/v1/projects/${ID}/firmware/build?board=board2`)).message, 'esp');
  assert.equal(read(await request('GET', `/api/v1/projects/${ID}/firmware/build`)).message, 'uno');
});
