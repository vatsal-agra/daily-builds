// Regression tests for the Phase 3 adversarial review findings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sketch } from '../src/sketch.js';
import { solve, drag } from '../src/solver.js';
import { analyze } from '../src/analysis.js';
import { applyExpressions } from '../src/expr.js';
import { toSVG, toDXF } from '../src/io.js';

test('#2 ids with markup are rejected on load', () => {
  assert.throws(() => Sketch.fromJSON({ entities: [{ id: 'p"><img src=x onerror=alert(1)>', type: 'point', x: 0, y: 0 }] }), /invalid id/);
  assert.throws(() => Sketch.fromJSON({ entities: [{ id: 'p1', type: 'point', x: 0, y: 0 }], constraints: [{ id: 'k<b>', kind: 'fixed', refs: ['p1'] }] }), /invalid id/);
});

test('#3 a circle radius can never be solved to a non-positive value', () => {
  const s = new Sketch();
  const c = s.addCircle(s.addPoint(0, 0), 10);
  s.addConstraint('fixed', [s.entity(c).c]);
  const l = s.addLineXY(-20, 10, 20, 10);
  s.addConstraint('horizontal', [l]);
  s.addConstraint('tangent', [l, c]);
  assert.ok(solve(s).ok);
  const ln = s.entity(l);
  // drag the line down through and past the centre
  for (let y = 10; y >= -12; y -= 2) {
    const a = s.entity(ln.a), b = s.entity(ln.b);
    drag(s, new Map([[a.y, y], [b.y, y]]));
    assert.ok(s.radius(c) > 0, `radius ${s.radius(c)} at y=${y}`);
  }
  assert.doesNotThrow(() => s.clone());
  const rep = (() => { const t = s.clone(); t.addConstraint('radius', [c], 5); t.setValue([...t.constraints.keys()].pop(), 5); return solve(t); })();
  assert.ok(rep.ok);
});

test('#5/#7 perpendicular on parallel lines rotates without teleporting', () => {
  const s = new Sketch();
  const l1 = s.addLineXY(0, 0, 100, 0), l2 = s.addLineXY(0, 50, 100, 50);
  s.addConstraint('fixed', [s.entity(l1).a]); s.addConstraint('fixed', [s.entity(l1).b]);
  s.addConstraint('perpendicular', [l1, l2]);
  assert.ok(solve(s).ok);
  const [a, b] = [s.point(s.entity(l2).a), s.point(s.entity(l2).b)];
  assert.ok(Math.abs(a[0] - b[0]) < 1e-8, 'vertical');
  assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1]) < 150, 'no wild stretching');
  // and parallel back again from exactly perpendicular
  const t = new Sketch();
  const m1 = t.addLineXY(0, 0, 10, 0), m2 = t.addLineXY(0, 5, 0, 15);
  t.addConstraint('parallel', [m1, m2]);
  assert.ok(solve(t).ok);
});

test('#6 an angle dimension has a single root (no 180° flip)', () => {
  const s = new Sketch();
  const g = s.addLineXY(0, 0, 10, 0), r = s.addLineXY(0, 0, 7, 7);
  s.addConstraint('fixed', [s.entity(g).a]); s.addConstraint('fixed', [s.entity(g).b]);
  s.addConstraint('coincident', [s.entity(g).a, s.entity(r).a]);
  const k = s.addConstraint('angle', [g, r]);
  for (const v of [10, 100, 170, 194, 260, 350, -30]) {
    s.setValue(k, v);
    assert.ok(solve(s).ok, `angle ${v}`);
    const [ax, ay] = s.point(s.entity(r).a), [bx, by] = s.point(s.entity(r).b);
    const got = ((Math.atan2(by - ay, bx - ax) * 180) / Math.PI + 360) % 360;
    assert.ok(Math.abs(got - ((v % 360) + 360) % 360) < 1e-6, `asked ${v}, got ${got}`);
  }
});

