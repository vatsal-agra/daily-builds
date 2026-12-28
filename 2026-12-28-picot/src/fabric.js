// The stitch net, and what it does when stuffed.
//
// Input is only what a written pattern says: which stitch is worked into which. Nothing here knows
// what shape was intended, which is what makes the comparison in toy.js a fair test.

import { PatternError } from './pattern.js';

/** Nodes are stitches; rounds are closed rings (the one-round step of a spiral is ignored). */
export function buildNet(piece, upto = Infinity) {
  const nodes = [], rings = [], tris = [], verts = [];   // verts: [child, parent, height factor]
  const add = (round, k, extra) => nodes.push({ round, k, parents: [], h: 1, color: null, t: 'sc', ...extra }) - 1;
  const rounds = piece.rounds.slice(0, upto === Infinity ? undefined : upto);
  if (!rounds.length) throw new PatternError('this piece has no rounds');
  const bad = rounds.find(r => !r.ops);
  if (bad) throw new PatternError(`R${bad.n} has to be fixed before the shape can be worked out`);
  let below, centre = -1;
  const total = rounds.reduce((a, r) => a + r.out, 0);
  if (total > 40000) throw new PatternError(`${total} stitches is more than the simulator takes (40000)`);
  if (piece.start === 'chain') {
    const n = rounds[0].into;
    below = Array.from({ length: n }, (_, k) => add(0, k, { t: 'ch', color: rounds[0].ops[0].color }));
    rings.push(below);
  } else { centre = add(0, 0, { t: 'ring', color: rounds[0].ops[0].color }); below = null; }

  rounds.forEach((r, ri) => {
    const ring = [], spans = [];
    let p = 0;
    for (const o of r.ops) {
      const ps = below ? Array.from({ length: o.into }, (_, i) => below[p + i]) : [centre];
      if (below) p += o.into;
      if (!o.out) continue;
      for (let c = 0; c < o.out; c++) {
        const id = add(ri + 1, ring.length, { h: o.h, color: o.color, t: o.t, line: o.line, sib: c, sibs: o.out });
        nodes[id].parents = ps; ring.push(id); spans.push([p - o.into, p - 1]);
        for (const q of ps) verts.push([id, q, o.h]);
      }
    }
    const n = ring.length;
    if (!below) for (let i = 0; i < n; i++) tris.push([centre, ring[i], ring[(i + 1) % n]]);
    else {
      const m = below.length;
      for (let i = 0; i < n; i++) {
        const a = ring[i], b = ring[(i + 1) % n], [s, e] = spans[i];
        for (let q = s; q < e; q++) tris.push([below[q], a, below[q + 1]]);
        const to = i + 1 < n ? spans[i + 1][0] : spans[0][0] + m;
        for (let q = e; q < to; q++) tris.push([below[q % m], a, below[(q + 1) % m]]);
        if (a !== b) tris.push([below[to % m], a, b]);
      }
    }
    rings.push(ring); below = ring;
  });
  let end = -1;
  const closed = piece.closed && rounds.length === piece.rounds.length;
  if (closed) {
    end = add(rings.length + 1, 0, { t: 'close', color: nodes[below[0]].color });
    below.forEach((a, i) => { const b = below[(i + 1) % below.length]; if (a !== b) tris.push([a, end, b]); });
  }
  return { nodes, rings, tris, verts, centre, end, closed, open: [piece.start === 'chain' ? rings[0] : null, closed ? null : below] };
}

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** First guess: every round a level circle, as if the piece were turned on a lathe. */
function stack(net, w, h) {
  const { nodes, rings, centre, end } = net, X = new Float64Array(nodes.length * 3), rand = rng(7);
  let r = 0, z = 0;
  const jitter = 0.04 * w;
  rings.forEach((ring, i) => {
    const n = ring.length, hh = h * (nodes[ring[0]].t === 'ch' ? 0 : ring.reduce((a, k) => a + nodes[k].h, 0) / n);
    let want = n * w / (2 * Math.PI);
    if (i || centre >= 0) want = Math.max(Math.min(want, r + hh), r - hh);
    const dr = want - r;
    if (i || centre >= 0) z -= Math.max(net.closed ? 0.25 * hh : 0, Math.sqrt(Math.max(0, hh * hh - dr * dr)));
    r = want;
    ring.forEach((id, k) => {
      const a = 2 * Math.PI * (k + 0.5) / n;
      X[3 * id] = r * Math.cos(a) + jitter * (rand() - 0.5);
      X[3 * id + 1] = r * Math.sin(a) + jitter * (rand() - 0.5);
      X[3 * id + 2] = z + jitter * (rand() - 0.5);
    });
  });
  if (end >= 0) X[3 * end + 2] = z - 0.4 * h;
  return X;
}

