// Renders public/share.png: the 1200×630 picture shown when someone shares an Ardiground link
// (WhatsApp, Slack, LinkedIn, X…). Run after changing the words or the colours:
//   node scripts/make-share-image.mjs
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// Embedded, because a page made with setContent can't read files from disk.
const font = (file) => 'data:font/woff2;base64,' + readFileSync(path.join(root, 'node_modules', file)).toString('base64');

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Kalam; font-weight: 700; src: url('${font('@fontsource/kalam/files/kalam-latin-700-normal.woff2')}'); }
@font-face { font-family: Inter; font-weight: 100 900; src: url('${font('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')}'); }
* { box-sizing: border-box; margin: 0; }
body { width: 1200px; height: 630px; background: #003049; color: #eae2b7; font-family: Inter; display: grid; grid-template-columns: 1fr 400px; gap: 48px; align-items: center; padding: 56px 72px; }
.brand { display: flex; align-items: center; gap: 14px; font: 700 40px/1 Kalam; }
h1 { margin-top: 44px; font: 700 66px/1.08 Kalam; }
.u { padding-bottom: 6px; background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 9' preserveAspectRatio='none'%3E%3Cpath d='M2 6C40 2 72 7 104 4s64-3 94 1' fill='none' stroke='%23f77f00' stroke-width='3' stroke-linecap='round'/%3E%3C/svg%3E") left bottom / 100% 12px no-repeat; }
p { margin-top: 26px; font-size: 25px; line-height: 1.45; color: rgb(234 226 183 / 82%); }
.card { align-self: center; display: grid; gap: 20px; padding: 32px; border-radius: 22px 8px 26px 9px / 9px 24px 8px 22px; background: #eae2b7; color: #00263b; box-shadow: 6px 7px 0 #00263b, 6px 7px 0 2px #f77f00; }
.step { display: flex; align-items: center; gap: 16px; font: 700 30px/1 Kalam; }
.n { display: grid; place-items: center; width: 46px; height: 46px; border: 2.5px solid #00263b; border-radius: 30px 8px 28px 9px / 9px 28px 8px 30px; font-size: 24px; }
</style></head><body>
<div>
  <div class="brand">
    <svg width="46" height="46" viewBox="0 0 32 32" fill="none">
      <path d="M8.2 8.4 23.6 8l.3 15.7-15.8.2-.1-15.5Z" stroke="#eae2b7" stroke-width="2" stroke-linejoin="round" />
      <path d="M12 8V3.4M16.2 8V3M20.4 8V3.5M12 24v4.7M16.2 24v5M20.4 24v4.6M8 12H3.3M8 16.2H3M8 20.3H3.5M24 12h4.8M24 16.2h5M24 20.3h4.6" stroke="#eae2b7" stroke-width="2" stroke-linecap="round" />
      <path d="M16 11.2c3-.1 5 2 4.9 4.8s-2.1 4.9-5 4.8-4.8-2-4.8-4.8 2-4.7 4.9-4.8Z" fill="#f77f00" />
    </svg>
    Ardiground
  </div>
  <h1>From an idea to a working <span class="u">prototype</span></h1>
  <p>Parts, circuit, code, simulation and a 3D-printable case for your Arduino and ESP32 projects, in one workspace.</p>
</div>
<div class="card">
  <div class="step"><span class="n" style="background:#fcbf49">1</span>Describe it</div>
  <div class="step"><span class="n" style="background:#f77f00">2</span>Check it</div>
  <div class="step"><span class="n" style="background:#eae2b7">3</span>Run it</div>
  <div class="step"><span class="n" style="background:#e78f7c">4</span>Build it</div>
</div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path.join(root, 'public', 'share.png') });
await browser.close();
console.log('public/share.png');
