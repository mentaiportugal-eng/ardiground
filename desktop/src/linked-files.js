'use strict';
// Project files kept in step with their project. When someone opens a .ardg file, the project it
// opens as is linked to that file: each save writes the project back into it, and opening the
// file again goes back to the same project. Plain helpers, kept apart from Electron for tests.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LINKS = 200;

function hashOf(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/** The same file whatever its spelling: Windows paths ignore case. */
function keyOf(filePath, platform = process.platform) {
  const absolute = path.resolve(filePath);
  return platform === 'win32' ? absolute.toLowerCase() : absolute;
}

function isProjectId(value) {
  return typeof value === 'string' && PROJECT_ID.test(value);
}

/**
 * The links, read from settings: { [key]: { path, server, projectId, hash } }. Anything
 * malformed is dropped.
 */
function readLinks(value) {
  const links = {};
  if (!value || typeof value !== 'object') return links;
  for (const [key, link] of Object.entries(value)) {
    if (
      link && typeof link.path === 'string' && typeof link.server === 'string' &&
      isProjectId(link.projectId) && typeof link.hash === 'string' && /^[0-9a-f]{64}$/.test(link.hash)
    ) {
      links[key] = { path: link.path, server: link.server, projectId: link.projectId, hash: link.hash };
    }
  }
  return links;
}

/**
 * The project a file opens as: its linked project, when the file is linked on this server and
 * hasn't changed since Ardiground last read or wrote it. A file changed elsewhere opens as new.
 */
function projectFor(links, filePath, server, bytes) {
  const link = links[keyOf(filePath)];
  if (!link || link.server !== server) return null;
  return link.hash === hashOf(bytes) ? link.projectId : null;
}

/** The links with one added or replaced, keeping the newest MAX_LINKS. */
function withLink(links, filePath, server, projectId, hash) {
  const key = keyOf(filePath);
  const rest = Object.entries(links).filter(([other]) => other !== key).slice(-(MAX_LINKS - 1));
  return { ...Object.fromEntries(rest), [key]: { path: path.resolve(filePath), server, projectId, hash } };
}

/** The files linked to a project on a server. */
function filesOf(links, server, projectId) {
  return Object.values(links).filter((link) => link.server === server && link.projectId === projectId);
}

/**
 * Writes a project's bytes into its linked file, unless the file changed since Ardiground last
 * wrote it (someone edited or replaced it elsewhere): then it's left alone and 'changed' comes
 * back. Writes go to a temporary file first, so a crash never leaves half a project file.
 */
async function writeLinked(link, bytes) {
  let current;
  try {
    current = await fs.readFile(link.path);
  } catch (error) {
    if (error.code === 'ENOENT') return { status: 'missing' };
    throw error;
  }
  if (hashOf(current) !== link.hash) return { status: 'changed' };
  const temporary = `${link.path}.ardiground-saving`;
  await fs.writeFile(temporary, bytes);
  await fs.rename(temporary, link.path);
  return { status: 'written', hash: hashOf(bytes) };
}

module.exports = { hashOf, keyOf, isProjectId, readLinks, projectFor, withLink, filesOf, writeLinked };
