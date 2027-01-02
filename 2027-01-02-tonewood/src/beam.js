// A bar as a Timoshenko beam of varying thickness, free at both ends: the fast model.
// Units everywhere in the engine: metres, kilograms, seconds, pascals.

// A bar: { L, b, h: [thickness at the middle of each element], E, G, rho, holes?: [{x, d}] }
// A hole is a cord hole through the width at height zc (fraction of thickness, default 1/2).

const KAPPA = 5 / 6;

/** Share of an element [x0,x1] taken out by the holes: mean chord and mean cubed chord. */
function holeChord(holes, x0, x1) {
  let c = 0, c3 = 0;
  for (const o of holes || []) {
    const r = o.d / 2, n = 8;
    if (x1 < o.x - r || x0 > o.x + r) continue;
    for (let i = 0; i < n; i++) {
      const t = x0 + (i + 0.5) * (x1 - x0) / n - o.x;
      if (Math.abs(t) < r) { const k = 2 * Math.sqrt(r * r - t * t); c += k / n; c3 += k * k * k / n; }
    }
  }
  return [c, c3];
}

/** Stiffness (10 numbers, upper triangle) and mass of one element. */
function element(bar, le, h, c, c3, k, m) {
  const A = bar.b * Math.max(h - c, h * 0.05), I = bar.b * Math.max(h * h * h - c3, h * h * h * 0.05) / 12;
  const phi = 12 * bar.E * I / (KAPPA * bar.G * A * le * le), q = 1 + phi;
  const s = bar.E * I / (le * le * le * q);
  k[0] = 12 * s; k[1] = 6 * le * s; k[2] = -12 * s; k[3] = 6 * le * s;
  k[4] = (4 + phi) * le * le * s; k[5] = -6 * le * s; k[6] = (2 - phi) * le * le * s;
  k[7] = 12 * s; k[8] = -6 * le * s; k[9] = (4 + phi) * le * le * s;
  const a = bar.rho * A * le / (q * q), r = bar.rho * I / (q * q * le), p2 = phi * phi;
  const m1 = a * (13 / 35 + 0.7 * phi + p2 / 3) + r * 1.2;
  const m2 = (a * (11 / 210 + 11 * phi / 120 + p2 / 24) + r * (0.1 - phi / 2)) * le;
  const m3 = a * (9 / 70 + 0.3 * phi + p2 / 6) - r * 1.2;
  const m4 = (-a * (13 / 420 + 3 * phi / 40 + p2 / 24) + r * (0.1 - phi / 2)) * le;
  const m5 = (a * (1 / 105 + phi / 60 + p2 / 120) + r * (2 / 15 + phi / 6 + p2 / 3)) * le * le;
  const m6 = (-a * (1 / 140 + phi / 60 + p2 / 120) + r * (-1 / 30 - phi / 6 + p2 / 6)) * le * le;
  m[0] = m1; m[1] = m2; m[2] = m3; m[3] = m4; m[4] = m5; m[5] = -m4; m[6] = m6; m[7] = m1; m[8] = -m2; m[9] = m5;
}
const PAIR = [[0, 0], [0, 1], [0, 2], [0, 3], [1, 1], [1, 2], [1, 3], [2, 2], [2, 3], [3, 3]];

/** Smallest modes of K v = lambda M v for symmetric banded matrices stored as rows [i][j-i]. */
export function bandModes(K, M, n, bw, count, shift, start) {
  const w = bw + 1, F = new Float64Array(n * w), D = new Float64Array(n);
  for (let i = 0; i < n * w; i++) F[i] = K[i] + shift * M[i];
  for (let i = 0; i < n; i++) {                       // U'DU in place
    const d = F[i * w]; D[i] = d;
    if (!(d > 0)) throw new Error('the bar model broke down: check the sizes and the material');
    for (let a = 1; a < w && i + a < n; a++) {
      const f = F[i * w + a] / d;
      if (f) for (let b = a; b < w && i + b < n; b++) F[(i + a) * w + b - a] -= f * F[i * w + b];
    }
    for (let a = 1; a < w; a++) F[i * w + a] /= d;
  }
  const solve = (v) => {
    for (let i = 0; i < n; i++) for (let a = 1; a < w && i + a < n; a++) v[i + a] -= F[i * w + a] * v[i];
    for (let i = n - 1; i >= 0; i--) { let s = v[i] / D[i]; for (let a = 1; a < w && i + a < n; a++) s -= F[i * w + a] * v[i + a]; v[i] = s; }
  };
  const mul = (A, v) => {
    const o = new Float64Array(n);
    for (let i = 0; i < n; i++) { o[i] += A[i * w] * v[i]; for (let a = 1; a < w && i + a < n; a++) { const x = A[i * w + a]; o[i] += x * v[i + a]; o[i + a] += x * v[i]; } }
    return o;
  };
  const dot = (a, b) => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; };
  let V = start, old = null, lam;
  for (let it = 0; it < 60; it++) {
    const X = V.map((v) => { const y = mul(M, v); solve(y); return y; });
    const MX = X.map((x) => mul(M, x)), KX = X.map((x) => mul(K, x)), q = X.length;
    const a = X.map((x) => KX.map((y) => dot(x, y))), b = X.map((x) => MX.map((y) => dot(x, y)));
    const r = smallModes(a, b);
    lam = r.values;
    V = r.vectors.map((c) => { const o = new Float64Array(n); for (let j = 0; j < q; j++) for (let i = 0; i < n; i++) o[i] += c[j] * X[j][i]; return o; });
    if (old && lam.slice(0, count).every((l, i) => Math.abs(l - old[i]) < 1e-10 * (shift + Math.abs(l)))) break;
    old = lam;
  }
  return { values: lam.slice(0, count), vectors: V.slice(0, count) };
}

