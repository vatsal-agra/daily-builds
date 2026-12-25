// From an equation to a determinant. Two independent routes:
//   direct:   sample F as a tensor, find rows A(u), B(v), C(w) with F = det[A;B;C]
//   additive: find f1(x1)+...+fn(xn) = 0 hiding behind F (Saint-Robert's criterion, any n)
import { clearFractions, peel, compile, subst, subexpressions, show, vars, num, variable, fn, mul, pow, div, add, sub, FormulaError } from './expr.js';
import { svd, transpose, matmul, nullspace, lstsq, rref, zeros, cross, det3, dot, norm, rng } from './linalg.js';

const RANK_TOL = 1e-9, NULL_TOL = 1e-7;

// ---------- expression helpers ----------
/** c0*e0 + c1*e1 + ... as a tidy expression. */
export function combination(coefs, exprs) {
  let e = null;
  coefs.forEach((c, i) => {
    if (c === 0) return;
    const t = exprs[i].k === 'num' ? num(c * exprs[i].v) : mul(num(Math.abs(c)), exprs[i]);
    if (!e) e = t.k === 'num' || c > 0 ? t : c === -1 ? neg1(exprs[i]) : mul(num(c), exprs[i]);
    else if (t.k === 'num') e = t.v < 0 ? sub(e, num(-t.v)) : add(e, t);
    else e = c < 0 ? sub(e, t) : add(e, t);
  });
  return e || num(0);
}
/** Candidate one-variable functions built from what the formula itself contains, simplest first. */
function candidates(relation, v) {
  const x = variable(v), two = num(2), subs = [...subexpressions(relation, v).values()].slice(0, 14);
  const base = [x, pow(x, two), pow(x, num(3)), div(num(1), x), div(num(1), pow(x, two)), fn('sqrt', x), fn('ln', x), ...subs];
  const out = new Map([['1', num(1)]]);
  const put = e => { const k = show(e, 17); if (!out.has(k)) out.set(k, e); };
  base.forEach(put);
  subs.forEach(a => { put(pow(a, two)); put(div(num(1), a)); put(mul(x, a)); put(fn('ln', a)); if (a.k === 'fn' && a.f === 'ln') put(div(num(1), a)); });
  put(fn('ln', fn('ln', x)));
  subs.forEach((a, i) => subs.forEach((b, j) => { if (j > i) { put(mul(a, b)); } }));
  return [...out.values()].map(e => ({ e, len: show(e, 6).length })).sort((a, b) => a.len - b.len).map(o => o.e);
}

