import test from 'node:test'; import assert from 'node:assert/strict';
import { GALLERY } from '../src/gallery.js'; import { graduate } from '../src/ticks.js'; import { readChart } from '../src/read.js';
import { design, draw, spec } from './helpers.js';
test('every geometry of a product reads correctly', () => { const d = design(spec('w=u*v', { u: '1..10', v: '1..10' })); assert.deepEqual([...new Set(d.charts.map(c => c.style))].sort(), ['conic', 'parallel', 'straight', 'triangle']); d.charts.forEach((c, k) => { const v = draw(d, k).check; assert.ok(v.max < 1e-9 && v.missed === 0, c.style); }); });
test('six variables through three pivots', () => { const d = design(spec('w=a*b*c*d/f', { a: '1..10', b: '1..10', c: '1..10', d: '1..10', f: '1..10' })), c = d.charts[0]; assert.equal(c.pivots.length, 3); assert.equal(c.steps.length, 4); assert.ok(draw(d).check.max < 1e-9); });
test('a quadratic shows both roots', () => { const d = design(GALLERY.quadratic), p = d.problem, i = p.names.indexOf('x'), x = p.names.map(n => ({ p: -5, q: 6, x: 0 }[n])), r = readChart(p, d.charts[0], x, i).readings.map(q => q.value.toFixed(6)); assert.deepEqual(r, ['2.000000', '3.000000']); });
test('formulas without a usable chart are refused, false crossings are reported', () => {
  assert.throws(() => design(spec('w=sin(u*v)+u', { u: '0.5..2', v: '0.5..2' })), /no usable nomogram.*off by up to/); assert.throws(() => design(spec('q=(a-b)*c', { a: '10..20', b: '0..5', c: '1..10' })), /sum of one-variable functions/);
  const r = draw(design(spec('w=u*sqrt(u+v)', { u: '-1..3', v: '2..5' }))); assert.ok(r.check.ghosts > 0); assert.match(r.svg, /false solution/);
});
test('graduation: exact multiples, no crowding, ends marked', () => {
  for (const [f, r] of [['w=u*v', { u: '0.001..1000', v: '0.01..100' }], ['w=u+v', { u: '1.0001..1.0002', v: '5..5.0001' }], ['1/w=1/u+1/v', { u: '1..1000', v: '1..1000', w: '0.5..500' }]]) {
    const d = design(spec(f, r)); for (const s of d.charts[0].scales) { const t = graduate(d.problem, s), P = t.map(o => s.pos(o.t)), v = d.problem.v[s.i]; for (let i = 1; i < P.length; i++) { const g = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); assert.ok(g > 0.6 && g < 14, `${f} ${v.name} ${t[i].t}: ${g}`); } assert.ok(Math.abs(t.at(-1).t / v.hi - 1) < 1e-9 && Math.abs(t[0].t / v.lo - 1) < 1e-9, `${f} ${v.name} ends`); }
  }
});
test('text is escaped', () => assert.doesNotMatch(draw(design('title: <script>x</script>\nw=u*v\nu:1..2 <b>\nv:1..2')).svg, /<script|<b>/));
