// Distance along a surface from one vertex, and the curves of equal distance on it.
import { sub, dot, cross, dist, addv } from './shapes.js';

export function topology({ V, F }) {
  const edges = new Map(), vf = V.map(() => []);
  F.forEach((f, i) => { for (let k = 0; k < 3; k++) { vf[f[k]].push(i); const e = f[k] * V.length + f[(k + 1) % 3]; if (edges.has(e)) throw new Error('the mesh is not a clean surface (an edge is shared by more than two faces, or faces are flipped)'); edges.set(e, i); } });
  return { edges, vf, opposite: (a, b) => edges.get(b * V.length + a) };
}

/**
 * Dijkstra-like sweep where each triangle is flattened and the source is carried through it as a
 * point (Reimers' polar scheme). Exact on flat and developable patches, close elsewhere.
 */
export function distances(mesh, seed, topo = topology(mesh)) {
  const { V, F } = mesh, D = new Float64Array(V.length).fill(Infinity), done = new Uint8Array(V.length);
  const heap = [], push = (d, v) => { let i = heap.length; heap.push([d, v]); while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) break; [heap[c], heap[i]] = [heap[i], heap[c]]; i = c; } } return top; };
  const set = (v, d) => { if (d < D[v] - 1e-9) { D[v] = d; push(d, v); } };
  const through = (v, b, a) => { // distance to a through edge v-b
    const L = dist(V[v], V[b]), dv = D[v], db = D[b];
    const e = sub(V[b], V[v]), q = sub(V[a], V[v]), ax = dot(e, q) / L, ay = Math.sqrt(Math.max(0, dot(q, q) - ax * ax));
    const sx = (dv * dv - db * db + L * L) / (2 * L), s2 = dv * dv - sx * sx;
    const edge = Math.min(dv + dist(V[v], V[a]), db + dist(V[b], V[a]));
    if (s2 <= 0) return edge;
    const sy = -Math.sqrt(s2), x = sx + (ax - sx) * -sy / (ay - sy || 1e-12);
    if (x < 0 || x > L) return edge;
    return Math.hypot(ax - sx, ay - sy);
  };
  D[seed] = 0; push(0, seed);
  while (heap.length) {
    const [d, v] = pop();
    if (d > D[v] + 1e-9) continue;
    done[v] = 1;
    for (const fi of topo.vf[v]) {
      const f = F[fi], k = f.indexOf(v), a = f[(k + 1) % 3], b = f[(k + 2) % 3];
      set(a, d + dist(V[v], V[a])); set(b, d + dist(V[v], V[b]));
      if (v !== seed) {
        if (D[b] < Infinity && done[b]) set(a, through(v, b, a));
        if (D[a] < Infinity && done[a]) set(b, through(v, a, b));
      }
    }
  }
  return D;
}

/**
 * Closed curves where D = t. Points carry their mesh edge so that any vertex quantity can be
 * interpolated. Curves run counter-clockwise seen from outside with the seed facing the viewer,
 * the way a right-handed crocheter works.
 */
export function isoline(mesh, topo, D, t) {
  const { V, F } = mesh, O = mesh.O ?? V, next = new Map(), pt = new Map(), N = V.length;
  const val = i => (D[i] === t ? t + 1e-7 : D[i]);
  const mk = (a, b) => {
    const key = Math.min(a, b) * N + Math.max(a, b);
    if (!pt.has(key)) { const da = val(a), db = val(b), s = (t - da) / (db - da); pt.set(key, { p: addv(V[a], sub(V[b], V[a]), s), o: O === V ? null : addv(O[a], sub(O[b], O[a]), s), a, b, s }); }
    return key;
  };
  for (const f of F) {
    const hi = f.map(i => val(i) > t), c = hi[0] + hi[1] + hi[2];
    if (c === 0 || c === 3) continue;
    const k = c === 1 ? hi.indexOf(true) : hi.indexOf(false), o = f[k], p = f[(k + 1) % 3], q = f[(k + 2) % 3];
    // seed side on the left, faces counter-clockwise from outside
    const e1 = mk(o, p), e2 = mk(o, q);
    if (c === 1) next.set(e2, e1); else next.set(e1, e2);
  }
  const loops = [], seen = new Set();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop = []; let e = s;
    while (e !== undefined && !seen.has(e)) { seen.add(e); loop.push(pt.get(e)); e = next.get(e); }
    let L = 0; const at = loop.map((q, i) => { const r = L; L += dist(q.p, loop[(i + 1) % loop.length].p); return r; });
    if (loop.length > 2) loops.push({ pts: loop, at, length: L });
  }
  return loops.sort((a, b) => b.length - a.length);
}

/** Point at arc length s on a loop; with `original`, the matching point of the undeformed mesh. */
export function along(loop, s, original = false) {
  const L = loop.length; s = ((s % L) + L) % L;
  let lo = 0, hi = loop.at.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (loop.at[m] <= s) lo = m; else hi = m - 1; }
  const a = loop.pts[lo], b = loop.pts[(lo + 1) % loop.pts.length], l = (lo + 1 < loop.at.length ? loop.at[lo + 1] : L) - loop.at[lo];
  const u = l > 0 ? (s - loop.at[lo]) / l : 0, A = (original && a.o) || a.p, B = (original && b.o) || b.p;
  return addv(A, sub(B, A), u);
}

export function nearestOn(loop, p) {
  let best = Infinity, s = 0;
  loop.pts.forEach((q, i) => {
    const a = q.p, d = sub(loop.pts[(i + 1) % loop.pts.length].p, a), t = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)));
    const e = dist(p, addv(a, d, t));
    if (e < best) { best = e; s = loop.at[i] + t * Math.sqrt(dot(d, d)); }
  });
  return { s, d: best };
}

export const faceNormal = (V, [a, b, c]) => cross(sub(V[b], V[a]), sub(V[c], V[a]));
