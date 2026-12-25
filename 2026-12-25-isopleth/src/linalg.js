// Small dense linear algebra. Matrices are arrays of rows.
export const zeros = (m, n) => Array.from({ length: m }, () => new Array(n).fill(0));
export const transpose = A => A[0].map((_, j) => A.map(r => r[j]));
export const matmul = (A, B) => A.map(r => B[0].map((_, j) => { let s = 0; for (let k = 0; k < B.length; k++) s += r[k] * B[k][j]; return s; }));
export const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
export const norm = a => Math.sqrt(dot(a, a));
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const det3 = (a, b, c) => dot(a, cross(b, c));

/** One-sided Jacobi SVD, accurate for tiny singular values. Returns {U (m x k), s, V (n x k)}, s descending. */
export function svd(A) {
  const m = A.length, n = A[0].length;
  if (n > m) { const r = svd(transpose(A)); return { U: r.V, s: r.s, V: r.U }; }
  const cols = transpose(A).map(c => c.slice()), V = zeros(n, n).map((r, i) => { r[i] = 1; return r; }); // V stored by column
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      const x = cols[p], y = cols[q], a = dot(x, x), b = dot(y, y), c = dot(x, y);
      if (c === 0 || Math.abs(c) <= 1e-16 * Math.sqrt(a * b)) continue;
      off = Math.max(off, Math.abs(c) / Math.sqrt(a * b));
      const z = (b - a) / (2 * c), t = (z >= 0 ? 1 : -1) / (Math.abs(z) + Math.sqrt(1 + z * z)), cs = 1 / Math.sqrt(1 + t * t), sn = cs * t;
      for (const [P, Q, len] of [[x, y, m], [V[p], V[q], n]])
        for (let i = 0; i < len; i++) { const u = P[i], v = Q[i]; P[i] = cs * u - sn * v; Q[i] = sn * u + cs * v; }
    }
    if (off < 1e-15) break;
  }
  const s = cols.map(norm), ord = s.map((_, i) => i).sort((i, j) => s[j] - s[i]);
  return { s: ord.map(i => s[i]), U: transpose(ord.map(i => cols[i].map(v => s[i] > 0 ? v / s[i] : 0))), V: transpose(ord.map(i => V[i])) };
}

/** Basis of the null space (rows) with singular values below rel*max, plus the spectrum. */
export function nullspace(A, rel) {
  const n = A[0].length, B = A.slice(); while (B.length < n) B.push(new Array(n).fill(0));
  const { s, V } = svd(B), Vt = transpose(V);
  return { basis: Vt.filter((_, i) => s[i] <= rel * s[0]), s, last: Vt[n - 1] };
}

/** Least squares min |A x - b| for one or more right-hand sides (b is a matrix of columns), via SVD. */
export function lstsq(A, B, rel = 1e-13) {
  const { U, s, V } = svd(A), Ut = transpose(U);
  const Y = matmul(Ut, B).map((r, i) => r.map(x => s[i] > rel * s[0] ? x / s[i] : 0));
  return matmul(V, Y);
}

/** Solve a symmetric positive system by Cholesky; null if not positive definite. */
export function solveSPD(A, b) {
  const n = b.length, L = zeros(n, n);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    if (i === j) { if (!(s > 0)) return null; L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j];
  }
  const y = []; for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i][k] * y[k]; y[i] = s / L[i][i]; }
  const x = new Array(n); for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k]; x[i] = s / L[i][i]; }
  return x;
}

/**
 * Reduced row echelon form, cleaned of round-off. Column j of M belongs to a function of size `size[j]`
 * that has been normalised to 1; decisions use the normalised numbers, the result refers to the originals.
 */
export function rref(M, size) {
  const A = M.map(r => r.slice()), n = A[0].length, piv = []; let row = 0;
  const big = Math.max(...A.flat().map(Math.abs));
  for (let c = 0; c < n && row < A.length; c++) {
    let p = row; for (let i = row; i < A.length; i++) if (Math.abs(A[i][c]) > Math.abs(A[p][c])) p = i;
    if (Math.abs(A[p][c]) < 1e-6 * big) continue;
    [A[p], A[row]] = [A[row], A[p]];
    const d = A[row][c]; A[row] = A[row].map(v => v / d);
    for (let i = 0; i < A.length; i++) if (i !== row) { const f = A[i][c]; A[i] = A[i].map((v, j) => v - f * A[row][j]); }
    piv[row++] = c;
  }
  const near = v => { const k = Math.round(v); return k !== 0 && Math.abs(v - k) < 1e-10 * Math.abs(k) ? k : v; };
  return A.map((r, i) => r.map((v, j) => Math.abs(v) < 1e-11 ? 0 : near(v / size[j] * size[piv[i]])));
}

/** Deterministic random numbers (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Nelder-Mead minimiser. */
export function nelderMead(f, x0, step, iters) {
  const n = x0.length; let S = [x0, ...x0.map((_, i) => x0.map((v, j) => j === i ? v + (Array.isArray(step) ? step[i] : step) : v))].map(x => ({ x, f: f(x) }));
  for (let it = 0; it < iters; it++) {
    S.sort((a, b) => a.f - b.f);
    if (Math.abs(S[n].f - S[0].f) < 1e-10 * (1e-12 + Math.abs(S[0].f))) break;
    const c = x0.map((_, j) => { let s = 0; for (let i = 0; i < n; i++) s += S[i].x[j]; return s / n; });
    const at = t => { const x = c.map((v, j) => v + t * (S[n].x[j] - v)); return { x, f: f(x) }; };
    const r = at(-1);
    if (r.f < S[0].f) { const e = at(-2); S[n] = e.f < r.f ? e : r; }
    else if (r.f < S[n - 1].f) S[n] = r;
    else { const k = at(r.f < S[n].f ? -0.5 : 0.5); if (k.f < Math.min(r.f, S[n].f)) S[n] = k; else S = S.map((p, i) => i ? (x => ({ x, f: f(x) }))(p.x.map((v, j) => (v + S[0].x[j]) / 2)) : p); }
  }
  S.sort((a, b) => a.f - b.f); return S[0];
}
