import test from 'node:test'; import assert from 'node:assert/strict';
import { bendingModes, twistModes } from '../src/beam.js'; import { solidModes } from '../src/solid.js'; import { material, MATERIALS } from '../src/materials.js';
import { boxQP, cents } from '../src/design.js'; import { dice } from '../src/tune.js';
const near = (a, b, c, what) => assert.ok(Math.abs(cents(a, b)) < c, `${what}: ${a} against ${b}`);
test('a thin plain bar has the textbook frequencies and still points', () => {
  const L = 1, h = 0.002, m = material('steel'), r = bendingModes({ L, b: 0.05, h: new Array(120).fill(h), ...m }, 3);
  [4.730040745, 7.853204624, 10.99560784].forEach((k, i) => near(r.f[i], k * k / (2 * Math.PI * L * L) * Math.sqrt(m.E * h * h / 12 / m.rho), 0.5, `partial ${i + 1}`)); assert.ok(Math.abs(r.nodes[0][0] - 0.22416) < 1e-4);
});
test('the response to sanding matches sanding and solving again', () => {
  const m = material('rosewood'), h = Array.from({ length: 120 }, (_, i) => 0.021 - 0.01 * Math.exp(-(((i - 59.5) / 20) ** 2))), bar = { L: 0.37, b: 0.05, h, ...m, holes: [{ x: 0.08, d: 0.006 }] }, r = bendingModes(bar, 3, true);
  for (const e of [2, 26, 45, 60]) { const q = (d) => bendingModes({ ...bar, h: h.map((v, i) => v + (i === e ? d : 0)) }, 3).f, a = q(1e-5), b = q(-1e-5); a.forEach((f, i) => assert.ok(Math.abs(Math.log(f / b[i]) / 2e-5 - r.grad[i][e]) < 1e-3 * Math.max(...r.grad[i].map(Math.abs)))); }
});
test('beam and solid agree on plain bars, bending and twisting', () => {
  for (const key of ['rosewood', 'aluminium']) { const m = material(key), L = 0.4, H = 0.02, b = 0.05, B = { L, b, h: new Array(120).fill(H), ...m }, s = solidModes({ b, lines: Array.from({ length: 31 }, (_, i) => i * L / 30), top: () => H, bottom: () => 0 }, m), f = bendingModes(B, 3).f, t = solidModes({ b, lines: Array.from({ length: 25 }, (_, i) => i * L / 24), top: () => H, bottom: () => 0 }, m, { ny: 2, nz: 2 }), of = (k) => (k === 'twist' ? t : s).filter((q) => q.kind === k).map((q) => q.f); f.forEach((x, i) => near(of('bend')[i], x, 12, `${key} ${i}`)); near(of('twist')[0], twistModes(B)[0], 45, `${key} twist`); }
});
test('the solid model has settled: finer meshes barely move a deep short bar', () => {
  const m = material('jatoba'), L = 0.17, H = 0.029, low = (x) => { const s = Math.abs(x / L - 0.5) * 2 / 0.56; return s < 1 ? 0.018 * (1 - s * s) ** 2 : 0; }, run = (n, nz) => solidModes({ b: 0.04, lines: Array.from({ length: n + 1 }, (_, i) => i * L / n), top: () => H, bottom: low }, m, { nz, steps: 34 }).filter((q) => q.kind === 'bend')[0].f;
  near(run(36, 4), run(60, 8), 3.5, 'four elements'); assert.ok(Math.abs(cents(run(36, 2), run(60, 8))) > 5, 'two elements are known to be too few');
});
test('every material is physically possible', () => { for (const k of Object.keys(MATERIALS)) assert.ok(solidModes({ b: 0.05, lines: [0, 0.1, 0.2, 0.3, 0.4], top: () => 0.02, bottom: () => 0 }, material(k), { steps: 20 }).length > 2); assert.throws(() => material('cheese'), /unknown material/); });
test('the bounded solver finds the best corner', () => {
  const d = dice(3); for (let t = 0; t < 40; t++) {
    const n = 4, A = Array.from({ length: n }, () => Array.from({ length: n }, () => d.n())), Q = A.map((_, i) => A.map((__, j) => A.reduce((s, r) => s + r[i] * r[j], 0) + (i === j ? 0.1 : 0))), c = A.map(() => d.n() * 2), x = boxQP(Q, c, [0, 0, 0, 0], [1, 1, 1, 1]), v = (y) => y.reduce((s, a, i) => s + a * (Q[i].reduce((q, b, j) => q + b * y[j], 0) / 2 - c[i]), 0), best = v(x);
    assert.ok(x.every((a) => a >= -1e-12 && a <= 1 + 1e-12)); for (let k = 0; k < 400; k++) assert.ok(v(x.map((a) => Math.min(1, Math.max(0, a + d.n() * (k % 2 ? 0.3 : 0.01))))) >= best - 1e-9);
  }
});
