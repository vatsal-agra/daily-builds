import test from 'node:test';
import assert from 'node:assert/strict';
import { ball, tube, lathe, mirror, dist } from '../src/shapes.js';
import { topology, distances, isoline } from '../src/geodesic.js';
import { align, meshDistance, compileSurface } from '../src/compile.js';
import { buildNet, relax, extent } from '../src/fabric.js';
import { parsePattern } from '../src/pattern.js';
import { fitPart, roundsText } from '../src/toy.js';

const gauge = { w: 5.1, h: 4.6 };
const sim = (text, opt = gauge) => { const p = parsePattern(text); assert.ok(p.ok, JSON.stringify(p.problems)); const net = buildNet(p.pieces[0]); return { net, ...relax(net, opt) }; };

test('distances over a sphere match great circles, and level curves are the right length', () => {
  const m = ball(40, 40, 40), t = topology(m), D = distances(m, 0, t), top = m.V[0];
  m.V.forEach((p, i) => assert.ok(Math.abs(D[i] - 40 * Math.acos(Math.max(-1, Math.min(1, p[2] / 40)))) < 0.1));
  for (const s of [10, 40, 90]) { const L = isoline(m, t, D, s); assert.equal(L.length, 1); assert.ok(Math.abs(L[0].length - 2 * Math.PI * 40 * Math.sin(s / 40)) < 0.6); }
  assert.ok(dist(top, [0, 0, 40]) < 1e-9);
});

test('flat disc, tube and ball come out at the size arithmetic predicts', () => {
  const disc = sim('R1: 6 sc in mr\nR2: 6 inc\nR3: (sc, inc) x 6\nR4: (2 sc, inc) x 6\nR5: (3 sc, inc) x 6\nLeave open.'); const e = extent(disc.pos).size;
  assert.ok(e[2] < 3 && Math.abs(e[0] - 2 * 5 * 4.6) < 4, e.join());
  const tubeNet = sim('R1: 6 sc in mr\nR2: 6 inc\nR3: 6 inc, 6 sc\nR4-30: sc around (18)\nLeave open.'); const t = extent(tubeNet.pos).size;
  assert.ok(Math.abs(t[0] - 18 * 5.1 / Math.PI) < 1.5, t.join());
  const half = sim('R1: 6 sc in mr\nR2: 6 inc\nR3: 6 inc, 6 sc\nR4-30: sc around (18)\nLeave open.', { w: 2.55, h: 2.3 }); const q = extent(half.pos).size;
  q.forEach((v, k) => assert.ok(Math.abs(v * 2 - t[k]) < 1, 'gauge scales the piece'));
});

test('too many increases ruffle', () => {
  const r = sim('R1: 6 sc in mr\nR2: 6 inc\nR3: 12 inc\nR4: 24 inc\nLeave open.'); assert.ok(extent(r.pos).size[2] > 8);
});

test('round shapes survive the trip through text', () => {
  for (const [m, limit] of [[ball(30, 30, 30), 1.3], [lathe([[0, 0], [18, 6], [15, 30], [32, 55], [26, 85], [0, 96]]), 1.6], [tube([[0, 0, 0, 10], [0, 0, 30, 10], [25, 0, 55, 10]]), 1.6]]) {
    const f = fitPart(m, 0, { gauge, rounds: 4 }); assert.ok(f.rms < limit, `${f.rms}`);
    const p = parsePattern(roundsText({ rounds: f.c.rounds }, null).join('\n')); assert.ok(p.ok); assert.equal(p.pieces[0].rounds.at(-1).out, f.c.rounds.at(-1).out);
  }
});

test('a helix comes out the right way round, not mirrored', () => {
  const m = tube(Array.from({ length: 9 }, (_, i) => [40 * Math.cos(i * 0.5), 40 * Math.sin(i * 0.5), i * 14, 9])), f = fitPart(m, 0, { gauge, rounds: 0 });
  const g = align(f.P, f.Q.map(q => [-q[0], q[1], q[2]])), near = meshDistance(mirror(m)), wrong = Math.sqrt(f.P.reduce((s, p) => s + near(g(p)) ** 2, 0) / f.P.length);
  assert.ok(f.rms < 2.2, `${f.rms}`); assert.ok(wrong > 2 * f.rms, `${wrong} vs ${f.rms}`);
  assert.ok(f.square, 'worked straight across'); assert.ok(f.c.rounds.some(r => r.ops.some(o => o.h === 1.5)), 'with taller stitches');
});

test('every round uses exactly the round below, on random solids', () => {
  let s = 3; const u = (a, b) => { s = (s * 1103515245 + 12345) % 2147483648; return a + (b - a) * s / 2147483648; };
  for (let i = 0; i < 24; i++) {
    const m = i % 2 ? ball(u(8, 40), u(8, 40), u(8, 40)) : lathe([[0, 0], [u(8, 30), u(2, 8)], [u(8, 35), 25], [u(8, 30), 50], [0, u(56, 70)]]);
    for (const tidy of [true, false]) { const c = compileSurface(m, 0, { ...gauge, tidy }); c.rounds.forEach((r, k) => { if (k) assert.equal(r.into, c.rounds[k - 1].out); assert.equal(r.ops.reduce((a, o) => a + o.out, 0), r.out); }); assert.ok(parsePattern(roundsText(c, null).join('\n')).ok); }
  }
});

test('alignment recovers a known rotation', () => {
  const A = Array.from({ length: 30 }, (_, i) => [Math.sin(i) * 9, Math.cos(i * 2) * 5, i * 0.4]), B = A.map(([x, y, z]) => [-y + 3, x - 1, z + 7]), f = align(A, B);
  A.forEach((a, i) => assert.ok(dist(f(a), B[i]) < 1e-6));
});