// ---------- direct route ----------
/** Canonical core: find 3-row matrices G1,G2,G3 with core[i][j][k] = det(col i of G1, col j of G2, col k of G3). */
export function factorCore(core) {
  const dims = [core.length, core[0].length, core[0][0].length];
  const order = [0, 1, 2].sort((a, b) => dims[a] - dims[b]); // smallest ranks first
  const get = (i, j, k) => { const t = []; t[order[0]] = i; t[order[1]] = j; t[order[2]] = k; return core[t[0]][t[1]][t[2]]; };
  const [p, q, r] = order.map(o => dims[o]), info = { ranks: dims };
  const sign = [[0, 1, 2], [1, 2, 0], [2, 0, 1]].some(e => e.every((v, i) => v === order[i])) ? 1 : -1;
  const back = Gs => { const o = []; order.forEach((m, i) => { o[m] = Gs[i]; }); if (sign < 0) o[2] = o[2].map(row => row.map(v => -v)); return o; };
  if (r > 3) return { ok: false, info, reason: `rank ${r} (a scale can carry at most 3 independent functions)` };
  if (p < 2) return { ok: false, info, reason: 'one variable factors out of the equation completely' };
  const scale = Math.max(...core.flat(2).map(Math.abs));

  if (q === 3) { // C_i M skew for all i is linear in M
    const slices = []; for (let i = 0; i < p; i++) slices.push(zeros(3, 3).map((row, j) => row.map((_, k) => get(i, j, k) / scale)));
    const eqs = [];
    for (const S of slices) for (let a = 0; a < 3; a++) for (let b = a; b < 3; b++) {
      const row = new Array(9).fill(0); // sum_k S[a][k] M[k][b] + S[b][k] M[k][a] = 0
      for (let k = 0; k < 3; k++) { row[k * 3 + b] += S[a][k]; row[k * 3 + a] += S[b][k]; }
      eqs.push(row);
    }
    const ns = nullspace(eqs, NULL_TOL); info.gap = ns.s[8] / ns.s[0]; info.test = 'skew';
    if (!ns.basis.length) return { ok: false, info, reason: `no matrix makes the core skew-symmetric (residual ${info.gap.toExponential(1)}, needs < 1e-7)` };
    const R = rng(7); let best = null;
    for (let t = 0; t < 30; t++) {
      const c = ns.basis.map((_, i) => ns.basis.length === 1 ? 1 : t < ns.basis.length ? +(t === i) : R() * 2 - 1);
      const m = new Array(9).fill(0); ns.basis.forEach((b, i) => b.forEach((v, j) => { m[j] += c[i] * v; }));
      const M = [m.slice(0, 3), m.slice(3, 6), m.slice(6, 9)], s = svd(M).s, q2 = s[2] / s[0];
      if (!best || q2 > best.q) best = { q: q2, M };
    }
    if (best.q < 1e-6) return { ok: false, info, reason: 'the only skew-symmetrising matrices are singular' };
    // C_i M = [s_i]_x with (S)_{jk} = det(s, e_j, e_k); so C_i = [s_i]_x M^-1: rows B = I, C = M^-1 columns
    const Minv = lstsq(best.M, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    const G1 = zeros(3, p);
    slices.forEach((S, i) => { const K = matmul(S, best.M); G1[0][i] = (K[1][2] - K[2][1]) / 2 * scale; G1[1][i] = (K[2][0] - K[0][2]) / 2 * scale; G1[2][i] = (K[0][1] - K[1][0]) / 2 * scale; });
    return { ok: true, info, solutions: [back([G1, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], Minv])] };
  }
  // two straight scales: need a, b with C(a,b,.) = 0, i.e. a rank-one matrix orthogonal to all slices
  const rows = []; for (let k = 0; k < r; k++) rows.push([get(0, 0, k), get(0, 1, k), get(1, 0, k), get(1, 1, k)].map(v => v / scale));
  while (rows.length < 4) rows.push([0, 0, 0, 0]);
  const Vt = transpose(svd(rows).V), comp = Vt.slice(r);
  const d = m => m[0] * m[3] - m[1] * m[2], found = []; info.test = 'rank-one';
  if (comp.length === 1) { info.gap = Math.abs(d(comp[0])); if (info.gap < NULL_TOL) found.push(comp[0]); else return { ok: false, info, reason: `the two straight scales would have to meet in a point that does not exist (determinant ${info.gap.toExponential(1)}, needs < 1e-7)` }; }
  else { // det(x*M + y*N) = 0, a quadratic
    const [M, Nn] = comp, a = d(M), c = d(Nn), b = M[0] * Nn[3] + M[3] * Nn[0] - M[1] * Nn[2] - M[2] * Nn[1];
    let disc = b * b - 4 * a * c; info.hyperdeterminant = disc; info.gap = Math.max(0, -disc);
    if (disc < -1e-12) return { ok: false, info, reason: `three straight scales would need complex coordinates (hyperdeterminant ${disc.toExponential(1)} < 0)` };
    disc = disc < 1e-12 ? 0 : disc;
    for (const sg of disc ? [1, -1] : [1]) {
      const h = -(b + (b >= 0 ? 1 : -1) * Math.sqrt(disc)) / 2; // stable roots
      const [x, y] = Math.abs(a) + Math.abs(b) + Math.abs(c) < 1e-14 ? [1, 0] : disc === 0 ? (Math.abs(a) > Math.abs(c) ? [-b / 2, a] : [c, -b / 2]) : sg > 0 ? [h, a] : [c, h];
      const m = M.map((v, i) => x * v + y * Nn[i]), n = norm(m); found.push(m.map(v => v / n));
    }
  }
  const solutions = found.map(m => {
    const { U, V } = svd([[m[0], m[1]], [m[2], m[3]]]), a = [U[0][0], U[1][0]], b = [V[0][0], V[1][0]], a1 = [-a[1], a[0]], b1 = [-b[1], b[0]];
    // basis change: index-1 basis (a1, a), index-2 basis (b1, b); a and b both map to the common point (0,0,1)
    const G1 = [[a1[0], a1[1]], [0, 0], [a[0], a[1]]], G2 = [[0, 0], [b1[0], b1[1]], [b[0], b[1]]], G3 = zeros(3, r);
    const C = (x, y, k) => { let s = 0; for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) s += x[i] * y[j] * get(i, j, k); return s; };
    for (let k = 0; k < r; k++) { G3[2][k] = C(a1, b1, k); G3[1][k] = -C(a1, b, k); G3[0][k] = -C(a, b1, k); }
    return back([G1, G2, G3]);
  });
  return { ok: true, info, solutions };
}

