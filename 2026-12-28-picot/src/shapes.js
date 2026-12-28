// Solids as closed triangle meshes. Each also knows whether a point is inside it.

const TAU = 2 * Math.PI;
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const addv = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = a => Math.hypot(a[0], a[1], a[2]);
export const unit = a => { const l = norm(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Close a stack of equal-sized rings with a point at each end. Rings run counter-clockwise seen from the first pole. */
function loft(top, rings, bottom) {
  const V = [top], M = rings[0].length, F = [];
  for (const r of rings) V.push(...r);
  V.push(bottom);
  const id = (i, k) => 1 + i * M + (k % M), last = V.length - 1;
  for (let k = 0; k < M; k++) {
    F.push([0, id(0, k), id(0, k + 1)]);
    for (let i = 0; i + 1 < rings.length; i++) {
      if ((i + k) % 2) F.push([id(i, k), id(i + 1, k), id(i + 1, k + 1)], [id(i, k), id(i + 1, k + 1), id(i, k + 1)]);
      else F.push([id(i, k), id(i + 1, k), id(i, k + 1)], [id(i, k + 1), id(i + 1, k), id(i + 1, k + 1)]);
    }
    F.push([id(rings.length - 1, k), last, id(rings.length - 1, k + 1)]);
  }
  return { V, F };
}
const sides = (r, res) => Math.max(16, Math.min(96, 2 * Math.ceil(TAU * r / res / 2)));

/** `axis` (0, 1, 2) says which way the poles, and so the rounds, face. */
export function ball(rx, ry, rz, res = 2.5, axis = 2) {
  if (axis !== 2) { // build with that axis upright, then cycle the coordinates back
    const r = [rx, ry, rz], b = ball(r[(axis + 1) % 3], r[(axis + 2) % 3], r[axis], res), back = v => { const o = [0, 0, 0]; o[(axis + 1) % 3] = v[0]; o[(axis + 2) % 3] = v[1]; o[axis] = v[2]; return o; };
    return { V: b.V.map(back), F: b.F, ends: b.ends, inside: p => b.inside([p[(axis + 1) % 3], p[(axis + 2) % 3], p[axis]]) };
  }
  const R = Math.max(rx, ry, rz), M = sides(R, res), n = Math.max(8, Math.ceil(Math.PI * R / res)), rings = [];
  for (let i = 1; i < n; i++) {
    const a = Math.PI * i / n;
    rings.push(Array.from({ length: M }, (_, k) => [rx * Math.sin(a) * Math.cos(TAU * k / M), ry * Math.sin(a) * Math.sin(TAU * k / M), rz * Math.cos(a)]));
  }
  return { ...loft([0, 0, rz], rings, [0, 0, -rz]), inside: p => (p[0] / rx) ** 2 + (p[1] / ry) ** 2 + (p[2] / rz) ** 2 < 1, ends: [0, -1] };
}

function spline(P, res) { // centripetal enough for hand-typed points; passes through all of them
  if (P.length === 2) P = [P[0], P[0].map((v, k) => (v + P[1][k]) / 2), P[1]];
  const out = [];
  for (let i = 0; i + 1 < P.length; i++) {
    const p1 = P[i], p2 = P[i + 1], p0 = P[i - 1] ?? p1.map((v, k) => 2 * v - p2[k]), p3 = P[i + 2] ?? p2.map((v, k) => 2 * v - p1[k]);
    const n = Math.max(2, Math.ceil(Math.hypot(...p2.map((v, k) => v - p1[k])) / res));
    for (let s = 0; s < n; s++) {
      const t = s / n;
      out.push(p1.map((_, k) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t ** 3)));
    }
  }
  out.push(P.at(-1).slice());
  return out;
}

/** A bent tube through points [x, y, z, radius], with round ends. */
export function tube(points, res = 2.5) {
  const C = spline(points, res * 0.8);
  if (C.some(c => c[3] < 1)) throw new Error('the tube gets thinner than 1 mm radius');
  const M = sides(Math.max(...C.map(c => c[3])), res);
  const T = C.map((_, i) => unit(sub(C[Math.min(i + 1, C.length - 1)], C[Math.max(i - 1, 0)])));
  for (let i = 1; i + 1 < C.length; i++) {
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(T[i - 1], T[i + 1])))), len = dist(C[i - 1], C[i + 1]);
    if (turn * C[i][3] > len * 0.98) throw new Error(`the tube bends too sharply for its thickness near (${C[i].slice(0, 3).map(v => v.toFixed(0)).join(' ')})`);
  }
  let u = unit(cross(T[0], Math.abs(T[0][2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const ring = (c, r, t) => { const v = cross(u, t); return Array.from({ length: M }, (_, k) => addv(addv(c, u, r * Math.cos(TAU * k / M)), v, r * Math.sin(TAU * k / M))); };
  const rings = [], r0 = C[0][3], r1 = C.at(-1)[3];
  const n0 = Math.max(3, Math.ceil(r0 * 1.57 / res)), n1 = Math.max(3, Math.ceil(r1 * 1.57 / res));
  for (let i = 1; i < n0; i++) { const a = Math.PI / 2 * i / n0; rings.push(ring(addv(C[0], T[0], -r0 * Math.cos(a)), r0 * Math.sin(a), T[0])); }
  C.forEach((c, i) => { u = unit(addv(u, T[i], -dot(u, T[i]))); rings.push(ring(c, c[3], T[i])); });
  for (let i = n1 - 1; i > 0; i--) { const a = Math.PI / 2 * i / n1; rings.push(ring(addv(C.at(-1), T.at(-1), r1 * Math.cos(a)), r1 * Math.sin(a), T.at(-1))); }
  const inside = p => {
    for (let i = 0; i + 1 < C.length; i++) {
      const d = sub(C[i + 1], C[i]), t = Math.max(0, Math.min(1, dot(sub(p, C[i]), d) / (dot(d, d) || 1)));
      if (dist(p, addv(C[i], d, t)) < C[i][3] + t * (C[i + 1][3] - C[i][3])) return true;
    }
    return false;
  };
  // Position along the tube, and how much shorter and longer the two sides of a bend are there.
  const at = [0]; let u0 = 0;
  const mid = rings.map(r => r.reduce((a, v) => addv(a, v, 1 / M), [0, 0, 0])), side = [];
  rings.forEach((r, i) => {
    const cap = i < n0 - 1 || i >= rings.length - n1 + 1, prev = i ? rings[i - 1] : null;
    if (!prev) u0 += dist(r[0], addv(C[0], T[0], -r0));
    else {
      const gaps = r.map((v, k) => dist(v, prev[k])), axial = cap ? gaps[0] : Math.max(1e-6, dist(mid[i], mid[i - 1]));
      u0 += axial; side.push({ u: u0, lo: cap ? 1 : Math.min(...gaps) / axial, hi: cap ? 1 : Math.max(...gaps) / axial });
    }
    at.push(u0);
  });
  const U = [0]; rings.forEach((_, i) => { for (let k = 0; k < M; k++) U.push(at[i + 1]); });
  U.push(u0 + dist(rings.at(-1)[0], addv(C.at(-1), T.at(-1), r1)));
  return { ...loft(addv(C[0], T[0], -r0), rings, addv(C.at(-1), T.at(-1), r1)), inside, ends: [0, -1], along: { U, side } };
}

/** A turned solid: profile points [radius, z] from top to bottom. */
export function lathe(profile, res = 2.5) {
  const P = profile.map(p => p.slice());
  if (P[0][0] > 0) P.unshift([0, P[0][1]]);
  if (P.at(-1)[0] > 0) P.push([0, P.at(-1)[1]]);
  const C = spline(P, res * 0.8).map(([r, z]) => [Math.max(0, r), z]);
  const inner = C.slice(1, -1);
  if (inner.some(c => c[0] < 0.8)) throw new Error('the profile touches the axis in the middle; split it into two parts');
  const M = sides(Math.max(...inner.map(c => c[0])), res);
  const rings = inner.map(([r, z]) => Array.from({ length: M }, (_, k) => [r * Math.cos(TAU * k / M), r * Math.sin(TAU * k / M), z]));
  const inside = p => {
    const r = Math.hypot(p[0], p[1]), z = p[2]; let c = false;
    for (let i = 0, j = C.length - 1; i < C.length; j = i++) if ((C[i][1] > z) !== (C[j][1] > z) && r < (C[j][0] - C[i][0]) * (z - C[i][1]) / (C[j][1] - C[i][1]) + C[i][0]) c = !c;
    return c;
  };
  const m = loft([0, 0, C[0][1]], rings, [0, 0, C.at(-1)[1]]);
  if (C[0][1] < C.at(-1)[1]) m.F = m.F.map(([a, b, c]) => [a, c, b]); // profile given bottom to top
  return { ...m, inside, ends: [0, -1] };
}

/** Rigid placement: turn (degrees about x, y, z in that order) then move. */
export function place(mesh, { at = [0, 0, 0], turn = [0, 0, 0] } = {}) {
  const [a, b, c] = turn.map(d => d * Math.PI / 180);
  const R = p => {
    let [x, y, z] = p;
    [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
    [x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)];
    [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
    return [x, y, z];
  };
  const cols = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(R);
  const inv = p => { const q = sub(p, at); return cols.map(k => dot(k, q)); };
  return { ...mesh, V: mesh.V.map(p => addv(R(p), at)), inside: p => mesh.inside(inv(p)) };
}

export const mirror = m => ({ ...m, V: m.V.map(([x, y, z]) => [-x, y, z]), F: m.F.map(([a, b, c]) => [a, c, b]), inside: p => m.inside([-p[0], p[1], p[2]]) });
