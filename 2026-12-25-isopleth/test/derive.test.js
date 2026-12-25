import test from 'node:test'; import assert from 'node:assert/strict';
import { Problem } from '../src/problem.js'; import { derive, factorCore } from '../src/derive.js'; import { rng, det3 } from '../src/linalg.js'; import { compile, show } from '../src/expr.js';
import { spec } from './helpers.js';
const D = (f, r) => { const p = new Problem(spec(f, r)); return { p, d: derive(p) }; };

test('printed determinants equal the formula: evaluated from their text, zero on the surface and not off it', () => {
  for (const [f, r] of [['x^2+p*x+q=0', { p: '-10..10', q: '-10..10', x: '0.1..10' }], ['W = 13.12+0.6215*T-11.37*v^0.16+0.3965*T*v^0.16', { T: '-40..10', v: '5..100' }], ['1/f=1/u+1/v', { u: '10..100', v: '10..100', f: '5..50' }], ['w=u*sqrt(u+v)', { u: '1..5', v: '1..5' }]]) {
    const { p, d } = D(f, r), c = d.charts.find(q => q.source === 'direct'); assert.ok(c, f);
    const M = c.rows.map(q => q.map(e => compile(e, p.names))), at = x => det3(...M.map(q => q.map(e => e(x))));
    for (const x of p.sample(40, 5)) { const y = x.slice(); y[2] = p.t(2, (p.s(2, x[2]) + 0.5) % 1); assert.ok(Math.abs(at(x)) < 1e-8 * Math.abs(at(y)) + 1e-9, `${f}: ${at(x)} vs ${at(y)}`); }
  }
});
test('the quadratic gives the textbook determinant', () => { const { d } = D('x^2+p*x+q=0', { p: '-10..10', q: '-10..10', x: '0.1..10' }); assert.deepEqual(d.charts[0].rows.map(r => r.map(e => show(e))), [['1', 'p', '0'], ['0', 'q', '1'], ['x', '-x^2', '1']]); });
test('random cores of every rank are factored; a non-determinant core is refused', () => {
  const r = rng(9), mat = n => Array.from({ length: 3 }, () => Array.from({ length: n }, () => r() * 2 - 1)), col = (G, i) => G.map(q => q[i]);
  const build = G => Array.from({ length: G[0][0].length }, (_, i) => Array.from({ length: G[1][0].length }, (_, j) => Array.from({ length: G[2][0].length }, (_, k) => det3(col(G[0], i), col(G[1], j), col(G[2], k)))));
  for (const dims of [[2, 2, 2], [2, 2, 3], [2, 3, 2], [3, 2, 2], [2, 3, 3], [3, 2, 3], [3, 3, 2], [3, 3, 3]]) for (let t = 0; t < 40; t++) {
    const C = build(dims.map(mat)), f = factorCore(C); assert.ok(f.ok, `${dims} ${f.reason}`);
    for (const G of f.solutions) build(G).forEach((a, i) => a.forEach((b, j) => b.forEach((v, k) => assert.ok(Math.abs(v - C[i][j][k]) < 1e-6, `${dims}: ${v} ${C[i][j][k]}`))));
    if (Math.max(...dims) === 3) { const X = C.map(a => a.map(b => b.map(v => v + 0.05 * (r() - 0.5)))); assert.equal(factorCore(X).ok, false, `perturbed ${dims}`); }
  }
});
test('random determinants, multiplied out, are recovered and perturbed ones are refused', () => {
  const r = rng(12), pick = a => a[Math.floor(r() * a.length)], c = () => Math.floor(r() * 9) - 4 || 1, lin = v => `(${c()}+${c()}*${pick([v, `${v}^2`, `sqrt(${v})`, `ln(${v})`, `1/${v}`, `exp(${v}/3)`, `${v}^3`])})`; let n = 0, m = 0;
  for (let t = 0; t < 60; t++) {
    const [A, B, C] = ['u', 'v', 'w'].map(v => [lin(v), lin(v), r() < 0.5 ? '1' : lin(v)]), f = `${A[0]}*(${B[1]}*${C[2]}-${B[2]}*${C[1]})-${A[1]}*(${B[0]}*${C[2]}-${B[2]}*${C[0]})+${A[2]}*(${B[0]}*${C[1]}-${B[1]}*${C[0]})`, R = { u: '1..4', v: '1..4', w: '1..4' };
    const go = (s, ok) => { let q; try { q = D(s, R); } catch (e) { return 0; } assert.equal(q.d.charts.length > 0, ok, s + JSON.stringify(q.d.log.map(l => l.reason))); return 1; }; // ranges may not meet the surface
    n += go(f + '=0', true); m += go(f + '+u*v*w/7+sqrt(u+v+w)=0', false);
  }
  assert.ok(n > 25 && m > 25, `${n} ${m}`);
});
test('Saint-Robert route finds hidden sums that the tensor route cannot', () => {
  const { d } = D('w=(u+v)/(1-u*v)', { u: '0..0.6', v: '0..0.6' }); assert.equal(d.log[0].ok, false); assert.match(d.log[0].reason, /hyperdeterminant/); assert.ok(d.additive.ok); assert.equal(d.additive.exprs.map(e => show(e)).join(), '-atan(u),-atan(v),atan(w)');
  assert.ok(D('w=u*v+sin(u*v)', { u: '1..1.5', v: '1..1.5' }).d.additive.ok); assert.ok(D('w=sqrt(a^2+b^2+c^2)', { a: '0..5', b: '0..5', c: '0..5' }).d.additive.ok); assert.equal(D('q=(a-b)*c', { a: '10..20', b: '0..5', c: '1..10' }).d.additive.ok, false);
});
test('a variable that cancels is named', () => assert.throws(() => D('w=u+v-v+t', { u: '1..2', v: '1..2', t: '1..2' }), /v cancels/));
