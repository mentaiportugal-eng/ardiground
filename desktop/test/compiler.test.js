'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { Compiler, jobProblem } = require('../src/compiler');

const BLINK = 'void setup(){pinMode(13,OUTPUT);}\nvoid loop(){digitalWrite(13,!digitalRead(13));delay(300);}\n';
const job = (overrides = {}) => ({
  fqbn: 'arduino:avr:uno',
  main: 'blink.ino',
  files: [{ path: 'blink.ino', content: BLINK }],
  ...overrides,
});

test('a normal sketch is accepted', () => {
  assert.equal(jobProblem(job()), null);
  assert.equal(jobProblem(job({ files: [{ path: 'blink.ino', content: BLINK }, { path: 'src/pins.h', content: '#define LED 13\n' }] })), null);
});

test('includes that reach outside the sketch are refused', () => {
  for (const content of ['#include "/etc/passwd"\n', '#include <C:/Windows/win.ini>\n', '#include "../secret.h"\n', '.incbin "x"\n', '#if __has_include("x")\n#endif\n']) {
    assert.match(jobProblem(job({ files: [{ path: 'blink.ino', content }] })), /isn't allowed/);
  }
});

test('odd file names and shapes are refused', () => {
  for (const path of ['../blink.ino', '/blink.ino', 'C:/blink.ino', 'a\\b.ino', 'a/b/c.ino', 'blink.exe', './blink.ino']) {
    assert.ok(jobProblem(job({ main: path, files: [{ path, content: BLINK }] })), path);
  }
  assert.ok(jobProblem(null));
  assert.ok(jobProblem(job({ main: 'other.ino' })));
  assert.ok(jobProblem(job({ files: [] })));
  assert.ok(jobProblem(job({ files: [{ path: 'blink.ino', content: BLINK }, { path: 'blink.ino', content: BLINK }] })));
  assert.ok(jobProblem(job({ files: [{ path: 'blink.ino', content: 'x'.repeat(200_001) }] })));
});

test('boards without a toolchain are unavailable, not failed', async () => {
  const compiler = new Compiler({ binary: null, dataRoot: '.' });
  const result = await compiler.compile(job({ fqbn: 'arduino:mbed_rp2040:pico' }));
  assert.equal(result.status, 'unavailable');
});

test('a missing compiler is reported as unavailable', async () => {
  const compiler = new Compiler({ binary: null, dataRoot: '.' });
  const result = await compiler.compile(job());
  assert.equal(result.status, 'unavailable');
  assert.match(result.message, /Reinstall/);
});

test('added libraries are checked before anything installs', () => {
  assert.equal(jobProblem(job({ libraries: [{ name: 'Servo', version: '1.3.0' }] })), null);
  for (const library of [
    { name: 'Servo', version: 'latest' },
    { name: '../evil', version: '1.0.0' },
    { name: 'Servo', version: '1.0.0 --git-url x' },
    { name: 'Servo' },
  ]) {
    assert.ok(jobProblem(job({ libraries: [library] })), JSON.stringify(library));
  }
  const many = Array.from({ length: 16 }, (_, i) => ({ name: `Lib${i}`, version: '1.0.0' }));
  assert.ok(jobProblem(job({ libraries: many })));
});
