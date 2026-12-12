import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLI = new URL('../cli.js', import.meta.url).pathname;
const run = (...args) => execFileSync('node', [CLI, ...args], { encoding: 'utf8' });
const json = (...args) => JSON.parse(run(...args, '--json'));
const fail = (...args) => spawnSync('node', [CLI, ...args], { encoding: 'utf8' });

test('help lists every command', () => {
  const h = run('help');
  for (const c of ['ring', 'highway', 'grid', 'fd', 'stability', 'compare', 'incident', 'scenario', 'serve']) assert.ok(h.includes(c));
});

test('ring --json: unstable prediction, jam wave upstream, SVG written', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sw-'));
  const r = json('ring', '--duration', '400', '--svg', join(dir, 'r.svg'));
  assert.equal(r.predictedStable, false);
  assert.ok(r.jam && r.jam.waveSpeedKmh < -5);
  assert.equal(r.collisions, 0);
  assert.ok(readFileSync(join(dir, 'r.svg'), 'utf8').startsWith('<svg'));
});

test('highway, grid, fd, stability, compare, incident all produce sane JSON', () => {
  const h = json('highway', '--duration', '600');
  assert.equal(h.detectors.length, 3); assert.equal(h.summary.collisions, 0);
  const g = json('grid', '--duration', '600', '--controller', 'maxpressure');
  assert.ok(g.summary.exited > 50);
  const fd = json('fd', '--densities', '10,60', '--warmup', '300', '--measure', '100');
  assert.equal(fd.rows.length, 2);
  const st = json('stability', '--duration', '300');
  assert.equal(st.unstableBandsPerKm.length, 1);
  const cmp = json('compare', '--seeds', '2', '--duration', '300', '--rows', '1', '--cols', '2');
  assert.equal(cmp.results.length, 4);
  const inc = json('incident', '--closeUntil', '600', '--duration', '1500');
  assert.ok(inc.laneClosure.dischargeFlow > 0);
});

test('scenario command runs an example file', () => {
  const out = json('scenario', new URL('../examples/two-signal-arterial.json', import.meta.url).pathname, '--duration', '300');
  assert.equal(out.summary.collisions, 0);
});

test('bad input exits 1 with a one-line error and no stack trace', () => {
  for (const args of [['bogus'], ['ring', '--N', '0'], ['ring', '--length', 'abc'], ['grid', '--controller', 'nope'], ['fd', '--densities', '0,500'], ['scenario'], ['scenario', '/no/such.json'], ['highway', '--lanes', '9']]) {
    const r = fail(...args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /^error: /);
    assert.ok(!r.stderr.includes('    at '), `stack trace leaked for ${args.join(' ')}`);
  }
});
