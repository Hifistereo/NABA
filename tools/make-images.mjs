/**
 * Generates the site's icons and the Open Graph share image.
 *
 * Dev-only: run with `npm run images`. Nothing here ships to production —
 * only the PNG/SVG files it writes into site/assets/ do.
 *
 * Chromium is resolved by Playwright through PLAYWRIGHT_BROWSERS_PATH when set;
 * otherwise run `npx playwright install chromium` once.
 */
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'site/assets');
mkdirSync(out, { recursive: true });

const INK = '#2b2724';
const BG = '#fbf8f4';
const ACCENT = '#7a4527';
const SOFT = '#574e46';
const RULE = '#ddd1c0';

/* The mark: a ring around a centre point — the "origin" the programme name
   refers to. Flat colours, legible down to 16px. */
const mark = (size, radius) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}">
  <rect width="64" height="64"${radius ? ` rx="${radius}"` : ''} fill="${ACCENT}"/>
  <circle cx="32" cy="32" r="17" fill="none" stroke="${BG}" stroke-width="3"/>
  <circle cx="32" cy="32" r="6" fill="${BG}"/>
</svg>`;

const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="10" fill="${ACCENT}"/>
  <circle cx="32" cy="32" r="17" fill="none" stroke="${BG}" stroke-width="3"/>
  <circle cx="32" cy="32" r="6" fill="${BG}"/>
</svg>
`;
writeFileSync(resolve(out, 'favicon.svg'), faviconSvg);

const page = (w, h, body) => `<!DOCTYPE html><html><head><meta charset="utf-8">
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  html,body{width:${w}px;height:${h}px;overflow:hidden}
  body{background:${BG};font-family:Georgia,"Times New Roman",serif;color:${INK}}
</style></head><body>${body}</body></html>`;

const ogBody = `
<div style="width:1200px;height:630px;padding:76px 88px;display:flex;flex-direction:column;justify-content:space-between;border-bottom:14px solid ${ACCENT}">
  <div style="display:flex;align-items:center;gap:22px">
    ${mark(56, 9)}
    <span style="font-size:30px;letter-spacing:.22em;color:${INK}">NABA</span>
  </div>
  <div>
    <div style="font-size:96px;line-height:1.04;letter-spacing:-.02em;max-width:900px">Vieta,<br>kur sākos es</div>
    <div style="width:96px;height:2px;background:${ACCENT};margin:38px 0 30px"></div>
    <div style="font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:27px;color:${SOFT};line-height:1.5">
      Grupu programma sievietēm par iekšējo bērnu
    </div>
  </div>
  <div style="font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:21px;color:${SOFT};display:flex;gap:26px;border-top:1px solid ${RULE};padding-top:26px">
    <span>6 tikšanās</span><span style="color:${RULE}">·</span>
    <span>2 stundas</span><span style="color:${RULE}">·</span>
    <span>reizi 2 nedēļās</span><span style="color:${RULE}">·</span>
    <span>klātienē un tiešsaistē</span>
  </div>
</div>`;

const browser = await chromium.launch();
const ctx = await browser.newContext({ deviceScaleFactor: 1 });

async function shoot(w, h, body, file) {
  const p = await ctx.newPage();
  await p.setViewportSize({ width: w, height: h });
  await p.setContent(page(w, h, body), { waitUntil: 'load' });
  await p.screenshot({ path: resolve(out, file), type: 'png' });
  await p.close();
  console.log(`  ${file}  ${w}x${h}`);
}

console.log('Rendering site icons and share image…');
await shoot(1200, 630, ogBody, 'og-image.png');
await shoot(32, 32, `<div style="width:32px;height:32px">${mark(32, 5)}</div>`, 'favicon-32.png');
await shoot(180, 180, `<div style="width:180px;height:180px">${mark(180, 0)}</div>`, 'apple-touch-icon.png');

await browser.close();
console.log('Done.');
