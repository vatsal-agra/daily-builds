// Weighted minimum-norm damped Gauss–Newton (Levenberg–Marquardt).
//
// Sketch systems are almost never square: a half-finished sketch has far more
// unknowns than equations. Plain Newton is undefined there, and naive least
// squares picks an arbitrary solution — the sketch would jump around. Instead
// every step solves
//
//      min  ½‖J·dx + F‖² + ½λ·dxᵀ W dx
//
// whose λ→0 limit is the *weighted minimum-norm* Newton step: the smallest
// motion (in the W metric) that satisfies the linearised constraints. Heavy
// weights on a dragged point make everything else yield to it. Damping λ is
// adapted Marquardt-style, which also regularises redundant (rank-deficient)
// constraint sets.
//
// Independent sub-sketches (connected components of the equation/parameter
// graph) are solved separately, which keeps the dense systems small.

import { zeros, choleskySolve } from './linalg.js';
import { applyExpressions } from './expr.js';

export function components(sketch, eqs) {
  // union-find over equation owners linked through shared parameters
  const parent = new Map();
  const find = (a) => { while (parent.get(a) !== a) { parent.set(a, parent.get(parent.get(a))); a = parent.get(a); } return a; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent.set(a, b); };
  const paramOwner = new Map();
  for (const eq of eqs) {
    if (!parent.has(eq.owner)) parent.set(eq.owner, eq.owner);
    for (const p of eq.g.keys()) {
      if (paramOwner.has(p)) union(eq.owner, paramOwner.get(p));
      else paramOwner.set(p, eq.owner);
    }
  }
  const groups = new Map();
  for (const eq of eqs) {
    const r = find(eq.owner);
    if (!groups.has(r)) groups.set(r, { owners: new Set(), params: new Set() });
    const g = groups.get(r);
    g.owners.add(eq.owner);
    for (const p of eq.g.keys()) g.params.add(p);
  }
  return [...groups.values()].map((g) => ({ owners: g.owners, params: [...g.params].sort((a, b) => a - b) }));
}

function sceneScale(x, params) {
  let s = 1;
  for (const p of params) s = Math.max(s, Math.abs(x[p]));
  return s;
}

function solveComponent(sketch, x, comp, opts) {
  const { owners, params } = comp;
  const k = params.length;
  const col = new Map(params.map((p, j) => [p, j]));
  const w = params.map((p) => opts.weights?.get(p) ?? 1);
  const scale = sceneScale(x, params);
  const tol = opts.tol * scale;
  // Bound each step to a fraction of the scene: re-linearising often makes
  // large rotations follow an arc instead of stretching lines along a tangent.
  const maxStep = opts.maxStep === 'auto' ? 0.1 * scale : opts.maxStep;
  let lambda = 1e-12;
  let evals = 0;
  const evaluate = (xv) => { evals++; return sketch.equations(xv, owners); };
  let eqs = evaluate(x);
  let iter = 0;
  for (; iter < opts.maxIter; iter++) {
    const F = eqs.map((e) => e.r);
    const m = F.length;
    const maxF = F.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
    if (!Number.isFinite(maxF)) return { ok: false, iterations: iter, residual: Infinity, owners };
    // converge well past the acceptance tolerance (Newton is quadratic, so
    // this costs ~1 extra iteration) to keep coordinates free of 1e-10 dust
    if (maxF <= tol * 1e-4) return { ok: true, iterations: iter, residual: maxF, owners };
    const J = zeros(m, k);
    eqs.forEach((e, i) => { for (const [p, d] of e.g) J[i][col.get(p)] = d; });
    const cost = F.reduce((a, b) => a + b * b, 0);

    // Normal matrices for both forms; pick the smaller one.
    let S, rhsForm;
    if (m <= k) {
      S = zeros(m, m);
      for (let i = 0; i < m; i++) for (let j = 0; j <= i; j++) {
        let s = 0; const Ji = J[i], Jj = J[j];
        for (let c = 0; c < k; c++) s += (Ji[c] * Jj[c]) / w[c];
        S[i][j] = S[j][i] = s;
      }
      rhsForm = 'm';
    } else {
      S = zeros(k, k);
      for (let a = 0; a < k; a++) for (let b = 0; b <= a; b++) {
        let s = 0;
        for (let i = 0; i < m; i++) s += J[i][a] * J[i][b];
        S[a][b] = S[b][a] = s;
      }
      rhsForm = 'n';
    }
    const dim = S.length;
    let trace = 0;
    for (let i = 0; i < dim; i++) trace += S[i][i];
    const base = trace / dim + 1e-12;

    let accepted = false;
    while (lambda < 1e12) {
      const lam = lambda * base;
      const A = S.map((row) => Float64Array.from(row));
      let dx;
      if (rhsForm === 'm') {
        for (let i = 0; i < dim; i++) A[i][i] += lam;
        const y = choleskySolve(A, F.map((f) => -f));
        if (y) {
          dx = new Float64Array(k);
          for (let c = 0; c < k; c++) { let s = 0; for (let i = 0; i < m; i++) s += J[i][c] * y[i]; dx[c] = s / w[c]; }
        }
      } else {
        for (let i = 0; i < dim; i++) A[i][i] += lam * w[i];
        const g = new Float64Array(k);
        for (let c = 0; c < k; c++) { let s = 0; for (let i = 0; i < m; i++) s -= J[i][c] * F[i]; g[c] = s; }
        dx = choleskySolve(A, g);
      }
      if (!dx) { lambda = Math.max(lambda * 10, 1e-9); continue; }
      if (maxStep < Infinity) {
        let big = 0; for (const v of dx) big = Math.max(big, Math.abs(v));
        if (big > maxStep) { const f = maxStep / big; for (let c = 0; c < k; c++) dx[c] *= f; }
      }
      const xn = x.slice();
      params.forEach((p, j) => (xn[p] = x[p] + dx[j]));
      const eqn = evaluate(xn);
      const costN = eqn.reduce((a, e) => a + e.r * e.r, 0);
      if (Number.isFinite(costN) && costN < cost) {
        params.forEach((p) => (x[p] = xn[p]));
        eqs = eqn;
        lambda = Math.max(lambda * 0.1, 1e-15);
        accepted = true;
        break;
      }
      lambda *= 10;
    }
    if (!accepted) break; // stalled at a non-zero least-squares minimum
  }
  const maxF = eqs.reduce((a, e) => Math.max(a, Math.abs(e.r)), 0);
  return { ok: maxF <= tol, iterations: iter, residual: maxF, owners, evals };
}

