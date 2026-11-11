'use strict';
// Compiles sketches on this computer with the app's own arduino-cli, so the desktop app never
// needs the server's compile service. The server still decides what may be compiled (it hands
// out the job) and records the result; this file only runs the toolchain.
//
// Each board family's core and the libraries are installed the first time they're needed, into the app's data folder
// (%APPDATA%\ardiground-desktop\arduino). The code is checked again here before compiling.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const AVR_CORE = 'arduino:avr';
const AVR_CORE_VERSION = '1.8.8';
const ESP32_CORE = 'esp32:esp32';
const ESP32_CORE_VERSION = '3.3.12';
const ESP32_INDEX = 'https://espressif.github.io/arduino-esp32/package_esp32_index.json';
/** Each board family's core, installed the first time a project for it compiles. */
const CORES = {
  avr: { core: AVR_CORE, version: AVR_CORE_VERSION, folder: ['arduino', 'hardware', 'avr'] },
  // About 2 GB to download: it carries compilers for every ESP32 family.
  esp32: { core: ESP32_CORE, version: ESP32_CORE_VERSION, folder: ['esp32', 'hardware', 'esp32'] },
};
// The libraries Ardiground's code may include, at exact versions, installed without pulling
// anything else. The same list as backend/app/firmware/services/dependency_resolver.py.
const LIBRARIES = [
  'Adafruit BusIO@1.17.4',
  'Adafruit GFX Library@1.13.0',
  'Adafruit SSD1306@2.5.17',
  'Adafruit ST7735 and ST7789 Library@1.12.0',
  'Adafruit seesaw Library@1.7.9',
  'SD@1.3.0',
  'DHT sensor library@1.4.7',
  'Adafruit Unified Sensor@1.1.15',
  'TM1637@1.2.0',
];
// Written after the libraries install, so a later release with other pins installs again.
const LIBRARIES_MARKER = 'ardiground-libraries.json';
// Libraries a project added from the Arduino Library Manager: checked like the server checks them.
const MAX_LIBRARIES = 15;
const LIBRARY_NAME = /^[A-Za-z0-9][A-Za-z0-9 _.+-]{0,79}$/;
const LIBRARY_VERSION = /^\d{1,6}(\.\d{1,6}){0,3}(-[0-9A-Za-z.-]{1,20})?$/;
const PROVIDED = new Set(LIBRARIES.map((spec) => spec.slice(0, spec.lastIndexOf('@'))));
// The boards with a toolchain here. The simulator runs AVR firmware only.
const FQBNS = new Set(['arduino:avr:uno', 'arduino:avr:nano:cpu=atmega328', 'arduino:avr:mega:cpu=atmega2560', 'esp32:esp32:esp32']);
const SUFFIXES = new Set(['.ino', '.h', '.hpp', '.c', '.cpp']);
const FORBIDDEN =
  /#\s*include\s*[<"]\s*(?:\/|\\|[A-Za-z]:|[^>"]*\.\.)|\.incbin|__has_include|#\s*include_next|#\s*pragma\s+GCC\s+(?:system_header|poison)/;
const MAX_FILES = 20;
const MAX_FILE_CHARS = 200_000;
const MAX_TOTAL_CHARS = 1_000_000;
const MAX_OUTPUT = 20_000;
const COMPILE_TIMEOUT_MS = 240_000;
// An ESP32 build compiles its Arduino core the first time, which takes minutes on a laptop.
const ESP32_COMPILE_TIMEOUT_MS = 10 * 60_000;
const INSTALL_TIMEOUT_MS = 45 * 60_000;
const SIZE = /^Sketch uses .*$/m;

/** Why a job from the page can't be compiled, or null. Checked before anything runs. */
function jobProblem(job) {
  if (!job || typeof job !== 'object') return 'The build request is not valid.';
  const { fqbn, main, files } = job;
  if (typeof fqbn !== 'string' || typeof main !== 'string' || !Array.isArray(files)) return 'The build request is not valid.';
  if (files.length === 0 || files.length > MAX_FILES) return 'The build request is not valid.';
  let total = 0;
  const paths = new Set();
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || typeof file.content !== 'string') return 'The build request is not valid.';
    if (file.content.length > MAX_FILE_CHARS) return `${file.path} is too large to compile.`;
    total += file.content.length;
    const parts = file.path.split('/');
    const extension = path.posix.extname(file.path);
    if (
      file.path.startsWith('/') || file.path.includes('\\') || file.path.includes(':') ||
      parts.length > 2 || parts.some((part) => part === '' || part === '.' || part === '..') ||
      !SUFFIXES.has(extension) || file.path.length > 120
    ) {
      return `${file.path} can't be compiled. Use .ino, .h, .c or .cpp files.`;
    }
    if (FORBIDDEN.test(file.content)) return `${file.path} uses a construct that isn't allowed in a project build.`;
    paths.add(file.path);
  }
  if (total > MAX_TOTAL_CHARS) return "The project's code is too large to compile.";
  if (paths.size !== files.length || !paths.has(main)) return 'The build request is not valid.';
  const libraries = job.libraries ?? [];
  if (!Array.isArray(libraries) || libraries.length > MAX_LIBRARIES) return 'The build request is not valid.';
  for (const library of libraries) {
    if (!library || typeof library.name !== 'string' || typeof library.version !== 'string') return 'The build request is not valid.';
    if (!LIBRARY_NAME.test(library.name) || !LIBRARY_VERSION.test(library.version)) {
      return `${library.name} ${library.version} isn't a library this build can install.`;
    }
  }
  return null;
}

