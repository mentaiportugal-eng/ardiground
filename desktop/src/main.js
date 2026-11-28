'use strict';
// The Ardiground desktop app: the workspace from an Ardiground server, in its own window,
// with .ardg project files opened and saved natively. All project logic stays on the server.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, session, shell } = require('electron');
const { EXTENSION, MAX_FILE_BYTES, normaliseServer, allowedInWindow, safeExternal, projectFilesIn } = require('./policy');
const { isLanguage, languageFor, text } = require('./menu-text');
const { RECENT_LIMIT, WEB_COMMANDS, acceleratorFor, addRecent, menuState } = require('./menu-state');
const { Compiler, bundledArduinoCli } = require('./compiler');
const linked = require('./linked-files');
const offlineMode = require('./offline-mode');

const SETTINGS = () => path.join(app.getPath('userData'), 'settings.json');
let window = null;
let server = null;
let pending = [];
/** Project files kept in step with a project (src/linked-files.js), by file. */
let links = {};
/** Files opened in this run, by an id only this app hands out: the page never sees a path. */
const openedFiles = new Map();
/** True once the page has finished saving, so the window may close. */
let closeReady = false;
/** True while the page shown wants to finish its work before the window closes. */
let closeNotice = false;
let rendererReady = false;
let compiler = null;
/** The workspace's language: Windows' until the workspace reports one, then remembered. */
let language = 'en';
const t = (key, values) => text(language, key, values);
/** Project files opened recently, newest first (File → Open recent). */
let recent = [];
/** What the workspace last reported: whether a project is open, and its current shortcuts. */
let state = menuState(null);
// Where Help leads: the user guide (docs-site). ARDIGROUND_DOCS_URL overrides it.
const DOCS_URL = process.env.ARDIGROUND_DOCS_URL || 'https://ardiground-22u8.vercel.app/guide';
const ISSUES_URL = 'https://github.com/mentaiportugal-eng/ardiground/issues';

/** The server an installer was built for (scripts/set-default-server.js), if any. */
function builtInServer() {
  try {
    return normaliseServer(require('./default-server.json').server);
  } catch {
    return null;
  }
}

async function loadSettings() {
  try {
    return JSON.parse(await fs.readFile(SETTINGS(), 'utf8'));
  } catch {
    return {};
  }
}

let saving = Promise.resolve();

/** Merges changes into the settings file. Writes run one at a time, so a quick second change can't be overwritten by the first. */
function updateSettings(changes) {
  saving = saving
    .then(async () => {
      await fs.mkdir(path.dirname(SETTINGS()), { recursive: true });
      await fs.writeFile(SETTINGS(), JSON.stringify({ ...(await loadSettings()), ...changes }, null, 2));
    })
    .catch(() => undefined);
  return saving;
}

/** Reads a project file and passes it to the workspace, or keeps it until the workspace is ready. */
async function queueFile(filePath) {
  try {
    if (path.extname(filePath).toLowerCase() !== EXTENSION) throw new Error(t('notArdg'));
    const stat = await fs.stat(filePath);
    if (stat.size > MAX_FILE_BYTES) throw new Error(t('tooLarge'));
    const bytes = await fs.readFile(filePath);
    const fileId = crypto.randomUUID();
    openedFiles.set(fileId, { path: path.resolve(filePath), hash: linked.hashOf(bytes) });
    const file = {
      name: path.basename(filePath),
      bytes: new Uint8Array(bytes),
      fileId,
      // Set when this file belongs to a project already, so it reopens that project.
      projectId: server ? linked.projectFor(links, filePath, server, bytes) : null,
    };
    rememberRecent(filePath);
    if (window && rendererReady) window.webContents.send('ardiground:open-file', file);
    else pending.push(file);
  } catch (error) {
    dialog.showErrorBox('Ardiground', t('cantOpen', { name: path.basename(filePath), reason: error.message }));
    // A recent file that has moved or gone is dropped from the list.
    if (recent.includes(filePath)) setRecent(recent.filter((item) => item !== filePath));
  }
  if (window) {
    if (window.isMinimized()) window.restore();
    window.focus();
  }
}

