'use strict';
// Renders the app and .ardg document icons from their SVG sources, then packs Windows .ico files.
// Run from desktop/: node scripts/make-icons.js  (uses the frontend's Playwright to rasterise)

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.resolve(root, '../frontend/angular-app/node_modules/@playwright/test'));
const SIZES = [16, 24, 32, 48, 64, 128, 256];

/** A .ico file holding PNG images, which Windows Vista and later read directly. */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, at);
    header.writeUInt8(size >= 256 ? 0 : size, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.png)]);
}

async function render(page, svg, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  return page.screenshot({ omitBackground: true });
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const app = fs.readFileSync(path.resolve(root, '../frontend/angular-app/public/favicon.svg'), 'utf8');
  const doc = fs.readFileSync(path.join(root, 'assets/ardg.svg'), 'utf8');
  fs.writeFileSync(path.join(root, 'assets/icon.png'), await render(page, app, 512));
  // ardg-file.ico, not ardg.ico: a new name makes Windows load the new design instead of a
  // cached copy of the old one, on machines that had an earlier version installed.
  for (const [name, svg] of [['icon.ico', app], ['ardg-file.ico', doc]]) {
    const images = [];
    for (const size of SIZES) images.push({ size, png: await render(page, svg, size) });
    fs.writeFileSync(path.join(root, 'assets', name), ico(images));
    console.log(name, images.length, 'sizes');
  }
  fs.writeFileSync(path.join(root, 'assets/ardg-256.png'), await render(page, doc, 256));
  await browser.close();
})();
