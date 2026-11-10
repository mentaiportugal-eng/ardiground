'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { RECENT_LIMIT, menuState, acceleratorFor, addRecent } = require('../src/menu-state');

test('the workspace report is checked, with defaults for anything odd', () => {
  const empty = menuState(null);
  assert.strictEqual(empty.project, false);
  assert.strictEqual(empty.shortcuts['workspace.run'], 'F5');

  const state = menuState({
    project: true,
    shortcuts: { 'workspace.run': 'Mod+Shift+R', 'workspace.code': '', 'workspace.circuit': 'rm -rf /', other: 'X' },
  });
  assert.strictEqual(state.project, true);
  assert.strictEqual(state.shortcuts['workspace.run'], 'Mod+Shift+R');
  assert.strictEqual(state.shortcuts['workspace.code'], '');
  assert.strictEqual(state.shortcuts['workspace.circuit'], 'Alt+2');
  assert.ok(!('other' in state.shortcuts));
  assert.strictEqual(menuState({ project: 'yes' }).project, false);
});

test('workspace combinations become Electron accelerators', () => {
  assert.strictEqual(acceleratorFor('Mod+Shift+Z'), 'CmdOrCtrl+Shift+Z');
  assert.strictEqual(acceleratorFor('F5'), 'F5');
  assert.strictEqual(acceleratorFor('Alt+ArrowLeft'), 'Alt+Left');
  assert.strictEqual(acceleratorFor('='), '=');
  assert.strictEqual(acceleratorFor(''), null);
  assert.strictEqual(acceleratorFor('Ctrl+Ctrl'), null);
});

test('recent files: newest first, no repeats, limited', () => {
  let list = [];
  for (let i = 0; i < RECENT_LIMIT + 3; i++) list = addRecent(list, `C:\\p\\${i}.ardg`);
  assert.strictEqual(list.length, RECENT_LIMIT);
  assert.strictEqual(list[0], `C:\\p\\${RECENT_LIMIT + 2}.ardg`);
  list = addRecent(list, list[3]);
  assert.strictEqual(list.length, RECENT_LIMIT);
  assert.strictEqual(new Set(list).size, RECENT_LIMIT);
});
