// Packs the engine, the example lenses and the page into one offline file: dist/meniscus.html
import { execSync } from 'node:child_process';
import { readFileSync as read, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname, at = p => read(root + p, 'utf8');
execSync('cargo build --release --lib --target wasm32-unknown-unknown', { cwd: root, stdio: 'inherit' });
const order = ['cooke', 'double-gauss', 'landscape', 'asphere', 'relay', 'perfect'];
const designs = Object.fromEntries(readdirSync(root + 'designs').filter(f => f.endsWith('.lens')).map(f => f.slice(0, -5))
  .sort((a, b) => order.indexOf(a) - order.indexOf(b)).map(f => [at(`designs/${f}.lens`).match(/^name (.*)$/m)[1], at(`designs/${f}.lens`)]));
const data = { wasm: read(root + 'target/wasm32-unknown-unknown/release/meniscus.wasm').toString('base64'), worker: at('web/worker.js'), designs };
const html = at('web/index.html').replace('/*CSS*/', () => at('web/style.css')).replace('/*DATA*/', () => 'const DATA=' + JSON.stringify(data).replace(/</g, '\\u003c')).replace('/*APP*/', () => at('web/app.js'));
mkdirSync(root + 'dist', { recursive: true });
writeFileSync(root + 'dist/meniscus.html', html);
console.log(`dist/meniscus.html, ${(html.length / 1024).toFixed(0)} KB`);
