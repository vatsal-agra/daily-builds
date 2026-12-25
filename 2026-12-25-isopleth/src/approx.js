// When a formula has no exact nomogram we can still look for the best one: three polynomial curves
// whose marks are as nearly collinear as possible, fitted by Levenberg-Marquardt. The residual is
// the smallest joint shift of the three marks that would make them line up, as a fraction of a scale.
import { svd, transpose, solveSPD, rng } from './linalg.js';

const cheb = (s, d) => { const x = 2 * s - 1, T = [1, x]; for (let k = 2; k <= d; k++) T.push(2 * x * T[k - 1] - T[k - 2]); return T.slice(0, d + 1); };
const dcheb = (s, d) => { const x = 2 * s - 1, U = [1, 2 * x]; for (let k = 2; k <= d; k++) U.push(2 * x * U[k - 1] - U[k - 2]); return Array.from({ length: d + 1 }, (_, k) => k ? 2 * k * U[k - 1] : 0); };

function residuals(c, B, D, d) {
  const m = d + 1, out = new Float64Array(B.length);
  for (let p = 0; p < B.length; p++) {
    const X = [0, 0, 0], Y = [0, 0, 0], dX = [0, 0, 0], dY = [0, 0, 0];
    for (let i = 0; i < 3; i++) { const b = B[p][i], e = D[p][i], o = i * 2 * m; for (let k = 0; k < m; k++) { X[i] += c[o + k] * b[k]; Y[i] += c[o + m + k] * b[k]; dX[i] += c[o + k] * e[k]; dY[i] += c[o + m + k] * e[k]; } }
    const det = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]);
    let g = 0; for (let i = 0; i < 3; i++) { const j = (i + 1) % 3, k = (i + 2) % 3, t = dX[i] * (Y[j] - Y[k]) - dY[i] * (X[j] - X[k]); g += t * t; }
    out[p] = det / Math.sqrt(g + 1e-18);
  }
  return out;
}
const rmsOf = r => { let s = 0; for (const v of r) s += v * v; return Math.sqrt(s / r.length); };

function fit(c, B, D, d, iters) {
  const n = c.length, ridge = 1e-7; let r = residuals(c, B, D, d), f = r.reduce((a, v) => a + v * v, 0) + ridge * c.reduce((a, v) => a + v * v, 0), mu = 1e-3;
  for (let it = 0; it < iters; it++) {
    const J = []; for (let j = 0; j < n; j++) { const h = 1e-6 * (1 + Math.abs(c[j])), q = c.slice(); q[j] += h; const rp = residuals(q, B, D, d); for (let p = 0; p < r.length; p++) rp[p] = (rp[p] - r[p]) / h; J.push(rp); }
    const A = J.map((a, i) => J.map((b, j) => { if (j > i) return 0; let s = 0; for (let p = 0; p < a.length; p++) s += a[p] * b[p]; return s; })); for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) A[i][j] = A[j][i];
    const g = J.map((a, i) => { let s = 0; for (let p = 0; p < a.length; p++) s += a[p] * r[p]; return -s - ridge * c[i]; });
    let better = false;
    for (let t = 0; t < 8; t++) {
      const M = A.map((row, i) => row.map((v, j) => i === j ? v * (1 + mu) + ridge + 1e-12 : v)), dx = solveSPD(M, g); if (!dx) { mu *= 10; continue; }
      const q = c.map((v, i) => v + dx[i]), rq = residuals(q, B, D, d), fq = rq.reduce((a, v) => a + v * v, 0) + ridge * q.reduce((a, v) => a + v * v, 0);
      if (fq < f) { const gain = (f - fq) / f; c = q; r = rq; f = fq; mu = Math.max(mu / 5, 1e-12); better = gain > 1e-5; break; }
      mu *= 6;
    }
    if (!better) break;
  }
  return { c, rms: rmsOf(r) };
}

export function approximateCharts(problem, { points = 260, degrees = [3, 5, 7], starts = 5 } = {}) {
  const pts = problem.sample(points, 21), S = pts.map(p => p.map((t, i) => Math.min(1, Math.max(0, problem.s(i, t)))));
  const basis = d => [S.map(p => p.map(s => cheb(s, d))), S.map(p => p.map(s => dcheb(s, d)))], d0 = degrees[0];
  // starting point: the best f(u)+g(v)+h(w)=0 in the least-squares sense, drawn as a parallel chart
  const [B0, D0] = basis(d0), rows = B0.map(p => [1, ...p.flatMap(b => b.slice(1))]), { V } = svd(rows), R = rng(17), done = [];
  for (let t = 0; t < starts; t++) {
    const col = V[0].length - 1 - (t % 2), a = transpose(V)[col], size = Math.max(...a.map(Math.abs)), F = i => a.slice(1 + i * d0, 1 + (i + 1) * d0).map(v => v / size), pad = v => [0, ...v];
    const zero = () => new Array(d0 + 1).fill(0), cst = v => { const z = zero(); z[0] = v; return z; }, h = pad(F(2)).map(v => -v / 2); h[0] -= a[0] / size / 2;
    let c = [...cst(0), ...pad(F(0)), ...cst(1), ...pad(F(1)), ...cst(0.5), ...h];
    if (t > 0) c = c.map(v => v + (R() - 0.5) * (t > 1 ? 0.5 : 0.1));
    let r = fit(c, B0, D0, d0, 40); done.push({ ...r, d: d0 });
  }
  done.sort((a, b) => a.rms - b.rms);
  const charts = [];
  for (let s of done.slice(0, 2)) {
    for (const d of degrees.slice(1)) { const m = s.d + 1, up = []; for (let k = 0; k < 6; k++) up.push(...s.c.slice(k * m, (k + 1) * m), ...new Array(d - s.d).fill(0)); const [B, D] = basis(d); s = { ...fit(up, B, D, d, 40), d }; }
    const m = s.d + 1, C = s.c, ev = (i, t) => { const b = cheb(problem.s(i, t), s.d); let x = 0, y = 0; for (let k = 0; k < m; k++) { x += C[i * 2 * m + k] * b[k]; y += C[i * 2 * m + m + k] * b[k]; } return [x, y, 1]; };
    charts.push({ style: 'approximate', source: 'fit', straight: [false, false, false], rows: null, pt: [0, 1, 2].map(i => t => ev(i, t)), rms: s.rms });
  }
  return { charts, pts };
}
