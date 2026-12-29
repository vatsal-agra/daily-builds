// From a drawn curve to linkages that trace it.
//
// 1. Atlas: throw random crank-driven linkages, trace each, and compare its
//    curve with the target after the best shift, turn and resize (which has a
//    closed form when both curves are sampled evenly along their length).
// 2. Fit: least squares on the bar proportions, position still closed-form.
// 3. Polish: least squares on every real dimension, using distances to the
//    curve itself instead of matched sample points.
import { newMech, addGround, addCrank, addDyad, addPoint, solve, analyse, transformMech } from './mech.js';
import { plan } from './build.js';
import { CurveError, cleanCurve, resample, sizeOf, bbox, nearest, compareCurves, lengthOf } from './curve.js';

const TAU = Math.PI * 2, DEG = Math.PI / 180;
export function rng(seed) { let s = seed >>> 0 || 1; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/*
 * Shape vector q (ground bar = 1, shaft at the origin, other pivot at (1,0)):
 *   four-bar: ln crank, ln coupler, ln rocker, u, v        P in the coupler frame
 *   six-bar adds: ex, ey, ln PD, ln ED, qu, qv             second pivot, dyad, new traced point
 * Sides are kept separately: s1 and s2 = +1 or -1.
 */
const N = 72; // crank steps while searching
const COS = Float64Array.from({ length: N }, (_, i) => Math.cos(TAU * i / N)), SIN = Float64Array.from({ length: N }, (_, i) => Math.sin(TAU * i / N));

/** Trace one shape around its full turn. Returns false if it jams; info collects slack and force angles. */
function traceShape(q, s1, s2, out, info) {
  const a = Math.exp(q[0]), b = Math.exp(q[1]), c = Math.exp(q[2]), six = q.length > 5;
  let l1, l2; if (six) { l1 = Math.exp(q[7]); l2 = Math.exp(q[8]); }
  let sin2 = 1; // smallest sine of a transmission angle
  for (let i = 0; i < N; i++) {
    const ax = a * COS[i], ay = a * SIN[i]; let dx = 1 - ax, dy = -ay; const d2 = dx * dx + dy * dy, d = Math.sqrt(d2);
    let u = (d2 + b * b - c * c) / (2 * d), h2 = b * b - u * u; if (h2 <= 0) return false;
    let h = s1 * Math.sqrt(h2); dx /= d; dy /= d;
    const s = Math.abs(h) * d / (b * c); if (s < sin2) sin2 = s;
    // coupler direction = (u,h)/b in the A->C frame
    let ex = (u * dx - h * dy) / b, ey = (u * dy + h * dx) / b;
    let px = ax + q[3] * ex - q[4] * ey, py = ay + q[3] * ey + q[4] * ex;
    if (six) {
      let fx = q[5] - px, fy = q[6] - py; const e2 = fx * fx + fy * fy, e = Math.sqrt(e2); if (e < 1e-9) return false;
      u = (e2 + l1 * l1 - l2 * l2) / (2 * e); h2 = l1 * l1 - u * u; if (h2 <= 0) return false;
      h = s2 * Math.sqrt(h2); fx /= e; fy /= e;
      const t = Math.abs(h) * e / (l1 * l2); if (t < sin2) sin2 = t;
      ex = (u * fx - h * fy) / l1; ey = (u * fy + h * fx) / l1;
      const nx = px + q[9] * ex - q[10] * ey; py = py + q[9] * ey + q[10] * ex; px = nx;
    }
    out[2 * i] = px; out[2 * i + 1] = py;
  }
  info.sin = sin2;
  return true;
}

const cum = new Float64Array(2 * N + 1);
function arcTable(z) { // cumulative length over two turns
  cum[0] = 0;
  for (let i = 0; i < 2 * N; i++) { const p = i % N, r = (i + 1) % N; cum[i + 1] = cum[i] + Math.hypot(z[2 * r] - z[2 * p], z[2 * r + 1] - z[2 * p + 1]); }
}
/** Sample n points evenly along the traced curve between two crank steps (real numbers, 0 <= f0 < N, f1 <= f0+N). */
function sampleArc(z, f0, f1, n, closed, out) {
  const at = (f) => { const i = Math.min(2 * N - 1, Math.floor(f)); return cum[i] + (f - i) * (cum[i + 1] - cum[i]); };
  const s0 = at(f0), s1 = at(f1), div = closed ? n : n - 1; let i = Math.min(2 * N - 1, Math.floor(f0));
  for (let k = 0; k < n; k++) {
    const s = s0 + (s1 - s0) * k / div; while (i < 2 * N - 1 && cum[i + 1] < s) i++;
    const seg = cum[i + 1] - cum[i], t = seg > 0 ? (s - cum[i]) / seg : 0, p = i % N, r = (i + 1) % N;
    out[2 * k] = z[2 * p] + t * (z[2 * r] - z[2 * p]); out[2 * k + 1] = z[2 * p + 1] + t * (z[2 * r + 1] - z[2 * p + 1]);
  }
  return s1 - s0;
}
/** Centre a sampled curve and scale to unit power. Returns [cx, cy, scale]. */
function normalise(w, n) {
  let cx = 0, cy = 0, p = 0; for (let k = 0; k < n; k++) { cx += w[2 * k]; cy += w[2 * k + 1]; } cx /= n; cy /= n;
  for (let k = 0; k < n; k++) { w[2 * k] -= cx; w[2 * k + 1] -= cy; p += w[2 * k] ** 2 + w[2 * k + 1] ** 2; }
  p = Math.sqrt(p) || 1e-12; for (let k = 0; k < 2 * n; k++) w[k] /= p;
  return [cx, cy, p];
}

// ------------------------------------------------------- least squares

/** Damped Gauss-Newton with a numeric Jacobian. f(x) returns residuals or null when x is impossible. */
export function leastSquares(f, x0, { iters = 40, step = 1e-5, tol = 1e-7 } = {}) {
  let x = Float64Array.from(x0), r = f(x); if (!r) return null;
  r = Float64Array.from(r);
  const n = x.length, m = r.length, cost = (v) => { let s = 0; for (let i = 0; i < m; i++) s += v[i] * v[i]; return s; };
  let c = cost(r), lam = 1e-3; const J = new Float64Array(n * m), M = new Float64Array(n * n), g = new Float64Array(n);
  for (let it = 0; it < iters; it++) {
    for (let j = 0; j < n; j++) {
      const t = x[j]; let h = step * Math.max(0.1, Math.abs(t)); x[j] = t + h; let q = f(x);
      if (!q) { h = -h; x[j] = t + h; q = f(x); }
      x[j] = t; if (q) for (let i = 0; i < m; i++) J[j * m + i] = (q[i] - r[i]) / h; else J.fill(0, j * m, j * m + m);
    }
    for (let a = 0; a < n; a++) {
      let s = 0; for (let i = 0; i < m; i++) s += J[a * m + i] * r[i]; g[a] = s;
      for (let b = a; b < n; b++) { let t = 0; for (let i = 0; i < m; i++) t += J[a * m + i] * J[b * m + i]; M[a * n + b] = M[b * n + a] = t; }
    }
    let better = false;
    for (let tries = 0; tries < 10; tries++) {
      const d = solveSym(M, g, n, lam); let q = null, y = null;
      if (d) { y = x.map((v, i) => v - d[i]); q = f(y); }
      if (q) { const e = cost(q); if (e < c) { const gain = (c - e) / c; x = y; r = Float64Array.from(q); c = e; lam = Math.max(1e-12, lam / 5); better = gain > tol; break; } }
      lam *= 6;
    }
    if (!better) break;
  }
  return { x, cost: c };
}
function solveSym(M, g, n, lam) {
  const A = new Float64Array(n * (n + 1));
  for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) A[i * (n + 1) + j] = M[i * n + j]; A[i * (n + 1) + i] += lam * (M[i * n + i] + 1e-12); A[i * (n + 1) + n] = g[i]; }
  for (let i = 0; i < n; i++) {
    let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(A[k * (n + 1) + i]) > Math.abs(A[p * (n + 1) + i])) p = k;
    const pv = A[p * (n + 1) + i]; if (!(Math.abs(pv) > 1e-300)) return null;
    if (p !== i) for (let j = i; j <= n; j++) { const t = A[i * (n + 1) + j]; A[i * (n + 1) + j] = A[p * (n + 1) + j]; A[p * (n + 1) + j] = t; }
    for (let k = i + 1; k < n; k++) { const q = A[k * (n + 1) + i] / pv; if (q) for (let j = i; j <= n; j++) A[k * (n + 1) + j] -= q * A[i * (n + 1) + j]; }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = A[i * (n + 1) + n]; for (let j = i + 1; j < n; j++) s -= A[i * (n + 1) + j] * x[j]; x[i] = s / A[i * (n + 1) + i]; }
  return x.every(Number.isFinite) ? x : null;
}