function volume(X, tris, G) {
  let V = 0;
  for (const [a, b, c] of tris) {
    const i = 3 * a, j = 3 * b, k = 3 * c;
    const ax = X[i], ay = X[i + 1], az = X[i + 2], bx = X[j], by = X[j + 1], bz = X[j + 2], cx = X[k], cy = X[k + 1], cz = X[k + 2];
    const ux = by * cz - bz * cy, uy = bz * cx - bx * cz, uz = bx * cy - by * cx;
    V += (ax * ux + ay * uy + az * uz) / 6;
    if (G) {
      G[i] += ux / 6; G[i + 1] += uy / 6; G[i + 2] += uz / 6;
      G[j] += (cy * az - cz * ay) / 6; G[j + 1] += (cz * ax - cx * az) / 6; G[j + 2] += (cx * ay - cy * ax) / 6;
      G[k] += (ay * bz - az * by) / 6; G[k + 1] += (az * bx - ax * bz) / 6; G[k + 2] += (ax * by - ay * bx) / 6;
    }
  }
  return V;
}

/**
 * Relax the net: stitches are springs, stuffing is gentle pressure, fabric resists sharp folds.
 * opts: { w, h } stitch size in mm, { iterations }, { onStep(frac) }.
 */
export function relax(net, { w = 5.1, h = 4.6, iterations = 900, stretch = 0.03, init = null, shear = 0.12, restFrom = null, bendK = 1 } = {}) {
  const { nodes, rings, verts, tris, centre, end } = net, N = nodes.length;
  // The gauge is measured on stuffed fabric, so the unstuffed stitch is a little smaller.
  const W = w / (1 + stretch), H = h / (1 + stretch);
  const eI = [], eJ = [], eL = [], eK = [];
  const edge = (a, b, l, k) => { if (a !== b) { eI.push(3 * a); eJ.push(3 * b); eL.push(l); eK.push(k); } };
  for (const ring of rings) if (ring.length > 1) ring.forEach((a, i) => edge(a, ring[(i + 1) % ring.length], W, ring.length === 2 ? 0.5 : 1));
  const siblings = new Map();
  for (const [c, p, f] of verts) {
    const nd = nodes[c];
    // A stitch that is one of several in the same place leans; two joined together also lean.
    const lean = nd.parents.length > 1 ? 0.5 * (nd.parents.length - 1) : nd.sibs > 1 && p !== centre ? Math.abs(nd.sib - (nd.sibs - 1) / 2) : 0;
    edge(c, p, Math.hypot(H * f, Math.min(lean, 1) * W * 0.8), nd.parents.length > 1 ? 1 / nd.parents.length + 0.2 : 1);
    if (!siblings.has(p)) siblings.set(p, []);
    siblings.get(p).push(c);
  }
  if (end >= 0) for (const a of rings.at(-1)) edge(a, end, 0.6 * H, 1);
  // weak diagonals: crochet does shear, but not freely
  for (let r = 1; r < rings.length; r++) {
    const R = rings[r], n = R.length;
    if (n < 4) continue;
    for (let i = 0; i < n; i++) {
      const a = R[i], b = R[(i + 1) % n], pa = nodes[a].parents, pb = nodes[b].parents;
      if (pa.length === 1 && pb.length === 1 && pa[0] !== pb[0]) {
        const d = Math.hypot(W, H * nodes[a].h);
        edge(a, pb[0], d, shear); edge(b, pa[0], d, shear);
      }
    }
  }
  if (restFrom) for (let e = 0; e < eI.length; e++) { const i = eI[e], j = eJ[e]; eL[e] = Math.hypot(restFrom[i] - restFrom[j], restFrom[i + 1] - restFrom[j + 1], restFrom[i + 2] - restFrom[j + 2]) / (1 + stretch); }
  // Folding stiffness: second differences along the round and up the piece.
  const bI = [], bW = [], bP = [0], bK = [];
  const bend = (list, k) => { for (const [i, c] of list) { bI.push(3 * i); bW.push(c); } bP.push(bI.length); bK.push(k * bendK); };
  for (const ring of rings) if (ring.length > 5) ring.forEach((a, i) => bend([[a, -2], [ring[(i + 1) % ring.length], 1], [ring[(i + ring.length - 1) % ring.length], 1]], 0.01));
  for (const [p, cs] of siblings) {
    const ps = nodes[p].parents;
    if (!ps.length || nodes[cs[0]].line) continue;                  // blo and flo rounds fold freely
    bend([[p, -2], ...cs.map(c => [c, 1 / cs.length]), ...ps.map(q => [q, 1 / ps.length])], 0.03);
  }
  const I = Int32Array.from(eI), J = Int32Array.from(eJ), L = Float64Array.from(eL), K = Float64Array.from(eK), M = I.length;

  let X = init ? Float64Array.from(init) : stack(net, w, h);
  // cap the openings so that volume means something
  const caps = [];
  if (net.open[0]) { const o = net.open[0]; for (let i = 1; i + 1 < o.length; i++) caps.push([o[0], o[i], o[i + 1]]); }
  if (net.open[1]) { const o = net.open[1]; for (let i = 1; i + 1 < o.length; i++) caps.push([o[0], o[i + 1], o[i]]); }
  const shell = tris.concat(caps);
  const V0 = Math.max(volume(X, shell), 0);
  const Rm = Math.max(...rings.map(r => r.length)) * w / (2 * Math.PI);
  // pressure that gives about `stretch` in a tube of this radius; a flat open piece is not stuffed
  const openR = Math.max(0, ...net.open.filter(Boolean).map(o => o.length)) * w / (2 * Math.PI);
  const fill = net.closed && openR === 0 ? 1 : Math.min(1, Math.max(0, V0 / (Math.PI * openR ** 3 + 1e-9) - 0.15) / 0.35);
  const P = fill * 1.5 * stretch / Math.max(Rm, w);

  const G = new Float64Array(3 * N), GV = new Float64Array(3 * N);
  const energy = (X, G) => {
    G.fill(0); GV.fill(0);
    let E = 0;
    for (let e = 0; e < M; e++) {
      const i = I[e], j = J[e];
      const dx = X[i] - X[j], dy = X[i + 1] - X[j + 1], dz = X[i + 2] - X[j + 2];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9, d = l - L[e], f = K[e] * d / l;
      E += 0.5 * K[e] * d * d;
      G[i] += f * dx; G[i + 1] += f * dy; G[i + 2] += f * dz;
      G[j] -= f * dx; G[j + 1] -= f * dy; G[j + 2] -= f * dz;
    }
    for (let b = 0; b < bK.length; b++) {
      let x = 0, y = 0, z = 0;
      for (let q = bP[b]; q < bP[b + 1]; q++) { const i = bI[q], c = bW[q]; x += c * X[i]; y += c * X[i + 1]; z += c * X[i + 2]; }
      const k = bK[b];
      E += 0.5 * k * (x * x + y * y + z * z);
      for (let q = bP[b]; q < bP[b + 1]; q++) { const i = bI[q], c = k * bW[q]; G[i] += c * x; G[i + 1] += c * y; G[i + 2] += c * z; }
    }
    if (P > 0) { E -= P * volume(X, shell, GV); for (let i = 0; i < G.length; i++) G[i] -= P * GV[i]; }
    return E;
  };

  // L-BFGS
  const n = 3 * N, S = [], Y = [], RHO = [], m = 10;
  let E = energy(X, G), g = G.slice(), it = 0, converged = false;
  const dot = (a, b) => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; };
  const tol = 2e-4 * Math.sqrt(N) * w;
  for (; it < iterations; it++) {
    if (Math.sqrt(dot(g, g)) < tol) { converged = true; break; }
    const d = g.slice(), al = [];
    for (let k = S.length - 1; k >= 0; k--) { const a = RHO[k] * dot(S[k], d); al[k] = a; for (let i = 0; i < n; i++) d[i] -= a * Y[k][i]; }
    const sc = S.length ? 1 / (RHO.at(-1) * dot(Y.at(-1), Y.at(-1))) : 0.2;
    for (let i = 0; i < n; i++) d[i] *= sc;
    for (let k = 0; k < S.length; k++) { const b = RHO[k] * dot(Y[k], d); for (let i = 0; i < n; i++) d[i] += (al[k] - b) * S[k][i]; }
    let gd = dot(g, d), big = 0;
    if (gd <= 0) { d.set(g); gd = dot(g, g); S.length = Y.length = RHO.length = 0; }
    for (let i = 0; i < n; i++) big = Math.max(big, Math.abs(d[i]));
    let t = Math.min(1, 1.5 * w / big), X2, E2, tries = 0;
    for (;; t *= 0.4) {
      X2 = new Float64Array(n);
      for (let i = 0; i < n; i++) X2[i] = X[i] - t * d[i];
      E2 = energy(X2, G);
      if (E2 <= E - 1e-4 * t * gd || ++tries > 25) break;
    }
    if (tries > 25) { if (!S.length) break; S.length = Y.length = RHO.length = 0; continue; }
    const s = new Float64Array(n), y = new Float64Array(n);
    for (let i = 0; i < n; i++) { s[i] = X2[i] - X[i]; y[i] = G[i] - g[i]; }
    const sy = dot(s, y);
    if (sy > 1e-10) { S.push(s); Y.push(y); RHO.push(1 / sy); if (S.length > m) { S.shift(); Y.shift(); RHO.shift(); } }
    X = X2; E = E2; g = G.slice();
  }
  // strain per stitch, for the drawing
  const strain = new Float64Array(N), cnt = new Float64Array(N);
  for (let e = 0; e < M; e++) {
    if (K[e] < 0.2) continue;
    const i = I[e], j = J[e], l = Math.hypot(X[i] - X[j], X[i + 1] - X[j + 1], X[i + 2] - X[j + 2]), v = l / (L[e] * (1 + stretch)) - 1;
    for (const q of [i / 3, j / 3]) { strain[q] += v; cnt[q]++; }
  }
  for (let i = 0; i < N; i++) strain[i] /= cnt[i] || 1;
  return { pos: X, energy: E, strain, iterations: it, converged, volume: Math.abs(volume(X, shell)), stuffed: P > 0 };
}

/** Outward normals at stitches. */
export function normals(pos, tris) {
  const out = new Float64Array(pos.length);
  for (const [a, b, c] of tris) {
    const u = [0, 1, 2].map(k => pos[3 * b + k] - pos[3 * a + k]), v = [0, 1, 2].map(k => pos[3 * c + k] - pos[3 * a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const q of [a, b, c]) for (let k = 0; k < 3; k++) out[3 * q + k] += n[k];
  }
  for (let i = 0; i < out.length; i += 3) { const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1; out[i] /= l; out[i + 1] /= l; out[i + 2] /= l; }
  return out;
}

export function extent(pos) {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < pos.length; i++) { lo[i % 3] = Math.min(lo[i % 3], pos[i]); hi[i % 3] = Math.max(hi[i % 3], pos[i]); }
  return { lo, hi, size: hi.map((v, k) => v - lo[k]) };
}