/** Dense a c = lambda b c, ascending, vectors scaled so c' b c = 1. */
export function smallModes(a, b) {
  const n = a.length, s = b.map((r, i) => 1 / Math.sqrt(r[i])), L = b.map((r, i) => r.map((x, j) => x * s[i] * s[j]));
  for (let j = 0; j < n; j++) {
    for (let k = 0; k < j; k++) for (let i = j; i < n; i++) L[i][j] -= L[i][k] * L[j][k];
    const d = Math.sqrt(Math.max(L[j][j], 1e-300));
    for (let i = j; i < n; i++) L[i][j] /= d;
  }
  const C = a.map((r, i) => r.map((x, j) => x * s[i] * s[j]));
  for (let c = 0; c < n; c++) for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) C[i][c] -= L[i][k] * C[k][c]; C[i][c] /= L[i][i]; }
  for (let r = 0; r < n; r++) for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) C[r][i] -= L[i][k] * C[r][k]; C[r][i] /= L[i][i]; }
  const { values, vectors } = jacobi(C);
  return { values, vectors: vectors.map((v) => { const o = v.slice(); for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) o[i] -= L[k][i] * o[k]; o[i] /= L[i][i]; } return o.map((x, i) => x * s[i]); }) };
}

export function jacobi(A) {
  const n = A.length, a = A.map((r, i) => r.map((x, j) => (x + A[j][i]) / 2)), V = a.map((_, i) => a.map((_, j) => +(i === j)));
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0, di = 0;
    for (let i = 0; i < n; i++) { di += a[i][i] ** 2; for (let j = 0; j < i; j++) off += a[i][j] ** 2; }
    if (off <= 1e-30 * di) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (!a[p][q]) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = (th < 0 ? -1 : 1) / (Math.abs(th) + Math.hypot(th, 1)), c = 1 / Math.hypot(t, 1), s = t * c;
      for (let k = 0; k < n; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < n; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
      for (let k = 0; k < n; k++) { const x = V[p][k], y = V[q][k]; V[p][k] = c * x - s * y; V[q][k] = s * x + c * y; }
    }
  }
  const o = a.map((_, i) => i).sort((i, j) => a[i][i] - a[j][j]);
  return { values: o.map((i) => a[i][i]), vectors: o.map((i) => V[i]) };
}

/**
 * Bending modes of a bar: frequencies, shapes at the element joints, still points.
 * With `sens`, also d ln f / d h for every element (per metre of thickness).
 */
