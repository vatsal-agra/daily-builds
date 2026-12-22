// Folding in 3-D. Panels are triangulated; edges keep their length and every
// hinge is pulled toward its target angle (position-based dynamics, so it is
// stable for any time step).
import { triangulate, signedArea, apply, invert, distToBoundary } from './geom.js';

const FULL = Math.PI * 0.985; // stop just short of flat, where the angle's sign is ambiguous

export class FoldSim {
  constructor(cp, assign = cp.assign, anchor = 0) {
    const [x0, y0, x1, y1] = cp.bounds, k = 2 / cp.size;
    this.n = cp.V.length;
    this.p = new Float64Array(this.n * 3);
    cp.V.forEach(([x, y], i) => { this.p[i * 3] = (x - (x0 + x1) / 2) * k; this.p[i * 3 + 1] = (y - (y0 + y1) / 2) * k; });
    this.v = new Float64Array(this.n * 3);
    this.q = new Float64Array(this.n * 3);
    this.tris = []; this.triFace = [];
    const wing = new Map(); // edge "a,b" -> opposite vertices with side
    cp.faces.forEach((loop, f) => {
      const poly = loop.map((v) => cp.V[v]);
      for (const t of triangulate(poly)) {
        const v = t.map((i) => loop[i]);
        if (Math.abs(signedArea(v.map((i) => cp.V[i]))) < 1e-12 * cp.size ** 2) continue;
        this.tris.push(v); this.triFace.push(f);
        for (let i = 0; i < 3; i++) wing.set(v[i] + ',' + v[(i + 1) % 3], v[(i + 2) % 3]);
      }
    });
    const kind = new Map();
    cp.E.forEach(([a, b], e) => { kind.set(a + ',' + b, assign[e]); kind.set(b + ',' + a, assign[e]); });
    this.bars = []; this.hinges = [];
    for (const [key, c] of wing) {
      const [a, b] = key.split(',').map(Number), rev = b + ',' + a;
      if (wing.has(rev) && a > b) continue;
      this.bars.push([a, b, this.dist(a, b)]);
      if (!wing.has(rev)) continue;
      const m = kind.get(key);
      this.hinges.push({ a, b, c, d: wing.get(rev), sign: m === 'V' ? 1 : m === 'M' ? -1 : 0 });
    }
    // Nudge off the plane: a perfectly flat sheet is an unstable balance point.
    for (const h of this.hinges) if (h.sign) for (const i of [h.a, h.b]) this.p[i * 3 + 2] -= h.sign * 0.004;
    this.amount = 0; this.target = 0;
    // The panel that defines "level", so the model settles facing the viewer.
    this.base = this.tris[Math.max(0, this.triFace.indexOf(anchor))];
    this.home = this.frameOf(this.base, new Float64Array(cp.V.flatMap(([x, y]) => [x, y, 0])));
  }

