#!/usr/bin/env node
// Tiny zero-dependency static server: node serve.js [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.asm': 'text/plain; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
export function createServer() {
  return http.createServer((req, res) => {
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
    catch { res.writeHead(400); res.end('bad request'); return; }
    if (p === '/') { res.writeHead(302, { location: '/web/index.html' + new URL(req.url, 'http://x').hash }); res.end(); return; }
    const file = path.normalize(path.join(root, p));
    const ok = ['web', 'src', 'programs'].some((d) => file.startsWith(path.join(root, d) + path.sep));
    if (!ok || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2]) || 8080;
  createServer().listen(port, () => console.log(`Sixfive web UI: http://localhost:${port}/`));
}
