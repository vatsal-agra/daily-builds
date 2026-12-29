import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, formatMech, parseMech } from '../src/mech.js';
import { SHAPES, sizeOf, nearest } from '../src/curve.js';
import { synthesise } from '../src/synth.js';

const run = (k, o = {}) => synthesise(SHAPES[k].pts(), { closed: SHAPES[k].closed, effort: 'quick', ...o });
for (const [k, limit] of [['circle', 0.001], ['ellipse', 0.004], ['bean', 0.004], ['eight', 0.006], ['step', 0.01], ['line', 0.002], ['arch', 0.004]]) {
  test(`${k}: found to ${100 * limit}% and can be stacked`, () => {
    const r = run(k), d = r.designs[0]; assert.ok(d.rms < limit, `got ${d.rms}`); assert.ok(r.designs.every((q) => q.build && q.minTrans > 24.9));
    // Measured again, from the text file, by nearest distance alone.
    const a = analyse(parseMech(formatMech(d.mech)), 2000), pts = SHAPES[k].pts(); let w = 0;
    for (const p of pts) w = Math.max(w, nearest(p[0], p[1], a.curves[0], true)[0]); assert.ok(w / sizeOf(pts) < d.max + 1e-3);
  });
}
