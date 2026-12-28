import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { compileToy, parseToy } from '../src/toy.js';
import { parsePattern } from '../src/pattern.js';
import { parseObj, checkClosed, meshVolume } from '../src/mesh.js';
import { dist } from '../src/shapes.js';

const root = new URL('..', import.meta.url), file = f => fs.readFileSync(new URL(f, root), 'utf8');
const bear = compileToy(file('examples/bear.toy'), { effort: 2 }), byName = n => bear.pieces.find(p => p.name === n);

test('the bear: its pattern passes its own checker, piece for piece', () => {
  const p = parsePattern(bear.text); assert.deepEqual(p.problems, []);
  assert.deepEqual(p.pieces.map(q => [q.make, q.closed, q.rounds.length]), bear.pieces.map(q => [q.make, q.closed, q.rounds.length]));
  for (const q of bear.pieces) assert.ok(q.fit.rms < 2, `${q.name} ${q.fit.rms}`);
  assert.equal(p.gauge.w, 5.1); assert.equal(p.colors.cream, '#f0e0c4');
});

test('eyes sit on the stitches the text names, at the places asked for', () => {
  const [a, b] = bear.eyeSpots, at = e => byName('head').rounds[e.round - 1].pts[e.stitch - 1];
  assert.ok(dist(at(a), [14, -30, 69]) < 6); assert.ok(dist(at(b), [-14, -30, 69]) < 6);
  assert.match(bear.text, new RegExp(`stitch ${a.stitch} of R${a.round} and stitch ${b.stitch} of R${b.round}`));
});

test('open edges land on the part they are sewn to, at the stated round', () => {
  for (const p of bear.pieces.filter(q => q.on)) {
    assert.equal(p.closed, false);
    for (const s of p.sew) {
      assert.ok(s.lo <= s.hi); if (s.pole) continue;
      const spot = p.on.rounds[s.round - 1].pts[s.stitch - 1], sides = [p.rounds.at(-1).pts, p.mirrorPts?.at(-1)].filter(Boolean).map(e => e.reduce((a, q) => a.map((v, k) => v + q[k] / e.length), [0, 0, 0]));
      assert.ok(Math.min(...sides.map(c => dist(c, spot))) < 9, p.name);
    }
  }
  assert.equal(byName('head').sew[0].pole, 'end', 'the body starts at the bottom, so the neck is its closed end');
});

test('pairs: one pattern when it can serve both sides, otherwise a true mirror image', () => {
  assert.equal(byName('ear').make, 2);
  const a = byName('arm'), b = byName('arm (other side)'); a.rounds.forEach((r, i) => assert.deepEqual(r.ops.map(o => o.t).reverse(), b.rounds[i].ops.map(o => o.t)));
  assert.ok(Math.abs(a.fit.rms - b.fit.rms) < 0.5);
});

test('patches and stripes reach the written pattern', () => {
  const body = parsePattern(bear.text).pieces[0]; assert.ok(body.rounds.flatMap(r => r.ops).filter(o => o.color === 'cream').length > 40);
  const t = compileToy('color a #111111\ncolor b #222222\npart x a\nball 20\nstripes a 2 b 1', { effort: 0 }), c = parsePattern(t.text).pieces[0].rounds.map(r => r.ops[0].color);
  assert.deepEqual(c.slice(0, 7), ['a', 'a', 'b', 'a', 'a', 'b', 'a']);
});

test('a cache changes the speed, not the pattern', () => {
  const src = file('examples/whale.toy'), cache = new Map(); compileToy(src, { effort: 0, cache }); compileToy(src, { effort: 2, cache });
  assert.equal(compileToy(src, { effort: 2, cache }).text, compileToy(src, { effort: 2 }).text);
});

test('a four-legged mesh becomes a body and limbs; the pieces cover it', () => {
  const obj = file('examples/creature.obj'), m = parseObj(obj); checkClosed(m); assert.ok(meshVolume(m) > 0);
  const t = compileToy('color y #aabbcc\npart body y\nmesh c\nscale 130\nstart left', { load: () => obj, effort: 0 });
  assert.equal(t.pieces.length, 5); assert.deepEqual(parsePattern(t.text).problems, []);
  for (const p of t.pieces.slice(1)) { assert.equal(p.closed, false); assert.equal(p.on, t.pieces[0]); assert.ok(p.rounds.length >= 5); }
});

test('meshes that cannot be crocheted say why', () => {
  const cube = 'v 0 0 0\nv 9 0 0\nv 9 9 0\nv 0 9 0\nv 0 0 9\nv 9 0 9\nv 9 9 9\nv 0 9 9\nf 1 4 3 2\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\n', load = s => () => s, go = s => compileToy('color y #aabbcc\npart b y\nmesh c\nscale 60', { load: load(s), effort: 0 });
  assert.throws(() => go(cube), /not closed \(4 open edges\)/); assert.ok(go(cube + 'f 4 1 5 8').pieces.length === 1);
  assert.throws(() => go('v 1 2\n'), /three numbers/); assert.throws(() => go('hello'), /no faces/); assert.throws(() => go('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 9'), /does not exist/);
  const V = [], F = [], n = 12, k = 8; for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) { const a = 2 * Math.PI * i / n, b = 2 * Math.PI * j / k; V.push(`v ${(9 + 3 * Math.cos(b)) * Math.cos(a)} ${(9 + 3 * Math.cos(b)) * Math.sin(a)} ${3 * Math.sin(b)}`); const q = (x, y) => (x % n) * k + (y % k) + 1; F.push(`f ${q(i, j)} ${q(i + 1, j)} ${q(i + 1, j + 1)} ${q(i, j + 1)}`); }
  assert.throws(() => go([...V, ...F].join('\n')), /1 hole through it/);
});

test('toy files: mistakes name the line', () => {
  const c = 'color c #112233\npart a c\n';
  for (const [src, re] of [['part a', /line 1/], ['toy x', /no parts/], [c + 'ball nan 3 4', /line 3: ball needs 3 numbers/], [c + 'ball 20\npart b c on z\nball 5', /line 4.*"z"/], [c + 'start up\nball 3', /line 3/], ['part a red\nball 5', /colour "red" is not defined/], [c, /a has no shape/], [c + 'ball 9 9 9\nball 8', /already has a shape/]]) assert.throws(() => parseToy(src), re);
  assert.throws(() => compileToy(c + 'ball 20\npart b c on a\nball 5\nat 100 0 0'), /does not touch a/); assert.throws(() => compileToy(c + 'ball 20\npart b c on a\nball 5'), /completely inside/);
  assert.throws(() => compileToy(c + 'tube 0 0 0 20 / 10 0 5 20 / 0 0 10 20'), /bends too sharply/);
});

test('command line', () => {
  const run = (args, input) => spawnSync(process.execPath, [new URL('bin/picot.js', root).pathname, ...args], { input, encoding: 'utf8' });
  const bad = run(['check', new URL('examples/typo.txt', root).pathname]); assert.equal(bad.status, 1); assert.match(bad.stdout, /line 11[\s\S]*maybe: \(sc in next 3 sts, dec\) x 6 \(24\)/);
  const good = run(['shape', '-'], 'R1: 6 sc in mr\nR2: 6 inc\nR3: sc around\nR4: 6 dec\nClose the hole.'); assert.equal(good.status, 0); assert.match(good.stdout, /cm, 38 stitches/);
  for (const a of [['nope'], ['check'], ['check', 'missing.txt'], ['make', 'x', '--wat', '1'], ['mesh', 'x.obj']]) { const r = run(a); assert.equal(r.status, 2); assert.match(r.stderr, /^picot: .+\n$/); }
});
