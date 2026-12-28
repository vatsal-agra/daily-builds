// Surface to stitches. One level curve of the distance-from-the-start becomes one round.
import { topology, distances, isoline, along, nearestOn } from './geodesic.js';
import { dist } from './shapes.js';

export class ForkError extends Error {
  constructor(msg, info) { super(msg); Object.assign(this, info); }
}
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Vertices with D > t reachable from the loop's far side, and how far beyond t they go. */
function beyond(mesh, adj, D, t, loop) {
  const { patch } = mesh;
  const seen = new Set(), stack = [];
  let max = t;
  for (const q of loop.pts) for (const v of [q.a, q.b]) if (D[v] > t && !seen.has(v)) { seen.add(v); stack.push(v); }
  while (stack.length) { const v = stack.pop(); if (D[v] > max && !patch?.[v]) max = D[v]; for (const u of adj[v]) if (D[u] > t && !seen.has(u)) { seen.add(u); stack.push(u); } }
  return { depth: max - t, region: seen };
}

export function neighbours(mesh) {
  const adj = mesh.V.map(() => []);
  for (const [a, b, c] of mesh.F) { adj[a].push(b); adj[b].push(c); adj[c].push(a); }
  return adj;
}

const fracBuried = (loop, bur) => {
  if (!bur) return 0;
  let s = 0;
  for (let i = 0; i < 48; i++) {
    const at = loop.length * i / 48;
    let lo = 0, hi = loop.at.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (loop.at[m] <= at) lo = m; else hi = m - 1; }
    const q = loop.pts[lo];
    if (bur[q.a] * (1 - q.s) + bur[q.b] * q.s > 0.5) s++;
  }
  return s / 48;
};

/** Level curves for every round. */
export function slices(mesh, seed, { h, buried = null }) {
  const topo = topology(mesh), D = distances(mesh, seed, topo), adj = neighbours(mesh);
  if (buried?.[seed]) throw new Error('the starting point is inside the part it is sewn to');
  const Dmax = D.reduce((a, b) => Math.max(a, b), 0);
  // An open piece keeps the true row height; a closed one is adjusted so the last round lands well.
  let K = Math.max(2, Math.round(Dmax / h - 0.9)), step = buried?.some(b => b) ? h : Dmax / (K + 0.9);
  if (Dmax < 2 * h) throw new Error(`too small to crochet at this gauge (only ${Dmax.toFixed(0)} mm from end to end)`);
  const run = (step, K) => {
    const out = [];
    for (let i = 1; i <= K; i++) {
      const t = i * step;
      if (t >= Dmax) break;
      let loops = isoline(mesh, topo, D, t).filter(l => l.length > 0.5 * h);
      if (!loops.length) break;
      let main = loops[0];
      if (loops.length > 1) {
        const info = loops.map(l => ({ l, ...beyond(mesh, adj, D, t, l), bur: fracBuried(l, buried) }))
          .filter(x => x.bur < 0.5);
        if (!info.length) return { out, open: true };
        // the piece carries on into the widest branch that still goes somewhere
        info.sort((a, b) => (b.depth > 1.5 * h) - (a.depth > 1.5 * h) || b.l.length - a.l.length);
        main = info[0].l;
        const real = info.filter(x => x.depth > 1.8 * h && x.l.length > 2.5 * h);
        const distinct = new Set(real.map(x => Math.min(...x.region)));
        if (distinct.size > 1) throw new ForkError(`the shape forks ${t.toFixed(0)} mm from the start (round ${i})`, { t, D, branches: real, round: i });
      }
      if (fracBuried(main, buried) >= 0.5) return { out, open: true };
      out.push({ loop: main, t });
    }
    return { out, open: false };
  };
  let r = run(step, buried?.some(b => b) ? Math.ceil(Dmax / h) : K);
  if (buried?.some(b => b) && !r.open) { step = Dmax / (K + 0.9); r = run(step, K); }
  if (r.out.length < 2) throw new Error('almost all of this part is inside the part it is sewn to');
  return { ...r, step, D, topo, Dmax };
}

/**
 * Rounds square to the axis of a tube. On a bend the outside is longer than the inside, which is
 * made up with taller stitches (half double crochet), so rounds are spaced to need between 1 and
 * 1.5 single crochets of height wherever that is possible.
 */