function nodes(problem, i, n) { return Array.from({ length: n }, (_, k) => problem.t(i, 0.5 - 0.5 * Math.cos(Math.PI * (k + 0.37) / n))); }

/** Try F = det[A(u);B(v);C(w)] for one polynomial-ised relation. */
export function directForm(problem, relation) {
  const n = 11, names = problem.names, F = compile(relation, names), g = names.map((_, i) => nodes(problem, i, n));
  const T = zeros(n, n).map((r, i) => r.map((_, j) => g[2].map(w => F([g[0][i], g[1][j], w]))));
  if (!T.flat(2).every(Number.isFinite)) return { ok: false, reason: 'undefined at some combinations inside the ranges' };
  const W = [0, 1, 2].map(() => new Array(n).fill(1)); // slice weights: rank is unchanged, conditioning is not
  const el = (m, a, b, c) => m === 0 ? T[a][b][c] : m === 1 ? T[b][a][c] : T[b][c][a];
  const others = m => [0, 1, 2].filter(x => x !== m);
  for (let it = 0; it < 4; it++) for (let m = 0; m < 3; m++) { const [o1, o2] = others(m);
    for (let a = 0; a < n; a++) { let s = 0; for (let b = 0; b < n; b++) for (let c = 0; c < n; c++) s += (el(m, a, b, c) * W[o1][b] * W[o2][c]) ** 2; W[m][a] = s > 0 ? 1 / Math.sqrt(s) : 1; } }
  const bases = [], ranks = [], spectra = [];
  for (let m = 0; m < 3; m++) {
    const [o1, o2] = others(m), M = [];
    for (let a = 0; a < n; a++) { const row = []; for (let b = 0; b < n; b++) for (let c = 0; c < n; c++) row.push(el(m, a, b, c) * W[m][a] * W[o1][b] * W[o2][c]); M.push(row); }
    const { U, s } = svd(M), r = s.filter(v => v > RANK_TOL * s[0]).length;
    ranks.push(r); spectra.push(s.map(v => v / s[0])); bases.push({ U: U.map(row => row.slice(0, r)), r });
  }
  const info = { ranks, spectra };
  if (Math.min(...ranks) < 2) return { ok: false, info, reason: `the equation does not really depend on ${names[ranks.indexOf(Math.min(...ranks))]} (it factors out)` };
  if (Math.max(...ranks) > 3) return { ok: false, info, reason: `the tensor has rank ${ranks.join('x')} in ${names.join(', ')}; a determinant allows at most 3 each` };
  // pick readable functions spanning each variable's fibres
  const funcs = bases.map(({ U, r }, m) => {
    const picked = [], Q = [], mid = names.map((_, i) => g[i][5]), [o1, o2] = others(m);
    const fibres = []; for (const [a, b] of [[2, 3], [7, 8], [2, 8], [8, 2], [5, 5], [0, 10], [10, 0], [4, 9]]) { const env = {}; env[names[o1]] = g[o1][a]; env[names[o2]] = g[o2][b]; fibres.push(subst(relation, env)); }
    for (const e of [...candidates(relation, names[m]), ...fibres]) {
      if (picked.length === r) break;
      const f = compile(e, names), x = mid.slice(), y = g[m].map((t, k) => { x[m] = t; return f(x) * W[m][k]; });
      if (!y.every(Number.isFinite)) continue;
      const ny = norm(y); if (!(ny > 0)) continue;
      const c = transpose(U).map(u => dot(u, y)), res = y.map((v, k) => v - dot(U[k], c));
      if (norm(res) > 1e-10 * ny) continue;
      let z = y.map(v => v / ny); for (let pass = 0; pass < 2; pass++) for (const q of Q) { const d = dot(q, z); z = z.map((v, k) => v - d * q[k]); }
      const nz = norm(z); if (nz < 1e-4) continue;
      Q.push(z.map(v => v / nz)); picked.push({ e, y });
    }
    return picked.length === r ? picked : null;
  });
  if (funcs.some(f => !f)) return { ok: false, info, reason: 'could not isolate one-variable functions' };
  // core tensor in the orthonormal bases (well conditioned), changed to the readable functions afterwards
  const [r1, r2, r3] = ranks, core = zeros(r1, r2).map(r => r.map(() => new Array(r3).fill(0))), P = bases.map(b => transpose(b.U));
  for (let k = 0; k < r3; k++) {
    const S = zeros(n, n).map((r, i) => r.map((_, j) => { let s = 0; for (let c = 0; c < n; c++) s += P[2][k][c] * T[i][j][c] * W[0][i] * W[1][j] * W[2][c]; return s; }));
    const X = matmul(matmul(P[0], S), transpose(P[1])); for (let i = 0; i < r1; i++) for (let j = 0; j < r2; j++) core[i][j][k] = X[i][j];
  }
  // phi(t) = K^T q(t), so G q = (G K^-T) phi
  const toReadable = funcs.map((fs, m) => { const sz = fs.map(f => norm(f.y)), K = matmul(P[m], transpose(fs.map((f, j) => f.y.map(v => v / sz[j])))), r = ranks[m]; return lstsq(transpose(K), zeros(r, r).map((q, i) => { q[i] = 1; return q; })); });
  const sizes = funcs.flatMap(fs => fs.map(f => norm(f.y)));
  const big = Math.max(...core.flat(2).map(Math.abs)); core.forEach(a => a.forEach(b => b.forEach((v, k) => { if (Math.abs(v) < 1e-12 * big) b[k] = 0; })));
  const fac = factorCore(core); Object.assign(info, fac.info);
  if (!fac.ok) return { ok: false, info, reason: fac.reason };
  const charts = fac.solutions.map(G0 => {
    const G = G0.map((g, m) => matmul(g, toReadable[m]));
    const R = rref([0, 1, 2].map(i => [...G[0][i], ...G[1][i], ...G[2][i]]), sizes), cut = [0, r1, r1 + r2, r1 + r2 + r3];
    balance(R, cut);
    const rows = [0, 1, 2].map(m => {
      const exprs = funcs[m].map(f => f.e), row = [0, 1, 2].map(i => tidy(R[i].slice(cut[m], cut[m + 1])));
      return row.map(c => combination(c, exprs));
    });
    return { rows, straight: ranks.map(r => r === 2) };
  });
  return { ok: true, info, charts, relation };
}
/** Rows of the determinant and whole scales may be rescaled freely; use that to turn coefficients into 1. */
function balance(R, cut) {
  const d = [1, null, null], g = [null, null, null], block = (i, m) => R[i].slice(cut[m], cut[m + 1]);
  for (let step = 0; step < 5; step++) {
    let best = null;
    for (let i = 0; i < 3; i++) for (let m = 0; m < 3; m++) {
      if ((d[i] === null) === (g[m] === null)) continue;
      const nz = block(i, m).filter(v => v !== 0); if (nz.length && (!best || nz.length < best.n)) best = { i, m, n: nz.length, c: nz[nz.length - 1] };
    }
    if (!best) break;
    if (d[best.i] === null) d[best.i] = 1 / (best.c * g[best.m]); else g[best.m] = 1 / (best.c * d[best.i]);
  }
  const near = v => { const k = Math.round(v); return k !== 0 && Math.abs(v - k) < 1e-9 * Math.abs(k) ? k : v; };
  for (let i = 0; i < 3; i++) for (let m = 0; m < 3; m++) for (let j = cut[m]; j < cut[m + 1]; j++) R[i][j] = near(R[i][j] * (d[i] ?? 1) * (g[m] ?? 1));
}
const tidy = c => c.map(v => { const r = Number(v.toPrecision(13)); return r; });