// Gauss–Newton can stall at a local minimum of ‖F‖² even when a solution
// exists. On failure we retry from a few deterministically jittered starts of
// growing size, with bounded steps, and keep the solution that moves the
// sketch least — rejecting any that moves it by more than the scene's size
// (a "solution" that teleports geometry is worse than an honest failure).
function solveWithRestarts(sketch, x, comp, o) {
  const x0 = x.slice();
  let res = solveComponent(sketch, x, comp, o);
  if (res.ok || !o.restarts) return res;
  const scale = sceneScale(x0, comp.params);
  let seed = 0x9e3779b9 ^ comp.params.length;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
  let best = null;
  for (let r = 0; r < o.restarts; r++) {
    const mag = scale * [0.01, 0.04, 0.12, 0.25][r % 4];
    const xt = x0.slice();
    for (const p of comp.params) xt[p] = x0[p] + rand() * mag;
    const rt = solveComponent(sketch, xt, comp, { ...o, maxStep: o.maxStep === 'auto' ? 0.1 * scale : Math.min(o.maxStep, 0.25 * scale) });
    if (!rt.ok) continue;
    let move = 0;
    for (const p of comp.params) move = Math.max(move, Math.abs(xt[p] - x0[p]));
    if (move > scale) continue;
    if (!best || move < best.move) best = { move, xt, rt };
    if (r < 1) break; // the gentlest jitter worked: good enough
  }
  if (!best) return res;
  for (const p of comp.params) x[p] = best.xt[p];
  return best.rt;
}

// Solve the sketch in place. On failure the sketch is left untouched unless
// opts.keepOnFail is set. Returns a report.
export function solve(sketch, opts = {}) {
  const o = { tol: 1e-10, maxIter: 150, maxStep: 'auto', restarts: 4, ...opts };
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const exprReport = applyExpressions(sketch);
  if (!exprReport.ok) {
    return { ok: false, error: exprReport.error, failed: [], components: 0, iterations: 0, residual: NaN, timeMs: 0 };
  }
  const x = sketch.params.slice();
  const eqs = sketch.equations(x);
  const comps = components(sketch, eqs);
  const results = comps.map((c) => solveWithRestarts(sketch, x, c, o));
  // A circle radius is a free parameter, and tangency/point-on-circle
  // residuals are satisfiable with r < 0 (the solver happily passes through
  // zero). A negative radius is not a circle: treat it as a failure.
  for (const e of sketch.entities.values()) {
    if (e.type === 'circle' && !(x[e.r] > 0)) {
      const comp = results.find((r) => [...r.owners].some((ow) => eqs.some((q) => q.owner === ow && q.g.has(e.r))));
      results.push({ ok: false, iterations: 0, residual: Math.abs(x[e.r]), owners: comp ? comp.owners : new Set([e.id]), reason: `radius of ${e.id} would become ${x[e.r] <= 0 ? 'non-positive' : 'invalid'}` });
    }
  }
  const ok = results.every((r) => r.ok);
  if (ok || o.keepOnFail) sketch.params = x;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok,
    components: comps.length,
    iterations: results.reduce((a, r) => Math.max(a, r.iterations), 0),
    residual: results.reduce((a, r) => Math.max(a, r.residual), 0),
    failed: results.filter((r) => !r.ok).map((r) => ({ owners: [...r.owners], residual: r.residual, ...(r.reason ? { reason: r.reason } : {}) })),
    timeMs: t1 - t0,
  };
}

// Drag: move the given parameters toward targets and re-solve with those
// parameters made "heavy", so the rest of the sketch yields around them.
// Reverts and returns ok:false if the target is unreachable.
export function drag(sketch, targets, opts = {}) {
  const backup = sketch.params.slice();
  const weights = new Map();
  for (const [p, v] of targets) { sketch.params[p] = v; weights.set(p, opts.weight ?? 1e4); }
  // no restarts while dragging: a jittered restart could make the sketch jump
  const rep = solve(sketch, { restarts: 0, ...opts, weights });
  if (!rep.ok) sketch.params = backup;
  return rep;
}

export function dragPoint(sketch, pointId, x, y, opts) {
  const p = sketch.entity(pointId);
  return drag(sketch, new Map([[p.x, x], [p.y, y]]), opts);
}
