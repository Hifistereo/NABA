/**
 * Dev-only static server that mirrors how GitHub Pages serves this project site:
 * everything is mounted under basePath, unknown paths under it get 404.html with
 * a real 404 status, and requests outside basePath 404 as well.
 *
 * Used by tools/audit.mjs so that local URLs match production exactly.
 * Never deployed.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join, normalize, extname } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(await readFile(resolve(root, 'site.config.json'), 'utf8'));
const siteDir = resolve(root, 'site');
const basePath = cfg.basePath || '/';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

async function readIfFile(p) {
  try {
    const s = await stat(p);
    if (!s.isFile()) return null;
    return await readFile(p);
  } catch {
    return null;
  }
}

export function createSiteServer() {
  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);

    const send = (status, body, type) => {
      res.writeHead(status, {
        'Content-Type': type,
        'Content-Length': Buffer.byteLength(body),
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    };

    const notFound = async () => {
      const body = (await readIfFile(join(siteDir, '404.html'))) ?? Buffer.from('404');
      send(404, body, TYPES['.html']);
    };

    if (!pathname.startsWith(basePath)) return notFound();

    let rel = pathname.slice(basePath.length);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';

    // Block traversal outside siteDir.
    const target = join(siteDir, normalize('/' + rel));
    if (!target.startsWith(siteDir)) return notFound();

    const body = await readIfFile(target);
    if (!body) return notFound();

    send(200, body, TYPES[extname(target)] || 'application/octet-stream');
  });
}

export function baseUrl(port) {
  return `http://127.0.0.1:${port}${basePath}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  createSiteServer().listen(port, () => console.log(`Serving site/ at ${baseUrl(port)}`));
}
