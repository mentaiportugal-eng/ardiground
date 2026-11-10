'use strict';
// Compiles sketches on this computer with the app's own arduino-cli, so the desktop app never
// needs the server's compile service. The server still decides what may be compiled (it hands
// out the job) and records the result; this file only runs the toolchain.
//
// The AVR core is installed the first time it's needed, into the app's data folder
// (%APPDATA%\ardiground-desktop\arduino). The code is checked again here before compiling.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const AVR_CORE = 'arduino:avr';
const AVR_CORE_VERSION = '1.8.8';
// The boards with a toolchain here. The simulator runs AVR firmware only.
const FQBNS = new Set(['arduino:avr:uno', 'arduino:avr:nano:cpu=atmega328', 'arduino:avr:mega:cpu=atmega2560']);
const SUFFIXES = new Set(['.ino', '.h', '.hpp', '.c', '.cpp']);
const FORBIDDEN =
  /#\s*include\s*[<"]\s*(?:\/|\\|[A-Za-z]:|[^>"]*\.\.)|\.incbin|__has_include|#\s*include_next|#\s*pragma\s+GCC\s+(?:system_header|poison)/;
const MAX_FILES = 20;
const MAX_FILE_CHARS = 200_000;
const MAX_TOTAL_CHARS = 1_000_000;
const MAX_OUTPUT = 20_000;
const COMPILE_TIMEOUT_MS = 240_000;
const INSTALL_TIMEOUT_MS = 15 * 60_000;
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
    for (const key of ['HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR']) env[key] = home;
    return env;
  }

  coreInstalled() {
    return fs.existsSync(path.join(this.dataRoot, 'data', 'packages', 'arduino', 'hardware', 'avr', AVR_CORE_VERSION));
  }

  /** Installs the AVR core once (a download of about 100 MB). Later calls reuse it. */
  ensureCore() {
    if (this.coreInstalled()) return Promise.resolve(null);
    this.installing ??= (async () => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ardiground-install-'));
      try {
        const env = this.env(home);
        const index = await run(this.binary, ['core', 'update-index', '--no-color'], { env, cwd: home, timeoutMs: INSTALL_TIMEOUT_MS });
        if (index.code !== 0) return `The Arduino toolchain couldn't be downloaded. Check the internet connection. (${tail(index.output, 300)})`;
        const install = await run(this.binary, ['core', 'install', `${AVR_CORE}@${AVR_CORE_VERSION}`, '--no-color'], {
          env, cwd: home, timeoutMs: INSTALL_TIMEOUT_MS,
        });
        if (install.code !== 0) return `The Arduino toolchain couldn't be installed. (${tail(install.output, 300)})`;
        return null;
      } finally {
        fs.rmSync(home, { recursive: true, force: true });
      }
    })().finally(() => {
      this.installing = null;
    });
    return this.installing;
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
    const installProblem = await this.ensureCore();
    if (installProblem) return { status: 'unavailable', message: installProblem, output: '' };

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
        ['compile', '--fqbn', job.fqbn, '--build-path', path.join(root, 'build'), '--output-dir', out, '--no-color', sketch],
        { env, cwd: root, timeoutMs: COMPILE_TIMEOUT_MS },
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

module.exports = { Compiler, jobProblem, bundledArduinoCli, FQBNS, AVR_CORE_VERSION };