// --------------------------------------------------------------- shapes

/** Real mechanism from a shape, turned, resized and moved: z -> sim * z + shift. */
function toMech(q, s1, s2, sim) {
  const m = newMech(q.length > 5 ? 'Six-bar' : 'Four-bar');
  addGround(m, 'O', 0, 0); addGround(m, 'C', 1, 0);
  addCrank(m, 'A', 'O', Math.exp(q[0]), 0);
  addDyad(m, 'B', 'A', Math.exp(q[1]), 'C', Math.exp(q[2]), s1);
  addPoint(m, 'P', 'A', 'B', q[3], q[4]);
  if (q.length > 5) {
    addGround(m, 'E', q[5], q[6]);
    addDyad(m, 'D', 'P', Math.exp(q[7]), 'E', Math.exp(q[8]), s2);
    addPoint(m, 'Q', 'P', 'D', q[9], q[10]);
  }
  m.trace = [m.nodes.length - 1];
  return transformMech(m, Math.hypot(sim[0], sim[1]), Math.atan2(sim[1], sim[0]), sim[2], sim[3]);
}

/** Furthest reach of the parts from the traced curve's middle, relative to curve size, given as a soft penalty. */
function bulk(q, scale, half) {
  let far = 0; const a = Math.exp(q[0]), b = Math.exp(q[1]), c = Math.exp(q[2]);
  far = Math.max(1, a, b, c, Math.hypot(q[3], q[4]));
  if (q.length > 5) far = Math.max(far, Math.hypot(q[5], q[6]), Math.exp(q[7]), Math.exp(q[8]), Math.hypot(q[9], q[10]));
  // Also the closest two bolts on one plate: a pen sitting on a joint draws well and cannot be built.
  let short = Math.min(a, b, c, 1, Math.hypot(q[3], q[4]), Math.hypot(q[3] - b, q[4]));
  if (q.length > 5) short = Math.min(short, Math.exp(q[7]), Math.exp(q[8]), Math.hypot(q[9], q[10]), Math.hypot(q[9] - Math.exp(q[7]), q[10]), Math.hypot(q[5], q[6]), Math.hypot(q[5] - 1, q[6]));
  return [Math.max(0, Math.log(far * scale / (4 * half))), Math.max(0, Math.log(0.25 * half / (Math.max(short, 1e-6) * scale)))];
}

