// Reads a finished chart the way a person does: lay a line through two known marks, see where it
// crosses the third scale. Uses only positions on the page, never the formula.
import { rng } from './linalg.js';
import { SIGMA } from './layout.js';
import { lowest } from './problem.js';

/** Parameter values where the line P-Q crosses scale s of the chart. */
export function crossings(problem, scale, P, Q, slack = 0) {
  const dx = Q[0] - P[0], dy = Q[1] - P[1], L = Math.hypot(dx, dy); if (L < 1e-9) return [];
  const side = u => { const [x, y] = scale.pos(problem.t(scale.i, u)); return ((x - P[0]) * dy - (y - P[1]) * dx) / L; };
  const K = 160, out = [], tol = Math.max(slack, 1e-7), f = Array.from({ length: K + 1 }, (_, k) => side(k / K));
  const bisect = (a, b, fa) => { for (let i = 0; i < 60; i++) { const m = (a + b) / 2, fm = side(m); if (fa * fm <= 0) b = m; else { a = m; fa = fm; } } return (a + b) / 2; };
  if (Math.abs(f[0]) <= tol) out.push(0);
  for (let k = 1; k <= K; k++) {
    const a = f[k - 1], b = f[k], c = f[k + 1];
    if (a * b < 0) out.push(bisect((k - 1) / K, k / K, a));
    else if (b === 0 || (k === K && Math.abs(b) <= tol)) out.push(k / K);
    else if (k < K && a * b > 0 && b * c > 0 && Math.abs(b) <= Math.abs(a) && Math.abs(b) <= Math.abs(c)) { // ruler nearly tangent to a curved scale
      const sg = Math.sign(b), m = lowest(u => sg * side(u), (k - 1) / K, (k + 1) / K), fm = side(m);
      if (fm * sg < 0) out.push(bisect((k - 1) / K, m, a), bisect(m, (k + 1) / K, fm)); else if (Math.abs(fm) <= tol) out.push(m);
    }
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
      if (r.length > 1) { const real = problem.solve(i, p); if (r.some(q => real.every(t => problem.frac(i, t, q.value - t) > 0.02))) ghosts++; }
    }
    return { name, max, rms: Math.sqrt(sum2 / Math.max(1, pts.length - missed)), missed, ghosts };
  });
  // a hand that is off by sigma mm at every aim, and again when reading
  const R = rng(seed + 1), gs = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R()) * sigma, jog = p => [p[0] + gs(), p[1] + gs()], o = problem.iout, v = problem.v[o], errs = [];
  for (const p of pts) { const r = readChart(problem, chart, p, o, jog, 1).readings; if (r.length) errs.push(Math.min(...r.map(q => v.log ? Math.abs(q.value / p[o] - 1) : Math.abs(q.value - p[o])))); }
  errs.sort((a, b) => a - b);
  const pct = q => errs[Math.min(errs.length - 1, Math.floor(q * errs.length))];
  return { points: pts.length, per, max: Math.max(...per.map(p => p.max)), ghosts: per.reduce((s, p) => s + p.ghosts, 0), missed: per.reduce((s, p) => s + p.missed, 0), hand: { relative: v.log, median: pct(0.5), p95: pct(0.95), name: v.name, unit: v.unit } };
}
