// Degrees-of-freedom analysis on the linearised system at the current
// configuration.
//
//   DOF            = (#active parameters) − rank(J)
//   free param j   ⇔ some null-space vector of J has a non-zero j-th entry
//                    (equivalently e_j is not in the row space of J)
//   dependent rows = left null space of J: each vector y with yᵀJ = 0 names a
//                    set of equations that are linearly dependent. If also
//                    yᵀF ≠ 0, that set is *inconsistent* (conflicting);
//                    otherwise it is merely redundant.

import { zeros, rref, nullspace, transpose } from './linalg.js';

export function analyze(sketch, opts = {}) {
  const relTol = opts.relTol ?? 1e-8;
  const params = sketch.activeParams();
  const col = new Map(params.map((p, j) => [p, j]));
  const eqs = sketch.equations();
  const n = params.length, m = eqs.length;
  const J = zeros(m, n);
  eqs.forEach((e, i) => { for (const [p, d] of e.g) if (col.has(p)) J[i][col.get(p)] = d; });
  const F = eqs.map((e) => e.r);
  // Non-finite residuals/derivatives (e.g. parallel to a zero-length line)
  // mean the constraint is undefined at this configuration: report those
  // owners as conflicting and keep the linear algebra finite.
  const broken = new Set();
  eqs.forEach((e, i) => {
    let bad = !Number.isFinite(F[i]);
    for (let j = 0; j < n; j++) if (!Number.isFinite(J[i][j])) { bad = true; J[i][j] = 0; }
    if (bad) { broken.add(e.owner); F[i] = 0; }
  });
  const order = new Map([...sketch.constraints.keys(), ...sketch.entities.keys()].map((id, i) => [id, i]));
  const idOrder = (a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0);

  const { rank } = m ? rref(J, n, relTol) : { rank: 0 };
  const dof = n - rank;

  // free parameters
  const free = new Set();
  if (dof > 0) {
    const N = m ? nullspace(J, n, relTol) : params.map((_, j) => { const v = new Float64Array(n); v[j] = 1; return v; });
    for (const v of N) {
      let mx = 0; for (const a of v) mx = Math.max(mx, Math.abs(a));
      for (let j = 0; j < n; j++) if (Math.abs(v[j]) > 1e-7 * mx) free.add(params[j]);
    }
  }
  const entityStatus = new Map();
  for (const e of sketch.entities.values()) {
    const ps = sketch.paramsOf(e.id);
    entityStatus.set(e.id, ps.some((p) => free.has(p)) ? 'under' : 'fully');
  }

  // dependent equation sets
  let scale = 1;
  for (const p of params) scale = Math.max(scale, Math.abs(sketch.params[p]));
  const fTol = (opts.tol ?? 1e-7) * scale;
  const redundant = [], conflicting = [];
  const seen = new Set();
  if (m > rank) {
    const Y = nullspace(transpose(J, n), m, relTol);
    for (const y of Y) {
      let mx = 0; for (const a of y) mx = Math.max(mx, Math.abs(a));
      const owners = new Set();
      let yF = 0, yAbs = 0;
      for (let i = 0; i < m; i++) {
        if (Math.abs(y[i]) > 1e-7 * mx) owners.add(eqs[i].owner);
        yF += y[i] * F[i]; yAbs += Math.abs(y[i]);
      }
      const group = [...owners].sort(idOrder);
      const key = group.join(',');
      // the last-added constraint in the set is the one that "broke" it
      const culprit = group.filter((id) => sketch.constraints.has(id)).pop();
      const entry = { constraints: group, culprit };
      if (Math.abs(yF) > fTol * yAbs) { if (!seen.has('c' + key)) conflicting.push(entry); seen.add('c' + key); }
      else { if (!seen.has('r' + key)) redundant.push(entry); seen.add('r' + key); }
    }
  }
  if (broken.size) {
    const group = [...broken].sort(idOrder);
    conflicting.push({ constraints: group, culprit: group.filter((id) => sketch.constraints.has(id)).pop(), degenerate: true });
  }
  const maxResidual = broken.size ? Infinity : F.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
  let status;
  if (conflicting.length || maxResidual > fTol) status = 'conflicting';
  else if (redundant.length) status = dof === 0 ? 'over-constrained (redundant)' : 'redundant';
  else status = dof === 0 ? 'fully constrained' : 'under-constrained';
  return {
    params: n, equations: m, rank, dof, status, maxResidual,
    freeParams: free, entityStatus, redundant, conflicting,
  };
}

