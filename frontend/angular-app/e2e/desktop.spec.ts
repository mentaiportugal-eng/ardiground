import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, Page, test } from '@playwright/test';

/**
 * The desktop app (desktop/), driven as a real Electron process against the local server.
 * Files arrive the way Explorer delivers them: on the command line, at start and to a second instance.
 */
const DESKTOP = resolve(__dirname, '../../../desktop');
// Set ARDIGROUND_DESKTOP_EXE to a packaged build (desktop/dist/win-unpacked/Ardiground.exe) to test that instead.
const PACKAGED = process.env['ARDIGROUND_DESKTOP_EXE'];
const ELECTRON = PACKAGED ?? resolve(DESKTOP, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
/** Command-line arguments: an unpackaged Electron needs to be told where the app is. */
const argsWith = (...rest: string[]): string[] => (PACKAGED ? rest : [DESKTOP, ...rest]);
const POMODORO = 'A Pomodoro timer for kids with a colourful display, two buttons and a buzzer.';

test.skip(!existsSync(ELECTRON), 'run npm install in desktop/ first');

async function signIn(page: Page, start = true): Promise<void> {
  if (start) await page.goto('/');
  await page.getByRole('link', { name: 'Continue with GitHub' }).click();
  await page.locator('#authorize').click();
  await expect(page).toHaveURL(/\/(dashboard|projects\/)/);
}

test('the desktop app opens and saves .ardg files', async ({ page }) => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ardiground-desktop-'));

  // A project file made by the web app.
  await signIn(page);
  await page.goto('/create');
  await page.getByTestId('prompt').fill(POMODORO);
  await page.getByRole('button', { name: 'Generate Project' }).click();
  await page.getByRole('button', { name: 'Create My Project' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  const name = await page.getByTestId('project-name').inputValue();
  const download = page.waitForEvent('download');
  await page.getByTestId('export').click();
  const original = join(dir, 'doorbell.ardg');
  await (await download).saveAs(original);

  const env = { ...process.env, ARDIGROUND_SERVER: 'http://localhost:4200' } as Record<string, string>;
  delete env['ELECTRON_RUN_AS_NODE'];
  // Its own profile, so a session from using the app normally doesn't skip sign-in.
  const profile = `--user-data-dir=${join(dir, 'profile')}`;
  const app = await electron.launch({ executablePath: ELECTRON, args: argsWith(profile, original), env });
  try {
    const win = await app.firstWindow();
    const errors: string[] = [];
    win.on('pageerror', (e) => errors.push(e.message));

    // Started by double-clicking a file: it waits for sign-in, then becomes a new project.
    await expect(win).toHaveURL(/\/login/);
    await signIn(win, false);
    await expect(win).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
    await expect(win.getByTestId('project-name')).toHaveValue(name);
    const first = win.url();
    await win.screenshot({ path: 'test-results/desktop-1-opened.png' });

    // Export saves through the native Save dialog, to the place chosen there.
    const saved = join(dir, 'saved.ardg');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as typeof dialog.showSaveDialog;
    }, saved);
    await win.getByTestId('export').click();
    await expect.poll(() => existsSync(saved), { timeout: 15_000 }).toBe(true);
    await expect.poll(() => readFileSync(saved).subarray(30, 76).toString()).toBe('mimetypeapplication/vnd.ardiground.project+zip');

    // A file opened while the app is running goes to the open window, not a second one.
    const second = spawn(ELECTRON, argsWith(profile, saved), { env, stdio: 'ignore' });
    const exited = new Promise<number | null>((done) => second.once('exit', done));
    await expect(win).not.toHaveURL(first, { timeout: 20_000 });
    await expect(win).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
    await expect(win.getByTestId('project-name')).toHaveValue(name);
    expect(await exited).toBe(0);
    expect(app.windows()).toHaveLength(1);

    // After a reload, files still reach the new page. (This doesn't hit the brief window mid-reload
    // that main.js guards with did-start-navigation; that would need timing this test can't control.)
    await win.reload();
    await expect(win.getByTestId('project-name')).toBeVisible();
    const reloaded = win.url();
    spawn(ELECTRON, argsWith(profile, original), { env, stdio: 'ignore' });
    await expect(win).not.toHaveURL(reloaded, { timeout: 20_000 });

    // Something that isn't a project file is refused with a reason.
    const bad = join(dir, 'notes.ardg');
    writeFileSync(bad, 'hello');
    spawn(ELECTRON, argsWith(profile, bad), { env, stdio: 'ignore' });
    await expect(win.getByTestId('desktop-open-error')).toContainText('not an Ardiground project file', { timeout: 20_000 });
    await win.screenshot({ path: 'test-results/desktop-2-refused.png' });

    // Links off the server open in the person's browser, never inside the app.
    const opened: string[] = await app.evaluate(({ shell }) => {
      const urls: string[] = [];
      shell.openExternal = (async (url: string) => void urls.push(url)) as typeof shell.openExternal;
      (globalThis as unknown as { openedUrls: string[] }).openedUrls = urls;
      return urls;
    });
    expect(opened).toEqual([]);
    await win.evaluate(() => window.open('https://example.com/datasheet.pdf'));
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { openedUrls: string[] }).openedUrls)).toEqual(['https://example.com/datasheet.pdf']);
    expect(app.windows()).toHaveLength(1);

    // The page gets the narrow bridge, and no Node.js.
    expect(await win.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe('undefined');
    expect(await win.evaluate(() => Object.keys((window as unknown as { ardigroundDesktop: object }).ardigroundDesktop).sort())).toEqual(['compile', 'info', 'onOpenFile', 'saveFile', 'setLanguage', 'takePendingFiles']);
    expect(await win.evaluate(() => 'ardigroundSetup' in window)).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});