export function bendingModes(bar, count = 3, sens = false) {
  const N = bar.h.length, le = bar.L / N, n = 2 * (N + 1), w = 4;
  const K = new Float64Array(n * w), M = new Float64Array(n * w), k = new Float64Array(10), m = new Float64Array(10), ch = [];
  const Es = bar.Ex, soft = { ...bar };
  for (let e = 0; e < N; e++) {
    const c = holeChord(bar.holes, e * le, (e + 1) * le); ch.push(c);
    if (Es) { soft.E = bar.E * Es[e]; soft.G = bar.G * Es[e]; }
    element(soft, le, bar.h[e], c[0], c[1], k, m);
    for (let p = 0; p < 10; p++) { const i = 2 * e + PAIR[p][0], j = PAIR[p][1] - PAIR[p][0]; K[i * w + j] += k[p]; M[i * w + j] += m[p]; }
  }
  // starting guesses: rigid motions and waves
  const q = count + 5, start = [];
  for (let j = 0; j < q; j++) {
    const v = new Float64Array(n);
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      if (j < 2) { v[2 * i] = j ? t - 0.5 : 1; v[2 * i + 1] = j ? 1 / bar.L : 0; }
      else { const a = Math.PI * (j - 0.5); v[2 * i] = Math.cos(a * (t - 0.5) + (j % 2 ? Math.PI / 2 : 0)); v[2 * i + 1] = -a / bar.L * Math.sin(a * (t - 0.5) + (j % 2 ? Math.PI / 2 : 0)); }
    }
    start.push(v);
  }
  const hm = bar.h.reduce((a, b) => a + b) / N, guess = (1.03 * hm / (bar.L * bar.L)) ** 2 * bar.E / bar.rho * 40;
  const r = bandModes(K, M, n, 3, count + 2, guess * 0.3, start);
  const out = { f: [], shape: [], nodes: [], grad: [], x: Array.from({ length: N + 1 }, (_, i) => i * le) };
  for (let j = 2; j < count + 2; j++) {
    const lam = r.values[j], v = r.vectors[j], y = new Float64Array(N + 1), z = [];
    const sg = v[0] < 0 ? -1 : 1;
    for (let i = 0; i <= N; i++) y[i] = sg * v[2 * i];
    for (let i = 0; i < N; i++) if (y[i] * y[i + 1] <= 0 && y[i] !== y[i + 1]) {       // cubic between joints
      const a = y[i], b = y[i + 1], s0 = sg * v[2 * i + 1] * le, s1 = sg * v[2 * i + 3] * le; let t = a / (a - b);
      for (let it = 0; it < 4; it++) { const F = (1 + 2 * t) * (1 - t) ** 2 * a + t * (1 - t) ** 2 * s0 + t * t * (3 - 2 * t) * b + t * t * (t - 1) * s1; t = Math.min(1, Math.max(0, t - F / (b - a))); }
      z.push((i + t) * le);
    }
    out.f.push(Math.sqrt(Math.max(lam, 0)) / (2 * Math.PI)); out.shape.push(y); out.nodes.push(z);
    if (sens) {
      const g = new Float64Array(N), k2 = new Float64Array(10), m2 = new Float64Array(10);
      for (let e = 0; e < N; e++) {
        const d = bar.h[e] * 1e-4;
        if (Es) { soft.E = bar.E * Es[e]; soft.G = bar.G * Es[e]; }
        element(soft, le, bar.h[e] + d, ch[e][0], ch[e][1], k, m); element(soft, le, bar.h[e] - d, ch[e][0], ch[e][1], k2, m2);
        let s = 0;
        for (let p = 0; p < 10; p++) { const [a, b] = PAIR[p]; s += (a === b ? 1 : 2) * v[2 * e + a] * v[2 * e + b] * (k[p] - k2[p] - lam * (m[p] - m2[p])); }
        g[e] = s / (2 * d) / (2 * lam);
      }
      out.grad.push(g);
    }
  }
  return out;
}

/** Twisting frequencies. Gt is the stiffness against sliding in the plane of the bar's face. */
export function twistModes(bar, count = 2) {
  const N = bar.h.length, le = bar.L / N, K = new Float64Array(2 * (N + 1)), M = new Float64Array(2 * (N + 1)), b = bar.b;
  for (let e = 0; e < N; e++) {
    const h = bar.h[e], lo = Math.min(b, h), hi = Math.max(b, h), g = (bar.Gt || bar.G) * (bar.Ex ? bar.Ex[e] : 1);
    let sum = 0; const r = Math.sqrt((bar.Gt || bar.G) / bar.G), q = hi === b ? hi / r : hi * r;      // grain: stretch the section
    for (let i = 1; i < 12; i += 2) sum += Math.tanh(i * Math.PI * q / (2 * lo)) / i ** 5;
    const J = hi * lo ** 3 / 3 * (1 - 192 / Math.PI ** 5 * lo / q * sum), k = g * J / le, m = bar.rho * b * h * (b * b + h * h) / 12 * le;
    K[2 * e] += k; K[2 * e + 1] -= k; K[2 * e + 2] += k; M[2 * e] += m / 3; M[2 * e + 1] += m / 6; M[2 * e + 2] += m / 3;
  }
  const start = Array.from({ length: count + 4 }, (_, j) => Float64Array.from({ length: N + 1 }, (_, i) => Math.cos(Math.PI * j * i / N)));
  const r = bandModes(K, M, N + 1, 1, count + 1, (bar.Gt || bar.G) / bar.rho / bar.L ** 2, start);
  return r.values.slice(1).map((l) => Math.sqrt(Math.max(l, 0)) / (2 * Math.PI));
}
