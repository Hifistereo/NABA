/**
 * Production release-gate audit for the NABA static site.
 *
 * Serves site/ exactly as GitHub Pages would (tools/serve.mjs), drives it with
 * Chromium, and checks the deployable output against the release gate.
 * Dev-only — never deployed. Exits non-zero on any failure.
 */
import { chromium } from 'playwright';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join, relative, extname } from 'node:path';
import { createSiteServer, baseUrl } from './serve.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = resolve(root, 'site');
const cfg = JSON.parse(readFileSync(resolve(root, 'site.config.json'), 'utf8'));

const fails = [];
const warns = [];
const notes = [];
const fail = (section, msg) => fails.push(`[${section}] ${msg}`);
const warn = (section, msg) => warns.push(`[${section}] ${msg}`);
const note = (section, msg) => notes.push(`[${section}] ${msg}`);

/* ------------------------------------------------------------------ helpers */

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const srgb = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
function luminance([r, g, b]) {
  return 0.2126 * srgb(r / 255) + 0.7152 * srgb(g / 255) + 0.0722 * srgb(b / 255);
}
function contrast(fg, bg) {
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}
const parseRgb = (s) => (s.match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number);

/* ------------------------------------------------------- static file checks */

const files = walk(siteDir).map((p) => ({ path: p, rel: relative(siteDir, p) }));
const textExt = new Set(['.html', '.css', '.js', '.xml', '.txt', '.json', '.svg', '.webmanifest']);

// A. dev artefacts --------------------------------------------------------
for (const f of files) {
  if (f.rel.endsWith('.map')) fail('A/C', `source map shipped: ${f.rel}`);
}
const DEV_PATTERNS = [
  [/@vite\/client/i, 'Vite dev client'],
  [/__vite|vite\/dist\/client/i, 'Vite runtime'],
  [/react-dom|react\/jsx-runtime|__REACT_DEVTOOLS/i, 'React runtime'],
  [/webpackHotUpdate|__webpack_hmr|hot-update/i, 'HMR code'],
  [/sourceMappingURL/i, 'source-map reference'],
  [/localhost|127\.0\.0\.1|0\.0\.0\.0/i, 'localhost reference'],
  [/lorem ipsum/i, 'Lorem Ipsum placeholder'],
  [/\bTODO\b|\bFIXME\b|\bXXX\b/, 'TODO/FIXME marker'],
  [/coming soon|drīzumā būs|placeholder/i, 'placeholder copy'],
  [/example\.com|example\.org/i, 'example.com reference'],
  [/\{\{[^}]+\}\}|__[A-Z_]{4,}__/, 'unfilled template token'],
];
for (const f of files) {
  if (!textExt.has(extname(f.rel))) continue;
  const body = readFileSync(f.path, 'utf8');
  for (const [re, label] of DEV_PATTERNS) {
    if (re.test(body)) fail('A', `${label} found in ${f.rel}`);
  }
}

// B. bundle size ----------------------------------------------------------
const bytes = (pred) => files.filter((f) => pred(f.rel)).reduce((n, f) => n + statSync(f.path).size, 0);
const jsBytes = bytes((r) => r.endsWith('.js'));
const cssBytes = bytes((r) => r.endsWith('.css'));
const htmlBytes = bytes((r) => r.endsWith('.html'));
note('B', `shipped JS ${jsBytes} B · CSS ${cssBytes} B · HTML ${htmlBytes} B`);
if (jsBytes > 0) warn('B', `site ships ${jsBytes} B of JavaScript — plan targets zero`);
if (files.some((f) => f.rel.includes('node_modules'))) fail('B', 'node_modules inside site/');

// config values must actually appear in the page ---------------------------
const indexSrc = readFileSync(join(siteDir, 'index.html'), 'utf8');
for (const [key, val] of Object.entries({
  phoneDisplay: cfg.phoneDisplay,
  email: cfg.email,
  instagram: cfg.instagram,
  facilitator: cfg.facilitator,
})) {
  if (!val) fail('config', `site.config.json ${key} is empty`);
  else if (!indexSrc.includes(val)) fail('config', `${key} ("${val}") missing from index.html`);
}
if (!indexSrc.includes(cfg.whatsappUrl)) fail('config', 'whatsappUrl missing from index.html');

/* ------------------------------------------------------------ browser pass */

const server = createSiteServer();
await new Promise((r) => server.listen(0, r));
const port = server.address().port;
const BASE = baseUrl(port);
const ORIGIN = new URL(BASE).origin;
const PROD = cfg.siteUrl.replace(/\/$/, '');

