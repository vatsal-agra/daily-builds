// The constraint catalogue. Each kind declares the entity signatures it
// accepts, whether it carries a numeric value (a *dimension*), and its
// residual equations written over Duals (see dual.js). A residual is zero
// exactly when the constraint holds; all are scaled in sketch length units
// (or dimensionless sines for angular ones) so no single kind dominates.

import {
  sub, add, mul, div, scale, norm, cross, dot, vsub, vadd, vscale, constant,
} from './dual.js';

const CIRC = ['circle', 'arc'];

// Signed distance from point p to the infinite line through a, b
function signedDist(p, a, b) {
  const u = vsub(b, a);
  return div(cross(u, vsub(p, a)), norm(u));
}

const sign = (v) => (v < 0 ? -1 : 1);

export const CONSTRAINTS = {
  coincident: {
    label: 'Coincident', sigs: [['point', 'point']],
    eqs: (k, c) => { const [p, q] = c.refs.map(k.P); return [sub(p[0], q[0]), sub(p[1], q[1])]; },
  },
  fixed: {
    label: 'Fixed', sigs: [['point']],
    init: (k, c) => { if (!c.at) { const p = k.P(c.refs[0]); c.at = [p[0].v, p[1].v]; } },
    eqs: (k, c) => { const p = k.P(c.refs[0]); return [sub(p[0], c.at[0]), sub(p[1], c.at[1])]; },
  },
  horizontal: {
    label: 'Horizontal', sigs: [['line'], ['point', 'point']],
    eqs: (k, c) => { const [a, b] = k.ends(c.refs); return [sub(a[1], b[1])]; },
  },
  vertical: {
    label: 'Vertical', sigs: [['line'], ['point', 'point']],
    eqs: (k, c) => { const [a, b] = k.ends(c.refs); return [sub(a[0], b[0])]; },
  },
  parallel: {
    label: 'Parallel', sigs: [['line', 'line']],
    eqs: (k, c) => {
      const u = k.dir(c.refs[0]), w = k.dir(c.refs[1]);
      return [div(cross(u, w), mul(norm(u), norm(w)))];
    },
  },
  perpendicular: {
    label: 'Perpendicular', sigs: [['line', 'line']],
    eqs: (k, c) => {
      const u = k.dir(c.refs[0]), w = k.dir(c.refs[1]);
      return [div(dot(u, w), mul(norm(u), norm(w)))];
    },
  },
  collinear: {
    label: 'Collinear', sigs: [['line', 'line']],
    eqs: (k, c) => {
      const [a, b] = k.ends([c.refs[0]]);
      const [p, q] = k.ends([c.refs[1]]);
      return [signedDist(p, a, b), signedDist(q, a, b)];
    },
  },
  distance: {
    label: 'Distance', value: 'length', sigs: [['point', 'point']],
    eqs: (k, c) => { const [p, q] = c.refs.map(k.P); return [sub(norm(vsub(q, p)), k.val(c))]; },
  },
  hdistance: {
    label: 'Horizontal distance', value: 'length', sigs: [['point', 'point'], ['line']],
    init: (k, c) => { if (!c.side) { const [a, b] = k.ends(c.refs); c.side = sign(b[0].v - a[0].v); } },
    eqs: (k, c) => { const [a, b] = k.ends(c.refs); return [sub(scale(sub(b[0], a[0]), c.side), k.val(c))]; },
  },
  vdistance: {
    label: 'Vertical distance', value: 'length', sigs: [['point', 'point'], ['line']],
    init: (k, c) => { if (!c.side) { const [a, b] = k.ends(c.refs); c.side = sign(b[1].v - a[1].v); } },
    eqs: (k, c) => { const [a, b] = k.ends(c.refs); return [sub(scale(sub(b[1], a[1]), c.side), k.val(c))]; },
  },
  length: {
    label: 'Length', value: 'length', sigs: [['line']],
    eqs: (k, c) => [sub(norm(k.dir(c.refs[0])), k.val(c))],
  },
  equal: {
    label: 'Equal', sigs: [['line', 'line'], [CIRC, CIRC]],
    eqs: (k, c) => {
      const [e1, e2] = c.refs.map(k.E);
      if (e1.type === 'line') return [sub(norm(k.dir(c.refs[0])), norm(k.dir(c.refs[1])))];
      return [sub(k.R(c.refs[0]), k.R(c.refs[1]))];
    },
  },
  radius: {
    label: 'Radius', value: 'length', sigs: [[CIRC]],
    eqs: (k, c) => [sub(k.R(c.refs[0]), k.val(c))],
  },
  diameter: {
    label: 'Diameter', value: 'length', sigs: [[CIRC]],
    eqs: (k, c) => [sub(scale(k.R(c.refs[0]), 2), k.val(c))],
  },
  angle: {
    // sin(phi - theta) where phi is the angle from line 1 to line 2
    label: 'Angle', value: 'angle', sigs: [['line', 'line']],
    eqs: (k, c) => {
      const u = k.dir(c.refs[0]), w = k.dir(c.refs[1]);
      const th = (k.val(c) * Math.PI) / 180;
      const num = sub(scale(cross(u, w), Math.cos(th)), scale(dot(u, w), Math.sin(th)));
      return [div(num, mul(norm(u), norm(w)))];
    },
  },
  pointOnLine: {
    label: 'Point on line', sigs: [['point', 'line']],
    eqs: (k, c) => { const p = k.P(c.refs[0]); const [a, b] = k.ends([c.refs[1]]); return [signedDist(p, a, b)]; },
  },
  pointOnCircle: {
    label: 'Point on circle', sigs: [['point', CIRC]],
    eqs: (k, c) => {
      const p = k.P(c.refs[0]); const ctr = k.P(k.E(c.refs[1]).c);
      return [sub(norm(vsub(p, ctr)), k.R(c.refs[1]))];
    },
  },
  midpoint: {
    label: 'Midpoint', sigs: [['point', 'line']],
    eqs: (k, c) => {
      const p = k.P(c.refs[0]); const [a, b] = k.ends([c.refs[1]]);
      const m = vscale(vadd(a, b), 0.5);
      return [sub(p[0], m[0]), sub(p[1], m[1])];
    },
  },
  symmetric: {
    label: 'Symmetric', sigs: [['point', 'point', 'line']],
    eqs: (k, c) => {
      const p = k.P(c.refs[0]), q = k.P(c.refs[1]);
      const [a, b] = k.ends([c.refs[2]]);
      const u = vsub(b, a);
      const m = vscale(vadd(p, q), 0.5);
      return [signedDist(m, a, b), div(dot(vsub(q, p), u), norm(u))];
    },
  },
  concentric: {
    label: 'Concentric', sigs: [[CIRC, CIRC]],
    eqs: (k, c) => {
      const p = k.P(k.E(c.refs[0]).c), q = k.P(k.E(c.refs[1]).c);
      return [sub(p[0], q[0]), sub(p[1], q[1])];
    },
  },
  tangent: {
    label: 'Tangent', sigs: [['line', CIRC], [CIRC, CIRC]],
    init: (k, c) => {
      if (c.side) return;
      const e0 = k.E(c.refs[0]);
      if (e0.type === 'line') {
        const ctr = k.P(k.E(c.refs[1]).c); const [a, b] = k.ends([c.refs[0]]);
        c.side = sign(signedDist(ctr, a, b).v);
      } else {
        const p = k.P(e0.c), q = k.P(k.E(c.refs[1]).c);
        const d = norm(vsub(q, p)).v, r1 = k.R(c.refs[0]).v, r2 = k.R(c.refs[1]).v;
        // external (+1) unless the circles are closer to internal tangency
        if (Math.abs(d - (r1 + r2)) <= Math.abs(d - Math.abs(r1 - r2))) c.side = 1;
        else c.side = r1 >= r2 ? -1 : -2; // -1: circle 1 encloses 2, -2: 2 encloses 1
      }
    },
    eqs: (k, c) => {
      const e0 = k.E(c.refs[0]);
      if (e0.type === 'line') {
        const ctr = k.P(k.E(c.refs[1]).c); const [a, b] = k.ends([c.refs[0]]);
        return [sub(scale(signedDist(ctr, a, b), c.side), k.R(c.refs[1]))];
      }
      const p = k.P(e0.c), q = k.P(k.E(c.refs[1]).c);
      const d = norm(vsub(q, p)), r1 = k.R(c.refs[0]), r2 = k.R(c.refs[1]);
      if (c.side === 1) return [sub(d, add(r1, r2))];
      if (c.side === -1) return [sub(d, sub(r1, r2))];
      return [sub(d, sub(r2, r1))];
    },
  },
  pointLineDistance: {
    label: 'Point–line distance', value: 'length', sigs: [['point', 'line']],
    init: (k, c) => {
      if (c.side) return;
      const p = k.P(c.refs[0]); const [a, b] = k.ends([c.refs[1]]);
      c.side = sign(signedDist(p, a, b).v);
    },
    eqs: (k, c) => {
      const p = k.P(c.refs[0]); const [a, b] = k.ends([c.refs[1]]);
      return [sub(scale(signedDist(p, a, b), c.side), k.val(c))];
    },
  },
};

// Does entity list `types` match one of the constraint's signatures?
export function matchSignature(kind, types) {
  const def = CONSTRAINTS[kind];
  if (!def) return false;
  return def.sigs.some((sig) => sig.length === types.length &&
    sig.every((want, i) => (Array.isArray(want) ? want.includes(types[i]) : want === types[i])));
}

// Implicit equation every arc carries: its start and end are equidistant from
// the centre (an arc has 6 coordinates but only 5 degrees of freedom).
export function arcEquation(k, arc) {
  const ctr = k.P(arc.c), s = k.P(arc.s), e = k.P(arc.e);
  return sub(norm(vsub(s, ctr)), norm(vsub(e, ctr)));
}

export { constant };
