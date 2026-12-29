import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMech, formatMech, solve, velocities, analyse, MechError } from '../src/mech.js';
import { nearest, sizeOf, bbox } from '../src/curve.js';
import { cognates } from '../src/cognate.js';
import { LIBRARY } from '../src/library.js';
import { walk } from '../src/walk.js';
import { randomMech, rng } from './util.js';

test('bars keep their lengths and exact velocities match differences', () => {
  const R = rng(5);
  for (let i = 0; i < 200; i++) {
    const m = randomMech(R, i % 4), n = 2 * m.nodes.length, p = new Float64Array(n), q = new Float64Array(n), r = new Float64Array(n), v = new Float64Array(n), t = R() * 6.28;
    solve(m, t, p); velocities(m, p, v); solve(m, t + 1e-5, q); solve(m, t - 1e-5, r);
    m.nodes.forEach((d, k) => { if (d.kind === 2) for (const [o, l] of [[d.a, d.la], [d.b, d.lb]]) assert.ok(Math.abs(Math.hypot(p[2 * k] - p[2 * o], p[2 * k + 1] - p[2 * o + 1]) - l) < 1e-9); });
    for (let k = 0; k < n; k++) assert.ok(Math.abs((q[k] - r[k]) / 2e-5 - v[k]) < 1e-6 * (1 + Math.abs(v[k])));
  }
});
test('text survives a round trip', () => {
  const R = rng(9);
  for (const m of [...Object.values(LIBRARY).map(parseMech), ...Array.from({ length: 20 }, () => randomMech(R, 2))]) assert.equal(formatMech(parseMech(formatMech(m))), formatMech(m));
});
test('Peaucellier draws an exact straight line', () => {
  const a = analyse(parseMech(LIBRARY.peaucellier)); assert.ok(bbox(a.curves[0]).w < 1e-9); assert.ok(bbox(a.curves[0]).h > 150);
});
test('jam limits of a four-bar agree with the triangle rule', () => {
  // Crank 50, fixed 100, bars 40 and 60: jams where the pin is over 100 from C.
  const a = analyse(parseMech('ground O 0 0\nground C 100 0\ncrank A on O 50\njoint B on A 40 and C 60 left')); assert.equal(a.ok, false);
  const t = Math.acos((50 * 50 + 100 * 100 - 100 * 100) / (2 * 50 * 100)) * 180 / Math.PI;
  assert.equal(a.jams.length, 1); assert.ok(Math.abs(a.jams[0][0] - t) < 1e-6 && Math.abs(a.jams[0][1] - (360 - t)) < 1e-6);
});
test('a jam narrower than the sampling step is still found', () => {
  // Reach falls short by 1e-6 mm, only at crank 180.
  const a = analyse(parseMech('ground O 0 0\nground C 100 0\ncrank A on O 50 at 0.3\njoint B on A 80 and C 69.999999 left'), 90); assert.equal(a.ok, false);
});
test('cognates trace the same curve, by Roberts', () => {
  const R = rng(5);
  for (let i = 0; i < 40; i++) {
    const m = randomMech(R, 0), a = analyse(m, 4000), s = sizeOf(a.curves[0]), c = cognates(m).list[0]; assert.ok(c.driven);
    for (const p of analyse(c.mech, 100).curves[0]) assert.ok(nearest(p[0], p[1], a.curves[0], true)[0] < 2e-6 * s);
  }
});
test('a rimless wheel rolls its own perimeter without dragging', () => {
  const m = parseMech('ground O 0 0\ncrank A on O 50\ntrace A');
  for (const n of [3, 4, 5, 6, 12]) { const w = walk(m, { pairs: n, mirror: false, steps: 720 }); assert.ok(Math.abs(Math.abs(w.stride) - n * 100 * Math.sin(Math.PI / n)) < 1e-6); assert.ok(w.slip < 1e-9); assert.ok(w.bob < 1e-9); assert.ok(Math.abs(w.height - 50 * Math.cos(Math.PI / n)) < 1e-9); /* it always rests on a flat face */ }
});
test('Jansen leg: one pair falls, three pairs walk level', () => {
  const m = parseMech(LIBRARY.jansen); assert.ok(walk(m, { pairs: 1 }).stands < 1);
  const w = walk(m, { pairs: 3 }); assert.equal(w.stands, 1); assert.ok(w.bob < 0.5 && Math.abs(w.stride) > 120);
});
test('bad machine text is refused with its line number, never a crash', () => {
  for (const [t, re] of [['ground O 0 0\ncrank A on Q 5', /line 2: unknown point "Q"/], ['ground O 0 0\ncrank A on O -5', /more than zero/], ['ground O 0 0', /no crank/], ['ground O 0 0\nground O 1 1', /twice/], ['ground O 0 0\ncrank A on O 5\ntrace O', /fixed to the base/], ['wibble', /unknown word/], ['ground O 0 0\ncrank A on O 5\npoint P on O A 1 2 3', /unexpected "3"/]]) assert.throws(() => parseMech(t), re);
  const R = rng(3), w = 'ground crank joint point trace sweep title O A B on and at left right 0 10 -5 1e999 NaN'.split(' ');
  for (let i = 0; i < 8000; i++) {
    let t = R() < 0.8 ? 'ground O 0 0\ncrank A on O 10\n' : ''; for (let l = 0; l < 4; l++) t += Array.from({ length: 1 + Math.floor(R() * 9) }, () => w[Math.floor(R() * w.length)]).join(' ') + '\n';
    try { const a = analyse(parseMech(t), 24); if (a.ok) assert.ok(a.curves.flat(2).every(Number.isFinite)); } catch (e) { if (!(e instanceof MechError)) throw e; }
  }
});