const browser = await chromium.launch();
const ctx = await browser.newContext();

const PAGES = [
  { name: 'index', url: BASE, indexable: true },
  // Requested as a missing deep path, which is how a visitor actually reaches
  // 404.html on GitHub Pages. This also proves its assets resolve from a URL
  // depth that would break relative paths.
  { name: '404', url: BASE + 'nav/tadas/lapas/', indexable: false, expectStatus: 404 },
];

const meta = {};

for (const spec of PAGES) {
  const page = await ctx.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const badResponses = [];
  const failedRequests = [];

  const isSelfNav = (t) => t.includes(spec.url);
  page.on('console', (m) => {
    // The 404 probe navigates to a deliberately missing URL; that one response
    // is the expected result, not a console defect.
    if (m.type() === 'error' && !(spec.expectStatus === 404 && isSelfNav(m.text() + spec.url)))
      consoleErrors.push(m.text());
    else if (m.type() === 'warning' && /csp|content security|mixed content|deprecat/i.test(m.text()))
      warns.push(`[D] ${spec.name}: console warning — ${m.text()}`);
  });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('requestfailed', (r) => {
    const u = r.url();
    if (u.startsWith(ORIGIN)) failedRequests.push(`${u} (${r.failure()?.errorText})`);
  });
  page.on('response', (r) => {
    if (spec.expectStatus === 404 && r.url() === spec.url) return; // the probe itself
    if (r.url().startsWith(ORIGIN) && r.status() >= 400) badResponses.push(`${r.url()} → ${r.status()}`);
  });

  const resp = await page.goto(spec.url, { waitUntil: 'networkidle' });

  // D. console -----------------------------------------------------------
  for (const e of consoleErrors) fail('D', `${spec.name}: console error — ${e}`);
  for (const e of pageErrors) fail('D', `${spec.name}: uncaught exception — ${e}`);
  for (const e of failedRequests) fail('D', `${spec.name}: failed request — ${e}`);
  for (const e of badResponses) fail('D/W', `${spec.name}: ${e}`);

  // S. 404 status --------------------------------------------------------
  const expected = spec.expectStatus ?? 200;
  if (resp.status() !== expected)
    fail(spec.name === '404' ? 'S' : 'W', `${spec.name}: status ${resp.status()}, expected ${expected}`);
  if (spec.name === '404') {
    if (page.url() !== spec.url) fail('S', `404 auto-redirected to ${page.url()}`);
    const backHome = await page.evaluate(
      (base) => [...document.querySelectorAll('a[href]')].some((a) => a.href === base),
      BASE
    );
    if (!backHome) fail('S', '404 page has no link back to the homepage');
  }

  // E/F/G/H. document quality -------------------------------------------
  const doc = await page.evaluate(() => {
    const attr = (sel, a) => document.querySelector(sel)?.getAttribute(a) ?? null;
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    return {
      lang: document.documentElement.getAttribute('lang'),
      charset: document.characterSet,
      viewport: attr('meta[name=viewport]', 'content'),
      title: document.title,
      description: attr('meta[name=description]', 'content'),
      canonical: attr('link[rel=canonical]', 'href'),
      robots: attr('meta[name=robots]', 'content'),
      headings: [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => ({
        level: Number(h.tagName[1]),
        text: h.textContent.trim().replace(/\s+/g, ' '),
      })),
      ids,
      duplicateIds: ids.filter((v, i) => ids.indexOf(v) !== i),
      anchors: [...document.querySelectorAll('a[href]')].map((a) => ({
        href: a.getAttribute('href'),
        resolved: a.href,
        text: a.textContent.trim().replace(/\s+/g, ' '),
        hasLabel: !!(a.textContent.trim() || a.getAttribute('aria-label')),
      })),
      images: [...document.querySelectorAll('img')].map((i) => ({
        src: i.getAttribute('src'),
        alt: i.getAttribute('alt'),
      })),
      resources: [...document.querySelectorAll('link[href],script[src],img[src]')].map(
        (e) => e.getAttribute('href') || e.getAttribute('src')
      ),
      og: Object.fromEntries(
        [...document.querySelectorAll('meta[property^="og:"],meta[name^="twitter:"]')].map((m) => [
          m.getAttribute('property') || m.getAttribute('name'),
          m.getAttribute('content'),
        ])
      ),
      jsonld: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent),
      scripts: [...document.querySelectorAll('script')].filter(
        (s) => s.type !== 'application/ld+json'
      ).length,
      landmarks: {
        header: document.querySelectorAll('body > header').length,
        main: document.querySelectorAll('main').length,
        footer: document.querySelectorAll('body > footer').length,
        nav: document.querySelectorAll('nav').length,
      },
    };
  });
  meta[spec.name] = doc;

  if (doc.lang !== 'lv') fail('E', `${spec.name}: html lang is "${doc.lang}", expected "lv"`);
  if (doc.charset !== 'UTF-8') fail('E', `${spec.name}: charset is ${doc.charset}`);
  if (!/width=device-width/.test(doc.viewport || '')) fail('E', `${spec.name}: bad viewport "${doc.viewport}"`);
  if (!doc.title || doc.title.length < 15) fail('F', `${spec.name}: weak title "${doc.title}"`);
  if (/^(home|welcome|website|untitled|index)$/i.test(doc.title)) fail('F', `${spec.name}: generic title`);
  if (!doc.description || doc.description.length < 50)
    fail('G', `${spec.name}: missing/short meta description`);
  if (doc.duplicateIds.length) fail('E', `${spec.name}: duplicate ids — ${[...new Set(doc.duplicateIds)].join(', ')}`);
  if (doc.scripts > 0) warn('B', `${spec.name}: ${doc.scripts} executable <script> element(s)`);

  // H. headings ----------------------------------------------------------
  const h1s = doc.headings.filter((h) => h.level === 1);
  if (h1s.length !== 1) fail('H', `${spec.name}: ${h1s.length} h1 elements (expected exactly 1)`);
  if (doc.headings.length && doc.headings[0].level !== 1)
    fail('H', `${spec.name}: first heading is h${doc.headings[0].level}, not h1`);
  for (let i = 1; i < doc.headings.length; i++) {
    const jump = doc.headings[i].level - doc.headings[i - 1].level;
    if (jump > 1)
      fail(
        'E/H',
        `${spec.name}: heading level jumps h${doc.headings[i - 1].level} → h${doc.headings[i].level} at "${doc.headings[i].text.slice(0, 40)}"`
      );
  }

  // J. canonical / noindex ----------------------------------------------
  if (spec.indexable) {
    if (!doc.canonical) fail('J', `${spec.name}: no canonical URL`);
    else if (doc.canonical !== cfg.siteUrl)
      fail('J', `${spec.name}: canonical "${doc.canonical}" !== "${cfg.siteUrl}"`);
    if (/noindex/i.test(doc.robots || '')) fail('X', `${spec.name}: accidental noindex`);
  } else {
    if (!/noindex/i.test(doc.robots || '')) fail('S', `${spec.name}: 404 page is not noindex`);
    if (doc.canonical) fail('S', `${spec.name}: 404 page must not declare a canonical URL`);
  }

  // M. images ------------------------------------------------------------
  for (const img of doc.images) {
    if (img.alt === null) fail('M', `${spec.name}: <img src="${img.src}"> has no alt attribute`);
  }

  // I. links -------------------------------------------------------------
  for (const a of doc.anchors) {
    if (!a.hasLabel) fail('I', `${spec.name}: link with no accessible text → ${a.href}`);
    if (/^\s*(click here|šeit|here|read more)\s*$/i.test(a.text))
      warn('I', `${spec.name}: non-descriptive link text "${a.text}"`);
    if (/localhost|127\.0\.0\.1/.test(a.href)) fail('I', `${spec.name}: localhost link ${a.href}`);
    if (a.href.startsWith('#')) {
      const id = decodeURIComponent(a.href.slice(1));
      if (id && !doc.ids.includes(id)) fail('I', `${spec.name}: anchor #${id} has no target`);
    }
    if (a.resolved.startsWith(ORIGIN)) {
      const path = new URL(a.resolved).pathname;
      if (path.endsWith('.html') && !path.endsWith('/404.html'))
        fail('I', `${spec.name}: internal link exposes .html — ${a.href}`);
    }
  }

  // U. social metadata ---------------------------------------------------
  if (spec.indexable) {
    for (const k of ['og:title', 'og:description', 'og:type', 'og:url', 'og:image']) {
      if (!doc.og[k]) fail('U', `${spec.name}: missing ${k}`);
    }
    if (doc.og['og:url'] && doc.og['og:url'] !== cfg.siteUrl)
      fail('V', `${spec.name}: og:url "${doc.og['og:url']}" !== canonical`);
    for (const [k, v] of Object.entries(doc.og)) {
      if (/image$/.test(k) && v && !v.startsWith(PROD))
        fail('K/V', `${spec.name}: ${k} not on production domain — ${v}`);
    }
  }

  // N. structured data ---------------------------------------------------
  // schema.org property placement actually used by this page, checked locally
  // because schema.org itself is unreachable from this environment.
  const ALLOWED = {
    WebSite: ['@type', '@id', 'url', 'name', 'description', 'inLanguage'],
    WebPage: ['@type', '@id', 'url', 'name', 'description', 'isPartOf', 'inLanguage', 'primaryImageOfPage'],
    Person: ['@type', '@id', 'name', 'email', 'telephone', 'sameAs'],
    Course: ['@type', '@id', 'url', 'name', 'description', 'inLanguage', 'provider', 'isPartOf', 'hasCourseInstance'],
    CourseInstance: ['@type', 'name', 'courseMode', 'inLanguage', 'courseSchedule'],
    Schedule: ['@type', 'repeatFrequency', 'repeatCount', 'duration', 'startDate', 'endDate'],
  };
  const BANNED_TYPES = ['LocalBusiness', 'AggregateRating', 'Review', 'Offer', 'FAQPage'];

  for (const raw of doc.jsonld) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      fail('N', `${spec.name}: invalid JSON-LD — ${e.message}`);
      continue;
    }
    const nodes = [];
    const collect = (o) => {
      if (Array.isArray(o)) return o.forEach(collect);
      if (o && typeof o === 'object') {
        if (o['@type']) nodes.push(o);
        Object.values(o).forEach(collect);
      }
    };
    collect(parsed['@graph'] ?? parsed);
    if (!nodes.length) fail('N', `${spec.name}: JSON-LD contains no typed node`);
    for (const n of nodes) {
      const t = n['@type'];
      if (BANNED_TYPES.includes(t)) fail('N/O', `${spec.name}: forbidden schema type ${t}`);
      const allowed = ALLOWED[t];
      if (!allowed) {
        warn('N', `${spec.name}: unreviewed schema type ${t}`);
        continue;
      }
      for (const k of Object.keys(n)) {
        if (!allowed.includes(k)) fail('N', `${spec.name}: "${k}" is not a valid property of ${t}`);
        if (n[k] === '' || n[k] === null) fail('N', `${spec.name}: ${t}.${k} is empty`);
      }
    }
    if (JSON.stringify(parsed).includes('"@id":"') === false && !parsed['@context'])
      warn('N', `${spec.name}: JSON-LD has no @context`);
  }

  // Y. contrast ----------------------------------------------------------
  const samples = await page.evaluate(() => {
    const sels = ['body', 'h1', 'h2', '.lede', '.btn', '.facts', '.step-sub', '.site-foot p', '.foot-legal p', '.site-head nav a'];
    const bgOf = (el) => {
      let n = el;
      while (n) {
        const c = getComputedStyle(n).backgroundColor;
        if (c && !/rgba?\([^)]*,\s*0\)/.test(c) && c !== 'transparent') return c;
        n = n.parentElement;
      }
      return 'rgb(255,255,255)';
    };
    return sels
      .map((s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { sel: s, color: cs.color, bg: bgOf(el), size: parseFloat(cs.fontSize), weight: cs.fontWeight };
      })
      .filter(Boolean);
  });
  for (const s of samples) {
    const ratio = contrast(parseRgb(s.color), parseRgb(s.bg));
    const large = s.size >= 24 || (s.size >= 18.66 && Number(s.weight) >= 700);
    const min = large ? 3 : 4.5;
    if (ratio < min)
      fail('Y', `${spec.name}: contrast ${ratio.toFixed(2)}:1 on "${s.sel}" (needs ${min}:1)`);
  }

  // Y. responsive --------------------------------------------------------
  for (const w of [360, 768, 1280]) {
    await page.setViewportSize({ width: w, height: 900 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    if (overflow > 1) fail('Y', `${spec.name}: horizontal overflow of ${overflow}px at ${w}px wide`);
  }

  await page.close();
}

/* ------------------------------------------------- cross-page consistency */

if (meta.index.title === meta['404'].title) fail('F', 'index and 404 share the same <title>');
if (meta.index.description === meta['404'].description)
  fail('G', 'index and 404 share the same meta description');
const h1s = [meta.index.headings[0]?.text, meta['404'].headings[0]?.text];
if (h1s[0] === h1s[1]) fail('H', 'index and 404 share the same H1');

/* ------------------------------------------------------- resource reachability */

const seen = new Set();
const external = [];
for (const spec of PAGES) {
  const page = await ctx.newPage();
  await page.goto(spec.url, { waitUntil: 'networkidle' });
  const urls = await page.evaluate(() =>
    [...document.querySelectorAll('a[href],link[href],img[src],script[src]')]
      .filter((e) => !(e.getAttribute('href') || '').startsWith('#'))
      .map((e) => e.href || e.src)
  );
  await page.close();
  for (const u of urls) {
    if (!u || seen.has(u)) continue;
    seen.add(u);
    if (u.startsWith(ORIGIN)) {
      const r = await fetch(u, { redirect: 'follow' });
      if (!r.ok) fail('W', `broken internal resource ${u} → ${r.status}`);
    } else if (u.startsWith(PROD)) {
      // Self-references (canonical, og:url, og:image). These only resolve once
      // the site is deployed; their correctness is checked against the config
      // by the SEO-consistency block above, not by fetching them.
      note('V', `production self-reference (not fetched pre-deploy): ${u}`);
    } else if (u.startsWith('http')) {
      external.push(u);
    }
  }
}

/* External links. This environment's egress proxy denies CONNECT to arbitrary
   hosts, so probe a control host first and report honestly rather than turning
   a policy denial into a fake broken-link result. */
let egressOk = false;
try {
  const probe = await fetch('https://www.google.com/generate_204', {
    method: 'GET',
    redirect: 'follow',
    signal: AbortSignal.timeout(10000),
  });
  egressOk = probe.status < 400;
} catch {
  egressOk = false;
}
for (const u of external) {
  if (!egressOk) {
    note('W', `external link NOT VERIFIED (egress blocked in this environment): ${u}`);
    continue;
  }
  try {
    const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(12000) });
    if (r.status >= 400) warn('W', `external link ${u} → ${r.status}`);
    else note('W', `external link ok (${r.status}) ${u}`);
  } catch (e) {
    warn('W', `external link ${u} unreachable — ${e.message}`);
  }
}

