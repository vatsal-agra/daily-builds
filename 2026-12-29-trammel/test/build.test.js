import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMech, solve } from '../src/mech.js';
import { plan, planAt, cutSvg, cutDxf, instructions, conflicts, stack, options, parts } from '../src/build.js';
import { LIBRARY } from '../src/library.js';
import { randomMech, rng, paintCheck, readCut } from './util.js';

const check = (p, n = 60) => paintCheck(p, cutSvg(p), instructions(p), solve, n, 0.9);
test('classic machines: no two parts share a pixel in the exported files', () => {
  for (const k of Object.keys(LIBRARY)) { const p = plan(parseMech(LIBRARY[k])), r = check(p, 90); assert.equal(r.bad, null, k); assert.ok(r.gapFit < 0.01, `${k}: holes miss pins by ${r.gapFit}`); }
});
test('random machines: the same', () => {
  const R = rng(21); let done = 0;
  for (let i = 0; i < 9; i++) { const p = plan(randomMech(R, i % 4)); if (!p) continue; done++; assert.equal(check(p).bad, null); }
  assert.ok(done >= 7);
});
test('the pixel test does catch a wrong stacking', () => {
  const p = plan(parseMech(LIBRARY.jansen)); let caught = 0;
  const free = p.bodies.filter((b) => !b.ground), l = free.map((b) => b.layer);
  for (let i = 0; i < free.length - 1; i++) { if (l[i] === l[i + 1]) continue; free[i].layer = l[i + 1]; if (check(p, 40).bad) caught++; free[i].layer = l[i]; }
  assert.ok(caught >= 3, `caught ${caught}`);
});
test('layer search agrees with trying every assignment', () => {
  const R = rng(8), o = options({ maxLayers: 5 }); let yes = 0, no = 0;
  for (let i = 0; i < 40; i++) {
    const c = conflicts(randomMech(R, i % 3), o), n = c.moving.length, s = stack(c, o); let best = Infinity;
    for (let code = 0; code < 5 ** n; code++) {
      const L = new Map(); let x = code, top = 0; for (const b of c.moving) { const l = 1 + x % 5; L.set(b.id, l); x = Math.floor(x / 5); top = Math.max(top, l); }
      if (top >= best) continue;
      const span = c.bolts.map((t) => { const l = t.on.map((q) => L.get(q)); return [t.fixed ? 0 : Math.min(...l) - 1, t.pen ? 99 : Math.max(...l) + 1]; });
      const fine = span.every((q, k) => (c.bolts[k].fixed || q[0] >= 1) && c.moving.every((b, j) => !(c.pb[k][j] && L.get(b.id) >= q[0] && L.get(b.id) <= q[1])) && span.every((r, j) => j === k || !c.pp[k][j] || q[0] > r[1] || r[0] > q[1]))
        && c.moving.every((a, j) => c.moving.every((b, k) => k <= j || L.get(a.id) !== L.get(b.id) || !c.bb(a.id, b.id)));
      if (fine) best = top;
    }
    assert.equal(s ? s.layers : Infinity, best); if (s) yes++; else no++;
  }
  assert.ok(yes > 5 && no > 0, `${yes} ${no}`);
});
test('a drag link can never be stacked, and too small a machine is enlarged', () => {
  assert.equal(plan(parseMech('ground O 0 0\nground C 40 0\ncrank A on O 100\njoint B on A 90 and C 95 left\npoint P on A B 45 40')), null);
  const small = LIBRARY.hoeken.replace(/ground C 40/, 'ground C 8').replace('on O 20', 'on O 4').replace('A 50 and C 50', 'A 10 and C 10').replace('B 100', 'B 20');
  assert.equal(planAt(parseMech(small)), null); const p = plan(parseMech(small)); assert.ok(p.scale > 1.2 && p.scale < 4); assert.equal(check(p).bad, null);
});
test('DXF and SVG describe the same parts; nothing overlaps on the sheet', () => {
  const p = plan(parseMech(LIBRARY.jansen)), svg = readCut(cutSvg(p)), dxf = cutDxf(p).split('\n');
  const circles = dxf.filter((v, i) => v === 'CIRCLE' && dxf[i - 1] === '0').length, list = parts(p).list;
  assert.equal(svg.length, list.length); assert.equal(circles, list.reduce((s, q) => s + q.holes.length + (q.out[0].circle ? 1 : 0), 0)); assert.equal(dxf.length % 2, 1);
  const box = svg.map((q) => [Math.min(...q.poly.map((v) => v[0])), Math.min(...q.poly.map((v) => v[1])), Math.max(...q.poly.map((v) => v[0])), Math.max(...q.poly.map((v) => v[1]))]);
  box.forEach((a, i) => box.forEach((b, j) => { if (i < j) assert.ok(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1], `${svg[i].name} and ${svg[j].name}`); }));
});
test('impossible workshop settings are explained', () => {
  const m = parseMech(LIBRARY.hoeken);
  for (const [o, re] of [[{ thickness: 1 }, /nut/], [{ half: 2 }, /less than 1 mm/], [{ bolt: 3, head: 2 }, /needs at least/], [{ pen: NaN }, /positive/]]) assert.throws(() => plan(m, o), re);
  for (const bolt of [2, 4, 5]) { const p = plan(m, { bolt, thickness: 5 }); assert.ok(p && p.opts.head >= 1.07 * bolt); }
});
