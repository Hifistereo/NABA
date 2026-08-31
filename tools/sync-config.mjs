/**
 * Propagates site.config.json into site/.
 *
 * Its job is the domain: canonical, og:url, og:image, JSON-LD @id/url,
 * sitemap.xml, llms.txt, the 404 page's root-absolute asset paths, and whether
 * robots.txt and CNAME exist at all. Run it after changing siteUrl/basePath —
 * e.g. when moving from the github.io project URL to a custom domain — then
 * run `npm run audit`.
 *
 * The previous values are read back out of the site itself (the canonical tag
 * and the 404 page's asset paths) rather than guessed, so the rewrite is exact
 * and safe to run repeatedly.
 *
 * Dev-only; never deployed.
 */
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = resolve(root, 'site');
const cfg = JSON.parse(readFileSync(resolve(root, 'site.config.json'), 'utf8'));

const withSlash = (s) => (s.endsWith('/') ? s : s + '/');
const siteUrl = withSlash(cfg.siteUrl);
const basePath = withSlash(cfg.basePath);

const read = (f) => readFileSync(join(siteDir, f), 'utf8');

// What the site currently says about itself.
const oldSiteUrl = withSlash(read('index.html').match(/rel="canonical" href="([^"]+)"/)?.[1] ?? siteUrl);
const oldBasePath = read('404.html').match(/(?:href|src)="(\/(?:[^"/]+\/)*?)assets\//)?.[1] ?? basePath;

let changed = 0;
function edit(file, fn) {
  const p = join(siteDir, file);
  if (!existsSync(p)) return;
  const before = readFileSync(p, 'utf8');
  const after = fn(before);
  if (after !== before) {
    writeFileSync(p, after);
    changed++;
    console.log(`  updated ${file}`);
  }
}

// Absolute self-references. Anchored on the exact previous base, so outbound
// links (wa.me, Instagram) and vocabulary URLs (schema.org, sitemaps.org) are
// never touched.
const splitAll = (s, find, put) => s.split(find).join(put);
for (const f of ['index.html', '404.html', 'sitemap.xml', 'llms.txt']) {
  edit(f, (s) => splitAll(s, oldSiteUrl, siteUrl));
}

// 404.html uses root-absolute paths: it is served for arbitrary deep URLs where
// relative paths would resolve against the wrong directory.
if (oldBasePath !== basePath) {
  edit('404.html', (s) =>
    splitAll(s, `href="${oldBasePath}`, `href="${basePath}`).split(`src="${oldBasePath}`).join(`src="${basePath}`)
  );
}

// robots.txt is only read at a HOST ROOT. That depends on basePath, not on
// whether a custom domain exists: a custom domain on a project site
// (example.com/Naba/) would still put the file at a path no crawler fetches.
const robots = join(siteDir, 'robots.txt');
const cname = join(siteDir, 'CNAME');
const atHostRoot = basePath === '/';

if (atHostRoot) {
  writeFileSync(robots, `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}sitemap.xml\n`);
  console.log('  wrote robots.txt (site is at a host root)');
} else if (existsSync(robots)) {
  rmSync(robots);
  console.log('  removed robots.txt (subdirectory site — crawlers never read it there)');
} else {
  console.log(`  robots.txt not written: site is at ${basePath}, not a host root (see README)`);
}

// CNAME is independent of that: it is what makes a custom domain resolve at all.
if (cfg.customDomain) {
  writeFileSync(cname, `${cfg.customDomain}\n`);
  console.log(`  wrote CNAME for ${cfg.customDomain}`);
} else if (existsSync(cname)) {
  rmSync(cname);
  console.log('  removed CNAME (no customDomain set)');
}

console.log(
  `Sync: ${oldSiteUrl} → ${siteUrl} (base ${oldBasePath} → ${basePath}); ${changed} file(s) changed. Now run: npm run audit`
);
