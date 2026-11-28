#!/usr/bin/env node
// Copies the Ardiground design tokens from the web app into the desktop app, so its own windows
// (Connect, Offline, About) use the same colours, type and shapes. The installer only packages
// desktop/, so the tokens need a copy here; edit the web app's file, never this copy.
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = path.join(__dirname, '..', '..', 'frontend', 'angular-app', 'src', 'design', 'tokens.css');
const COPY = path.join(__dirname, '..', 'src', 'tokens.css');
const NOTE = '/* Generated from frontend/angular-app/src/design/tokens.css by scripts/sync-design.js. Do not edit. */\n';

function expected() {
  return NOTE + fs.readFileSync(SOURCE, 'utf8');
}

if (require.main === module) {
  if (!fs.existsSync(SOURCE)) {
    // Built outside the repository: keep the committed copy.
    console.log('Design tokens source not found; keeping the existing copy.');
    process.exit(0);
  }
  const next = expected();
  const current = fs.existsSync(COPY) ? fs.readFileSync(COPY, 'utf8') : '';
  if (current !== next) {
    fs.writeFileSync(COPY, next);
    console.log('Updated src/tokens.css from the web app.');
  }
}

module.exports = { SOURCE, COPY, expected };
