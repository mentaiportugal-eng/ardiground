'use strict';
// Decisions the main process makes, kept free of Electron so they can be unit tested.

const path = require('node:path');

const EXTENSION = '.ardg';
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const OAUTH_ORIGINS = ['https://github.com'];
// The local development server signs in through a simulated GitHub on this port.
const LOCAL_OAUTH_PORT = '8100';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A server address people can type: https anywhere, or http only on this computer. */
function normaliseServer(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let url;
  try {
    url = new URL(value.trim().includes('://') ? value.trim() : `https://${value.trim()}`);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) return url.origin;
  return null;
}

/** Pages the window may show itself. Anything else opens in the person's browser. */
function allowedInWindow(target, server) {
  let url;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (!server) return false;
  const home = new URL(server);
  if (url.origin === home.origin) return true;
  if (OAUTH_ORIGINS.includes(url.origin)) return true;
  return LOCAL_HOSTS.has(home.hostname) && LOCAL_HOSTS.has(url.hostname) && url.port === LOCAL_OAUTH_PORT;
}

/** Only web links go to the browser; file:, javascript: and custom schemes are dropped. */
function safeExternal(target) {
  try {
    const url = new URL(target);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** The .ardg files named on a command line, such as when one is double-clicked in Explorer. */
function projectFilesIn(argv) {
  return argv.filter((arg) => typeof arg === 'string' && !arg.startsWith('-') && path.extname(arg).toLowerCase() === EXTENSION);
}

module.exports = { EXTENSION, MAX_FILE_BYTES, normaliseServer, allowedInWindow, safeExternal, projectFilesIn };
