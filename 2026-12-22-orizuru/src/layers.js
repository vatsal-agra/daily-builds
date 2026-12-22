// From folded faces to a layer-ordering problem and back.
import { planarize, buildFaces } from './planar.js';
import { interiorPoint, pointInPolygon, distToBoundary, apply } from './geom.js';
import { LayerProblem, Contradiction, solveReduced, valuesAt, Budget } from './solver.js';

export class OverlayError extends Error {}

// Overlay all folded edges; every resulting cell is covered by a fixed set of
// faces, and every overlay edge knows which creases lie along it.
export function buildOverlay(cp, folded) {
  const eps = Math.max(cp.eps, folded.error * 4);
  const g = planarize(cp.E.map(([a, b]) => [folded.P[a], folded.P[b]]), eps);
  const F = buildFaces(g.V, g.E);
  const polys = cp.faces.map((loop, f) => loop.map((v) => apply(folded.T[f], cp.V[v])));
  const boxes = polys.map((p) => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))]);
  const cells = F.faces.map((loop) => {
    const poly = loop.map((v) => g.V[v]);
    const ip = interiorPoint(poly);
    if (!ip) throw new OverlayError('The folded shape has regions too thin to resolve. The coordinates may be too imprecise.');
    const over = [];
    for (let f = 0; f < polys.length; f++) {
      const b = boxes[f], p = ip.p;
      if (p[0] < b[0] || p[0] > b[2] || p[1] < b[1] || p[1] > b[3]) continue;
      if (pointInPolygon(p, polys[f])) {
        if (distToBoundary(p, polys[f]) < ip.clearance * 0.25) throw new OverlayError('The folded edges almost line up but not quite. The coordinates may be too imprecise.');
        over.push(f);
      }
    }
    return { poly, at: ip.p, faces: over };
  }).map((c, i) => ({ ...c, id: i }));
  return { eps, V: g.V, E: g.E, src: g.src, edgeCells: F.edgeFaces, cells, polys };
}

export function buildProblem(cp, folded, overlay = buildOverlay(cp, folded)) {
  const n = cp.faces.length;
  const ids = new Map(), pairs = [];
  const varOf = (i, j) => { // literal for "i is above j"
    const a = Math.min(i, j), b = Math.max(i, j), k = a * n + b;
    if (!ids.has(k)) { ids.set(k, pairs.length); pairs.push([a, b]); }
    return ids.get(k) * 2 + (i < j ? 0 : 1);
  };
  const sets = overlay.cells.map((c) => new Set(c.faces));
  const none = new Set();
  for (const c of overlay.cells) {
    for (let i = 0; i < c.faces.length; i++) for (let j = i + 1; j < c.faces.length; j++) varOf(c.faces[i], c.faces[j]);
  }
  const xors = [], seenXor = new Set();
  const xor = (lits) => { // XOR of literals == 0
    let c = 0;
    const vs = lits.map((l) => { c ^= l & 1; return l >> 1; }).sort((a, b) => a - b);
    const k = vs.join();
    if (!seenXor.has(k)) { seenXor.add(k); xors.push([vs, c]); }
  };

  overlay.E.forEach((_, s) => {
    const [lc, rc] = overlay.edgeCells[s];
    const L = lc < 0 ? none : sets[lc], R = rc < 0 ? none : sets[rc];
    const tacos = [[], []], joins = [], touched = new Set();
    for (const e of overlay.src[s]) {
      const [f, g] = cp.edgeFaces[e];
      if (f >= 0) touched.add(f);
      if (g >= 0) touched.add(g);
      if (f < 0 || g < 0) continue;
      if (cp.assign[e] === 'F') {
        if (L.has(f) && R.has(g)) joins.push([f, g]);
        else if (L.has(g) && R.has(f)) joins.push([g, f]);
        else throw new OverlayError('An unfolded line did not stay flat; coordinates are too imprecise.');
      } else if (L.has(f) && L.has(g)) tacos[0].push([f, g]);
      else if (R.has(f) && R.has(g)) tacos[1].push([f, g]);
      else throw new OverlayError('A folded crease did not line up with its layers; coordinates are too imprecise.');
    }
    const through = [...L].filter((f) => R.has(f) && !touched.has(f));
    tacos.forEach((list, side) => {
      list.forEach(([a, b], i) => {
        for (const t of through) xor([varOf(a, t), varOf(b, t)]);
        for (const j of joins) xor([varOf(a, j[side]), varOf(b, j[side])]);
        for (let k = i + 1; k < list.length; k++) {
          const [c, d] = list[k];
          xor([varOf(a, c), varOf(a, d), varOf(b, c), varOf(b, d)]);
        }
      });
    });
    joins.forEach(([a, b], i) => {
      for (const t of through) xor([varOf(a, t), varOf(b, t)]);
      for (let k = i + 1; k < joins.length; k++) xor([varOf(a, joins[k][0]), varOf(b, joins[k][1])]);
    });
  });

  const naes = [], seen = new Set();
  for (const { faces: f } of overlay.cells) {
    for (let i = 0; i < f.length; i++) for (let j = i + 1; j < f.length; j++) for (let k = j + 1; k < f.length; k++) {
      const key = (f[i] * n + f[j]) * n + f[k];
      if (seen.has(key)) continue;
      seen.add(key);
      naes.push(varOf(f[i], f[j]), varOf(f[j], f[k]), varOf(f[k], f[i]));
    }
  }
  return { problem: new LayerProblem(pairs.length, xors, naes), pairs, varOf, overlay, counts: { variables: pairs.length, creaseRules: xors.length, triples: naes.length / 3 } };
}

