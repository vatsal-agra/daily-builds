// Folding by hand: crease layers of an already-folded sheet along a line, and
// (for a fold through every layer) track exactly where each layer goes.
import { apply, compose, invert, lineSide, pointInPolygon, interiorPoint } from './geom.js';
import { buildPattern, toSegments, PatternError } from './pattern.js';
import { foldFaces } from './fold.js';
import { buildOverlay } from './layers.js';

// Chords of a (possibly non-convex) polygon cut by the line through p and q.
export function chords(poly, p, q, eps) {
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
  const ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L;
  const ts = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const da = lineSide(p, q, a), db = lineSide(p, q, b);
    if (Math.abs(da) <= eps) ts.push((a[0] - p[0]) * ux + (a[1] - p[1]) * uy);
    if ((da > eps && db < -eps) || (da < -eps && db > eps)) {
      const k = da / (da - db);
      const x = a[0] + k * (b[0] - a[0]), y = a[1] + k * (b[1] - a[1]);
      ts.push((x - p[0]) * ux + (y - p[1]) * uy);
    }
  });
  ts.sort((a, b) => a - b);
  const out = [];
  for (let i = 1; i < ts.length; i++) {
    if (ts[i] - ts[i - 1] <= eps * 2) continue;
    const m = (ts[i] + ts[i - 1]) / 2, c = [p[0] + m * ux, p[1] + m * uy];
    if (!pointInPolygon(c, poly)) continue;
    // Skip runs along an existing edge.
    if (poly.some((a, j) => { const b = poly[(j + 1) % poly.length]; return Math.abs(lineSide(p, q, a)) <= eps && Math.abs(lineSide(p, q, b)) <= eps && onSpan(a, b, c, eps); })) continue;
    out.push([[p[0] + ts[i - 1] * ux, p[1] + ts[i - 1] * uy], [p[0] + ts[i] * ux, p[1] + ts[i] * uy]]);
  }
  return out;
}

function onSpan(a, b, c, eps) {
  return Math.min(a[0], b[0]) - eps <= c[0] && c[0] <= Math.max(a[0], b[0]) + eps
    && Math.min(a[1], b[1]) - eps <= c[1] && c[1] <= Math.max(a[1], b[1]) + eps;
}

// New crease segments on the sheet. mark(faceIndex) gives the letter;
// where(face, midpoint in folded space) may limit which layers are creased.
export function creaseAlong(cp, folded, p, q, mark, where = () => true) {
  const extra = [];
  cp.faces.forEach((loop, f) => {
    const poly = loop.map((v) => apply(folded.T[f], cp.V[v]));
    const back = invert(folded.T[f]);
    for (const [a, b] of chords(poly, p, q, cp.eps * 2)) {
      if (where(f, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) extra.push({ p: apply(back, a), q: apply(back, b), a: mark(f) });
    }
  });
  return extra;
}

// Everything left of p->q swings over the line, on top ('valley') or
// underneath ('mountain') as seen by the viewer. `above(i, j)` describes the
// current layer order. Returns the new sheet, fold and exact layer state.
export function foldAll(cp, folded, above, p, q, kind = 'valley') {
  const val = kind === 'valley';
  const extra = creaseAlong(cp, folded, p, q, (f) => (val !== folded.flipped[f] ? 'V' : 'M'));
  if (!extra.length) throw new PatternError('That line misses the paper, or only runs along an existing edge.');
  const next = buildPattern([...toSegments(cp), ...extra], { eps: cp.eps });
  // Trace each new panel to the panel it was cut from, and its side.
  const oldPoly = cp.faces.map((loop) => loop.map((v) => cp.V[v]));
  const origin = next.faces.map((loop) => {
    const at = interiorPoint(loop.map((v) => next.V[v])).p;
    const f = oldPoly.findIndex((poly) => pointInPolygon(at, poly));
    return { f, moved: lineSide(p, q, apply(folded.T[f], at)) > 0 };
  });
  // Keep the unmoved part where it was: root the fold in an unmoved panel.
  let root = origin.findIndex((o) => !o.moved);
  if (root < 0) root = 0;
  const g = foldFaces(next, root);
  const place = folded.T[origin[root].f], up = folded.flipped[origin[root].f];
  const nf = { ...g, T: g.T.map((T) => compose(place, T)), P: g.P.map((x) => apply(place, x)), flipped: g.flipped.map((x) => x !== up) };
  const nabove = (i, j) => {
    const a = origin[i], b = origin[j];
    if (a.moved !== b.moved) return a.moved === val;
    return above(a.f, b.f) !== a.moved;
  };
  const overlay = buildOverlay(next, nf);
  const stacks = overlay.cells.map((c) => c.faces.slice().sort((i, j) => (nabove(i, j) ? 1 : -1)));
  return { cp: next, folded: nf, overlay, above: nabove, state: { stacks, assign: next.assign.slice() } };
}

export function flatSheet(w = 1, h = 1) {
  const c = [[0, 0], [w, 0], [w, h], [0, h]];
  const cp = buildPattern(c.map((p, i) => ({ p, q: c[(i + 1) % 4], a: 'B' })));
  return startFrom(cp, () => false);
}

export function startFrom(cp, above) {
  const folded = foldFaces(cp);
  const overlay = buildOverlay(cp, folded);
  return { cp, folded, overlay, above, state: { stacks: overlay.cells.map((c) => c.faces.slice()), assign: cp.assign.slice() } };
}

// Order function read back from a state's stacks.
export function orderOf(state) {
  const m = new Map();
  for (const s of state.stacks) for (let i = 0; i < s.length; i++) for (let j = 0; j < i; j++) m.set(s[i] + ',' + s[j], true);
  return (i, j) => m.has(i + ',' + j);
}
