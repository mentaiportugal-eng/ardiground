'use strict';
// The Ardiground desktop app: the workspace from an Ardiground server, in its own window,
// with .ardg project files opened and saved natively. All project logic stays on the server.

const fs = require('node:fs/promises');
const path = require('node:path');
const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } = require('electron');
const { EXTENSION, MAX_FILE_BYTES, normaliseServer, allowedInWindow, safeExternal, projectFilesIn } = require('./policy');
const { isLanguage, languageFor, text } = require('./menu-text');
const { Compiler, bundledArduinoCli } = require('./compiler');

const SETTINGS = () => path.join(app.getPath('userData'), 'settings.json');
let window = null;
let server = null;
let pending = [];
let rendererReady = false;
let compiler = null;
/** The workspace's language: Windows' until the workspace reports one, then remembered. */
let language = 'en';
const t = (key, values) => text(language, key, values);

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
    const file = { name: path.basename(filePath), bytes: new Uint8Array(bytes) };
    if (window && rendererReady) window.webContents.send('ardiground:open-file', file);
    else pending.push(file);
  } catch (error) {
    dialog.showErrorBox('Ardiground', t('cantOpen', { name: path.basename(filePath), reason: error.message }));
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

function buildMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: t('file'),
      submenu: [
        { label: t('openFile'), accelerator: 'CmdOrCtrl+O', click: () => void chooseAndOpen() },
        { type: 'separator' },
        { label: t('changeServer'), click: () => window.loadFile(path.join(__dirname, 'setup.html')) },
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
        { role: 'selectAll', label: t('selectAll') },
      ],
    },
    {
      label: t('view'),
      submenu: [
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
      label: t('help'),
      submenu: [
        {
          label: t('about'),
          click: () => dialog.showMessageBox(window, { type: 'info', title: 'Ardiground', message: `Ardiground ${app.getVersion()}`, detail: server ? t('server', { server }) : t('noServer') }),
        },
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
    backgroundColor: '#003049',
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
    if ((details.isMainFrame ?? isMainFrame) && !(details.isSameDocument ?? isInPlace)) rendererReady = false;
  });
  contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (isMainFrame && code !== -3) window.loadFile(path.join(__dirname, 'offline.html'), { query: { server: server ?? '', reason: description } });
  });
  window.on('closed', () => {
    window = null;
  });
  loadServer();
}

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
    server = normaliseServer(process.env.ARDIGROUND_SERVER) ?? normaliseServer(settings.server);
    language = isLanguage(settings.language) ? settings.language : languageFor(app.getPreferredSystemLanguages()[0] ?? app.getLocale());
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