test('the desktop app asks for a server, then explains when it is unreachable', async () => {
  const env = { ...process.env, ARDIGROUND_SERVER: '' } as Record<string, string>;
  delete env['ELECTRON_RUN_AS_NODE'];
  const userData = mkdtempSync(join(tmpdir(), 'ardiground-desktop-data-'));
  const app = await electron.launch({ executablePath: ELECTRON, args: argsWith(`--user-data-dir=${userData}`), env });
  try {
    const win = await app.firstWindow();
    await expect(win.getByRole('heading', { name: 'Connect to Ardiground' })).toBeVisible();
    await win.getByLabel('Server address').fill('http://example.com');
    await win.getByRole('button', { name: 'Connect' }).click();
    await expect(win.getByRole('alert')).toContainText('https://');
    await win.screenshot({ path: 'test-results/desktop-3-setup.png' });

    // Nothing listens on this port, so the app says so instead of showing a blank window.
    await win.getByLabel('Server address').fill('http://127.0.0.1:9');
    await win.getByRole('button', { name: 'Connect' }).click();
    await expect(win.getByRole('heading', { name: "Can't reach the server" })).toBeVisible();
    await expect(win.locator('#server')).toHaveText('http://127.0.0.1:9');
    await win.screenshot({ path: 'test-results/desktop-4-offline.png' });

    await win.getByRole('link', { name: 'Change server' }).click();
    await win.getByLabel('Server address').fill('http://localhost:4200');
    await win.getByRole('button', { name: 'Connect' }).click();
    await expect(win).toHaveURL(/localhost:4200\/login/);
    expect(JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).server).toBe('http://localhost:4200');

    // The menu follows the workspace's language, and remembers it for the next start.
    const menu = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((item) => [item.label, ...item.submenu!.items.filter((i) => i.type !== 'separator').map((i) => i.label)]));
    await win.getByTestId('language').selectOption('pt-PT');
    await expect.poll(async () => (await menu()).map((m) => m[0])).toEqual(['Ficheiro', 'Editar', 'Ver', 'Ajuda']);
    expect((await menu())[0]).toEqual(['Ficheiro', 'Abrir ficheiro de projeto…', 'Mudar de servidor…', 'Sair']);
    await win.getByTestId('language').selectOption('pt-BR');
    await expect.poll(async () => (await menu()).map((m) => m[0])).toEqual(['Arquivo', 'Editar', 'Exibir', 'Ajuda']);
    await expect.poll(() => JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).language).toBe('pt-BR');
    await win.getByTestId('language').selectOption('en');
    await expect.poll(async () => (await menu()).map((m) => m[0])).toEqual(['File', 'Edit', 'View', 'Help']);
  } finally {
    await app.close();
  }
});

// A toolchain already on disk (backend/scripts/setup_toolchain.py), so the test needs no download.
const TOOLCHAIN = resolve(__dirname, '../../../backend/.tools/arduino');

test('the desktop app compiles with its own toolchain, not the server', async () => {
  test.skip(!existsSync(join(TOOLCHAIN, 'data/packages/arduino/hardware/avr')), 'run backend/scripts/setup_toolchain.py first');
  test.setTimeout(240_000);
  const env = {
    ...process.env,
    ARDIGROUND_SERVER: 'http://localhost:4200',
    ARDIGROUND_ARDUINO_CLI: join(TOOLCHAIN, process.platform === 'win32' ? 'arduino-cli.exe' : 'arduino-cli'),
    ARDIGROUND_ARDUINO_DATA: TOOLCHAIN,
  } as Record<string, string>;
  delete env['ELECTRON_RUN_AS_NODE'];
  const userData = mkdtempSync(join(tmpdir(), 'ardiground-desktop-data-'));
  const app = await electron.launch({ executablePath: ELECTRON, args: argsWith(`--user-data-dir=${userData}`), env });
  try {
    const win = await app.firstWindow();
    const calls: string[] = [];
    win.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.includes('/firmware/')) calls.push(`${request.method()} ${path.replace(/[0-9a-f-]{36}/, ':id')}`);
    });
    await signIn(win, false);
    await win.goto('http://localhost:4200/templates');
    await win.getByRole('button', { name: 'Open example: Blink an LED' }).click();
    await expect(win).toHaveURL(/\/projects\/[0-9a-f-]{36}/);
    await win.getByRole('link', { name: 'Code' }).click();
    await win.getByTestId('compile').click();
    await expect(win.getByTestId('code-output')).toContainText('Compiled successfully', { timeout: 180_000 });
    await expect(win.getByTestId('code-output')).toContainText('Sketch uses');
    await win.screenshot({ path: 'test-results/desktop-5-compiled.png' });

    expect(calls).toContain('POST /api/v1/projects/:id/firmware/compile-job');
    expect(calls).toContain('POST /api/v1/projects/:id/firmware/builds');
    expect(calls).not.toContain('POST /api/v1/projects/:id/firmware/compile');
  } finally {
    await app.close();
  }
});
