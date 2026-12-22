// Turns a soup of line segments into a planar straight-line graph with faces:
// snaps near-coincident points, splits at crossings and T-junctions, merges
// overlapping pieces, then walks half-edges to recover the faces.
import { signedArea } from './geom.js';

class PointIndex {
  constructor(eps) {
    this.eps = eps;
    this.cell = eps * 2;
    this.grid = new Map();
    this.pts = [];
  }

  key(i, j) { return i + ',' + j; }

  add(p) {
    const i = Math.floor(p[0] / this.cell), j = Math.floor(p[1] / this.cell);
    let best = -1, bestD = this.eps;
    for (let a = i - 1; a <= i + 1; a++) {
      for (let b = j - 1; b <= j + 1; b++) {
        const l = this.grid.get(this.key(a, b));
        if (!l) continue;
        for (const k of l) {
          const d = Math.hypot(this.pts[k][0] - p[0], this.pts[k][1] - p[1]);
          if (d <= bestD) { bestD = d; best = k; }
        }
      }
    }
    if (best >= 0) return best;
    const id = this.pts.length;
    this.pts.push([p[0], p[1]]);
    const k = this.key(i, j);
    if (!this.grid.has(k)) this.grid.set(k, []);
    this.grid.get(k).push(id);
    return id;
  }
}

// segs: array of [p, q]. Returns { V, E: [[a,b]], src: [[segment index...]] }.
export function planarize(segs, eps) {
  const idx = new PointIndex(eps);
  const S = [];
  segs.forEach(([p, q], i) => {
    const a = idx.add(p), b = idx.add(q);
    if (a !== b) S.push({ a, b, i });
  });
  for (const s of S) {
    const p = idx.pts[s.a], q = idx.pts[s.b];
    s.x0 = Math.min(p[0], q[0]) - eps; s.x1 = Math.max(p[0], q[0]) + eps;
    s.y0 = Math.min(p[1], q[1]) - eps; s.y1 = Math.max(p[1], q[1]) + eps;
  }
  // Sweep over x to limit candidate pairs.
  const order = S.slice().sort((s, t) => s.x0 - t.x0);
  for (let i = 0; i < order.length; i++) {
    const s = order[i];
    const p = idx.pts[s.a], q = idx.pts[s.b];
    const rx = q[0] - p[0], ry = q[1] - p[1], rl = Math.hypot(rx, ry);
    for (let j = i + 1; j < order.length; j++) {
      const t = order[j];
      if (t.x0 > s.x1) break;
      if (t.y0 > s.y1 || t.y1 < s.y0) continue;
      if (s.a === t.a || s.a === t.b || s.b === t.a || s.b === t.b) continue;
      const u = idx.pts[t.a], w = idx.pts[t.b];
      const sx = w[0] - u[0], sy = w[1] - u[1], sl = Math.hypot(sx, sy);
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-9 * rl * sl) continue; // parallel: T-splitting below handles overlap
      const k = ((u[0] - p[0]) * sy - (u[1] - p[1]) * sx) / den;
      const m = ((u[0] - p[0]) * ry - (u[1] - p[1]) * rx) / den;
      if (k * rl < -eps || (k - 1) * rl > eps || m * sl < -eps || (m - 1) * sl > eps) continue;
      // Meeting at an existing endpoint is a T-junction, handled by the split
      // pass; creating a near-duplicate point there would make a sliver.
      const end = [s.a, s.b, t.a, t.b].some((v) => {
        const z = idx.pts[v];
        return onSegment(z, p, q, eps) && onSegment(z, u, w, eps);
      });
      if (!end) idx.add([p[0] + k * rx, p[1] + k * ry]);
    }
  }
  const V = idx.pts;
  const byX = V.map((_, i) => i).sort((a, b) => V[a][0] - V[b][0]);
  const xs = byX.map((i) => V[i][0]);
  const edges = new Map();
  for (const s of S) {
    const p = V[s.a], q = V[s.b];
    const dx = q[0] - p[0], dy = q[1] - p[1], n = dx * dx + dy * dy;
    const on = [];
    for (let k = lowerBound(xs, s.x0); k < byX.length && xs[k] <= s.x1; k++) {
      const v = byX[k], z = V[v];
      if (z[1] < s.y0 || z[1] > s.y1) continue;
      if (v === s.a || v === s.b || onSegment(z, p, q, eps)) {
        on.push([((z[0] - p[0]) * dx + (z[1] - p[1]) * dy) / n, v]);
      }
    }
    on.sort((a, b) => a[0] - b[0]);
    for (let k = 1; k < on.length; k++) {
      const a = on[k - 1][1], b = on[k][1];
      const key = a < b ? a + ',' + b : b + ',' + a;
      if (!edges.has(key)) edges.set(key, { e: a < b ? [a, b] : [b, a], src: new Set() });
      edges.get(key).src.add(s.i);
    }
  }
  // Drop vertices nothing uses.
  const used = new Map(), V2 = [], E = [], src = [];
  const id = (v) => {
    if (!used.has(v)) { used.set(v, V2.length); V2.push(V[v]); }
    return used.get(v);
  };
  for (const { e, src: s } of edges.values()) { E.push([id(e[0]), id(e[1])]); src.push([...s]); }
  return { V: V2, E, src };
}

