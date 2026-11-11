'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const linked = require('../src/linked-files');

const SERVER = 'https://ardiground.example.com';
const PROJECT = '8552e133-f2a5-42e4-b41a-8e15018ee012';

async function tempFile(bytes) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ardg-link-'));
  const file = path.join(dir, 'Timer.ardg');
  await fs.writeFile(file, bytes);
  return file;
}

test('an unchanged linked file reopens its project; a changed one opens as new', async () => {
  const file = await tempFile(Buffer.from('version one'));
  const bytes = await fs.readFile(file);
  const links = linked.withLink({}, file, SERVER, PROJECT, linked.hashOf(bytes));
  assert.equal(linked.projectFor(links, file, SERVER, bytes), PROJECT);
  // Windows paths ignore case.
  if (process.platform === 'win32') assert.equal(linked.projectFor(links, file.toUpperCase(), SERVER, bytes), PROJECT);
  assert.equal(linked.projectFor(links, file, 'https://other.example.com', bytes), null);
  assert.equal(linked.projectFor(links, file, SERVER, Buffer.from('edited elsewhere')), null);
});

test('saving writes the project into the file, and the link follows the new content', async () => {
  const file = await tempFile(Buffer.from('version one'));
  const link = { path: file, server: SERVER, projectId: PROJECT, hash: linked.hashOf(await fs.readFile(file)) };
  const outcome = await linked.writeLinked(link, Buffer.from('version two'));
  assert.equal(outcome.status, 'written');
  assert.equal(await fs.readFile(file, 'utf8'), 'version two');
  assert.equal(outcome.hash, linked.hashOf(Buffer.from('version two')));
  // No temporary file is left behind.
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['Timer.ardg']);
});

test('a file changed or removed elsewhere is never overwritten', async () => {
  const file = await tempFile(Buffer.from('version one'));
  const link = { path: file, server: SERVER, projectId: PROJECT, hash: linked.hashOf(Buffer.from('version one')) };
  await fs.writeFile(file, 'someone else edited this');
  assert.equal((await linked.writeLinked(link, Buffer.from('ours'))).status, 'changed');
  assert.equal(await fs.readFile(file, 'utf8'), 'someone else edited this');
  await fs.rm(file);
  assert.equal((await linked.writeLinked(link, Buffer.from('ours'))).status, 'missing');
});

test('stored links are checked when read back', () => {
  const good = { path: 'C:\\a.ardg', server: SERVER, projectId: PROJECT, hash: 'a'.repeat(64) };
  const links = linked.readLinks({
    good,
    badId: { ...good, projectId: '../../etc' },
    badHash: { ...good, hash: 'nope' },
    notAnObject: 7,
  });
  assert.deepEqual(Object.keys(links), ['good']);
  assert.deepEqual(linked.readLinks(null), {});
  assert.equal(linked.filesOf(links, SERVER, PROJECT).length, 1);
  assert.equal(linked.filesOf(links, SERVER, 'ffffffff-ffff-ffff-ffff-ffffffffffff').length, 0);
});
