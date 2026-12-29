import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, formatMech, parseMech } from '../src/mech.js';
import { SHAPES, parseCurve, sizeOf, nearest, bbox, CurveError } from '../src/curve.js';
import { synthesise } from '../src/synth.js';
import { randomMech, rng } from './util.js';

const run = (k, o = {}) => synthesise(SHAPES[k].pts(), { closed: SHAPES[k].closed, effort: 'quick', ...o });
for (const [k, limit] of [['circle', 0.001], ['ellipse', 0.004], ['bean', 0.004], ['eight', 0.006], ['step', 0.01], ['line', 0.002], ['arch', 0.004]]) {
  test(`${k}: found to ${100 * limit}% and can be stacked`, () => {
    const r = run(k), d = r.designs[0]; assert.ok(d.rms < limit, `got ${d.rms}`); assert.ok(r.designs.every((q) => q.build && q.minTrans > 24.9));
    // Measured again, from the text file, by nearest distance alone.
    const a = analyse(parseMech(formatMech(d.mech)), 2000), pts = SHAPES[k].pts(); let w = 0;
    for (const p of pts) w = Math.max(w, nearest(p[0], p[1], a.curves[0], true)[0]); assert.ok(w / sizeOf(pts) < d.max + 1e-3);
  });
}
test('blind: curves drawn by hidden four-bars are found again', () => {
  const R = rng(77), e = [];
  for (let i = 0; i < 6; i++) { const d = synthesise(analyse(randomMech(R, 0), 300).curves[0], { closed: true, effort: 'quick', bars: 4, minTrans: 10, build: false }).designs; e.push(d[0]?.rms ?? 1); }
  e.sort((a, b) => a - b); assert.ok(e[3] < 0.002, `median ${e[3]}`); assert.ok(e[5] < 0.02, `worst ${e[5]}`);
});
test('same seed, same answer; size does not matter', () => {
  const a = run('egg', { bars: 4 }), b = run('egg', { bars: 4 }); assert.deepEqual(a.designs.map((d) => formatMech(d.mech)), b.designs.map((d) => formatMech(d.mech)));
  const c = synthesise(SHAPES.egg.pts().map(([x, y]) => [x * 10, y * 10]), { closed: true, effort: 'quick', bars: 4, build: false }); assert.ok(c.designs[0].rms < 0.006); assert.ok(Math.abs(c.size - 10 * a.size) < 1e-6);
});
test('curve files: SVG paths, lists, and what is refused', () => {
  const c = parseCurve('<svg><path d="M10 0A10 10 0 1 1 -10 0a10 10 0 1120 0z"/></svg>'); assert.ok(c.closed); for (const [x, y] of c.pts) assert.ok(Math.abs(Math.hypot(x, y) - 10) < 1e-9);
  assert.deepEqual(parseCurve('M0 0 10 0 10 5').pts.map((p) => p.map((v) => v + 0)), [[0, 0], [10, 0], [10, -5]]);
  const q = parseCurve('M0 0Q5 10 10 0T20 0'); assert.ok(Math.abs(bbox(q.pts).h - 10) < 1e-9); assert.equal(q.closed, false);
  for (const t of ['', '[', '[1]', '1 x\n2 3', 'M0 0', 'M0 0L1 1M2 2L3 3', 'M0 0C1 1', 'L1 1']) assert.throws(() => parseCurve(t), CurveError);
  assert.throws(() => synthesise([[0, 0], [1, 0]], { closed: true }), CurveError);
});
