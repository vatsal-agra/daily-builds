// CreasePattern: the validated planar graph every other module works on.
// Assignments use the FOLD letters: B boundary, M mountain, V valley,
// F flat (drawn but not folded), U unassigned.
import { planarize, rotationSystem, buildFaces, componentCount } from './planar.js';

export const LETTERS = ['B', 'M', 'V', 'F', 'U'];
const RANK = { B: 5, M: 4, V: 4, U: 2, F: 1 };

export class PatternError extends Error {}

// segments: [{ p:[x,y], q:[x,y], a:'M' }]. Never throws for *foldability*
// problems; those land in cp.issues so an editor can still draw the sheet.
export function buildPattern(segments, opts = {}) {
  if (!Array.isArray(segments) || segments.length === 0) throw new PatternError('The crease pattern has no lines.');
  segments.forEach((s, i) => {
    for (const c of [...s.p, ...s.q]) {
      if (!Number.isFinite(c)) throw new PatternError(`Line ${i + 1} has a coordinate that is not a finite number.`);
    }
    if (!LETTERS.includes(s.a)) throw new PatternError(`Line ${i + 1} has unknown assignment "${s.a}" (use B, M, V, F or U).`);
  });
  const issues = [];
  const note = (level, message, at) => issues.push({ level, message, at });
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { p, q } of segments) for (const [x, y] of [p, q]) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const size = Math.max(x1 - x0, y1 - y0);
  if (!(size > 0)) throw new PatternError('Every line in the pattern has zero length.');
  const eps = opts.eps ?? size * 1e-6;

  const g = planarize(segments.map((s) => [s.p, s.q]), eps);
  let clash = 0;
  let edges = g.E.map((e, i) => {
    let a = null;
    const over = g.src[i].filter((k) => segments[k].over).pop(); // repainting
    if (over !== undefined && !g.src[i].some((k) => segments[k].a === 'B')) return { e, a: segments[over].a };
    for (const k of g.src[i]) {
      const b = segments[k].a;
      if (a && a !== b && RANK[a] === RANK[b]) { clash++; a = 'U'; } else if (!a || RANK[b] > RANK[a]) a = b;
    }
    return { e, a };
  });
  if (clash) note('warning', `${clash} crease(s) were drawn as both mountain and valley; treated as unassigned.`);

  // Remove whatever sticks out of the sheet, then recompute until stable.
  const hadBoundary = segments.some((s) => s.a === 'B');
  let V = g.V, E, adj, F, trimmed = 0;
  for (;;) {
    ({ V, E } = compact(V, edges));
    adj = rotationSystem(V, E);
    F = buildFaces(V, E, adj);
    const keep = edges.filter((_, i) => F.edgeFaces[i][0] !== -1 || F.edgeFaces[i][1] !== -1);
    if (keep.length === edges.length) break;
    trimmed += edges.length - keep.length;
    // compact() renumbered the vertices, so carry the new indices forward.
    edges = edges.map((x, i) => ({ e: E[i], a: x.a })).filter((_, i) => F.edgeFaces[i][0] !== -1 || F.edgeFaces[i][1] !== -1);
    if (!edges.length) throw new PatternError('The lines never enclose any paper. Draw a closed outline.');
  }
  if (trimmed) note('warning', `${trimmed} line piece(s) outside the sheet were ignored.`);

  let inferred = 0;
  const assign = edges.map(({ a }, i) => {
    const [l, r] = F.edgeFaces[i];
    const outer = l === -1 || r === -1;
    if (outer && a !== 'B') { inferred++; return 'B'; }
    if (!outer && a === 'B') {
      note('error', 'A boundary line has paper on both sides. Sheets with holes or slits are not supported.', mid(V, E[i]));
    }
    return a;
  });
  if (inferred) {
    note(hadBoundary ? 'warning' : 'info', hadBoundary
      ? `${inferred} outline edge(s) were not marked as boundary; fixed.`
      : 'No boundary was given, so the outermost lines were used as the paper edge.');
  }
  // The convex hull of a floating group of creases has a corner whose creases
  // all lie within a half-plane, which violates Kawasaki; it can never fold.
  if (componentCount(V.length, E) > 1) {
    note('error', 'Some creases (or a second sheet) are not connected to the paper edge, so the pattern cannot fold flat.');
  }
  E.forEach((e) => {
    for (const v of e) {
      if (adj[v].length === 1) note('error', 'A crease stops in the middle of the paper.', V[v]);
    }
  });
  const onBoundary = V.map(() => false);
  E.forEach(([a, b], i) => { if (assign[i] === 'B') onBoundary[a] = onBoundary[b] = true; });
  return {
    V, E, assign, adj, onBoundary, issues, eps, size,
    faces: F.faces, faceEdges: F.faceEdges, edgeFaces: F.edgeFaces,
    bounds: [x0, y0, x1, y1],
  };
}

function mid(V, [a, b]) { return [(V[a][0] + V[b][0]) / 2, (V[a][1] + V[b][1]) / 2]; }

function compact(V, edges) {
  const m = new Map(), V2 = [];
  const id = (v) => { if (!m.has(v)) { m.set(v, V2.length); V2.push(V[v]); } return m.get(v); };
  return { E: edges.map(({ e }) => [id(e[0]), id(e[1])]), V: V2 };
}

export function toSegments(cp) {
  return cp.E.map(([a, b], i) => ({ p: cp.V[a], q: cp.V[b], a: cp.assign[i] }));
}

// Rounded files can leave crossings slightly apart; widen the snapping
// distance only if the exact reading has loose ends.
export function buildTolerant(segments) {
  const first = buildPattern(segments);
  if (!hasErrors(first)) return first;
  for (const k of [1e-5, 1e-4]) {
    const cp = buildPattern(segments, { eps: first.size * k });
    if (!hasErrors(cp)) {
      cp.issues.push({ level: 'warning', message: 'Some lines did not quite meet; joined them.' });
      return cp;
    }
  }
  return first;
}

export function hasErrors(cp) { return cp.issues.some((i) => i.level === 'error'); }

export function withAssignment(cp, assign) { return { ...cp, assign: assign.slice() }; }

// Remove edges, then rejoin straight lines that no longer have a junction.
export function eraseEdges(cp, gone) {
  const live = cp.E.map((_, e) => !gone.includes(e));
  const at = cp.V.map(() => []);
  cp.E.forEach((ends, e) => { if (live[e]) for (const v of ends) at[v].push(e); });
  const E = cp.E.map((x) => x.slice());
  at.forEach((list, v) => {
    if (list.length !== 2) return;
    const [e, f] = list;
    if (cp.assign[e] !== cp.assign[f]) return;
    const a = E[e][0] === v ? E[e][1] : E[e][0], b = E[f][0] === v ? E[f][1] : E[f][0];
    const [p, q, z] = [cp.V[a], cp.V[b], cp.V[v]];
    const cross = (p[0] - z[0]) * (q[1] - z[1]) - (p[1] - z[1]) * (q[0] - z[0]);
    const dot = (p[0] - z[0]) * (q[0] - z[0]) + (p[1] - z[1]) * (q[1] - z[1]);
    if (dot >= 0 || Math.abs(cross) > cp.eps * Math.hypot(p[0] - q[0], p[1] - q[1])) return;
    E[e] = [a, b]; live[f] = false;
    at[b] = at[b].map((x) => (x === f ? e : x));
  });
  return E.map(([a, b], e) => ({ p: cp.V[a], q: cp.V[b], a: cp.assign[e] })).filter((_, e) => live[e]);
}
