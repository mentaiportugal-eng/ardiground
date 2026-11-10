'use strict';
// Downloads the arduino-cli the desktop app compiles with into vendor/arduino-cli/, checking its
// SHA-256 against the value pinned here. The installer ships it (extraResources); the AVR core
// itself is installed on first compile, into the app's own data folder.
// Run from desktop/: node scripts/fetch-arduino-cli.js   (npm start and npm run dist run it)

const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VERSION = '1.5.1';
// From Arduino's published checksums (downloads.arduino.cc and the GitHub release agree).
const WINDOWS_ZIP_SHA256 = 'fabe42e0eb04d00e776a66178299ff95a46c623dbc260f997e58fd514853dd40';
const URL = `https://downloads.arduino.cc/arduino-cli/arduino-cli_${VERSION}_Windows_64bit.zip`;

const target = path.resolve(__dirname, '..', 'vendor', 'arduino-cli');
const binary = path.join(target, 'arduino-cli.exe');
const marker = path.join(target, 'VERSION');

async function main() {
  if (process.platform !== 'win32') {
    console.log('arduino-cli: only the Windows build is fetched; install arduino-cli on PATH elsewhere.');
    return;
  }
  if (fs.existsSync(binary) && fs.existsSync(marker) && fs.readFileSync(marker, 'utf8').trim() === VERSION) {
    return;
  }
  console.log(`arduino-cli: downloading ${VERSION}...`);
  const response = await fetch(URL);
  if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  if (digest !== WINDOWS_ZIP_SHA256) {
    throw new Error(`checksum mismatch: expected ${WINDOWS_ZIP_SHA256}, got ${digest}. Nothing was installed.`);
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'arduino-cli-'));
  try {
    const zip = path.join(work, 'arduino-cli.zip');
    fs.writeFileSync(zip, bytes);
    const unpacked = path.join(work, 'unpacked');
    execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Expand-Archive -LiteralPath $env:ARDG_ZIP -DestinationPath $env:ARDG_OUT -Force',
    ], { env: { ...process.env, ARDG_ZIP: zip, ARDG_OUT: unpacked }, stdio: 'inherit' });
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    fs.copyFileSync(path.join(unpacked, 'arduino-cli.exe'), binary);
    for (const name of ['LICENSE.txt']) {
      const file = path.join(unpacked, name);
      if (fs.existsSync(file)) fs.copyFileSync(file, path.join(target, name));
    }
    fs.writeFileSync(marker, `${VERSION}\n`);
    console.log(`arduino-cli: ${VERSION} ready in vendor/arduino-cli`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`arduino-cli: ${error.message}`);
  process.exit(1);
});