/** Runs a program without a shell, collecting at most ~1 MB of output, killed after timeoutMs. */
function run(binary, args, { env, cwd, timeoutMs }) {
  return new Promise((resolve) => {
    const child = spawn(binary, args, { env, cwd, windowsHide: true, shell: false });
    let output = '';
    let timedOut = false;
    const take = (chunk) => {
      if (output.length < 1_000_000) output += chunk.toString('utf8');
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: -1, output: String(error.message), timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output, timedOut });
    });
  });
}

class Compiler {
  /** @param {{ binary: string | null, dataRoot: string }} options */
  constructor({ binary, dataRoot }) {
    this.binary = binary;
    this.dataRoot = dataRoot;
    this.installing = null;
    this.queue = Promise.resolve();
  }

  /** Only the folders arduino-cli needs; nothing else from this process reaches the compiler. */
  env(home) {
    const env = {};
    for (const key of ['PATH', 'SYSTEMROOT', 'Path']) if (process.env[key]) env[key] = process.env[key];
    env.ARDUINO_DIRECTORIES_DATA = path.join(this.dataRoot, 'data');
    env.ARDUINO_DIRECTORIES_DOWNLOADS = path.join(this.dataRoot, 'downloads');
    env.ARDUINO_DIRECTORIES_USER = path.join(this.dataRoot, 'user');
    env.ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS = ESP32_INDEX;
    for (const key of ['HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR']) env[key] = home;
    return env;
  }

  coreInstalled(family = 'avr') {
    const { folder, version } = CORES[family];
    return fs.existsSync(path.join(this.dataRoot, 'data', 'packages', ...folder, version));
  }

  librariesInstalled() {
    try {
      const saved = JSON.parse(fs.readFileSync(path.join(this.dataRoot, 'user', LIBRARIES_MARKER), 'utf8'));
      return JSON.stringify(saved) === JSON.stringify(LIBRARIES);
    } catch {
      return false;
    }
  }