test('#8 zero distances/lengths are rejected with a hint', () => {
  const s = new Sketch();
  const p = s.addPoint(0, 0), q = s.addPoint(3, 4);
  assert.throws(() => s.addConstraint('distance', [p, q], 0), /Coincident/);
  const l = s.addLine(p, q);
  const k = s.addConstraint('length', [l], 5);
  assert.throws(() => s.setValue(k, 0), /greater than zero/);
  s.constraints.get(k).expr = '5 - 5';
  assert.match(applyExpressions(s).error, /zero/);
});

test('#9 malformed side/at fields are dropped and recomputed', () => {
  const s = Sketch.fromJSON({
    entities: [{ id: 'p1', type: 'point', x: 0, y: 0 }, { id: 'p2', type: 'point', x: 5, y: 0 }],
    constraints: [
      { id: 'k1', kind: 'hdistance', refs: ['p1', 'p2'], value: 5, side: 'x' },
      { id: 'k2', kind: 'fixed', refs: ['p1'], at: 'zz' },
      { id: 'k3', kind: 'hdistance', refs: ['p1', 'p2'], value: 5, side: 5 },
    ],
  });
  assert.equal(s.constraints.get('k1').side, 1);
  assert.deepEqual(s.constraints.get('k2').at, [0, 0]);
  assert.equal(s.constraints.get('k3').side, 1);
  assert.ok(solve(s).ok);
});

test('#10 huge nextId or numeric-looking ids never cause collisions', () => {
  const s = Sketch.fromJSON({ nextId: 2 ** 53, entities: [] });
  const a = s.addPoint(0, 0), b = s.addPoint(1, 1);
  assert.notEqual(a, b);
  assert.equal(s.entities.size, 2);
  const t = Sketch.fromJSON({ entities: [{ id: 'p5', type: 'point', x: 0, y: 0 }], nextId: 5 });
  const c = t.addPoint(2, 2);
  assert.notEqual(c, 'p5');
  assert.equal(t.entities.size, 2);
});

test('#11 degenerate (non-finite) constraints are reported, never "redundant"', () => {
  const s = new Sketch();
  const p = s.addPoint(0, 0);
  const c = s.addCircle(s.addPoint(0, 0), 5);
  s.addConstraint('fixed', [p]);
  // force a NaN residual through a corrupted value
  const k = s.addConstraint('radius', [c], 5);
  s.constraints.get(k).value = NaN;
  const a = analyze(s);
  assert.equal(a.status, 'conflicting');
  assert.ok(a.conflicting.some((g) => g.constraints.includes(k)));
});

test('#14/#15 loader type checks and atomic expressions', () => {
  assert.throws(() => Sketch.fromJSON({ entities: [], constraints: {} }), /must be an array/);
  assert.throws(() => Sketch.fromJSON({ entities: [], variables: [] }), /must be an object/);
  const s = new Sketch();
  const l1 = s.addLineXY(0, 0, 5, 0), l2 = s.addLineXY(0, 1, 5, 1);
  const k1 = s.addConstraint('length', [l1], undefined, { expr: '7' });
  s.addConstraint('length', [l2], undefined, { expr: '-1' });
  const before = s.constraints.get(k1).value;
  assert.equal(applyExpressions(s).ok, false);
  assert.equal(s.constraints.get(k1).value, before, 'nothing written on failure');
});

test('#17 a full-turn arc exports as a circle', () => {
  const s = new Sketch();
  const c = s.addPoint(0, 0), a = s.addPoint(5, 0), b = s.addPoint(5, 0.001);
  s.addArc(c, a, b);
  s.addConstraint('coincident', [a, b]);
  assert.ok(solve(s).ok);
  assert.match(toSVG(s), /<circle /);
  assert.match(toDXF(s), /\nCIRCLE\n/);
});

test('#19 prototype names are not built-ins', () => {
  const s = new Sketch();
  const l = s.addLineXY(0, 0, 5, 0);
  s.variables.set('constructor', '4');
  s.addConstraint('length', [l], undefined, { expr: 'constructor * 2' });
  const r = applyExpressions(s);
  assert.ok(r.ok, r.error);
  assert.equal(s.constraints.values().next().value.value, 8);
  s.variables.clear();
  s.constraints.values().next().value.expr = 'toString * 2';
  assert.match(applyExpressions(s).error, /unknown name "toString"/);
});