// ---------- additive route ----------
const GX = [0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363], GW = [0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];
const gauss = (f, a, b) => { const c = (a + b) / 2, h = (b - a) / 2; let s = 0; for (let i = 0; i < 4; i++) s += GW[i] * (f(c - h * GX[i]) + f(c + h * GX[i])); return s * h; };

const reach = (problem, f, i) => { const v = problem.v[i]; return f.reach ? [Math.max(v.lo, f.reach[0]), Math.min(v.hi, f.reach[1])] : [v.lo, v.hi]; };

/** Newton for variable c so that F(x) = 0, starting from x[c]; mutates x; false when it fails. */
function restore(problem, x, c) {
  for (let it = 0; it < 40; it++) {
    const f = problem.F(x), d = problem.grad[c](x); if (f === 0) return true;
    let step = f / d; if (!Number.isFinite(step)) return false;
    let t = 1; const x0 = x[c];
    while (t > 1e-6) { x[c] = x0 - t * step; const g = problem.F(x); if (Number.isFinite(g) && Math.abs(g) <= Math.abs(f) * (1 + 1e-12)) break; t /= 2; }
    if (t <= 1e-6) { x[c] = x0; return Math.abs(step) < 1e-12 * (1 + Math.abs(x0)); }
    if (Math.abs(step) < 1e-14 * (1e-300 + Math.abs(x[c]))) return true;
  }
  return Math.abs(problem.F(x) / problem.grad[c](x)) < 1e-9 * (1 + Math.abs(x[c]));
}