function loadServer() {
  rendererReady = false;
  if (!server) {
    window.loadFile(path.join(__dirname, 'setup.html'));
    return;
  }
  window.loadURL(server).catch(() => undefined);
}

async function chooseAndOpen() {
  const result = await dialog.showOpenDialog(window, {
    title: t('openTitle'),
    properties: ['openFile'],
    filters: [{ name: t('projectType'), extensions: ['ardg'] }],
  });
  if (!result.canceled && result.filePaths[0]) await queueFile(result.filePaths[0]);
}

function setRecent(list) {
  recent = list;
  buildMenu();
  void updateSettings({ recent });
}

function rememberRecent(filePath) {
  const absolute = path.resolve(filePath);
  setRecent(addRecent(recent, absolute));
  app.addRecentDocument(absolute);
}

/** Asks the workspace to do something only it can do, such as open a page or export the project. */
function send(command) {
  if (window && server && WEB_COMMANDS.has(command)) window.webContents.send('ardiground:menu-command', command);
}

function goHistory(direction) {
  const history = window?.webContents.navigationHistory;
  if (!history) return;
  if (direction < 0 && history.canGoBack()) history.goBack();
  if (direction > 0 && history.canGoForward()) history.goForward();
}

/** A shortcut the workspace handles itself: shown in the menu, while the key press stays with the page. */
function shown(id) {
  const accelerator = acceleratorFor(state.shortcuts[id]);
  return accelerator ? { accelerator, registerAccelerator: false } : {};
}

let about = null;