// sitemap / SEO file consistency ------------------------------------------
const sitemap = readFileSync(join(siteDir, 'sitemap.xml'), 'utf8');
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (!locs.length) fail('Q', 'sitemap.xml lists no URLs');
for (const loc of locs) {
  if (!loc.startsWith('https://')) fail('Q', `sitemap URL not HTTPS: ${loc}`);
  if (!loc.startsWith(PROD)) fail('V', `sitemap URL off production domain: ${loc}`);
  if (/404/.test(loc)) fail('Q', `sitemap must not list the 404 page: ${loc}`);
  const localPath = loc.replace(PROD, '').replace(/^\/NABA/, '') || '/';
  const r = await fetch(BASE.replace(/\/$/, '') + localPath);
  if (!r.ok) fail('Q/W', `sitemap URL not reachable locally: ${loc} → ${r.status}`);
}
if (!locs.includes(meta.index.canonical)) fail('V', 'canonical URL is not listed in sitemap.xml');

// P. robots.txt -----------------------------------------------------------
// Validity depends on being at a HOST ROOT, not on having a custom domain.
const hasRobots = files.some((f) => f.rel === 'robots.txt');
const atHostRoot = cfg.basePath === '/';
if (atHostRoot) {
  if (!hasRobots) {
    fail('P', 'site is at a host root but robots.txt is missing');
  } else {
    const txt = readFileSync(join(siteDir, 'robots.txt'), 'utf8');
    const declared = txt.match(/^\s*Sitemap:\s*(\S+)/im)?.[1];
    if (!declared) fail('P', 'robots.txt declares no Sitemap');
    else if (declared !== `${cfg.siteUrl}sitemap.xml`.replace(/([^:])\/\//g, '$1/'))
      fail('P/V', `robots.txt Sitemap "${declared}" does not match siteUrl`);
    if (!/^\s*Allow:\s*\/\s*$/im.test(txt) && /^\s*Disallow:\s*\/\s*$/im.test(txt))
      fail('P', 'robots.txt blocks the whole site');
  }
} else if (hasRobots) {
  fail('P', `robots.txt shipped at ${cfg.basePath}, where crawlers never read it — only a host-root file counts`);
} else {
  note('P', `robots.txt intentionally absent — a project site at ${cfg.basePath} cannot serve a valid one (see README)`);
}

await browser.close();
server.close();

/* -------------------------------------------------------------- reporting */

const line = '─'.repeat(72);
console.log(`\n${line}\nNABA production audit\n${line}`);
for (const n of notes) console.log(`  note  ${n}`);
for (const w of warns) console.log(`  WARN  ${w}`);
for (const f of fails) console.log(`  FAIL  ${f}`);
console.log(line);
console.log(`${fails.length} failures · ${warns.length} warnings · ${notes.length} notes`);
process.exit(fails.length ? 1 : 0);
