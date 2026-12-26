import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '../bin/cascade.js');
const run = (...a) => { const r = spawnSync('node', [bin, ...a], { encoding: 'utf8', maxBuffer: 1e8 }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cascade-')); const at = (n) => path.join(dir, n);
test.after(() => fs.rmSync(dir, { recursive: true }));

test('info, find, path, longest, routine', () => {
  assert.match(run('info', '531').out, /balls\s+3\n/); const bad = run('info', '432'); assert.equal(bad.code, 1); assert.match(bad.out, /Near misses that work: .*423/);
  assert.deepEqual(JSON.parse(run('info', '4413', '--json').out).loops, ['441', '3']);
  assert.match(run('find', '3', '3').out, /531[\s\S]*there are 12, or 37/); assert.doesNotMatch(run('find', '3', '3', '--without', '1').out, /531/);
  assert.match(run('path', '3', '51').out, /3 to 51\s+throw 4/); assert.match(run('longest', '3', '6').out, /15 throws.*Proved/); assert.match(run('routine', '3:2', '51:1').out, /3 balls, loops for ever/);
});
test('body, tune, gif, film, read, ladder', () => {
  assert.match(run('body', '(4x,4x)').out, /COLLIDE/); assert.match(run('tune', '(4x,4x)').out, /^Clean/);
  assert.equal(run('gif', '531', at('a.gif'), '--tune').code, 0); assert.match(run('read', at('a.gif')).out, /pattern\s+531\n/);
  fs.writeFileSync(at('a.csv'), run('film', '7131', '--seed', '9').out); assert.match(run('read', at('a.csv')).out, /pattern\s+7131\n/); assert.equal(JSON.parse(run('read', at('a.csv'), '--json').out).balls, 3);
  assert.equal(run('ladder', '(4,2x)*', at('l.svg')).code, 0); assert.match(fs.readFileSync(at('l.svg'), 'utf8'), /^<svg/);
  assert.equal(run('gif', '0', at('z.gif')).code, 0); assert.doesNotMatch(run('gif', '0', at('z.gif')).out, /NaN/);
});
test('mistakes give one plain line and exit code 2', () => {
  for (const a of [['foo'], ['constructor'], ['info'], ['info', '3', '4'], ['find', '3', 'x'], ['find', '3', '99'], ['body', '3', '--dwell', '9'], ['body', '3', '--dwell'], ['body', '432'], ['info', '3', '--what'], ['read', at('none')], ['gif', '3', at('no/such/x.gif')], ['path', '3', '4'], ['film', '<3p|3p>'], ['longest', '9', '3'], ['gif', '3', at('q.gif'), '--size', '9999'], ['routine', '3:x']]) { const r = run(...a); assert.equal(r.code, 2, a.join(' ')); assert.match(r.err, /^cascade: [^\n]+\n$/, a.join(' ')); }
  assert.match(run().out, /juggling laboratory/); assert.equal(run('help').code, 0);
});