  /**
   * Installs the board family's core and the libraries once: about 100 MB for AVR boards, about
   * 2 GB more the first time an ESP32 project compiles. Later calls reuse them. Someone who
   * already has the core gets just the libraries.
   */
  ensureToolchain(family = 'avr') {
    if (this.coreInstalled(family) && this.librariesInstalled()) return Promise.resolve(null);
    this.installing ??= (async () => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ardiground-install-'));
      try {
        const env = this.env(home);
        const options = { env, cwd: home, timeoutMs: INSTALL_TIMEOUT_MS };
        const offline = (result) => `The Arduino toolchain couldn't be downloaded. Check the internet connection. (${tail(result.output, 300)})`;
        if (!this.coreInstalled(family)) {
          const { core, version } = CORES[family];
          const index = await run(this.binary, ['core', 'update-index', '--no-color'], options);
          if (index.code !== 0) return offline(index);
          const install = await run(this.binary, ['core', 'install', `${core}@${version}`, '--no-color'], options);
          if (install.code !== 0) return `The Arduino toolchain couldn't be installed. (${tail(install.output, 300)})`;
        }
        if (!this.librariesInstalled()) {
          const index = await run(this.binary, ['lib', 'update-index', '--no-color'], options);
          if (index.code !== 0) return offline(index);
          const install = await run(this.binary, ['lib', 'install', '--no-deps', '--no-color', ...LIBRARIES], options);
          if (install.code !== 0) return `The Arduino libraries couldn't be installed. (${tail(install.output, 300)})`;
          fs.mkdirSync(path.join(this.dataRoot, 'user'), { recursive: true });
          fs.writeFileSync(path.join(this.dataRoot, 'user', LIBRARIES_MARKER), JSON.stringify(LIBRARIES));
        }
        return null;
      } finally {
        fs.rmSync(home, { recursive: true, force: true });
      }
    })().finally(() => {
      this.installing = null;
    });
    return this.installing;
  }

  /**
   * Installs each library the project added, once, into its own folder in the app's data
   * folder. Returns the folders for the compiler, or why one couldn't be installed. They come
   * only from the Arduino Library Manager's index, which checks each download's checksum.
   */
  async installAdded(libraries) {
    const folders = [];
    for (const { name, version } of libraries) {
      if (PROVIDED.has(name)) continue;
      const target = path.join(this.dataRoot, 'added-libraries', `${name.replace(/[^A-Za-z0-9._-]/g, '_')}@${version}`);
      if (!fs.existsSync(path.join(target, 'libraries'))) {
        let problem = await this.installOne(name, version, target, false);
        // This computer's copy of the catalogue may be older than the server's: refresh it once.
        if (problem) problem = await this.installOne(name, version, target, true);
        if (problem) return problem;
      }
      folders.push(path.join(target, 'libraries'));
    }
    return folders;
  }

  async installOne(name, version, target, refreshIndex) {
    const cache = path.join(this.dataRoot, 'added-libraries');
    fs.mkdirSync(cache, { recursive: true });
    // The library lands in `staging`; arduino-cli's own temporary files go to `home`.
    const staging = fs.mkdtempSync(path.join(cache, 'installing-'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ardiground-library-'));
    const env = this.env(home);
    env.ARDUINO_DIRECTORIES_USER = staging;
    const options = { env, cwd: home, timeoutMs: INSTALL_TIMEOUT_MS };
    try {
      if (refreshIndex) {
        const index = await run(this.binary, ['lib', 'update-index', '--no-color'], options);
        if (index.code !== 0) return `The Arduino library list couldn't be downloaded. Check the internet connection.`;
      }
      const install = await run(this.binary, ['lib', 'install', '--no-deps', '--no-color', `${name}@${version}`], options);
      if (install.code !== 0 || !fs.existsSync(path.join(staging, 'libraries'))) {
        return `The library ${name} ${version} couldn't be installed. ${tail(install.output, 300)}`.trim();
      }
      fs.rmSync(target, { recursive: true, force: true });
      await moveInto(staging, target);
      return null;
    } catch (error) {
      return `The library ${name} ${version} couldn't be installed. (${error.code ?? error.message})`;
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
      fs.rmSync(home, { recursive: true, force: true });
    }
  }

  /** One build at a time; each waits for the one before. */
  compile(job) {
    const next = this.queue.then(() => this.compileNow(job));
    this.queue = next.catch(() => undefined);
    return next;
  }

  async compileNow(job) {
    const problem = jobProblem(job);
    if (problem) return { status: 'failed', message: problem, output: '' };
    if (!FQBNS.has(job.fqbn)) {
      return { status: 'unavailable', message: `Compiling for ${job.fqbn} isn't available in the desktop app yet.`, output: '' };
    }
    if (!this.binary || !fs.existsSync(this.binary)) {
      return { status: 'unavailable', message: "The desktop app's Arduino compiler is missing. Reinstall Ardiground.", output: '' };
    }
    const family = job.fqbn.startsWith('esp32:') ? 'esp32' : 'avr';
    const installProblem = await this.ensureToolchain(family);
    if (installProblem) return { status: 'unavailable', message: installProblem, output: '' };
    const folders = await this.installAdded(job.libraries ?? []);
    if (typeof folders === 'string') return { status: 'failed', message: folders, output: '' };

    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ardiground-build-'));
    try {
      const sketch = path.join(root, 'sketch');
      const out = path.join(root, 'out');
      fs.mkdirSync(sketch);
      for (const file of job.files) {
        const target = path.join(sketch, file.path === job.main ? 'sketch.ino' : file.path);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, file.content, 'utf8');
      }
      const env = this.env(root);
      env.ARDUINO_BUILD_CACHE_PATH = path.join(root, 'cache');
      const result = await run(
        this.binary,
        [
          'compile', '--fqbn', job.fqbn, '--build-path', path.join(root, 'build'), '--output-dir', out, '--no-color',
          ...folders.flatMap((folder) => ['--libraries', folder]),
          sketch,
        ],
        { env, cwd: root, timeoutMs: family === 'esp32' ? ESP32_COMPILE_TIMEOUT_MS : COMPILE_TIMEOUT_MS },
      );
      if (result.timedOut) return { status: 'failed', message: 'The build took too long and was stopped.', output: '' };
      const text = tail(
        result.output.split(sketch).join('sketch').split(root).join('build').split('sketch.ino').join(job.main),
        MAX_OUTPUT,
      );
      if (result.code !== 0) return { status: 'failed', message: "The code didn't compile.", output: text };
      const hexFile = fs.readdirSync(out).find((name) => name.endsWith('.ino.hex'));
      return {
        status: 'passed',
        message: 'Compiled successfully.',
        output: text,
        size: SIZE.exec(text)?.[0] ?? null,
        hex: hexFile ? fs.readFileSync(path.join(out, hexFile)).toString('base64') : null,
      };
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
}

/**
 * Moves a freshly installed folder into place. Windows can refuse for a moment while antivirus
 * scans the new files, so it retries, then copies as a last resort.
 */
async function moveInto(from, to) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EBUSY' && error.code !== 'EACCES') throw error;
      await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
    }
  }
  fs.cpSync(from, to, { recursive: true });
}

function tail(text, length) {
  return text.length > length ? text.slice(-length) : text;
}

/** Where the bundled arduino-cli is: inside the installed app, or vendor/ when run from source. */
function bundledArduinoCli(resourcesPath, sourceRoot) {
  const name = process.platform === 'win32' ? 'arduino-cli.exe' : 'arduino-cli';
  for (const candidate of [path.join(resourcesPath || '', 'arduino-cli', name), path.join(sourceRoot, 'vendor', 'arduino-cli', name)]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

module.exports = { Compiler, jobProblem, bundledArduinoCli, FQBNS, AVR_CORE_VERSION, ESP32_CORE_VERSION, LIBRARIES };