function onSegment(z, p, q, eps) {
  const dx = q[0] - p[0], dy = q[1] - p[1], n = dx * dx + dy * dy;
  const t = ((z[0] - p[0]) * dx + (z[1] - p[1]) * dy) / n;
  const c = Math.max(0, Math.min(1, t));
  return Math.hypot(z[0] - p[0] - c * dx, z[1] - p[1] - c * dy) <= eps;
}

function lowerBound(a, x) {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; }
  return lo;
}

// Neighbours of each vertex in counter-clockwise order: [{ e, to, ang }].
export function rotationSystem(V, E) {
  const adj = V.map(() => []);
  E.forEach(([a, b], e) => {
    adj[a].push({ e, to: b, ang: Math.atan2(V[b][1] - V[a][1], V[b][0] - V[a][0]) });
    adj[b].push({ e, to: a, ang: Math.atan2(V[a][1] - V[b][1], V[a][0] - V[b][0]) });
  });
  for (const l of adj) l.sort((x, y) => x.ang - y.ang);
  return adj;
}

// Faces as ccw vertex loops; edgeFaces[e] = [left, right] relative to E[e],
// with -1 for the unbounded outside.
export function buildFaces(V, E, adj = rotationSystem(V, E)) {
  const pos = adj.map((l) => new Map(l.map((x, i) => [x.to, i])));
  const seen = new Set();
  const faces = [], faceEdges = [];
  const edgeFaces = E.map(() => [-1, -1]);
  const outerLoops = [];
  for (let e = 0; e < E.length; e++) {
    for (let d = 0; d < 2; d++) {
      if (seen.has(e * 2 + d)) continue;
      const loop = [], hes = [];
      let u = E[e][d], v = E[e][1 - d], he = e * 2 + d;
      while (!seen.has(he)) {
        seen.add(he); hes.push(he); loop.push(u);
        const l = adj[v], nx = l[(pos[v].get(u) + l.length - 1) % l.length];
        he = nx.e * 2 + (E[nx.e][0] === v ? 0 : 1);
        u = v; v = nx.to;
      }
      if (signedArea(loop.map((i) => V[i])) > 0) {
        for (const h of hes) edgeFaces[h >> 1][h & 1] = faces.length;
        faces.push(loop);
        faceEdges.push(hes.map((h) => h >> 1));
      } else outerLoops.push(loop);
    }
  }
  return { faces, faceEdges, edgeFaces, outerLoops };
}

export function componentCount(n, E) {
  const p = Array.from({ length: n }, (_, i) => i);
  const find = (x) => { while (p[x] !== x) x = p[x] = p[p[x]]; return x; };
  let c = n;
  for (const [a, b] of E) { const x = find(a), y = find(b); if (x !== y) { p[x] = y; c--; } }
  return c;
}
