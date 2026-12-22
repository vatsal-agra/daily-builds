// Plane geometry helpers. Points are [x, y]; isometries are [a, b, c, d, tx, ty]
// mapping (x, y) -> (a x + b y + tx, c x + d y + ty).

export const IDENTITY = [1, 0, 0, 1, 0, 0];

export function apply(T, p) {
  return [T[0] * p[0] + T[1] * p[1] + T[4], T[2] * p[0] + T[3] * p[1] + T[5]];
}

// compose(S, T) applies T first, then S.
export function compose(S, T) {
  return [
    S[0] * T[0] + S[1] * T[2], S[0] * T[1] + S[1] * T[3],
    S[2] * T[0] + S[3] * T[2], S[2] * T[1] + S[3] * T[3],
    S[0] * T[4] + S[1] * T[5] + S[4], S[2] * T[4] + S[3] * T[5] + S[5],
  ];
}

// Isometries only: the inverse of the linear part is its transpose.
export function invert(T) {
  return [
    T[0], T[2], T[1], T[3],
    -(T[0] * T[4] + T[2] * T[5]), -(T[1] * T[4] + T[3] * T[5]),
  ];
}

// Reflection across the line through p and q.
export function reflection(p, q) {
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const n = dx * dx + dy * dy;
  const c = (dx * dx - dy * dy) / n, s = (2 * dx * dy) / n;
  return [c, s, s, -c, p[0] - c * p[0] - s * p[1], p[1] - s * p[0] + c * p[1]];
}

export function dist(p, q) {
  return Math.hypot(p[0] - q[0], p[1] - q[1]);
}

// Signed distance of p from the directed line a->b (positive on the left).
export function lineSide(a, b, p) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  return (dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / Math.hypot(dx, dy);
}

export function signedArea(poly) {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    s += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  }
  return s / 2;
}

export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1])
      && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function distToBoundary(p, poly) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    best = Math.min(best, distToSegment(p, poly[j], poly[i]));
  }
  return best;
}

export function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const n = dx * dx + dy * dy;
  const t = n === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / n));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

// Ear-clipping triangulation; returns index triples into poly (ccw input).
export function triangulate(poly) {
  const idx = poly.map((_, i) => i);
  const out = [];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  while (idx.length > 3) {
    let best = -1, bestQ = -Infinity;
    for (let k = 0; k < idx.length; k++) {
      const ia = idx[(k + idx.length - 1) % idx.length], ib = idx[k], ic = idx[(k + 1) % idx.length];
      const a = poly[ia], b = poly[ib], c = poly[ic];
      const ar = cross(a, b, c);
      if (ar < -1e-14) continue;
      let ok = true;
      for (const m of idx) {
        if (m === ia || m === ib || m === ic) continue;
        const p = poly[m];
        if (cross(a, b, p) > 1e-14 && cross(b, c, p) > 1e-14 && cross(c, a, p) > 1e-14) { ok = false; break; }
      }
      if (!ok) continue;
      const l = Math.max(dist(a, b), dist(b, c), dist(c, a));
      const q = ar / (l * l || 1);
      if (q > bestQ) { bestQ = q; best = k; }
    }
    if (best < 0) best = 0;
    out.push([idx[(best + idx.length - 1) % idx.length], idx[best], idx[(best + 1) % idx.length]]);
    idx.splice(best, 1);
  }
  out.push([idx[0], idx[1], idx[2]]);
  return out;
}

// A point comfortably inside the polygon: centroid of its fattest triangle
// (or the polygon's own centroid when that is farther from the boundary).
export function interiorPoint(poly) {
  let best = null, bestD = -1;
  const consider = (p) => {
    if (!pointInPolygon(p, poly)) return;
    const d = distToBoundary(p, poly);
    if (d > bestD) { bestD = d; best = p; }
  };
  const mean = (ps) => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
  consider(mean(poly));
  for (const t of triangulate(poly)) consider(mean(t.map((i) => poly[i])));
  return best ? { p: best, clearance: bestD } : null;
}