export function squareSlices(mesh, seed, { h, buried = null }) {
  const { U, side } = mesh.along, end = U.at(-1), back = U[seed] > end / 2;
  const D = Float64Array.from(U, u => (back ? end - u : u)), topo = topology(mesh);
  const at = d => { const u = back ? end - d : d; let b = side[0]; for (const s of side) if (Math.abs(s.u - u) < Math.abs(b.u - u)) b = s; return b; };
  const step = d => { let lo = 1, hi = 1; for (let q = d - 2 * h; q <= d + 2 * h; q += h) { const s = at(q); lo = Math.min(lo, s.lo); hi = Math.max(hi, s.hi); } return h * Math.max(1, Math.min(1 / lo, Math.max(1, 1.5 / hi))); };
  const levels = [h];
  while (levels.at(-1) < end) levels.push(levels.at(-1) + step(levels.at(-1) + h / 2));
  const open = buried?.some(b => b);
  if (!open) { // land the last round just short of the end
    while (levels.at(-1) > end - 0.4 * h) levels.pop();
    const f = (end - 0.9 * h) / levels.at(-1); levels.forEach((v, i) => { levels[i] = v * f; });
  }
  const out = [];
  for (const t of levels) {
    const loops = isoline(mesh, topo, D, t);
    if (!loops.length) break;
    if (fracBuried(loops[0], buried) >= 0.5) return { out, open: true };
    out.push({ loop: loops[0], t });
  }
  return { out, open: false };
}

/** Whole numbers of stitches close to the wanted ones, preferring changes that make tidy rounds. */
export function planCounts(want, tidy = 1) {
  const R = c => Math.min(3, Math.max(1, Math.round(c * 0.05)));
  let states = null;
  want.forEach((c, i) => {
    const lo = i ? Math.max(4, Math.round(c) - R(c)) : Math.max(4, Math.min(8, Math.round(c) - 1)), hi = i ? Math.max(5, Math.round(c) + R(c)) : Math.min(8, Math.max(4, Math.round(c) + 1));
    const cur = new Map();
    const fit = n => ((n - c) / Math.max(0.9, 0.035 * c)) ** 2;
    if (!states) for (let n = lo; n <= hi; n++) cur.set(n, { c: fit(n), from: null, n });
    else {
      const reach = [...states.keys()], a = Math.min(...reach), b = Math.max(...reach);
      // steep changes can leave the window; widen it to what is reachable
      const L = Math.min(lo, 2 * b), H = Math.max(hi, Math.ceil(a / 2));
      for (let n = L; n <= H; n++) for (const s of states.values()) {
        if (n > 2 * s.n || 2 * n < s.n) continue;
        const d = Math.abs(n - s.n), g = gcd(d, Math.min(s.n, n)) || 1;
        const mess = d === 0 ? 0 : (g === d ? 0.25 : g >= 3 ? 0.6 : 1.1) + (n % 6 ? 0.2 : 0); // crocheters count in sixes
        const cost = s.c + fit(n) + tidy * mess;
        if (!cur.has(n) || cost < cur.get(n).c) cur.set(n, { c: cost, from: s, n });
      }
    }
    states = cur;
  });
  let best = [...states.values()].reduce((a, b) => (b.c < a.c ? b : a));
  const out = [];
  for (; best; best = best.from) out.push(best.n);
  return out.reverse();
}

/** Evenly spread increases or decreases; `half` shifts them so corners do not stack up. */
export function evenRound(prev, n, half) {
  const d = Math.abs(n - prev), units = Math.min(prev, n), ops = [];
  const special = n > prev ? 'inc' : 'dec';
  for (let i = 0; i < units; i++) {
    const on = d > 0 && Math.floor((i + 1) * d / units) > Math.floor(i * d / units);
    ops.push(on ? special : 'sc');
  }
  if (half && d) {
    const k = Math.floor(units / d / 2);
    ops.push(...ops.splice(0, k));
  }
  return ops;
}

/**
 * Cheapest way to join two rounds of points: a run of sc, inc and dec that uses every stitch once,
 * keeping each new stitch near the one it is worked into. Increases land on the outside of a bend
 * and decreases on the inside because that is where the curves are spreading and closing.
 */
