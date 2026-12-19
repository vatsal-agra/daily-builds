// Built-in example sketches (used by the web UI, the CLI and the tests).
// Each is drawn roughly and then pinned down by constraints — exactly how a
// user would build it — so loading one also exercises the solver.

import { Sketch } from './sketch.js';
import { solve } from './solver.js';

function rect(s, x0, y0, x1, y1) {
  const p = [s.addPoint(x0, y0), s.addPoint(x1, y0), s.addPoint(x1, y1), s.addPoint(x0, y1)];
  const l = p.map((_, i) => s.addLine(p[i], p[(i + 1) % 4]));
  s.addConstraint('horizontal', [l[0]]); s.addConstraint('horizontal', [l[2]]);
  s.addConstraint('vertical', [l[1]]); s.addConstraint('vertical', [l[3]]);
  return { p, l };
}

export const EXAMPLES = {
  bracket: {
    title: 'Mounting plate (fully constrained)',
    build() {
      const s = new Sketch();
      s.variables.set('w', '80');
      s.variables.set('pitch', 'w/2');
      const { p, l } = rect(s, 0, 0, 78, 52);
      s.addConstraint('fixed', [p[0]]);
      s.addConstraint('length', [l[0]], undefined, { expr: 'w' });
      s.addConstraint('length', [l[1]], 50);
      const h1 = s.addCircle(s.addPoint(22, 24), 7);
      const h2 = s.addCircle(s.addPoint(61, 27), 9);
      const c1 = s.entity(h1).c, c2 = s.entity(h2).c;
      s.addConstraint('hdistance', [p[0], c1], undefined, { expr: '(w - pitch)/2' });
      s.addConstraint('vdistance', [p[0], c1], 25);
      s.addConstraint('radius', [h1], 8);
      s.addConstraint('equal', [h1, h2]);
      s.addConstraint('horizontal', [c1, c2]);
      s.addConstraint('distance', [c1, c2], undefined, { expr: 'pitch' });
      return s;
    },
  },
  fourbar: {
    title: 'Four-bar linkage (trace the coupler point)',
    build() {
      const s = new Sketch();
      const A = s.addPoint(0, 0), D = s.addPoint(40, 0);
      const B = s.addPoint(6, 10), C = s.addPoint(38, 29), P = s.addPoint(30, 45);
      const ground = s.addLine(A, D), crank = s.addLine(A, B);
      const coupler = s.addLine(B, C), rocker = s.addLine(D, C);
      s.addLine(B, P); s.addLine(C, P);
      s.addConstraint('fixed', [A]); s.addConstraint('fixed', [D]);
      s.addConstraint('length', [crank], 12);
      s.addConstraint('length', [coupler], 40);
      s.addConstraint('length', [rocker], 30);
      s.addConstraint('distance', [B, P], 34);
      s.addConstraint('distance', [C, P], 20);
      s.addConstraint('angle', [ground, crank], 60, { id: 'drive' });
      return s;
    },
    locus: { driver: 'drive', point: 'p5', from: 0, to: 360, steps: 180 },
  },
  belt: {
    title: 'Belt drive (tangent lines)',
    build() {
      const s = new Sketch();
      const c1 = s.addCircle(s.addPoint(0, 0), 18);
      const c2 = s.addCircle(s.addPoint(72, 3), 11);
      const o1 = s.entity(c1).c, o2 = s.entity(c2).c;
      s.addConstraint('fixed', [o1]);
      s.addConstraint('radius', [c1], 20);
      s.addConstraint('radius', [c2], 10);
      s.addConstraint('horizontal', [o1, o2]);
      s.addConstraint('distance', [o1, o2], 70);
      const top = s.addLineXY(2, 19, 70, 11), bot = s.addLineXY(3, -19, 71, -9);
      for (const [ln, c, end] of [[top, c1, 'a'], [top, c2, 'b'], [bot, c1, 'a'], [bot, c2, 'b']]) {
        s.addConstraint('pointOnCircle', [s.entity(ln)[end], c]);
        s.addConstraint('tangent', [ln, c]);
      }
      return s;
    },
  },
  slot: {
    title: 'Obround slot (arcs + tangency)',
    build() {
      const s = new Sketch();
      const ca = s.addPoint(0, 0), cb = s.addPoint(40, 1);
      const t1 = s.addPoint(0, 9), t2 = s.addPoint(40, 11), b1 = s.addPoint(0, -9), b2 = s.addPoint(41, -10);
      const top = s.addLine(t1, t2), bot = s.addLine(b2, b1);
      const left = s.addArc(ca, t1, b1);
      const right = s.addArc(cb, b2, t2);
      s.addConstraint('fixed', [ca]);
      s.addConstraint('horizontal', [ca, cb]);
      s.addConstraint('distance', [ca, cb], 45);
      s.addConstraint('tangent', [top, left]); s.addConstraint('tangent', [top, right]);
      s.addConstraint('tangent', [bot, left]); s.addConstraint('tangent', [bot, right]);
      s.addConstraint('radius', [left], 10);
      s.addConstraint('equal', [left, right]);
      return s;
    },
  },
  triangle: {
    title: 'Loose triangle (drag me — 3 DOF left)',
    build() {
      const s = new Sketch();
      const a = s.addPoint(0, 0), b = s.addPoint(50, 0), c = s.addPoint(20, 35);
      const ab = s.addLine(a, b); s.addLine(b, c); s.addLine(c, a);
      s.addConstraint('fixed', [a]);
      s.addConstraint('length', [ab], 50);
      return s;
    },
  },
};

export function loadExample(name) {
  const ex = EXAMPLES[name];
  if (!ex) throw new Error(`unknown example "${name}" (have: ${Object.keys(EXAMPLES).join(', ')})`);
  const s = ex.build();
  const rep = solve(s);
  if (!rep.ok) throw new Error(`example ${name} failed to solve: ${rep.error ?? 'residual ' + rep.residual}`);
  return s;
}