/** Replace an expensive integral by a dense cubic Hermite table (error around 1e-12 of the scale). */
function tabulate(problem, i, f, N = 1500) {
  const y = Array.from({ length: N + 1 }, (_, k) => f(problem.t(i, k / N))), at = k => y[k];
  const slope = k => k >= 2 && k <= N - 2 ? (at(k - 2) - 8 * at(k - 1) + 8 * at(k + 1) - at(k + 2)) / 12 : k < 2 ? edge(k, 1) : edge(k, -1);
  const edge = (k, d) => d * (-25 * at(k) + 48 * at(k + d) - 36 * at(k + 2 * d) + 16 * at(k + 3 * d) - 3 * at(k + 4 * d)) / 12;
  return t => { const u = problem.s(i, t) * N, k = Math.max(0, Math.min(N - 1, Math.floor(u))), x = u - k, a = y[k], b = y[k + 1], p = slope(k), q = slope(k + 1); return a + x * (p + x * (3 * (b - a) - 2 * p - q + x * (2 * (a - b) + p + q))); };
}

/** f_w for the result variable by walking all inputs together so that the sum of their pieces rises steadily. */
function resultPiece(problem, pieces) {
  const up = pieces.map((f, i) => f(problem.v[i].hi) > f(problem.v[i].lo));
  const at = s => { const x = up.map((u, i) => problem.t(i, u ? s : 1 - s)); return { w: problem.f(x), sum: x.reduce((a, t, i) => a + pieces[i](t), 0) }; };
  const a = at(0), b = at(1); if (!Number.isFinite(a.w) || !Number.isFinite(b.w) || a.w === b.w) return null;
  const f = w => {
    let lo = 0, hi = 1; const inc = b.w > a.w, tol = 1e-12 * Math.abs(b.w - a.w);
    if ((w - a.w) * (w - b.w) > 0) return Math.abs(w - a.w) < tol ? -a.sum : Math.abs(w - b.w) < tol ? -b.sum : NaN;
    for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if ((at(m).w < w) === inc) lo = m; else hi = m; }
    return -at((lo + hi) / 2).sum;
  };
  f.reach = [Math.min(a.w, b.w), Math.max(a.w, b.w)];
  return f;
}

