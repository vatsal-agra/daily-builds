// Folding in 3-D. Panels are triangulated; edges keep their length and every
// hinge is pulled toward its target angle (position-based dynamics, so it is
// stable for any time step).
import { triangulate, signedArea } from './geom.js';

const FULL = Math.PI * 0.985; // stop just short of flat so layers stay visible

export class FoldSim {
  constructor(cp, assign = cp.assign) {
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