/** Help → About: a small window in the app's own style, not a plain Windows message box. */
function showAbout() {
  if (about) {
    about.focus();
    return;
  }
  about = new BrowserWindow({
    parent: window ?? undefined,
    modal: !!window,
    width: 380,
    height: 340,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    show: false,
    title: t('about'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1c' : '#ffffff',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    // Its own page needs nothing from the app: no bridge, and it can't go anywhere else.
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  about.setMenu(null);
  about.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  about.webContents.on('will-navigate', (event) => event.preventDefault());
  about.once('ready-to-show', () => about?.show());
  about.on('closed', () => {
    about = null;
  });
  void about.loadFile(path.join(__dirname, 'about.html'), {
    query: {
      lang: language,
      version: app.getVersion(),
      versionLabel: t('version'),
      serverLabel: t('serverLabel'),
      server: server ?? t('noServer'),
      ok: t('ok'),
      close: t('close'),
    },
  });
}

function buildMenu() {
  const signedIn = !!server;
  const inProject = state.project;
  const tab = (key, shortcut) => ({ label: t(key), enabled: inProject, click: () => send(`tab-${key}`), ...shown(shortcut) });
  const menu = Menu.buildFromTemplate([
    {
      label: t('file'),
      submenu: [
        { label: t('newProject'), accelerator: 'CmdOrCtrl+N', enabled: signedIn, click: () => send('new-project') },
        { label: t('openFile'), accelerator: 'CmdOrCtrl+O', click: () => void chooseAndOpen() },
        {
          label: t('openRecent'),
          submenu: [
            ...(recent.length
              ? recent.map((filePath) => ({ label: path.basename(filePath), toolTip: filePath, click: () => void queueFile(filePath) }))
              : [{ label: t('noRecent'), enabled: false }]),
            { type: 'separator' },
            {
              label: t('clearRecent'),
              enabled: recent.length > 0,
              click: () => {
                setRecent([]);
                app.clearRecentDocuments();
              },
            },
          ],
        },
        { type: 'separator' },
        { label: t('exportProject'), accelerator: 'CmdOrCtrl+E', enabled: inProject, click: () => send('export') },
        { type: 'separator' },
        { label: t('settings'), accelerator: 'CmdOrCtrl+,', enabled: signedIn, click: () => send('settings') },
        { label: t('changeServer'), click: () => window.loadFile(path.join(__dirname, 'setup.html')) },
        { label: t('signOut'), enabled: signedIn, click: () => send('sign-out') },
        { type: 'separator' },
        { role: 'quit', label: t('quit') },
      ],
    },
    {
      label: t('edit'),
      submenu: [
        { role: 'undo', label: t('undo') },
        { role: 'redo', label: t('redo') },
        { type: 'separator' },
        { role: 'cut', label: t('cut') },
        { role: 'copy', label: t('copy') },
        { role: 'paste', label: t('paste') },
        { role: 'delete', label: t('delete') },
        { type: 'separator' },
        { role: 'selectAll', label: t('selectAll') },
      ],
    },
    {
      label: t('view'),
      submenu: [
        { label: t('back'), accelerator: 'Alt+Left', click: () => goHistory(-1) },
        { label: t('forward'), accelerator: 'Alt+Right', click: () => goHistory(1) },
        { type: 'separator' },
        { label: t('home'), enabled: signedIn, click: () => send('go-home') },
        { label: t('aiCreator'), enabled: signedIn, click: () => send('go-create') },
        { label: t('myProjects'), enabled: signedIn, click: () => send('go-projects') },
        { label: t('hardware'), enabled: signedIn, click: () => send('go-hardware') },
        { label: t('examples'), enabled: signedIn, click: () => send('go-examples') },
        { label: t('community'), enabled: signedIn, click: () => send('go-community') },
        { type: 'separator' },
        { label: t('toggleSidebar'), accelerator: 'CmdOrCtrl+B', enabled: signedIn, click: () => send('toggle-sidebar') },
        { type: 'separator' },
        { role: 'reload', label: t('reload') },
        { role: 'toggleDevTools', label: t('devTools') },
        { type: 'separator' },
        { role: 'resetZoom', label: t('actualSize') },
        { role: 'zoomIn', label: t('zoomIn') },
        { role: 'zoomOut', label: t('zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: t('fullScreen') },
      ],
    },
    {
      label: t('project'),
      submenu: [
        tab('overview', 'workspace.overview'),
        tab('circuit', 'workspace.circuit'),
        tab('code', 'workspace.code'),
        tab('model', 'workspace.model'),
        tab('playground', 'workspace.playground'),
        tab('documentation', 'workspace.documentation'),
        { type: 'separator' },
        { label: t('compile'), accelerator: 'CmdOrCtrl+Shift+B', enabled: inProject, click: () => send('compile') },
        { label: t('run'), enabled: inProject, click: () => send('run'), ...shown('workspace.run') },
      ],
    },
    {
      label: t('help'),
      submenu: [
        { label: t('docs'), accelerator: 'F1', click: () => void shell.openExternal(DOCS_URL) },
        { label: t('keyboardShortcuts'), enabled: signedIn, click: () => send('shortcuts') },
        { type: 'separator' },
        { label: t('reportProblem'), click: () => void shell.openExternal(ISSUES_URL) },
        { type: 'separator' },
        { label: t('about'), click: () => showAbout() },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

function createWindow() {
  window = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'Ardiground',
    // The design tokens' page background, so the window doesn't flash another colour while it loads.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141413' : '#f4f3ef',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const contents = window.webContents;
  // Links to anywhere but the server and its sign-in open in the person's own browser.
  contents.setWindowOpenHandler(({ url }) => {
    const external = safeExternal(url);
    if (external) void shell.openExternal(external);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (url.startsWith('file:') && url.includes('setup.html')) return;
    if (!allowedInWindow(url, server)) {
      event.preventDefault();
      const external = safeExternal(url);
      if (external) void shell.openExternal(external);
    }
  });
  // A new document (a reload, or sign-in returning) has no listener yet, so hold files until it asks.
  contents.on('did-start-navigation', (details, _url, isInPlace, isMainFrame) => {
    if ((details.isMainFrame ?? isMainFrame) && !(details.isSameDocument ?? isInPlace)) {
      rendererReady = false;
      closeNotice = false;
      // The new page reports again once a project is open.
      if (state.project) {
        state = { ...state, project: false };
        buildMenu();
      }
    }
  });
  contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (isMainFrame && code !== -3) window.loadFile(path.join(__dirname, 'offline.html'), { query: { server: server ?? '', reason: description } });
  });
  // Before the window closes, the workspace saves and writes any linked project file; it says
  // when it's done. A page that doesn't answer (an older one, or one that's stuck) gets 8 s.
  window.on('close', (event) => {
    if (closeReady || !closeNotice) return;
    event.preventDefault();
    contents.send('ardiground:before-close');
    setTimeout(() => {
      closeReady = true;
      window?.close();
    }, 8000);
  });
  window.on('closed', () => {
    window = null;
    closeReady = false;
  });
  loadServer();
}

ipcMain.handle('ardiground:wants-close-notice', (event) => {
  if (fromServerPage(event)) closeNotice = true;
});

// ---- Working offline (src/offline-mode.js). Every request to the server passes through here.

let offline = null;
let syncing = false;
/** What the workspace shows: whether the server answers, and projects waiting to sync. */
let offlineState = { online: true, pending: 0, synced: 0, copies: [] };

/** Sends a request to the server for real. Throws when it can't be reached. */
/** Headers the network stack sets itself, or that no longer fit a body already decoded. */
const HOP_HEADERS = new Set(['host', 'connection', 'content-length', 'cookie', 'transfer-encoding', 'content-encoding']);

function fetchServer(url, init) {
  const long = /\/firmware\/(compile|simulate)$|\/generate\/|\/assistant\//.test(new URL(url).pathname);
  return new Promise((resolve, reject) => {
    // For tests: a test driving the app's main process can make the server unreachable.
    if (globalThis.ardigroundTestOffline) {
      reject(new Error('offline (test switch)'));
      return;
    }
    // net.request rather than net.fetch: it reports a redirect instead of refusing it, and
    // redirects (such as GitHub sign-in) must reach the page as they are.
    const request = net.request({ url, method: init.method, redirect: 'manual', useSessionCookies: true, bypassCustomProtocolHandlers: true });
    for (const [name, value] of Object.entries(init.headers ?? {})) {
      if (HOP_HEADERS.has(name.toLowerCase())) continue;
      try {
        request.setHeader(name, value);
      } catch {
        // A header Chromium manages itself.
      }
    }
    const timer = setTimeout(() => {
      request.abort();
      reject(new Error('timed out'));
    }, long ? 290_000 : 25_000);
    request.on('redirect', (status, _method, location) => {
      clearTimeout(timer);
      request.abort();
      resolve({ status, headers: { location }, body: Buffer.alloc(0) });
    });
    request.on('response', (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        clearTimeout(timer);
        const headers = {};
        for (const [name, value] of Object.entries(response.headers)) {
          // Cookies are already in the session; the body is complete and decoded.
          if (HOP_HEADERS.has(name) || name === 'set-cookie') continue;
          headers[name] = Array.isArray(value) ? value.join(', ') : String(value);
        }
        resolve({ status: response.statusCode, headers, body: Buffer.concat(chunks) });
      });
      response.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    request.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    if (init.body && init.body.length) request.write(init.body);
    request.end();
  });
}

function publishOffline(change) {
  offlineState = { ...offlineState, ...change };
  window?.webContents.send('ardiground:offline-state', offlineState);
}

async function syncOutbox() {
  if (!offline || syncing || !server || !offline.outbox.pending) return;
  syncing = true;
  try {
    const result = await offlineMode.sync({ outbox: offline.outbox, cache: offline.cache, online: fetchServer, server });
    publishOffline({ online: true, pending: offline.outbox.pending, synced: result.synced, copies: result.copies, signIn: result.waiting });
  } catch {
    // Still unreachable; the next attempt tries again.
  } finally {
    syncing = false;
  }
}

/** Saves the app's code chunks too, so pages not yet opened still open offline. */
async function saveAppFiles() {
  if (!offline || !server) return;
  const seen = new Set();
  const queue = ['/'];
  while (queue.length && seen.size < 400) {
    const pathName = queue.shift();
    if (seen.has(pathName)) continue;
    seen.add(pathName);
    try {
      const response = await offline.handler.handle({ url: `${server}${pathName}`, method: 'GET', headers: { accept: pathName === '/' ? 'text/html' : '*/*' }, body: null });
      if (response.status !== 200) continue;
      const text = response.body.toString('utf8');
      for (const match of text.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"|["'(/]((?:chunk|worker|main|polyfills|styles)-[A-Za-z0-9_-]+\.(?:js|css))/g)) {
        const name = match[1] ?? match[2];
        if (!/^https?:/.test(name)) queue.push(`/${name.replace(/^\.?\//, '')}`);
      }
    } catch {
      return;
    }
  }
}

async function startOffline() {
  const folder = path.join(app.getPath('userData'), 'offline');
  const cache = new offlineMode.OfflineCache(path.join(folder, 'cache'));
  const outbox = await new offlineMode.Outbox(path.join(folder, 'outbox.json')).load();
  const handler = offlineMode.createHandler({
    cache,
    outbox,
    online: fetchServer,
    onState: ({ online, pending }) => {
      publishOffline({ online, pending });
      if (online) void syncOutbox();
    },
  });
  offline = { cache, outbox, handler };
  offlineState = { ...offlineState, pending: outbox.pending };
  const intercept = async (request) => {
    // Only the workspace's server is handled here; everything else goes out as usual.
    if (!server || new URL(request.url).origin !== new URL(server).origin) {
      return net.fetch(request, { bypassCustomProtocolHandlers: true });
    }
    const headers = {};
    request.headers.forEach((value, name) => (headers[name] = value));
    const body = request.method === 'GET' || request.method === 'HEAD' ? null : Buffer.from(await request.arrayBuffer());
    const answer = await handler.handle({ url: request.url, method: request.method, headers, body });
    // Nothing saved for a page yet: fail like a network error, so the app shows its offline page.
    if (answer.status === 503 && headers.accept?.includes('text/html') && !answer.headers['x-ardiground-offline']) return Response.error();
    const empty = answer.status === 204 || answer.status === 304 || request.method === 'HEAD';
    return new Response(empty ? null : answer.body, { status: answer.status, headers: answer.headers });
  };
  session.defaultSession.protocol.handle('http', intercept);
  session.defaultSession.protocol.handle('https', intercept);
  // Try the outbox now and then, and keep the app's files fresh while online.
  setInterval(() => void syncOutbox(), 20_000);
  setTimeout(() => void saveAppFiles(), 8_000);
}

ipcMain.handle('ardiground:offline-state', (event) => (fromServerPage(event) ? offlineState : null));

ipcMain.handle('ardiground:close-ready', (event) => {
  if (!window || event.sender !== window.webContents) return;
  closeReady = true;
  window.close();
});

/** Links a file this app opened to the project it became. */
ipcMain.handle('ardiground:link-file', async (event, fileId, projectId) => {
  const opened = typeof fileId === 'string' ? openedFiles.get(fileId) : undefined;
  if (!fromServerPage(event) || !opened || !linked.isProjectId(projectId)) return false;
  links = linked.withLink(links, opened.path, server, projectId, opened.hash);
  await updateSettings({ links });
  return true;
});

/** The names of the files a project is kept in. */
ipcMain.handle('ardiground:linked-files', (event, projectId) => {
  if (!fromServerPage(event) || !linked.isProjectId(projectId)) return [];
  return linked.filesOf(links, server, projectId).map((link) => path.basename(link.path));
});

/**
 * Writes a project into the files linked to it. Only files this app opened can be written, and
 * a file changed elsewhere since is left alone.
 */
ipcMain.handle('ardiground:write-linked', async (event, projectId, bytes) => {
  if (!fromServerPage(event) || !linked.isProjectId(projectId)) return [];
  if (!(bytes instanceof Uint8Array || bytes instanceof ArrayBuffer) || bytes.byteLength > MAX_FILE_BYTES) return [];
  const data = Buffer.from(bytes);
  const results = [];
  for (const link of linked.filesOf(links, server, projectId)) {
    let status;
    try {
      const outcome = await linked.writeLinked(link, data);
      status = outcome.status;
      if (outcome.status === 'written') links = linked.withLink(links, link.path, server, projectId, outcome.hash);
    } catch {
      status = 'failed';
    }
    results.push({ name: path.basename(link.path), status });
  }
  if (results.some((r) => r.status === 'written')) await updateSettings({ links });
  return results;
});

ipcMain.handle('ardiground:take-pending', () => {
  rendererReady = true;
  const files = pending;
  pending = [];
  return files;
});

ipcMain.handle('ardiground:save-file', async (_event, name, bytes) => {
  if (typeof name !== 'string' || !(bytes instanceof Uint8Array || bytes instanceof ArrayBuffer)) return null;
  const base = path.basename(name);
  const extension = path.extname(base).slice(1);
  const result = await dialog.showSaveDialog(window, {
    defaultPath: path.join(app.getPath('documents'), base),
    filters: extension ? [{ name: extension === 'ardg' ? t('projectType') : extension.toUpperCase(), extensions: [extension] }] : [],
  });
  if (result.canceled || !result.filePath) return null;
  await fs.writeFile(result.filePath, Buffer.from(bytes));
  return path.basename(result.filePath);
});

ipcMain.handle('ardiground:info', () => ({ version: app.getVersion(), server, platform: process.platform }));

ipcMain.handle('ardiground:set-server', async (_event, value) => {
  const chosen = normaliseServer(value);
  if (!chosen) return { ok: false, message: 'Enter an https:// address, or http:// for a server on this computer.' };
  server = chosen;
  await updateSettings({ server });
  loadServer();
  return { ok: true };
});

ipcMain.handle('ardiground:retry', () => loadServer());

/** True only for the app's own window while it shows the configured server. */
function fromServerPage(event) {
  if (!window || event.sender !== window.webContents || !server) return false;
  try {
    return new URL(event.senderFrame?.url ?? '').origin === new URL(server).origin;
  } catch {
    return false;
  }
}

// Compiles on this computer with the app's own arduino-cli (src/compiler.js).
ipcMain.handle('ardiground:compile', async (event, job) => {
  if (!fromServerPage(event)) return { status: 'unavailable', message: 'Not allowed from this page.', output: '' };
  // ARDIGROUND_ARDUINO_CLI and ARDIGROUND_ARDUINO_DATA are for development: they reuse a
  // toolchain already on disk (for example backend/.tools/arduino) instead of the bundled one.
  compiler ??= new Compiler({
    binary: process.env.ARDIGROUND_ARDUINO_CLI || bundledArduinoCli(process.resourcesPath, path.join(__dirname, '..')),
    dataRoot: process.env.ARDIGROUND_ARDUINO_DATA || path.join(app.getPath('userData'), 'arduino'),
  });
  return compiler.compile(job);
});

// The workspace reports whether a project is open and its shortcuts, so the menu matches.
ipcMain.handle('ardiground:menu-state', (event, value) => {
  if (!fromServerPage(event)) return;
  const next = menuState(value);
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  buildMenu();
});

ipcMain.handle('ardiground:set-language', async (_event, value) => {
  if (!isLanguage(value) || value === language) return;
  language = value;
  buildMenu();
  await updateSettings({ language });
});

if (!app.requestSingleInstanceLock()) {
  // Another window is already open: it receives this one's files through 'second-instance'.
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    for (const file of projectFilesIn(argv)) void queueFile(file);
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  // macOS sends files this way rather than on the command line.
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    void queueFile(filePath);
  });

  app.whenReady().then(async () => {
    // The workspace needs only the clipboard (for Copy link); every other permission is refused.
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === 'clipboard-sanitized-write'));
    const settings = await loadSettings();
    server = normaliseServer(process.env.ARDIGROUND_SERVER) ?? normaliseServer(settings.server) ?? builtInServer();
    language = isLanguage(settings.language) ? settings.language : languageFor(app.getPreferredSystemLanguages()[0] ?? app.getLocale());
    recent = Array.isArray(settings.recent) ? settings.recent.filter((item) => typeof item === 'string').slice(0, RECENT_LIMIT) : [];
    links = linked.readLinks(settings.links);
    await startOffline();
    buildMenu();
    createWindow();
    for (const file of projectFilesIn(process.argv.slice(1))) await queueFile(file);
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (!window) createWindow();
  });
}