/** Find f_i with sum f_i(x_i) = 0. Returns {ok, f:[functions], exprs?, residual}. */
export function additiveForm(problem, pts) {
  const n = problem.n, PAN = 48; let worst = { residual: Infinity };
  const bases = pts.slice(0, 8);
  outer: for (const x0 of bases) {
    const gr = x => problem.grad.map(g => g(x)), G0 = gr(x0); if (!G0.every(v => Number.isFinite(v) && v !== 0)) continue;
    const pieces = [];
    for (let i = 0; i < n; i++) {
      // sweep x_i, let x_c absorb it, compare against the untouched x_r: F_i/F_r = f_i'(x_i)/f_r'(x_r0)
      let done = null;
      for (let c = n - 1; c >= 0 && !done; c--) for (let r = 0; r < n && !done; r++) {
        if (c === i || r === i || r === c) continue;
        const cAt = new Array(PAN + 1).fill(NaN), edges = Array.from({ length: PAN + 1 }, (_, k) => problem.t(i, k / PAN));
        const rate = (t, guess) => { const x = x0.slice(); x[i] = t; x[c] = guess; if (!restore(problem, x, c)) return { v: NaN }; return { v: problem.grad[i](x) / problem.grad[r](x), c: x[c] }; };
        let k0 = 0; while (k0 < PAN && edges[k0 + 1] <= x0[i]) k0++;
        // walk outwards from the base point, giving up at the first place the sweep leaves the domain or the slope turns
        const c0 = rate(edges[k0], x0[c]), sg0 = Math.sign(c0.v) || Math.sign(rate(edges[k0 + 1], x0[c]).v), go = (k, from) => { const q = rate(edges[k], cAt[from]); cAt[k] = q.c; return Number.isFinite(q.v) && (Math.sign(q.v) === sg0 || (q.v === 0 && (k === 0 || k === PAN))); };
        cAt[k0] = c0.c; let ok = Number.isFinite(c0.v);
        for (let k = k0 + 1; ok && k <= PAN; k++) ok = go(k, k - 1); for (let k = k0 - 1; ok && k >= 0; k--) ok = go(k, k + 1);
        if (!ok) continue;
        const w = G0[r], dens = k => t => rate(t, cAt[k]).v * w, cum = [0];
        for (let k = 0; k < PAN; k++) cum.push(cum[k] + gauss(dens(k), edges[k], edges[k + 1]));
        if (!cum.every(Number.isFinite)) continue;
        const f = t => { const k = Math.max(0, Math.min(PAN - 1, Math.floor(problem.s(i, t) * PAN))); return cum[k] + gauss(dens(k), edges[k], t); };
        const slopes = edges.map((e, k) => dens(Math.min(k, PAN - 1))(e)), sg = Math.sign(slopes[PAN >> 1]);
        if (!sg || !slopes.every((v, k) => Math.sign(v) === sg || (v === 0 && (k === 0 || k === PAN)))) continue; // monotone; flat only at an end
        done = f;
      }
      if (!done && i === n - 1 && problem.f) done = resultPiece(problem, pieces);
      if (!done) continue outer;
      pieces.push(done);
    }
    const S = pts.map(p => pieces.reduce((s, f, i) => s + f(p[i]), 0)), mean = S.reduce((a, b) => a + b, 0) / S.length;
    const span = Math.min(...pieces.map((f, i) => { const [lo, hi] = reach(problem, f, i); return Math.abs(f(hi) - f(lo)); })), residual = Math.max(...S.map(v => Math.abs(v - mean))) / span;
    if (!(residual >= 0)) continue;
    if (residual < worst.residual) worst = { residual, pieces, mean };
    if (residual < 1e-7) break;
    if (residual > 1e-2 && x0 === bases[2]) break; // clearly not additive
  }
  if (!worst.pieces) return { ok: false, reason: 'partial derivatives vanish or are undefined across the ranges', residual: null };
  if (!(worst.residual < 1e-7)) return { ok: false, residual: worst.residual, reason: `F_u/F_v is not a product of one-variable functions (mismatch ${worst.residual.toExponential(1)} of a scale)` };
  // recognise each piece as a + b*candidate
  const parts = worst.pieces.map((f, i) => {
    const [lo, hi] = reach(problem, f, i), s0 = problem.s(i, lo), s1 = problem.s(i, hi), ts = Array.from({ length: 9 }, (_, k) => problem.t(i, s0 + (s1 - s0) * (k + 0.5) / 9)), y = ts.map(f), name = problem.names[i], x = ts.map(t => { const p = pts[0].slice(); p[i] = t; return p; });
    const V = variable(name), cs = [...candidates(problem.relation, name), ...['atan', 'asinh', 'atanh'].map(k => fn(k, V))];
    for (const e of cs) {
      if (e.k === 'num') continue; const c = compile(e, problem.names), z = x.map(c); if (!z.every(Number.isFinite)) continue;
      const zm = z.reduce((a, b) => a + b) / 9, ym = y.reduce((a, b) => a + b) / 9, b = dot(z.map(v => v - zm), y) / dot(z.map(v => v - zm), z.map(v => v - zm)); if (!Number.isFinite(b)) continue;
      const res = Math.max(...z.map((v, k) => Math.abs(ym + b * (v - zm) - y[k]))) / Math.abs(Math.max(...y) - Math.min(...y));
      if (res < 1e-9) return { e, b };
    }
    return null;
  });
  // an unrecognised result scale exists only where some input can reach it
  const rf = worst.pieces[n - 1];
  if (rf.reach && !parts[n - 1]) { const [lo, hi] = reach(problem, rf, n - 1); problem.v[n - 1].lo = lo; problem.v[n - 1].hi = hi; }
  // normalise: overall scale, then one constant
  const known = parts.filter(Boolean).map(p => Math.abs(p.b)); let k = known.length ? 1 / Math.min(...known) : 1;
  const snap = v => { for (let q = 1; q <= 12; q++) { const r = Math.round(v * q) / q; if (r !== 0 && Math.abs(v - r) < 1e-8 * Math.abs(v)) return r; } return Number(v.toPrecision(11)); };
  const fs = [], exprs = [];
  parts.forEach((p, i) => {
    if (p) { const b = snap(p.b * k), e = combination([b], [p.e]), c = compile(e, problem.names), x = new Array(n).fill(0); exprs.push(e); fs.push(t => { x[i] = t; return c(x); }); }
    else { const f = tabulate(problem, i, worst.pieces[i]), o = f(pts[0][i]); exprs.push(null); fs.push(t => k * (f(t) - o)); }
  });
  // a rounded-up automatic range must not run into a singularity or far past what the inputs reach
  const vo = problem.v[n - 1];
  if (vo.auto && vo.raw && !(rf.reach && !parts[n - 1])) {
    const F = fs[n - 1], a = F(vo.raw[0]), b = F(vo.raw[1]), room = 0.12 * Math.abs(b - a);
    if (!(Math.abs(F(vo.lo) - a) <= room)) vo.lo = vo.raw[0];
    if (!(Math.abs(F(vo.hi) - b) <= room)) vo.hi = vo.raw[1];
  }
  let C = pts.map(p => fs.reduce((s, f, i) => s + f(p[i]), 0)); const cbar = C.reduce((a, b) => a + b) / C.length, last = n - 1;
  const spanL = Math.abs(fs[last](problem.v[last].hi) - fs[last](problem.v[last].lo)), con = Math.abs(cbar) < 1e-9 * spanL ? 0 : Number(cbar.toPrecision(12));
  if (con !== 0) { const f = fs[last]; fs[last] = t => f(t) - con; if (exprs[last]) exprs[last] = con > 0 ? sub(exprs[last], num(con)) : add(exprs[last], num(-con)); }
  C = pts.map(p => Math.abs(fs.reduce((s, f, i) => s + f(p[i]), 0)));
  return { ok: true, f: fs, exprs, residual: Math.max(...C) / spanL };
}

