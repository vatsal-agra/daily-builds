import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'makyo-')), cli = new URL('../cli.js', import.meta.url).pathname, run = (...a) => { const r = spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
test.after(() => fs.rmSync(T, { recursive: true }));
test('make, then prove, then spoil', () => {
  const d = path.join(T, 'a'), a = run('make', 'text:HI', '--width', '50', '--lamp', '3', '--blank', '8', '--gap', '0.1', '--fine', '128', '--out', d); assert.equal(a.code, 0, a.out); assert.deepEqual(fs.readdirSync(d).sort(), ['expected.png', 'height.png', 'how-to.txt', 'piece.nc', 'piece.stl', 'setup.json', 'wanted.png']);
  const b = run('prove', d, '--photons', '400000'); assert.equal(b.code, 0, b.out); assert.match(b.out, /PASS/); assert.match(b.out, /polished/); const f = path.join(d, 'setup.json'), s = JSON.parse(fs.readFileSync(f)); fs.writeFileSync(f, JSON.stringify({ ...s, distance: 900 })); const c = run('prove', d, '--photons', '100000'); assert.equal(c.code, 1); assert.match(c.out, /FAIL/);
  delete s.relief; fs.writeFileSync(f, JSON.stringify(s)); assert.match(run('prove', d).out, /no relief/);
});
test('a PNG in, and plain words for mistakes', () => {
  const p = path.join(T, 'a', 'wanted.png'), d = path.join(T, 'b'); assert.equal(run('make', p, '--mirror', '--no-gcode', '--fine', '96', '--out', d).code, 0); assert.ok(!fs.existsSync(path.join(d, 'piece.nc')));
  for (const [a, re] of [[['make', 'cat'], /--out/], [['make', 'nope', '--out', d], /no file or built-in/], [['make', 'cat', '--out', d, '--width', 'x'], /--width should be/], [['make', 'cat', '--out', d, '--wide', '3'], /no option --wide/], [['make', 'cat', '--out', p], /is a file/], [['make', 'cat', '--out', d, '--material', 'cheese'], /no material/], [['make', 'cat', '--out', d, '--blank', '9', '--base', '3'], /not both/], [['prove', T], /no setup.json/], [['dance'], /no command/]]) { const r = run(...a); assert.equal(r.code, 1, a.join(' ')); assert.match(r.out, re); assert.doesNotMatch(r.out, /at file:/); }
});
test('help, pictures and the light table', () => { assert.match(run('help').out, /makyo make/); assert.match(run('pictures').out, /cat/); assert.match(run('light', '--lamp', '3').out, /300 mm +0\.6 mm/); });
