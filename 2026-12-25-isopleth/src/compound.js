// Charts for 4 to 6 variables: f1+f2+...+fn = 0 as a chain of parallel-scale charts that share
// unlabelled pivot lines. T1 = f1+f2, T2 = T1+f3, ... and the last pair closes on -fn.
import { rng, nelderMead } from './linalg.js';
import { SIGMA } from './layout.js';

/** line = {x, m, c}: value f sits at height m*f + c. Sum of two lines gives the line of the sum. */
const join = (a, b) => { const s = 1 / a.m + 1 / b.m, wa = 1 / a.m / s, wb = 1 / b.m / s; return { x: wa * a.x + wb * b.x, m: 1 / s, c: wa * a.c + wb * b.c, wa, wb }; };

function permutations(a) { return a.length < 2 ? [a] : a.flatMap((v, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [v, ...p])); }

export function compoundChart(problem, add, box, pts) {
  const n = problem.n, f = add.f, lo = f.map((g, i) => Math.min(g(problem.v[i].lo), g(problem.v[i].hi))), hi = f.map((g, i) => Math.max(g(problem.v[i].lo), g(problem.v[i].hi)));
  const span = hi.map((h, i) => h - lo[i]), mid = hi.map((h, i) => (h + lo[i]) / 2);
  const vals = pts.map(p => p.map((t, i) => f[i](t))), pv = n - 3, last = n - 1;
  // order: chain positions 0..n-2 are inputs, n-1 is always the result (free choice for the inputs)
  const build = (perm, q) => { // q: x for the n-1 inputs, then signed log-moduli
    const L = perm.map((i, k) => { const m = Math.sign(q[n - 1 + k]) * (0.25 + 0.75 / (1 + Math.exp(-Math.abs(q[n - 1 + k])))) / span[i]; return { x: q[k], m, c: -m * mid[i], i }; });
    const chain = (Ls) => { const T = [join(Ls[0], Ls[1])]; for (let k = 2; k < n - 1; k++) T.push(join(T[k - 2], Ls[k])); return T; };
    let T = chain(L), end = T[T.length - 1];
    // height of the result's centre, and how much each input line's offset moves it
    const w = []; { let acc = 1; for (let k = T.length - 1; k >= 0; k--) { w[k + 1] = acc * T[k].wb; acc *= T[k].wa; } w[0] = acc; }
    const delta = end.c - end.m * mid[last], k = delta / (1 + w.reduce((s, v) => s + v * v, 0));
    L.forEach((l, j) => { l.c -= w[j] * k; }); T = chain(L); end = T[T.length - 1];
    return { L, T, R: { x: end.x, m: -end.m, c: end.c, i: last } };
  };
  const cost = (perm, q) => {
    const { L, T, R } = build(perm, q), all = [...L, R], piv = T.slice(0, -1);
    const xs = [...all, ...piv].map(l => l.x), x0 = Math.min(...xs), x1 = Math.max(...xs), W = x1 - x0; if (!(W > 1e-6) || !Number.isFinite(W)) return 1e9;
    let y0 = Infinity, y1 = -Infinity; for (const l of all) for (const v of [lo[l.i], hi[l.i]]) { const y = l.m * v + l.c; y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    // pivot marks must stay on the page
    for (const l of piv) l.off = 0;
    let off = 0;
    for (const v of vals) { let s = v[perm[0]]; for (let k = 0; k < piv.length; k++) { s += v[perm[k + 1]]; const y = piv[k].m * s + piv[k].c; if (y < y0) off = Math.max(off, y0 - y); if (y > y1) off = Math.max(off, y - y1); } }
    const H = box.h / (y1 - y0), X = box.w / W;
    // error of reading the result: every ruler placement adds SIGMA at each point it is aimed at
    let e2 = 0; T.forEach((t, k) => { const a = k === 0 ? 1 : e2 + 1; e2 = t.wa ** 2 * a + t.wb ** 2 + 1; });
    let c = Math.sqrt(e2) * SIGMA / (Math.abs(R.m) * H * span[last]);
    for (const l of L) c += 0.25 * SIGMA / (Math.abs(l.m) * H * span[l.i]);
    const sorted = [...xs].sort((a, b) => a - b), need = 0.75 * box.w / (xs.length - 1); let tight = 0;
    for (let k = 1; k < sorted.length; k++) { const g = (sorted[k] - sorted[k - 1]) * X; if (g < need) tight += (1 - g / need) ** 2 * 2 + 0.2 * (1 - g / need); }
    return c * (1 + 3 * tight + 6 * off / (y1 - y0));
  };
  const R = rng(3), inputs = [...Array(n - 1).keys()], perms = permutations(inputs).filter(p => p[0] < p[1]);
  const pool = [];
  for (let t = 0; t < 14000; t++) {
    const perm = perms[t % perms.length], q = [...inputs.map(() => R()), ...inputs.map(() => (R() < 0.5 ? -1 : 1) * (0.05 + 4 * R()))], c = cost(perm, q);
    if (c < 1e9) pool.push({ perm, q, c });
  }
  if (!pool.length) return null;
  pool.sort((a, b) => a.c - b.c);
  let best = null;
  for (const { perm, q } of pool.slice(0, 14)) { const r = nelderMead(z => cost(perm, z), q, q.map((_, i) => i < n - 1 ? 0.12 : 0.5), 500); if (!best || r.f < best.f) best = { ...r, perm }; }
  const { L, T, R: W } = build(best.perm, best.x), piv = T.slice(0, -1), all = [...L, W], xs = [...all, ...piv].map(l => l.x);
  let y0 = Infinity, y1 = -Infinity; for (const l of all) for (const v of [lo[l.i], hi[l.i]]) { const y = l.m * v + l.c; y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const x0 = Math.min(...xs), x1 = Math.max(...xs), flip = L[0].x > W.x;
  const X = x => { const u = (x - x0) / (x1 - x0); return box.x + box.w * (flip ? 1 - u : u); }, Y = y => box.y + box.h * (y1 - y) / (y1 - y0);
  const scales = all.map(l => ({ i: l.i, pos: t => [X(l.x), Y(l.m * f[l.i](t) + l.c)] }));
  scales.sort((a, b) => a.i - b.i);
  const pivots = piv.map((l, k) => ({ pivot: true, name: `pivot ${k + 1}`, x: X(l.x), line: [[X(l.x), box.y], [X(l.x), box.y + box.h]] }));
  // steps refer to scales 0..n-1 and pivots n, n+1, ...
  const steps = []; let prev = best.perm[0];
  for (let k = 1; k < n - 1; k++) { const to = k < n - 2 ? n + k - 1 : last; steps.push([prev, best.perm[k], to]); prev = to; }
  return { cost: best.f, kind: 'compound', style: 'compound', source: 'additive', rows: null, straight: scales.map(() => true), box, scales, pivots, steps, order: best.perm };
}
