import test from 'node:test'; import assert from 'node:assert/strict';
import { GALLERY } from '../src/gallery.js'; 
import { design, draw, artwork } from './helpers.js';
// formulas written out again by hand, independent of the engine
const TRUTH = {
  lens: v => 1 / (1 / v.u + 1 / v.v), quadratic: v => (-v.p + Math.sqrt(v.p ** 2 - 4 * v.q)) / 2, windchill: v => 13.12 + 0.6215 * v.T - 11.37 * v.v ** 0.16 + 0.3965 * v.T * v.v ** 0.16,
  dewpoint: v => { const g = Math.log(v.R / 100) + 17.625 * v.T / (243.04 + v.T); return 243.04 * g / (17.625 - g); }, sunset: v => Math.acos(-Math.tan(v.L * Math.PI / 180) * Math.tan(v.d * Math.PI / 180)) * 180 / Math.PI / 15,
  bmi: v => v.m / v.h ** 2, projectile: v => v.v * v.t - 4.905 * v.t ** 2,
  heatindex: ({ T, R }) => -42.379 + 2.04901523 * T + 10.14333127 * R - 0.22475541 * T * R - 0.00683783 * T * T - 0.05481717 * R * R + 0.00122874 * T * T * R + 0.00085282 * T * R * R - 0.00000199 * T * T * R * R };
const RESULT = { lens: 'f', quadratic: 'x', windchill: 'W', dewpoint: 'D', sunset: 'H', bmi: 'B', projectile: 'h', heatindex: 'H' };

for (const [k, text] of Object.entries(GALLERY)) test(`gallery: ${k}`, () => {
  const r = draw(design(text)); assert.equal(r.check.missed, 0); assert.ok(r.check.max < (k === 'heatindex' ? 0.01 : 1e-8), String(r.check.max)); assert.doesNotMatch(r.svg, /NaN|undefined|Infinity/);
  for (const g of r.graduated) { assert.ok(g.labels.length >= 6 && g.ticks.length >= 25, `${g.name}: ${g.labels.length} labels, ${g.ticks.length} marks`); }
  if (!TRUTH[k]) return;
  // solve from the printed artwork alone: rule a line through two labels, interpolate between labels of the third
  const art = artwork(r.svg), w = RESULT[k], [a, b] = Object.keys(art).filter(n => n !== w); let n = 0;
  for (const P of art[a]) for (const Q of art[b]) {
    const side = m => (m[1] - P[1]) * (Q[2] - P[2]) - (m[2] - P[2]) * (Q[1] - P[1]), want = TRUTH[k]({ [a]: P[0], [b]: Q[0] }); if (!Number.isFinite(want)) continue;
    for (let i = 1; i < art[w].length; i++) { const [m, q] = [art[w][i - 1], art[w][i]]; if (want > Math.min(m[0], q[0]) && want < Math.max(m[0], q[0]) && Math.hypot(P[1] - Q[1], P[2] - Q[2]) > 15) { const s = side(m), t = side(q), L = Math.hypot(P[1] - Q[1], P[2] - Q[2]), tol = 0.35; assert.ok(s * t <= 0 || Math.min(Math.abs(s), Math.abs(t)) / L < tol, `${a}=${P[0]} ${b}=${Q[0]} ${w}=${want} is not between ${m[0]} and ${q[0]}`); n++; } }
  }
  assert.ok(n > 50, `${n} readings`);
});
