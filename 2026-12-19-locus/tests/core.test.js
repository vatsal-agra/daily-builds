import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sketch, SketchError } from '../src/sketch.js';
import { CONSTRAINTS } from '../src/constraints.js';
import { solve, dragPoint } from '../src/solver.js';
import { analyze } from '../src/analysis.js';
import { EXAMPLES, loadExample } from '../src/examples.js';

const near = (a, b, tol = 1e-7, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a}`);

// A sketch containing one of every entity, used to exercise every constraint kind
function zoo() {
  const s = new Sketch();
  const ids = {
    p1: s.addPoint(1, 2), p2: s.addPoint(7, 3.5), p3: s.addPoint(-2, 6),
    l1: s.addLineXY(0, 0, 10, 1), l2: s.addLineXY(2, 5, 9, 9),
    c1: s.addCircle(s.addPoint(20, 4), 3), c2: s.addCircle(s.addPoint(28, 6), 2),
    a1: null,
  };
  ids.a1 = s.addArc(s.addPoint(-10, 0), s.addPoint(-6, 0.5), s.addPoint(-10, 4.2));
  return { s, ids };
}

function instances(ids) {
  const { p1, p2, p3, l1, l2, c1, c2, a1 } = ids;
  return [
    ['coincident', [p1, p2]], ['fixed', [p1]], ['horizontal', [l1]], ['horizontal', [p1, p2]],
    ['vertical', [l2]], ['vertical', [p1, p3]], ['parallel', [l1, l2]], ['perpendicular', [l1, l2]],
    ['collinear', [l1, l2]], ['distance', [p1, p2], 5], ['hdistance', [p1, p2], 4], ['vdistance', [l2], 2],
    ['length', [l1], 12], ['equal', [l1, l2]], ['equal', [c1, a1]], ['radius', [c1], 5], ['radius', [a1], 2],
    ['diameter', [c2], 6], ['angle', [l1, l2], 30], ['pointOnLine', [p3, l1]], ['pointOnCircle', [p3, c1]],
    ['pointOnCircle', [p2, a1]], ['midpoint', [p3, l2]], ['symmetric', [p1, p2, l1]], ['concentric', [c1, a1]],
    ['tangent', [l1, c1]], ['tangent', [l2, a1]], ['tangent', [c1, c2]], ['pointLineDistance', [p3, l1], 3],
  ];
}

test('every constraint kind has a Jacobian that matches finite differences', () => {
  const kindsSeen = new Set();
  for (const [kind, refs, value] of instances(zoo().ids)) {
    const { s } = zoo();
    s.addConstraint(kind, refs, value);
    kindsSeen.add(kind);
    const x = s.params.slice();
    const eqs = s.equations(x).filter((e) => e.owner.startsWith('k'));
    assert.ok(eqs.length > 0, kind);
    for (let p = 0; p < x.length; p++) {
      const h = 1e-6;
      const xp = x.slice(); xp[p] += h;
      const xm = x.slice(); xm[p] -= h;
      const fp = s.equations(xp).filter((e) => e.owner.startsWith('k'));
      const fm = s.equations(xm).filter((e) => e.owner.startsWith('k'));
      eqs.forEach((e, i) => {
        const fd = (fp[i].r - fm[i].r) / (2 * h);
        near(e.g.get(p) ?? 0, fd, 1e-5 * Math.max(1, Math.abs(fd)), `${kind} d/dp${p}`);
      });
    }
  }
  assert.deepEqual([...kindsSeen].sort(), Object.keys(CONSTRAINTS).sort(), 'every kind covered');
});

test('every constraint kind can be satisfied by the solver from a rough start', () => {
  for (const [kind, refs, value] of instances(zoo().ids)) {
    const { s } = zoo();
    s.addConstraint(kind, refs, value);
    const rep = solve(s);
    assert.ok(rep.ok, `${kind} failed: residual ${rep.residual}`);
    for (const e of s.equations()) near(e.r, 0, 1e-8, kind);
  }
});

test('rectangle: DOF counting through to fully constrained', () => {
  const s = new Sketch();
  const p = [s.addPoint(0, 0), s.addPoint(10, 1), s.addPoint(11, 6), s.addPoint(-1, 5)];
  const l = p.map((_, i) => s.addLine(p[i], p[(i + 1) % 4]));
  assert.equal(analyze(s).dof, 8);
  s.addConstraint('horizontal', [l[0]]); s.addConstraint('horizontal', [l[2]]);
  s.addConstraint('vertical', [l[1]]); s.addConstraint('vertical', [l[3]]);
  assert.ok(solve(s).ok);
  assert.equal(analyze(s).dof, 4);
  s.addConstraint('fixed', [p[0]]);
  s.addConstraint('length', [l[0]], 40);
  s.addConstraint('length', [l[1]], 20);
  assert.ok(solve(s).ok);
  const a = analyze(s);
  assert.equal(a.dof, 0);
  assert.equal(a.status, 'fully constrained');
  const [x0, y0] = s.point(p[0]);
  const [x2, y2] = s.point(p[2]);
  near(x2 - x0, 40); near(y2 - y0, 20);
  for (const e of s.entities.values()) assert.equal(a.entityStatus.get(e.id), 'fully');
});

test('redundant vs conflicting constraint groups are told apart', () => {
  const s = new Sketch();
  const p = [s.addPoint(0, 0), s.addPoint(10, 0), s.addPoint(10, 5), s.addPoint(0, 5)];
  const l = p.map((_, i) => s.addLine(p[i], p[(i + 1) % 4]));
  ['horizontal', 'vertical', 'horizontal', 'vertical'].forEach((k, i) => s.addConstraint(k, [l[i]]));
  s.addConstraint('length', [l[1]], 5);
  const red = s.addConstraint('length', [l[3]], 5);
  assert.ok(solve(s).ok);
  let a = analyze(s);
  assert.equal(a.redundant.length, 1);
  assert.equal(a.redundant[0].culprit, red);
  assert.equal(a.conflicting.length, 0);
  s.setValue(red, 7);
  const rep = solve(s);
  assert.equal(rep.ok, false);
  near(s.point(p[2])[1], 5, 1e-12, 'failed solve must not move geometry');
  solve(s, { keepOnFail: true });
  a = analyze(s);
  assert.equal(a.status, 'conflicting');
  assert.ok(a.conflicting[0].constraints.includes(red));
});

test('minimum-norm solving: an under-constrained sketch moves as little as possible', () => {
  const s = new Sketch();
  const a = s.addPoint(0, 0), b = s.addPoint(10, 0);
  s.addConstraint('distance', [a, b], 12);
  assert.ok(solve(s).ok);
  // symmetric stretch: each end moves by 1, nothing moves sideways
  near(s.point(a)[0], -1); near(s.point(b)[0], 11);
  near(s.point(a)[1], 0); near(s.point(b)[1], 0);
});

test('dragging: the rest of the sketch yields to the dragged point', () => {
  const s = new Sketch();
  const a = s.addPoint(0, 0), b = s.addPoint(10, 0), c = s.addPoint(5, 8);
  s.addLine(a, b); s.addLine(b, c);
  s.addConstraint('fixed', [a]);
  s.addConstraint('distance', [a, b], 10);
  s.addConstraint('distance', [b, c], 9);
  const rep = dragPoint(s, c, 3, 12);
  assert.ok(rep.ok);
  // c reaches the target if it can; b swings on its circle around a
  const [cx, cy] = s.point(c);
  near(Math.hypot(cx - 3, cy - 12), 0, 1e-3);
  const [bx, by] = s.point(b);
  near(Math.hypot(bx, by), 10, 1e-9);
  near(Math.hypot(cx - bx, cy - by), 9, 1e-9);
  // dragging a fixed point is refused gracefully: it stays put
  const r2 = dragPoint(s, a, 50, 50);
  assert.ok(r2.ok);
  near(s.point(a)[0], 0, 1e-9); near(s.point(a)[1], 0, 1e-9);
});

test('all examples solve; the engineered ones are exactly fully constrained', () => {
  for (const name of Object.keys(EXAMPLES)) {
    const s = loadExample(name);
    const a = analyze(s);
    assert.equal(a.conflicting.length, 0, name);
    assert.equal(a.redundant.length, 0, name);
    if (name === 'triangle') assert.equal(a.dof, 3);
    else assert.equal(a.dof, 0, name);
  }
});

test('tangency picks the side the geometry is drawn on', () => {
  const s = new Sketch();
  const l = s.addLineXY(0, 0, 10, 0);
  const below = s.addCircle(s.addPoint(5, -4), 2);
  s.addConstraint('tangent', [l, below]);
  assert.ok(solve(s).ok);
  const [cx, cy] = s.point(s.entity(below).c);
  const [ax, ay] = s.point(s.entity(l).a), [bx, by] = s.point(s.entity(l).b);
  const sd = ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / Math.hypot(bx - ax, by - ay);
  assert.ok(sd < 0, 'circle stays below the line');
  near(-sd, s.radius(below), 1e-9);
  // internal circle–circle tangency
  const big = s.addCircle(s.addPoint(40, 0), 10);
  const small = s.addCircle(s.addPoint(43, 0), 4);
  s.addConstraint('tangent', [big, small]);
  assert.ok(solve(s).ok);
  const d = Math.hypot(...[0, 1].map((i) => s.point(s.entity(big).c)[i] - s.point(s.entity(small).c)[i]));
  near(d, s.radius(big) - s.radius(small), 1e-9);
});

test('model validation errors are clear', () => {
  const s = new Sketch();
  const p = s.addPoint(0, 0);
  const l = s.addLineXY(0, 0, 1, 1);
  assert.throws(() => s.addConstraint('tangent', [p, l]), /Tangent needs/);
  assert.throws(() => s.addConstraint('nope', [p]), /unknown constraint kind/);
  assert.throws(() => s.addConstraint('length', [l], -3), /must not be negative/);
  assert.throws(() => s.addConstraint('length', [l], 'abc'), /finite number/);
  assert.throws(() => s.addLine(p, p), /two distinct points/);
  assert.throws(() => s.addCircle(p, 0), /positive/);
  assert.throws(() => s.addPoint(NaN, 0), SketchError);
  assert.throws(() => s.addConstraint('equal', [l, l]), /twice|needs/);
});

test('removing a point cascades to lines and constraints that use it', () => {
  const s = new Sketch();
  const a = s.addPoint(0, 0), b = s.addPoint(5, 0), c = s.addPoint(5, 5);
  const l1 = s.addLine(a, b), l2 = s.addLine(b, c);
  const k = s.addConstraint('perpendicular', [l1, l2]);
  const circ = s.addCircle(b, 2);
  const removed = s.remove(b);
  for (const id of [b, l1, l2, k, circ]) assert.ok(removed.includes(id), id);
  assert.ok(s.entities.has(a) && s.entities.has(c));
  assert.equal(s.constraints.size, 0);
});

test('JSON round trip preserves geometry, constraints and ids', () => {
  const s = loadExample('belt');
  const t = Sketch.fromJSON(JSON.stringify(s.toJSON()));
  const norm = (j) => ({ ...j, entities: [...j.entities].sort((a, b) => a.id.localeCompare(b.id)) });
  assert.deepEqual(norm(t.toJSON()), norm(s.toJSON()));
  const id = t.addPoint(1, 1);
  assert.ok(!s.entities.has(id) && !t.toJSON().entities.slice(0, -1).some((e) => e.id === id), 'fresh ids do not collide');
  assert.throws(() => Sketch.fromJSON('{"entities": 5}'), /not a Locus sketch/);
  assert.throws(() => Sketch.fromJSON('nope'), /not valid JSON/);
  assert.throws(() => Sketch.fromJSON({ entities: [{ id: 'p1', type: 'point', x: 0, y: 0 }, { id: 'p1', type: 'point', x: 1, y: 0 }] }), /duplicate/);
});
