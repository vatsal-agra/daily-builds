// Turning homogeneous scales into millimetres. A nomogram stays a nomogram under any projective map,
// so we search the 4 degrees of freedom that change its shape (2 for the line sent to infinity,
// 2 for the axis directions) and stretch the result to fill the page. The objective is what a person
// with a ruler would get wrong.
import { svd, transpose, dot, norm, rng, nelderMead } from './linalg.js';

export const SIGMA = 0.2; // mm, how well a person places a ruler or judges a position

/** Reading error of scale C (tangent dC per unit parameter) when the ruler is laid through P and Q. */
export function readingError(P, Q, C, dC, sigma = SIGMA) {
  const dx = Q[0] - P[0], dy = Q[1] - P[1], L2 = dx * dx + dy * dy, L = Math.sqrt(L2); if (!(L > 1e-9)) return Infinity;
  const lam = ((C[0] - P[0]) * dx + (C[1] - P[1]) * dy) / L2;
  const perp = sigma * Math.sqrt((1 - lam) ** 2 + lam ** 2 + 1);
  const cut = Math.abs(dC[0] * dy - dC[1] * dx) / L; // mm of crossing speed per unit parameter
  return perp / cut;
}

export function layoutChart(problem, chart, box, pts, opts = {}) {
  const NS = 33, S = [0, 1, 2].map(i => Array.from({ length: NS }, (_, k) => unit(chart.pt[i](problem.t(i, k / (NS - 1))))));
  if (!S.flat(2).every(Number.isFinite)) return null;
  // whiten so that a uniform search over directions is meaningful
  const { s, V } = svd(S.flat()), W = transpose(V).map((r, i) => r.map(v => v / Math.max(s[i], 1e-9 * s[0])));
  const wh = p => W.map(r => dot(r, p)), H = S.map(c => c.map(wh));
  const h = 1e-4, P = pts.slice(0, 48).map(p => [0, 1, 2].map(i => {
    const s0 = Math.min(1 - h, Math.max(h, problem.s(i, p[i]))), at = q => wh(chart.pt[i](problem.t(i, q)));
    return [wh(chart.pt[i](p[i])), at(s0 - h), at(s0 + h)];
  }));
  const [BW, BH] = [box.w, box.h];
  const frame = q => {
    const L = unit([Math.cos(q[0]) * Math.cos(q[1]), Math.sin(q[0]) * Math.cos(q[1]), Math.sin(q[1])]);
    const e1 = unit(Math.abs(L[0]) < 0.8 ? [0, -L[2], L[1]] : [-L[2], 0, L[0]]), e2 = [L[1] * e1[2] - L[2] * e1[1], L[2] * e1[0] - L[0] * e1[2], L[0] * e1[1] - L[1] * e1[0]];
    const row = a => e1.map((v, i) => Math.cos(a) * v + Math.sin(a) * e2[i]);
    return [row(q[2]), row(q[3]), L];
  };
  const cost = (q, full) => {
    const [X, Y, L] = frame(q); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; const C = [];
    for (const c of H) {
      let sg = 0; const o = [];
      for (const p of c) { const z = dot(L, p); if (sg === 0) sg = Math.sign(z); if (z * sg <= 1e-9) return 1e9; const x = dot(X, p) / z, y = dot(Y, p) / z; o.push([x, y]); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      C.push(o);
    }
    const ax = BW / (x1 - x0), ay = BH / (y1 - y0); if (!Number.isFinite(ax + ay)) return 1e9;
    const map = p => { const z = dot(L, p); return [(dot(X, p) / z - x0) * ax, (dot(Y, p) / z - y0) * ay]; };
    let sum = 0, worst = 0;
    for (const p of P) {
      const m = p.map(t => t.map(map));
      for (let i = 0; i < 3; i++) {
        const [a, b] = [0, 1, 2].filter(j => j !== i), d = [(m[i][2][0] - m[i][1][0]) / (2 * h), (m[i][2][1] - m[i][1][1]) / (2 * h)];
        const e = readingError(m[a][0], m[b][0], m[i][0], d), f = Math.min(e, 1) * (i === problem.iout ? 2 : 1); sum += f * f; if (f > worst) worst = f;
      }
    }
    let c = Math.sqrt(sum / P.length) + 0.15 * worst;
    // scales that touch cannot be labelled
    const M = C.map(o => o.map(([x, y]) => [(x - x0) * ax, (y - y0) * ay])); let close = 0;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) { let n = 0; for (let a = 0; a < NS; a += 2) { let best = Infinity; for (let b = 0; b < NS; b++) { const dx = M[i][a][0] - M[j][b][0], dy = M[i][a][1] - M[j][b][1], e = dx * dx + dy * dy; if (e < best) best = e; } if (best < 256) n += (1 - Math.sqrt(best) / 16); } close += n / 17; }
    for (const o of M) { let len = 0; for (let k = 1; k < NS; k++) len += Math.hypot(o[k][0] - o[k - 1][0], o[k][1] - o[k - 1][1]); if (len < 0.45 * BH) c *= 1 + (0.45 * BH - len) / (0.45 * BH) * 1.5; }
    c *= 1 + 2.5 * close;
    return full ? { c, map: p => map(wh(p)) } : c;
  };
  const R = rng(5), N = opts.tries || 900, cand = [];
  for (let k = 0; k < N; k++) { const q = [R() * 2 * Math.PI, Math.asin(R() * 2 - 1), R() * Math.PI, R() * Math.PI]; const c = cost(q); if (c < 1e9) cand.push({ q, c }); }
  if (!cand.length) return null;
  cand.sort((a, b) => a.c - b.c);
  let best = null;
  for (const { q } of cand.slice(0, opts.starts || 4)) { const r = nelderMead(cost, q, 0.15, 160); if (!best || r.f < best.f) best = r; }
  if (!(best.f < 1e8)) return null;
  const { map } = cost(best.x, true);
  // orientation: result scale increasing upwards, first input on the left
  const at = (i, t) => map(chart.pt[i](t)), up = i => at(i, problem.v[i].hi)[1] - at(i, problem.v[i].lo)[1];
  const flipY = up(0) + up(1) + up(2) < 0, flipX = at(0, problem.t(0, 0.5))[0] > at(1, problem.t(1, 0.5))[0];
  const pos = [0, 1, 2].map(i => t => { const [x, y] = at(i, t); return [box.x + (flipX ? BW - x : x), box.y + (flipY ? y : BH - y)]; });
  return { cost: best.f, kind: 'simple', style: chart.style, source: chart.source, k: chart.k, rows: chart.rows, straight: chart.straight, box,
    scales: pos.map((f, i) => ({ i, pos: f })), steps: [[0, 1, 2]] };
}
const unit = v => { const n = norm(v); return v.map(x => x / n); };

/** Lay out every candidate chart (or one style) and return them best first. */
export function layoutAll(problem, charts, box, pts, style) {
  const pick = !style || style === 'auto' ? charts : charts.filter(c => c.style === style);
  const out = [], seen = new Set();
  // geometry variants with other exponents are ranked roughly first; only the best of each style is polished
  const rough = pick.map(c => ({ c, r: c.k === undefined ? { cost: 0 } : layoutChart(problem, c, box, pts, { rough: true, tries: 250 }) })).filter(o => o.r).sort((a, b) => a.r.cost - b.r.cost);
  const used = {}, final = rough.filter(o => o.c.k === undefined || !(used[o.c.style] = (used[o.c.style] || 0) + 1, used[o.c.style] > 1)).map(o => o.c);
  for (const c of final) { const l = layoutChart(problem, c, box, pts); if (l) out.push(l); }
  // a plain chart wins unless an exotic one is clearly easier to read
  const rank = l => l.cost * (l.style === 'triangle' || l.style === 'conic' ? 1.2 : 1);
  out.sort((a, b) => rank(a) - rank(b));
  return out.filter(l => { const k = l.style + l.cost.toPrecision(3); if (seen.has(k)) return false; seen.add(k); return true; });
}