// A valley brings the printed faces together, so the neighbour goes above a
// face-up panel and below a face-down one.
export function creaseUnits(cp, folded, varOf, edges = null) {
  const out = [];
  cp.assign.forEach((a, e) => {
    if ((a !== 'M' && a !== 'V') || (edges && !edges.includes(e))) return;
    const [f, g] = cp.edgeFaces[e];
    const gAbove = (a === 'V') !== folded.flipped[f];
    const l = varOf(g, f);
    out.push([l >> 1, (gAbove ? 1 : 0) ^ (l & 1)]);
  });
  return out;
}

export function solveLayers(cp, folded, opts = {}) {
  const t0 = Date.now();
  const built = opts.built ?? buildProblem(cp, folded);
  const budget = opts.budget ?? new Budget(opts);
  let reduced, result;
  try {
    reduced = built.problem.reduce(creaseUnits(cp, folded, built.varOf));
    result = solveReduced(reduced, { budget, keep: opts.keep, countAll: opts.countAll });
  } catch (e) {
    if (!(e instanceof Contradiction)) throw e;
    result = { status: 'unsat', count: 0n, exact: true, parts: [], stats: { free: 0, components: 0, nodes: 0 } };
  }
  return { ...result, ...built, reduced, ms: Date.now() - t0 };
}

// Materialise one folded state: per-cell stacks (bottom to top) and the
// mountain/valley assignment it implies.
export function stateAt(cp, folded, sol, index = 0n) {
  const vals = valuesAt(sol.reduced, sol, index);
  const above = (i, j) => { const l = sol.varOf(i, j); return (vals[l >> 1] ^ (l & 1)) === 1; };
  const stacks = sol.overlay.cells.map(({ faces }) => {
    const rank = new Map(faces.map((f) => [f, faces.reduce((s, g) => s + (g !== f && above(f, g) ? 1 : 0), 0)]));
    return faces.slice().sort((a, b) => rank.get(a) - rank.get(b));
  });
  const assign = cp.assign.map((a, e) => {
    if (a !== 'U') return a;
    const [f, g] = cp.edgeFaces[e];
    return above(g, f) !== folded.flipped[f] ? 'V' : 'M';
  });
  const orders = sol.pairs.map(([i, j]) => [i, j, above(i, j) ? 1 : -1]);
  return { stacks, assign, orders };
}