  // Orthonormal axes of a triangle, as rows: along its first edge, in-plane, normal.
  frameOf([a, b, c], p = this.p) {
    const at = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
    const sub = (x, y) => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
    const cross = (x, y) => [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    const unit = (x) => { const l = Math.hypot(...x) || 1; return x.map((k) => k / l); };
    const u = unit(sub(at(b), at(a))), n = unit(cross(u, sub(at(c), at(a))));
    return [u, cross(n, u), n];
  }

  // Undo whatever turning the anchor panel has picked up.
  level() {
    const now = this.frameOf(this.base), home = this.home, R = [0, 1, 2].map((i) => [0, 1, 2].map((j) => home[0][i] * now[0][j] + home[1][i] * now[1][j] + home[2][i] * now[2][j]));
    for (const arr of [this.p, this.v]) {
      for (let i = 0; i < arr.length; i += 3) {
        const x = arr[i], y = arr[i + 1], z = arr[i + 2];
        for (let k = 0; k < 3; k++) arr[i + k] = R[k][0] * x + R[k][1] * y + R[k][2] * z;
      }
    }
  }

  dist(a, b) {
    const p = this.p;
    return Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
  }

  // Signed fold angle: 0 flat, positive when the sides rise (valley).
  // Triangle (a,b,c) is ccw from above and lies left of a->b; d is right.
  angle(h, g = null) {
    const p = this.p, A = h.a * 3, B = h.b * 3, C = h.c * 3, D = h.d * 3;
    const ex = p[B] - p[A], ey = p[B + 1] - p[A + 1], ez = p[B + 2] - p[A + 2];
    const cx = p[C] - p[A], cy = p[C + 1] - p[A + 1], cz = p[C + 2] - p[A + 2];
    const dx = p[D] - p[A], dy = p[D + 1] - p[A + 1], dz = p[D + 2] - p[A + 2];
    let n1x = ey * cz - ez * cy, n1y = ez * cx - ex * cz, n1z = ex * cy - ey * cx;
    let n2x = dy * ez - dz * ey, n2y = dz * ex - dx * ez, n2z = dx * ey - dy * ex;
    const el = Math.hypot(ex, ey, ez), l1 = Math.hypot(n1x, n1y, n1z), l2 = Math.hypot(n2x, n2y, n2z);
    if (el < 1e-9 || l1 < 1e-10 || l2 < 1e-10) return null;
    n1x /= l1; n1y /= l1; n1z /= l1; n2x /= l2; n2y /= l2; n2z /= l2;
    const crx = n1y * n2z - n1z * n2y, cry = n1z * n2x - n1x * n2z, crz = n1x * n2y - n1y * n2x;
    const sin = (crx * ex + cry * ey + crz * ez) / el, cos = n1x * n2x + n1y * n2y + n1z * n2z;
    if (g) {
      const h1 = l1 / el, h2 = l2 / el;
      const s1 = (cx * ex + cy * ey + cz * ez) / (el * el), s2 = (dx * ex + dy * ey + dz * ez) / (el * el);
      g[0] = n1x / h1; g[1] = n1y / h1; g[2] = n1z / h1;
      g[3] = n2x / h2; g[4] = n2y / h2; g[5] = n2z / h2;
      for (let k = 0; k < 3; k++) {
        g[6 + k] = -(1 - s1) * g[k] - (1 - s2) * g[3 + k];
        g[9 + k] = -s1 * g[k] - s2 * g[3 + k];
      }
    }
    return Math.atan2(-sin, cos);
  }

  step(iterations = 12) {
    const { p, v, q } = this;
    this.amount += Math.max(-0.01, Math.min(0.01, this.target - this.amount));
    q.set(p);
    for (let i = 0; i < p.length; i++) p[i] += v[i] * 0.9;
    const g = new Float64Array(12);
    for (let it = 0; it < iterations; it++) {
      for (const h of this.hinges) {
        const th = this.angle(h, g);
        if (th === null) continue;
        const goal = h.sign * FULL * this.amount;
        let d = goal - th;
        // Past half a turn the measured angle jumps sign: go back the long way.
        if (h.sign && Math.abs(d) > Math.PI) d -= Math.sign(d) * 2 * Math.PI;
        d = Math.max(-0.25, Math.min(0.25, d)) * (h.sign ? 0.35 : 0.5);
        let w = 0;
        for (let k = 0; k < 12; k++) w += g[k] * g[k];
        if (w < 1e-12) continue;
        const s = d / w, id = [h.c, h.d, h.a, h.b];
        for (let j = 0; j < 4; j++) for (let k = 0; k < 3; k++) p[id[j] * 3 + k] += s * g[j * 3 + k];
      }
      for (let r = 0; r < 3; r++) for (const [a, b, len] of this.bars) {
        const l = this.dist(a, b);
        if (l < 1e-9) continue;
        const s = (0.5 * (l - len)) / l;
        for (let k = 0; k < 3; k++) {
          const t = (p[a * 3 + k] - p[b * 3 + k]) * s;
          p[a * 3 + k] -= t; p[b * 3 + k] += t;
        }
      }
    }
    for (let i = 0; i < p.length; i++) v[i] = p[i] - q[i];
    this.level();
  }

  // Largest relative length error and mean angle error (radians).
  quality() {
    let strain = 0, ang = 0, m = 0;
    for (const [a, b, len] of this.bars) strain = Math.max(strain, Math.abs(this.dist(a, b) - len) / Math.max(len, 0.05));
    for (const h of this.hinges) {
      const t = this.angle(h);
      if (t === null) continue;
      let d = Math.abs(t - h.sign * FULL * this.amount);
      if (d > Math.PI) d = 2 * Math.PI - d;
      ang += d; m++;
    }
    return { strain, angle: m ? ang / m : 0 };
  }
}

// One height per panel that respects every solved stack: 0 at the bottom, 1 at
// the top. Returns null when panels overlap in a cycle (common in twists),
// because then no such heights exist; use cellPieces instead.
export function layerHeights(state, n) {
  const over = Array.from({ length: n }, () => new Set()), need = new Int32Array(n);
  for (const s of state.stacks) for (let i = 1; i < s.length; i++) {
    if (!over[s[i - 1]].has(s[i])) { over[s[i - 1]].add(s[i]); need[s[i]]++; }
  }
  const h = new Float64Array(n), left = new Set(h.keys());
  while (left.size) {
    let f = -1;
    for (const k of left) if (f < 0 || need[k] < need[f] || (need[k] === need[f] && h[k] < h[f])) f = k;
    if (need[f] > 0) return null;
    left.delete(f);
    for (const g of over[f]) if (left.has(g)) { h[g] = Math.max(h[g], h[f] + 1); need[g]--; }
  }
  const top = Math.max(1, ...h);
  return h.map((x) => x / top);
}

// The folded model cut along every overlap, so that each piece can sit at the
// height its own stack dictates. Corners are weights on the panel's triangle.
export function cellPieces(cp, folded, overlay, state, sim) {
  const tri = new Map(), out = [], deep = Math.max(1, ...state.stacks.map((s) => s.length - 1));
  sim.triFace.forEach((f, i) => { if (!tri.has(f)) tri.set(f, sim.tris[i]); });
  overlay.cells.forEach((c, i) => {
    state.stacks[i].forEach((f, k) => {
      const t = tri.get(f), back = invert(folded.T[f]), [a, b, d] = t.map((v) => cp.V[v]);
      const area = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      const whole = area(a, b, d), sheet = c.poly.map((p) => apply(back, p));
      const outline = cp.faces[f].map((v) => cp.V[v]);
      // Reversed panels list their corners clockwise; keep ccw on the sheet.
      const order = signedArea(sheet) < 0 ? sheet.reverse() : sheet;
      out.push({
        f, tri: t, height: k / deep,
        corners: order.map((p) => [area(p, b, d) / whole, area(a, p, d) / whole, area(a, b, p) / whole]),
        tris: triangulate(order),
        edges: order.map((p, j) => { const q = order[(j + 1) % order.length]; return distToBoundary([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], outline) <= overlay.eps * 4; }),
      });
    });
  });
  return out;
}
