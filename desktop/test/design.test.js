const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { SOURCE, COPY, expected } = require('../scripts/sync-design');

test('the desktop windows use the same design tokens as the web app', (t) => {
  if (!fs.existsSync(SOURCE)) {
    t.skip('the web app is not next to the desktop app');
    return;
  }
  assert.strictEqual(
    fs.readFileSync(COPY, 'utf8'),
    expected(),
    'src/tokens.css is out of date: run `npm run sync-design` in desktop/',
  );
});

test('the desktop pages load the tokens and the theme switch', () => {
  const css = fs.readFileSync(require.resolve('../src/pages.css'), 'utf8');
  assert.match(css, /@import url\('tokens\.css'\)/);
  for (const page of ['setup.html', 'offline.html', 'about.html']) {
    const html = fs.readFileSync(require.resolve(`../src/${page}`), 'utf8');
    assert.match(html, /<script src="theme\.js"><\/script>/, page);
  }
});
