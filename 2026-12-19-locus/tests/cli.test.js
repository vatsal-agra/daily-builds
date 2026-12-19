import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../serve.js';

const CLI = fileURLToPath(new URL('../cli.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
const dir = mkdtempSync(join(tmpdir(), 'locus-cli-'));

test('cli: examples, solve -o, analyze (text + json)', () => {
  const ex = run('examples');
  assert.equal(ex.status, 0);
  for (const n of ['bracket', 'fourbar', 'belt', 'slot', 'triangle']) assert.match(ex.stdout, new RegExp(`example:${n}`));
  const out = join(dir, 'tri.json');
  const s = run('solve', 'example:triangle', '-o', out);
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout, /under-constrained · 3 DOF/);
  assert.ok(existsSync(out));
  const a = run('analyze', out, '--json');
  const j = JSON.parse(a.stdout);
  assert.equal(j.dof, 3);
  assert.equal(j.structure.structuralDof, 3);
  const t = run('analyze', 'example:slot');
  assert.match(t.stdout, /fully constrained · 0 DOF/);
  assert.match(t.stdout, /solve order/);
});

test('cli: set changes a variable and a dimension, and reports conflicts with exit 2', () => {
  const out = join(dir, 'b.json');
  const r = run('set', 'example:bracket', 'w=100', 'k22=6', '-o', out);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(j.variables.w, '100');
  assert.equal(j.constraints.find((c) => c.id === 'k14').value, 100);
  const bad = run('set', 'example:bracket', 'k15=-5');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /must not be negative/);
  const cyc = run('set', 'example:bracket', 'w=pitch*2');
  assert.equal(cyc.status, 2);
  assert.match(cyc.stdout, /circular reference/);
});

test('cli: trace writes svg/csv and reports dead ranges', () => {
  const svg = join(dir, 'fb.svg'), csv = join(dir, 'fb.csv');
  const r = run('trace', 'example:fourbar', '--svg', svg, '--csv', csv);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /reachable: 100.0% .* closed curve/);
  assert.match(readFileSync(svg, 'utf8'), /<polyline stroke="#d6336c"/);
  assert.equal(readFileSync(csv, 'utf8').trim().split('\n').length, 182);
  const src = join(dir, 'fb35.json');
  assert.equal(run('set', 'example:fourbar', 'k14=35', '-o', src).status, 0);
  const d = run('trace', src, '--driver', 'drive', '--point', 'p5', '--from', '0', '--to', '360', '--steps', '90');
  assert.equal(d.status, 0, d.stderr);
  assert.match(d.stdout, /dead range: drive ∈ \[0, /);
});

test('cli: export and error handling', () => {
  const dxf = join(dir, 's.dxf');
  assert.equal(run('export', 'example:slot', '--dxf', dxf).status, 0);
  assert.match(readFileSync(dxf, 'utf8'), /\nARC\n/);
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, '{ nope');
  const r = run('solve', bad);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not valid JSON/);
  assert.equal(run('solve', join(dir, 'missing.json')).status, 1);
  assert.equal(run('frobnicate').status, 1);
  assert.match(run('trace', 'example:bracket').stderr, /needs --driver/);
  assert.match(run('solve', 'example:nope').stderr, /unknown example/);
  assert.equal(run('export', 'example:slot').status, 1);
});

test('server: serves the app, blocks traversal', async () => {
  const srv = await startServer(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const r = await fetch(`${base}/`, { redirect: 'manual' });
    assert.equal(r.status, 302);
    const html = await fetch(`${base}/web/`);
    assert.equal(html.status, 200);
    assert.match(await html.text(), /<title>Locus/);
    const js = await fetch(`${base}/src/solver.js`);
    assert.match(js.headers.get('content-type'), /javascript/);
    for (const p of ['/..%2f..%2fetc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/web/../../etc/passwd']) {
      const x = await fetch(base + p);
      assert.ok([403, 404].includes(x.status), `${p} -> ${x.status}`);
    }
    assert.equal((await fetch(`${base}/nope.js`)).status, 404);
  } finally { srv.close(); }
});
