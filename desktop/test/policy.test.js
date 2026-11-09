'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { normaliseServer, allowedInWindow, safeExternal, projectFilesIn } = require('../src/policy');

test('server addresses: https anywhere, http only on this computer', () => {
  assert.strictEqual(normaliseServer('https://ardiground.example.com/app'), 'https://ardiground.example.com');
  assert.strictEqual(normaliseServer('ardiground.example.com'), 'https://ardiground.example.com');
  assert.strictEqual(normaliseServer('http://localhost:4200'), 'http://localhost:4200');
  assert.strictEqual(normaliseServer('http://example.com'), null);
  assert.strictEqual(normaliseServer('https://user:secret@example.com'), null);
  assert.strictEqual(normaliseServer('file:///C:/x'), null);
  assert.strictEqual(normaliseServer(''), null);
});

test('the window shows only the server and its sign-in', () => {
  const remote = 'https://ardiground.example.com';
  assert.ok(allowedInWindow('https://ardiground.example.com/projects/1', remote));
  assert.ok(allowedInWindow('https://github.com/login/oauth/authorize?x=1', remote));
  assert.ok(!allowedInWindow('https://evil.example/', remote));
  assert.ok(!allowedInWindow('http://127.0.0.1:8100/login', remote));
  const local = 'http://localhost:4200';
  assert.ok(allowedInWindow('http://127.0.0.1:8100/login/oauth/authorize', local));
  assert.ok(!allowedInWindow('http://127.0.0.1:9999/', local));
  assert.ok(!allowedInWindow('https://ardiground.example.com/', null));
});

test('only web links open in the browser', () => {
  assert.strictEqual(safeExternal('https://store.arduino.cc/x'), 'https://store.arduino.cc/x');
  assert.strictEqual(safeExternal('file:///C:/Windows/system32/calc.exe'), null);
  assert.strictEqual(safeExternal('javascript:alert(1)'), null);
});

test('project files are found on a command line', () => {
  assert.deepStrictEqual(projectFilesIn(['C:\\app\\Ardiground.exe', '--flag', 'C:\\Users\\me\\doorbell.ARDG', 'notes.txt']), ['C:\\Users\\me\\doorbell.ARDG']);
});

const { TEXT, languageFor, text } = require('../src/menu-text');

test('every menu language has every entry', () => {
  const keys = Object.keys(TEXT.en).sort();
  for (const [language, words] of Object.entries(TEXT)) {
    assert.deepStrictEqual(Object.keys(words).sort(), keys, language);
    for (const [key, value] of Object.entries(words)) {
      assert.deepStrictEqual(value.match(/\{\w+\}/g), TEXT.en[key].match(/\{\w+\}/g), `${language} ${key} placeholders`);
    }
  }
});

test('menu language follows the workspace, from the system locale', () => {
  assert.strictEqual(languageFor('pt-PT'), 'pt-PT');
  assert.strictEqual(languageFor('pt-BR'), 'pt-BR');
  assert.strictEqual(languageFor('pt'), 'pt-BR');
  assert.strictEqual(languageFor('en-GB'), 'en');
  assert.strictEqual(languageFor(undefined), 'en');
  assert.strictEqual(text('pt-PT', 'cantOpen', { name: 'a.ardg', reason: 'x' }), 'Não foi possível abrir a.ardg: x.');
  assert.strictEqual(text('xx', 'file'), 'File');
});