// ---------- assembling three-variable charts ----------
const label = (e, name, i) => e || variable(`${'fgh'[i]}(${name})`);

/** Homogeneous charts for f+g+h=0 in the three classical geometries. */
export function additiveCharts(problem, addv) {
  const [f, g, h] = addv.f, L = addv.exprs.map((e, i) => label(e, problem.names[i], i)), one = num(1), zero = num(0);
  const charts = [{ style: 'parallel', pt: [t => [1, 0, f(t)], t => [0, 1, g(t)], t => [1, 1, -h(t)]], rows: [[one, zero, L[0]], [zero, one, L[1]], [one, one, combination([-1], [L[2]])]] }];
  const span = Math.max(...addv.f.map((q, i) => Math.abs(q(problem.v[i].hi) - q(problem.v[i].lo))));
  const asExp = (k, e) => { // exp(k ln y) prints as a power
    let c = k, x = e; if (x.k === '*' && x.a.k === 'num') { c *= x.a.v; x = x.b; }
    if (x.k === 'fn' && x.f === 'ln') return c === -1 ? div(one, x.a) : pow(x.a, num(Number(c.toPrecision(6))));
    return fn('exp', mul(num(Number(c.toPrecision(6))), x));
  };
  const logs = addv.exprs.some(e => e && show(e).includes('ln('));
  const ks = logs && span < 12 ? [1, -1, 0.5, -0.5] : [1.5 / span, -1.5 / span].map(v => Number(v.toPrecision(3)));
  for (const k of ks) if (Math.abs(k) * span < 12) charts.push({ style: 'triangle', k,
    pt: [t => [Math.exp(k * f(t)), 1, 0], t => [0, Math.exp(k * g(t)), 1], t => [1, 0, -Math.exp(k * h(t))]],
    rows: [[asExp(k, L[0]), one, zero], [zero, asExp(k, L[1]), one], [one, zero, neg1(asExp(k, L[2]))]] });
  // a*b = c on the parabola y = x^2: a at (a, a^2), b at (-b, b^2), c on the axis at (0, c)
  const mid = (q, i) => (q(problem.v[i].hi) + q(problem.v[i].lo)) / 2, d = (mid(f, 0) - mid(g, 1)) / 2;
  for (const k of ks) if (Math.abs(k) * span < 6) {
    const s = Number(Math.exp(-k * d).toPrecision(4)), a = t => s * Math.exp(k * f(t)), b = t => Math.exp(k * g(t)) / s;
    const A = mul(num(s), asExp(k, L[0])), B = mul(num(Number((1 / s).toPrecision(8))), asExp(k, L[1])), two = num(2);
    charts.push({ style: 'conic', k, pt: [t => { const x = a(t); return [x, x * x, 1]; }, t => { const x = b(t); return [-x, x * x, 1]; }, t => [0, Math.exp(-k * h(t)), 1]],
      rows: [[A, pow(A, two), one], [neg1(B), pow(B, two), one], [zero, asExp(-k, L[2]), one]] });
  }
  charts.forEach(c => { c.straight = c.style === 'conic' ? [false, false, true] : [true, true, true]; c.source = 'additive'; });
  return charts;
}
const neg1 = e => e.k === 'neg' ? e.a : { k: 'neg', a: e };

