'use strict';
// Builds a server address into the app, so an installer opens straight on that server instead of
// asking on first launch:  node scripts/set-default-server.js https://ardiground.example.com
// Run with no address to remove it again. The file it writes isn't committed.

const fs = require('node:fs');
const path = require('node:path');
const { normaliseServer } = require('../src/policy');

const file = path.join(__dirname, '..', 'src', 'default-server.json');
const value = process.argv[2];

if (!value) {
  fs.rmSync(file, { force: true });
  console.log('No server built in: the app will ask on first launch.');
  process.exit(0);
}
const server = normaliseServer(value);
if (!server) {
  console.error(`Not a server address the app accepts (https, or http on this computer): ${value}`);
  process.exit(1);
}
fs.writeFileSync(file, `${JSON.stringify({ server }, null, 2)}\n`);
console.log(`Built-in server: ${server}`);
