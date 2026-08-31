/**
 * Runs Lighthouse against the production build, served exactly as GitHub Pages
 * would serve it. Dev-only; never deployed.
 *
 * Some audits ("efficient cache lifetimes", "document request latency") reflect
 * the local dev server, which sends no caching headers — GitHub Pages does.
 * Judge those on the deployed site, not here.
 */
import lighthouse from 'lighthouse';
import { launch } from 'chrome-launcher';
import { chromium } from 'playwright';
import { createSiteServer, baseUrl } from './serve.mjs';

const server = createSiteServer();
await new Promise((r) => server.listen(0, r));
const url = baseUrl(server.address().port);

const chrome = await launch({
  chromePath: process.env.CHROME_PATH || chromium.executablePath(),
  chromeFlags: ['--headless=new', '--no-sandbox'],
});

const { lhr } = await lighthouse(url, {
  port: chrome.port,
  output: 'json',
  logLevel: 'error',
  onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
});

console.log(`\nLighthouse — ${url}`);
for (const c of Object.values(lhr.categories)) {
  console.log(`  ${c.title.padEnd(16)} ${Math.round(c.score * 100)}`);
}

const weak = Object.values(lhr.audits).filter(
  (a) => a.score !== null && a.score < 1 && ['binary', 'numeric'].includes(a.scoreDisplayMode)
);
if (weak.length) {
  console.log('\n  Not perfect:');
  for (const a of weak) console.log(`    ${String(Math.round(a.score * 100)).padStart(3)}  ${a.id}`);
}

await chrome.kill();
server.close();

const min = Math.min(...Object.values(lhr.categories).map((c) => c.score));
process.exit(min < 0.9 ? 1 : 0);
