// Minimal static file server for the web visualizer. It serves only web/ and src/ (the
// browser imports the same engine modules as the CLI). Path traversal is rejected.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = normalize(join(fileURLToPath(import.meta.url), '..', '..'));
const ALLOWED = ['web', 'src', 'examples'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

export function resolvePath(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split('?')[0]); } catch { return null; }
  if (p === '/' || p === '') p = '/web/index.html';
  if (p.endsWith('/')) p += 'index.html';
  if (p.includes('\0')) return null;
  const full = normalize(join(ROOT, p));
  if (!full.startsWith(ROOT + sep)) return null;
  const top = full.slice(ROOT.length + 1).split(sep)[0];
  if (!ALLOWED.includes(top)) return null;
  return full;
}

export function serve(port = 8080) {
  const server = createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
    if (req.url === '/' || req.url.startsWith('/?')) { res.writeHead(302, { Location: '/web/' }); return res.end(); }
    const file = resolvePath(req.url);
    if (!file) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('forbidden'); }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