export function matchRound(P, Q, w, lean = new Float64Array(P.length), { memory = 1, price = 0.05 } = {}) {
  const n = P.length, m = Q.length, W = m + 1, C = new Float64Array((n + 1) * W).fill(Infinity), B = new Uint8Array((n + 1) * W);
  // sideways step from stitch i to stitch j, measured along the new round
  const tan = Q.map((_, j) => { const a = Q[(j + m - 1) % m], b = Q[(j + 1) % m], l = dist(a, b) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l]; });
  const side = (i, j) => { const a = P[i], b = Q[j], t = tan[j]; return (b[0] - a[0]) * t[0] + (b[1] - a[1]) * t[1] + (b[2] - a[2]) * t[2]; };
  // Far-apart stitches cost by plain distance. `lean` is how far each column has already slid;
  // without it a small slide in every round goes unnoticed and adds up to a sheared fabric.
  const d2 = (i, j) => { const a = P[i], b = Q[j], o = side(i, j); return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 + memory * (o + lean[i]) ** 2; };
  const extra = price * w * w, band = Math.max(8, Math.ceil(0.3 * Math.max(n, m)));
  C[0] = 0;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    const c = C[i * W + j];
    if (c === Infinity || Math.abs(i * m / n - j) > band) continue;
    const go = (a, b, cost, op) => { const k = (i + a) * W + j + b; if (c + cost < C[k]) { C[k] = c + cost; B[k] = op; } };
    if (i < n && j < m) go(1, 1, d2(i, j), 1);
    if (i < n && j + 1 < m) go(1, 2, (d2(i, j) + d2(i, j + 1)) + extra, 2);
    if (i + 1 < n && j < m) go(2, 1, (d2(i, j) + d2(i + 1, j)) + extra, 3);
  }
  if (C[n * W + m] === Infinity) return null;
  const ops = [], out = new Float64Array(m);
  for (let i = n, j = m; i || j;) {
    const b = B[i * W + j]; ops.push(['', 'sc', 'inc', 'dec'][b]);
    i -= b === 3 ? 2 : 1; j -= b === 2 ? 2 : 1;
    const L = b === 2 ? lean[i] + (side(i, j) + side(i, j + 1)) / 2 : b === 3 ? (lean[i] + lean[i + 1] + side(i, j) + side(i + 1, j)) / 2 : lean[i] + side(i, j);
    out[j] = L; if (b === 2) out[j + 1] = L;
  }
  return { ops: ops.reverse(), lean: out };
}

/** Choose sc or hdc for every stitch so that each column's height keeps up with the surface. */
function heights(names, P, Q, owed, h) {
  const out = new Float64Array(Q.length), hs = []; let i = 0, j = 0;
  for (const t of names) {
    const [into, made] = OP[t]; let need = 0;
    for (let a = 0; a < into; a++) for (let b = 0; b < made; b++) {
      const p = P[i + a], q = Q[j + b], u = Q[(j + b + 1) % Q.length], v = Q[(j + b + Q.length - 1) % Q.length], l = dist(u, v) || 1;
      const side = [0, 1, 2].reduce((s, k) => s + (q[k] - p[k]) * (u[k] - v[k]) / l, 0);   // sideways part is lean, not height
      need += (Math.sqrt(Math.max(0, dist(p, q) ** 2 - side * side)) + owed[i + a]) / (into * made);
    }
    const tall = need > 1.25 * h ? 1.5 : 1;
    for (let b = 0; b < made; b++) out[j + b] = Math.max(-h, Math.min(h, need - tall * h));
    hs.push(tall); i += into; j += made;
  }
  return { h: hs, owed: out };
}

const OP = { sc: [1, 1], inc: [1, 2], dec: [2, 1] };

/**
 * Compile a closed mesh to rounds.
 * `tidy`: spread shaping evenly, for shapes of revolution; otherwise place it where the surface asks.
 */
export function compileSurface(mesh, seed, { w, h, buried = null, tidy = true, colorAt = null, square = false, match = {} } = {}) {
  const s = (square ? squareSlices : slices)(mesh, seed, { h, buried });
  const counts = planCounts(s.out.map(o => o.loop.length / w), tidy ? 1 : 0.15);
  let start = null, prev = null, half = false, lean, owed = null;
  const rounds = s.out.map((o, i) => {
    const n = counts[i], loop = o.loop;
    let s0 = 0;
    if (start) s0 = nearestOn(loop, start).s;
    else s0 = loop.at[loop.pts.reduce((b, q, k) => (q.p[1] - 1e-3 * q.p[0] > loop.pts[b].p[1] - 1e-3 * loop.pts[b].p[0] ? k : b), 0)]; // seam at the back
    start = along(loop, s0);
    const pts = Array.from({ length: n }, (_, k) => along(loop, s0 + (k + 0.5) * loop.length / n));
    const orig = Array.from({ length: n }, (_, k) => along(loop, s0 + (k + 0.5) * loop.length / n, true));
    let names;
    if (!prev) names = Array(n).fill('sc');
    else {
      const r = tidy ? null : matchRound(prev, pts, w, lean, match);
      names = r?.ops; lean = r?.lean;
      if (!names) { names = evenRound(prev.length, n, half); if (n !== prev.length) half = !half; }
    }
    const first = !prev;
    let at = 0;
    const tall = square && prev ? heights(names, prev, orig, owed, h) : null;
    owed = tall ? tall.owed : new Float64Array(n);
    const ops = names.map((t, q) => { const [into, out] = first ? [1, 1] : OP[t]; const color = colorAt ? colorAt(orig[at], i + 1) : null; at += out; return { t, into, out, h: tall ? tall.h[q] : 1, color }; });
    prev = square ? orig : pts;
    return { n: i + 1, ops, into: first ? null : ops.reduce((a, q) => a + q.into, 0), out: n, pts: orig, t: o.t };
  });
  return { rounds, closed: !s.open, slices: s, want: s.out.map(o => o.loop.length / w) };
}