export const EFFORT = {
  quick: { four: 40000, six: 40000, keep: 14, polish: 6 },
  normal: { four: 120000, six: 160000, keep: 30, polish: 10 },
  thorough: { four: 400000, six: 600000, keep: 70, polish: 20 },
};

/**
 * Find linkages for a curve.
 * Designs that can be stacked near the size asked for come first; build holds workshop options, or false to skip that.
 * options: closed, seed, effort, bars (4, 6 or 0 = both), minTrans (degrees), count, onProgress
 */
export function synthesise(points, options = {}) {
  const { seed = 1, bars = 0, minTrans = 25, count = 5, onProgress = () => {}, build = {} } = options;
  const E = EFFORT[options.effort || 'normal']; if (!E) throw new Error(`effort is quick, normal or thorough, not "${options.effort}"`);
  if (![0, 4, 6].includes(bars)) throw new Error('bars is 4 or 6');
  if (!(minTrans >= 0 && minTrans < 80)) throw new Error('the smallest transmission angle must be from 0 to 79 degrees');
  const input = cleanCurve(points, options.closed ?? null), closed = input.closed, unit = sizeOf(input.pts) / 100, size = 100; // work at one size: steps and tolerances then suit any drawing
  if (!(unit * 100 >= 0.01 && unit * 100 <= 1e6)) throw new CurveError('the curve must be between 0.01 mm and 1 km across');
  const pts = input.pts.map(([x, y]) => [x / unit, y / unit]), random = rng(seed), sMin = Math.sin(minTrans * DEG);
  const K = 48, half = size / 2;
  // target, both directions of travel, normalised
  const fw = resample(pts, K, closed), bw = closed ? [fw[0], ...fw.slice(1).reverse()] : [...fw].reverse();
  const targets = [fw, bw].map((l) => { const w = Float64Array.from(l.flat()), [cx, cy, s] = normalise(w, K); return { w, cx, cy, s }; });

  const z = new Float64Array(2 * N), w = new Float64Array(2 * K), info = { sin: 0 };
  const S = closed ? 24 : 12, coarse = targets.map((t) => { const v = new Float64Array(2 * S), l = resample(t === targets[0] ? fw : bw, S, closed); l.forEach((p, i) => { v[2 * i] = p[0]; v[2 * i + 1] = p[1]; }); normalise(v, S); return v; });
  const cw = new Float64Array(2 * S);
  const WIN = closed ? null : [0.18, 0.28, 0.4, 0.52, 0.64, 0.78];

  /** Quick score of the curve in z: 1 - best correlation squared, plus where it matched. */
  function quick() {
    arcTable(z); let best = { e: 9, f0: 0, f1: N, dir: 0 };
    const total = cum[N]; if (!(total > 1e-6)) return best;
    if (closed) {
      sampleArc(z, 0, N, S, true, cw); normalise(cw, S);
      for (let dir = 0; dir < 2; dir++) {
        const t = coarse[dir];
        for (let sh = 0; sh < S; sh++) {
          let re = 0, im = 0;
          for (let k = 0; k < S; k++) { const j = 2 * ((k + sh) % S), x = cw[j], y = cw[j + 1]; re += t[2 * k] * x + t[2 * k + 1] * y; im += t[2 * k + 1] * x - t[2 * k] * y; }
          const e = 1 - re * re - im * im; if (e < best.e) best = { e, sh, dir };
        }
      }
      // turn the matched length into a crank step
      const s = total * best.sh / S; let i = 0; while (i < N - 1 && cum[i + 1] < s) i++;
      best.f0 = i + (s - cum[i]) / (cum[i + 1] - cum[i] || 1); best.f1 = best.f0 + N;
    } else {
      for (const L of WIN) for (let st = 0; st < 12; st++) {
        const f0 = st * N / 12, f1 = f0 + L * N; sampleArc(z, f0, f1, S, false, cw); normalise(cw, S);
        for (let dir = 0; dir < 2; dir++) {
          const t = coarse[dir]; let re = 0, im = 0;
          for (let k = 0; k < S; k++) { const x = cw[2 * k], y = cw[2 * k + 1]; re += t[2 * k] * x + t[2 * k + 1] * y; im += t[2 * k + 1] * x - t[2 * k] * y; }
          const e = 1 - re * re - im * im; if (e < best.e) best = { e, f0, f1, dir };
        }
      }
    }
    return best;
  }
  const pool = () => { const list = []; return { list, limit: 9,
    add(c, cap) { if (c.e >= this.limit) return; list.push(c); if (list.length > 4 * cap) { list.sort((p, q) => p.e - q.e); list.length = 2 * cap; this.limit = list[list.length - 1].e; } },
    // spread the picks: at most two from the same set of bars
    best(cap) { list.sort((p, q) => p.e - q.e); const seen = new Map(), out = []; for (const c of list) { const n = seen.get(c.id) || 0; if (n >= 2) continue; seen.set(c.id, n + 1); out.push(c); if (out.length >= cap) break; } return out; } }; };

  const ln = Math.log, spread = (lo, hi) => ln(lo) + (ln(hi) - ln(lo)) * random();
  /** Random bars whose crank turns fully with decent force angles. */
  function randomBars() {
    for (;;) {
      const a = spread(0.08, 4), b = spread(0.2, 5), c = spread(0.2, 5), A = Math.exp(a), B = Math.exp(b), C = Math.exp(c);
      // Crank longer than the fixed distance is a drag link: crank and follower both circle the
      // other's shaft, each would have to lie above the other's bolt, so it can never be stacked.
      if (A > 1 && (build || random() < 0.75)) continue;
      const hi = 1 + A, lo = Math.abs(1 - A); if (B + C < hi * 1.01 || Math.abs(B - C) > lo * 0.99) continue;
      const sn = (d) => { const x = (B * B + C * C - d * d) / (2 * B * C); return Math.sqrt(Math.max(0, 1 - x * x)); };
      if (Math.min(sn(hi), sn(lo)) < sMin * 0.8) continue;
      return [a, b, c];
    }
  }
  const four = pool(), six = pool(), s6 = bars !== 4, s4 = bars !== 6;
  for (let i = 0, per = 6; i < E.four; i += per) {
    if (i % 6000 === 0) onProgress('Looking through four-bars', 0.3 * i / E.four);
    const g = randomBars(), s1 = random() < 0.5 ? 1 : -1, B = Math.exp(g[1]), reach = Math.max(B, 1);
    for (let j = 0; j < per; j++) {
      const q = [...g, B / 2 + (random() * 2 - 1) * 1.6 * reach, (random() * 2 - 1) * 1.6 * reach];
      if (!traceShape(q, s1, 1, z, info)) break; const r = quick(); four.add({ ...r, q, s1, s2: 1, id: 'f' + i }, E.keep);
    }
  }
  if (s6) for (let i = 0, tries = 0; i < E.six && tries < E.six * 20; tries++) {
    if (tries % 6000 === 0) onProgress('Looking through six-bars', 0.3 + 0.3 * i / E.six);
    const g = randomBars(), s1 = random() < 0.5 ? 1 : -1, B = Math.exp(g[1]), reach = Math.max(B, 1);
    const q = [...g, B / 2 + (random() * 2 - 1) * reach, (random() * 2 - 1) * reach]; if (!traceShape(q, s1, 1, z, info)) continue;
    const ex = 0.5 + (random() * 2 - 1) * 2.5, ey = (random() * 2 - 1) * 2.5; let lo = Infinity, hi = 0;
    for (let k = 0; k < N; k++) { const d = Math.hypot(z[2 * k] - ex, z[2 * k + 1] - ey); if (d < lo) lo = d; if (d > hi) hi = d; }
    for (let t = 0; t < 3; t++) {
      const l1 = hi * (0.25 + 1.2 * random()), l2 = hi * (0.25 + 1.2 * random()); if (l1 + l2 < 1.02 * hi || Math.abs(l1 - l2) > 0.95 * lo) continue;
      const s2 = random() < 0.5 ? 1 : -1;
      for (let j = 0; j < 4; j++, i++) {
        const p = [...q, ex, ey, ln(l1), ln(l2), l1 / 2 + (random() * 2 - 1) * 1.5 * l1, (random() * 2 - 1) * 1.5 * l1];
        if (!traceShape(p, s1, s2, z, info)) break; if (info.sin < sMin * 0.6) break; const r = quick(); six.add({ ...r, q: p, s1, s2, id: 's' + tries }, E.keep);
      }
    }
  }

  // Fit proportions; f0 (and f1) say which part of the turn draws the stroke.
  const lagrange = { sim: null };
  function fitResidual(c) {
    const n = c.q.length, t = targets[c.dir], out = new Float64Array(2 * K + 4);
    return (x) => {
      const q = x.subarray ? x.subarray(0, n) : x.slice(0, n); if (!traceShape(q, c.s1, c.s2, z, info)) return null;
      arcTable(z); let f0 = x[n] - Math.floor(x[n] / N) * N; const span = closed ? N : x[n + 1]; if (!(span > 0.05 * N && span <= 0.97 * N) && !closed) return null;
      sampleArc(z, f0, f0 + span, K, closed, w); const [cx, cy, s] = normalise(w, K);
      if (!(s > 1e-9)) return null;
      let re = 0, im = 0; for (let k = 0; k < K; k++) { const X = w[2 * k], Y = w[2 * k + 1], u = t.w[2 * k], v = t.w[2 * k + 1]; re += u * X + v * Y; im += v * X - u * Y; }
      for (let k = 0; k < K; k++) { const X = w[2 * k], Y = w[2 * k + 1]; out[2 * k] = re * X - im * Y - t.w[2 * k]; out[2 * k + 1] = re * Y + im * X - t.w[2 * k + 1]; }
      const sr = re * t.s / s, si = im * t.s / s, sc = Math.hypot(sr, si); // real similarity
      lagrange.sim = [sr, si, t.cx - (sr * cx - si * cy), t.cy - (sr * cy + si * cx)];
      const [big, small] = bulk(q, sc, half);
      out[2 * K] = 0.3 * big; out[2 * K + 1] = 0.3 * small; out[2 * K + 2] = 1.5 * Math.max(0, sMin * 1.05 - info.sin); out[2 * K + 3] = 0;
      return out;
    };
  }
  // Polish: every dimension free, errors measured as distances to the curve.
  const dense = resample(pts, 160, closed);
  function polishResidual(c) {
    const n = c.q.length, M = 64, tgt = resample(pts, M, closed), out = new Float64Array(2 * M + 3 + (closed ? 0 : 2));
    return (x) => {
      const q = x.subarray(0, n); if (!traceShape(q, c.s1, c.s2, z, info)) return null;
      const [a, b, dx, dy] = x.subarray(n, n + 4); let poly = [];
      if (closed) for (let i = 0; i < N; i++) poly.push([a * z[2 * i] - b * z[2 * i + 1] + dx, a * z[2 * i + 1] + b * z[2 * i] + dy]);
      else {
        const f0 = x[n + 4] - Math.floor(x[n + 4] / N) * N, span = x[n + 5]; if (!(span > 0.05 * N && span <= 0.97 * N)) return null;
        for (let k = 0; k < N; k++) { const f = f0 + span * k / (N - 1), i = Math.floor(f), t = f - i, p = i % N, r = (i + 1) % N, X = z[2 * p] + t * (z[2 * r] - z[2 * p]), Y = z[2 * p + 1] + t * (z[2 * r + 1] - z[2 * p + 1]); poly.push([a * X - b * Y + dx, a * Y + b * X + dy]); }
      }
      const mine = resample(poly, M, closed);
      for (let k = 0; k < M; k++) {
        let r = nearest(tgt[k][0], tgt[k][1], poly, closed); out[k] = ((tgt[k][0] - r[1]) * r[3] + (tgt[k][1] - r[2]) * r[4]) / half;
        r = nearest(mine[k][0], mine[k][1], dense, closed); out[M + k] = ((mine[k][0] - r[1]) * r[3] + (mine[k][1] - r[2]) * r[4]) / half;
      }
      const [big, small] = bulk(q, Math.hypot(a, b), half), e = 2 * M;
      out[e] = big; out[e + 1] = small; out[e + 2] = 6 * Math.max(0, sMin * 1.03 - info.sin);
      if (!closed) { // the ends must meet, not only the lines
        const T = c.dir ? [tgt[M - 1], tgt[0]] : [tgt[0], tgt[M - 1]];
        out[e + 3] = 2 * Math.hypot(poly[0][0] - T[0][0], poly[0][1] - T[0][1]) / half; out[e + 4] = 2 * Math.hypot(poly[N - 1][0] - T[1][0], poly[N - 1][1] - T[1][1]) / half;
      }
      return out;
    };
  }
  function fit(list, from, to, label) {
    const res = [];
    list.forEach((c, i) => {
      onProgress(label, from + (to - from) * i / list.length);
      const f = fitResidual(c), r = leastSquares(f, closed ? [...c.q, c.f0] : [...c.q, c.f0, c.f1 - c.f0], { iters: 45 }); if (!r) return;
      f(r.x); res.push({ ...c, x: r.x, q: [...r.x.slice(0, c.q.length)], cost: r.cost, sim: [...lagrange.sim] });
    });
    res.sort((p, q) => p.cost - q.cost);
    return res.slice(0, E.polish).map((c) => polish(c)).filter(Boolean);
  }
  function polish(c) {
    const n = c.q.length, x0 = [...c.q, ...c.sim, ...(closed ? [] : [c.x[n], c.x[n + 1]])], r = leastSquares(polishResidual(c), x0, { iters: 60 });
    return r && finish({ ...c, q: [...r.x.slice(0, n)], sim: [...r.x.slice(n, n + 4)], win: closed ? null : [r.x[n + 4], r.x[n + 5]] });
  }
  /** Measure the finished machine with the exact engine, from its own text-format numbers. */
  function finish(c) {
    const mech = toMech(c.q, c.s1, c.s2, c.sim), a = analyse(mech, 720); if (!a.ok) return null;
    if (a.minTrans < minTrans - 0.05) return null;
    let mine = a.curves[0], arc = null;
    if (!closed) {
      const f0 = c.win[0] - Math.floor(c.win[0] / N) * N, k0 = TAU * f0 / N, k1 = k0 + TAU * c.win[1] / N, p = new Float64Array(2 * mech.nodes.length), last = mech.trace[0]; mine = [];
      for (let k = 0; k <= 400; k++) { solve(mech, k0 + (k1 - k0) * k / 400, p); mine.push([p[2 * last], p[2 * last + 1]]); }
      arc = [k0 / DEG, k1 / DEG];
    }
    const e = compareCurves(mine, pts, closed);
    if (!closed) { const d = c.dir ? [pts[pts.length - 1], pts[0]] : [pts[0], pts[pts.length - 1]]; e.max = Math.max(e.max, Math.hypot(mine[0][0] - d[0][0], mine[0][1] - d[0][1]), Math.hypot(mine[400][0] - d[1][0], mine[400][1] - d[1][1])); }
    const all = a.poses.flatMap((p) => mech.nodes.map((_, i) => [p[2 * i], p[2 * i + 1]])), reach = sizeOf(all) / size;
    if (reach > 14) return null;
    return { ...c, mech, bars: n6(c) ? 6 : 4, rms: e.rms / size, max: e.max / size, minTrans: a.minTrans, reach, arc, closed };
  }
  const n6 = (c) => c.q.length > 5;
  const fours = fit(four.best(E.keep), 0.6, s6 ? 0.7 : 1, 'Fitting four-bars');
  let sixes = [];
  if (s6) {
    // A good four-bar with an idle extra pair is itself a six-bar: start some from there.
    const seeds = []; for (const c of [...fours].sort((p, q) => p.rms - q.rms).slice(0, 3)) for (let t = 0; t < 40 && seeds.length < 3 * E.keep; t++) {
      traceShape(c.q, c.s1, 1, z, info); const ex = 0.5 + (random() * 2 - 1) * 2, ey = (random() * 2 - 1) * 2; let lo = Infinity, hi = 0;
      for (let k = 0; k < N; k++) { const d = Math.hypot(z[2 * k] - ex, z[2 * k + 1] - ey); lo = Math.min(lo, d); hi = Math.max(hi, d); }
      const l1 = hi * (0.4 + 0.6 * random()), l2 = hi * (0.4 + 0.6 * random()); if (l1 + l2 < 1.08 * hi || Math.abs(l1 - l2) > 0.9 * lo) continue;
      const q = [...c.q, ex, ey, ln(l1), ln(l2), 0.05 * l1, 0], s2 = random() < 0.5 ? 1 : -1; if (!traceShape(q, c.s1, s2, z, info) || info.sin < sMin) continue;
      seeds.push({ ...quick(), q, s1: c.s1, s2, id: 'x' + t });
    }
    sixes = fit([...six.best(E.keep), ...seeds.sort((p, q) => p.e - q.e).slice(0, Math.ceil(E.keep / 3))], 0.7, 0.98, 'Fitting six-bars');
  }
  onProgress('Done', 1);
  // Distinct answers only, best first. Fours are kept even when a six is closer: fewer parts.
  const same = (p, q) => p.bars === q.bars && p.mech.nodes.every((n, i) => { const o = q.mech.nodes[i]; return ['x', 'y', 'len', 'la', 'lb'].every((k) => n[k] === undefined || Math.abs(n[k] - o[k]) < 0.04 * size); });
  const pick = (list, k) => {
    const good = [], spare = [];
    for (const c of list.sort((p, q) => p.rms - q.rms)) {
      if (good.length >= k || good.length + spare.length >= 3 * k) break;
      if (good.some((o) => same(o, c)) || spare.some((o) => same(o, c))) continue;
      const pl = build ? plan(transformMech(c.mech, unit), build) : null; c.build = pl && { scale: pl.scale, layers: pl.layers };
      (!build || (pl && pl.scale <= 1.5) ? good : spare).push(c);
    }
    return [...good, ...spare].slice(0, k);
  };
  const A = s4 ? pick(fours, s6 ? Math.ceil(count / 2) : count) : [], B = pick(sixes, count - A.length);
  const designs = [...A, ...B].sort((p, q) => p.rms - q.rms).map(({ mech, bars: b, rms, max, minTrans: mt, reach, arc, build: bd }, i) => { mech.title = `${b === 4 ? 'Four' : 'Six'}-bar ${i + 1}`; return { mech: transformMech(mech, unit), bars: b, rms, max, minTrans: mt, reach, arc, build: bd }; });
  return { designs, closed, size: size * unit, target: input.pts, length: lengthOf(input.pts, closed) };
}
