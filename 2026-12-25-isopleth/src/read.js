// Reads a finished chart the way a person does: lay a line through two known marks, see where it
// crosses the third scale. Uses only positions on the page, never the formula.
import { rng } from './linalg.js';
import { SIGMA } from './layout.js';

/** Parameter values where the line P-Q crosses scale s of the chart. */
export function crossings(problem, scale, P, Q, slack = 0) {
  const dx = Q[0] - P[0], dy = Q[1] - P[1], L = Math.hypot(dx, dy); if (L < 1e-9) return [];
  const side = u => { const [x, y] = scale.pos(problem.t(scale.i, u)); return ((x - P[0]) * dy - (y - P[1]) * dx) / L; };
  const K = 160, out = []; let u0 = 0, f0 = side(0);
  const tol = Math.max(slack, 1e-7);
  if (Math.abs(f0) <= tol) out.push(0);
  for (let k = 1; k <= K; k++) {
    const u1 = k / K, f1 = side(u1);
    if (f0 * f1 < 0) { let a = u0, b = u1, fa = f0; for (let i = 0; i < 60; i++) { const m = (a + b) / 2, fm = side(m); if (fa * fm <= 0) b = m; else { a = m; fa = fm; } } out.push((a + b) / 2); }
    else if (f1 === 0 || (k === K && Math.abs(f1) <= tol)) out.push(u1);
    u0 = u1; f0 = f1;
  }
  return out.filter((u, i) => i === 0 || u - out[i - 1] > 1e-7).map(u => ({ value: problem.t(scale.i, u), at: scale.pos(problem.t(scale.i, u)) }));
}
const meet = (P, Q, x) => Math.abs(Q[0] - P[0]) < 1e-9 ? null : [x, P[1] + (Q[1] - P[1]) * (x - P[0]) / (Q[0] - P[0])];

/**
 * Read variable `target` given the others in x. Returns {readings:[{value,at}], rulers:[[P,Q]...]}.
 * jog(p) optionally perturbs every point the hand aims at.
 */
export function readChart(problem, chart, x, target, jog = p => p, slack = 0) {
  const n = problem.n, at = {}, rulers = []; for (const s of chart.scales) if (s.i !== target) at[s.i] = s.pos(x[s.i]);
  const todo = chart.steps.slice(); let readings = null;
  for (let guard = 0; todo.length && guard < 20; guard++) {
    const k = todo.findIndex(st => st.filter(p => !(p in at)).length === 1); if (k < 0) break;
    const st = todo.splice(k, 1)[0], miss = st.find(p => !(p in at)), [a, b] = st.filter(p => p !== miss), P = jog(at[a]), Q = jog(at[b]);
    if (miss < n) { readings = crossings(problem, chart.scales[miss], P, Q, slack); rulers.push({ P: at[a], Q: at[b], ends: [a, b], to: miss, hit: readings[0]?.at }); break; }
    const h = meet(P, Q, chart.pivots[miss - n].x); if (!h) break;
    at[miss] = h; rulers.push({ P: at[a], Q: at[b], ends: [a, b], to: miss, hit: h });
  }
  return { readings: readings || [], rulers };
}

/** Exactness and hand-reading statistics, measured on the finished drawing. */
export function verify(problem, chart, { n = 300, seed = 99, sigma = SIGMA } = {}) {
  const pts = problem.sample(n, seed), per = problem.names.map((name, i) => {
    let max = 0, sum2 = 0, missed = 0, ghosts = 0;
    for (const p of pts) {
      const r = readChart(problem, chart, p, i, undefined, 0.02).readings; if (!r.length) { missed++; continue; }
      const e = Math.min(...r.map(q => problem.frac(i, p[i], q.value - p[i]))); max = Math.max(max, e); sum2 += e * e;
      if (r.length > 1 && r.length > problem.solve(i, p).length + (chart.kind === 'approximate' ? 0 : 1e9)) ghosts++;
    }
    return { name, max, rms: Math.sqrt(sum2 / Math.max(1, pts.length - missed)), missed, ghosts };
  });
  // a hand that is off by sigma mm at every aim, and again when reading
  const R = rng(seed + 1), gs = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R()) * sigma, jog = p => [p[0] + gs(), p[1] + gs()], o = problem.iout, v = problem.v[o], errs = [];
  for (const p of pts) { const r = readChart(problem, chart, p, o, jog, 1).readings; if (r.length) errs.push(Math.min(...r.map(q => v.log ? Math.abs(q.value / p[o] - 1) : Math.abs(q.value - p[o])))); }
  errs.sort((a, b) => a - b);
  const pct = q => errs[Math.min(errs.length - 1, Math.floor(q * errs.length))];
  return { points: pts.length, per, max: Math.max(...per.map(p => p.max)), missed: per.reduce((s, p) => s + p.missed, 0), hand: { relative: v.log, median: pct(0.5), p95: pct(0.95), name: v.name, unit: v.unit } };
}