/** Closest distance from points to a mesh, through a uniform grid of its triangles. */
export function meshDistance({ V, F }) {
  const size = F.slice(0, 200).reduce((a, [p, q]) => a + dist(V[p], V[q]), 0) / Math.min(200, F.length) * 2 + 1e-6;
  const grid = new Map(), key = (x, y, z) => `${x},${y},${z}`, cell = v => Math.floor(v / size);
  F.forEach((f, i) => {
    const lo = [0, 1, 2].map(k => cell(Math.min(...f.map(v => V[v][k])))), hi = [0, 1, 2].map(k => cell(Math.max(...f.map(v => V[v][k]))));
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const k = key(x, y, z); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); }
  });
  const tri = (p, a, b, c) => { // Ericson, closest point on triangle
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const dt = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2], at = (s, t) => Math.hypot(ap[0] - s * ab[0] - t * ac[0], ap[1] - s * ab[1] - t * ac[1], ap[2] - s * ab[2] - t * ac[2]);
    const d1 = dt(ab, ap), d2 = dt(ac, ap); if (d1 <= 0 && d2 <= 0) return at(0, 0);
    const bp = [p[0] - b[0], p[1] - b[1], p[2] - b[2]], d3 = dt(ab, bp), d4 = dt(ac, bp); if (d3 >= 0 && d4 <= d3) return at(1, 0);
    const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3), 0);
    const cp = [p[0] - c[0], p[1] - c[1], p[2] - c[2]], d5 = dt(ab, cp), d6 = dt(ac, cp); if (d6 >= 0 && d5 <= d6) return at(0, 1);
    const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6));
    const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const t = (d4 - d3) / (d4 - d3 + d5 - d6); return at(1 - t, t); }
    const s = 1 / (va + vb + vc); return at(vb * s, vc * s);
  };
  return p => {
    const c = p.map(cell);
    let best = Infinity;
    for (let r = 0; r < 60; r++) {
      if (best <= (r - 1) * size) break;
      for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) {
        if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) !== r) continue;
        const g = grid.get(key(c[0] + x, c[1] + y, c[2] + z));
        if (g) for (const i of g) best = Math.min(best, tri(p, V[F[i][0]], V[F[i][1]], V[F[i][2]]));
      }
    }
    if (best === Infinity) for (const [a, b, d] of F) best = Math.min(best, tri(p, V[a], V[b], V[d]));
    return best;
  };
}

/** Rigid motion (no reflection) taking points A onto B, by Horn's quaternion method. */
export function align(A, B) {
  const n = A.length, ca = [0, 0, 0], cb = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { ca[k] += A[i][k] / n; cb[k] += B[i][k] / n; }
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) S[j][k] += (A[i][j] - ca[j]) * (B[i][k] - cb[k]);
  const [[a, b, c], [d, e, f], [g, h, i]] = S;
  const N = [[a + e + i, f - h, g - c, b - d], [f - h, a - e - i, b + d, g + c], [g - c, b + d, e - a - i, f + h], [b - d, g + c, f + h, i - a - e]];
  const shift = N.reduce((m, r) => Math.max(m, r.reduce((s, v) => s + Math.abs(v), 0)), 1e-9);
  let q = [1, 0.01, 0.02, 0.03];
  // squaring the shifted matrix makes the power method converge even for near-ties
  let M = N.map((r, x) => r.map((v, y) => v / shift + (x === y ? 1 : 0)));
  for (let it = 0; it < 24; it++) { const T = M.map(r => [0, 1, 2, 3].map(y => r.reduce((s, v, z) => s + v * M[z][y], 0))), m = Math.max(...T.flat().map(Math.abs)); M = T.map(r => r.map(v => v / m)); }
  q = M.map(r => r.reduce((s, v, z) => s + v * q[z], 0));
  const l = Math.hypot(...q); const [s, x, y, z] = q.map(v => v / l);
  const R = [[1 - 2 * (y * y + z * z), 2 * (x * y - s * z), 2 * (x * z + s * y)], [2 * (x * y + s * z), 1 - 2 * (x * x + z * z), 2 * (y * z - s * x)], [2 * (x * z - s * y), 2 * (y * z + s * x), 1 - 2 * (x * x + y * y)]];
  return p => { const v = [p[0] - ca[0], p[1] - ca[1], p[2] - ca[2]]; return R.map((r, k) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2] + cb[k]); };
}