/** Everything known about a problem: candidate charts plus a log of what was tried. */
export function derive(problem) {
  const pts = problem.sample(160, 11);
  problem.grad.forEach((g, i) => { if (pts.every(p => Math.abs(g(p)) < 1e-14)) throw new FormulaError(`${problem.names[i]} cancels out of the formula; remove it`); });
  const log = [], charts = []; let additive = null;
  if (problem.n === 3) {
    const seen = new Set(); let eq = problem.eq;
    for (let step = 0; eq && step < 8; step++) {
      const rel = clearFractions(eq), key = show(rel, 17);
      if (!seen.has(key)) {
        seen.add(key); const r = directForm(problem, rel); log.push({ route: 'direct', form: `${show(eq.lhs)} = ${show(eq.rhs)}`, ok: r.ok, reason: r.reason, ...r.info });
        if (r.ok) { r.charts.forEach(c => {
          const fns = c.rows.map((row, m) => row.map(e => compile(e, problem.names))), x = [0, 0, 0];
          const pt = fns.map((row, m) => t => { x[m] = t; return row.map(q => q(x)); });
          charts.push({ style: c.straight.every(Boolean) ? 'straight' : 'curved', source: 'direct', straight: c.straight, rows: c.rows, pt });
        }); break; }
      }
      eq = peel(eq);
    }
  }
  additive = additiveForm(problem, pts);
  log.push({ route: 'additive', ok: additive.ok, reason: additive.reason, residual: additive.residual, form: additive.ok ? sumText(problem, additive) : null });
  if (additive.ok && problem.n === 3) charts.push(...additiveCharts(problem, additive));
  // keep only charts that really vanish on the surface
  const good = charts.filter(c => {
    c.residual = chartResidual(c, pts); return c.residual < 1e-6;
  });
  return { charts: good, additive, log, pts };
}
export function sumText(problem, a) {
  return combination(a.f.map(() => 1), a.exprs.map((e, i) => e || variable(`f${i + 1}(${problem.names[i]})`))) && a.exprs.map((e, i) => e ? show(e) : `f${i + 1}(${problem.names[i]})`).join(' + ').replace(/\+ -/g, '- ') + ' = 0';
}
/** Largest normalised determinant over surface points: 0 means the three points are collinear. */
export function chartResidual(c, pts) {
  let m = 0;
  for (const p of pts) { const q = c.pt.map((f, i) => { const v = f(p[i]), n = norm(v); return v.map(x => x / n); }); const d = Math.abs(det3(...q)); if (!(d <= m)) m = d; if (Number.isNaN(d)) return Infinity; }
  return m;
}
