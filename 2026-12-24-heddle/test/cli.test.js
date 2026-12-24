import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from '../src/png.js';

const bin = fileURLToPath(new URL('../bin/heddle.js', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'heddle-'));
const run = (...a) => { const r = spawnSync('node', [bin, ...a], { encoding: 'utf8', cwd: dir }); return { code: r.status, out: r.stdout, err: r.stderr }; };

test('command line: the ordinary path', () => {
  assert.match(run('help').out, /weaving laboratory/);
  assert.match(run('list').out, /houndstooth/);
  const r = run('show', 'houndstooth', '--tile', '2x2', '-o', 'h.wif', '-o', 'h.svg', '-o', 'h.png', '-o', 'h.txt', '--px', '5');
  assert.equal(r.code, 0, r.err);
  assert.match(run('check', 'h.wif').out, /2\/2 twill[\s\S]*one cloth/);
  assert.match(run('check', 'h.txt').out, /2\/2 twill/);
  assert.match(readFileSync(join(dir, 'h.svg'), 'utf8'), /^<svg/);
  const im = decodePng(readFileSync(join(dir, 'h.png')));
  assert.deepEqual([im.w, im.h], [80, 80]);
  const p = run('picture', 'h.png', '--width', '16');
  assert.match(p.out, /Shafts/);
  assert.match(run('plan', 'plain', '--width', '40', '--length', '100', '--yarn', '8000').out, /Heddles/);
  assert.match(run('census', '4', '4').out, /22,730[\s\S]*one by one: 22,730/);
  assert.match(run('census', 'satins').out, /6 shafts +no regular satin/);
});

test('command line: verdicts have exit codes', () => {
  writeFileSync(join(dir, 'no.txt'), 'ABC\nBCA\nCAB\n');
  const no = run('colour', 'no.txt');
  assert.equal(no.code, 3); assert.match(no.out, /Contradiction[\s\S]*re-checked/);
  assert.equal(run('colour', 'no.txt', '--nearest').code, 0);
  assert.equal(run('fit', 'satin 8 3', '--feet', '2', '--treadles', '5').code, 0);
  assert.equal(run('fit', 'satin 8 3', '--feet', '2', '--treadles', '4').code, 3);
});

test('command line: mistakes get one plain sentence', () => {
  writeFileSync(join(dir, 'rag.txt'), '##\n#\n'); writeFileSync(join(dir, 'e.txt'), ''); writeFileSync(join(dir, 'cut.png'), readFileSync(join(dir, 'h.png')).subarray(0, 60));
  for (const a of [['bogus'], ['show'], ['show', 'satin 6'], ['show', 'rag.txt'], ['check', 'e.txt'], ['show', 'gone.wif'], ['picture', 'cut.png'], ['picture', 'e.txt'],
    ['show', 'plain', '-o'], ['show', 'plain', '-o', 'x.gif'], ['show', 'plain', '-o', '/nope/x.svg'], ['fit', 'plain', '--feet', '9'], ['fit', 'plain', '--width', '3'],
    ['show', 'plain', '--tile', '0x2'], ['show', 'plain', '--tile', '9999x9999'], ['plan', 'plain'], ['census', '99', '1'], ['constructor'], ['show', '--wat']]) {
    const r = run(...a);
    assert.equal(r.code, 2, a.join(' ')); assert.match(r.err, /^heddle: .+\n$/, a.join(' '));
  }
});
