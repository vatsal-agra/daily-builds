// Independent check. Rebuilds the piece from an exported STL or G-code file, then sends
// random photons through it with its own ray code: nothing here is shared with the designer.
const RAD = Math.PI / 180, unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; }, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function dice(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Snell's law with the share that passes (Fresnel). n: unit normal against d. r = n1 / n2. */
function bend(d, n, r) {
  const ci = -dot(d, n), k = 1 - r * r * (1 - ci * ci); if (k <= 0) return null; const ct = Math.sqrt(k), f = r * ci - ct;
  const rs = (r * ci - ct) / (r * ci + ct), rp = (ci - r * ct) / (ci + r * ct); return { d: [r * d[0] + f * n[0], r * d[1] + f * n[1], r * d[2] + f * n[2]], pass: 1 - (rs * rs + rp * rp) / 2 };
}

/** Reads a binary STL and checks it is a sound solid. Returns the piece as a surface to shoot at. */
export function fromStl(bytes) {
  if (bytes.length < 84) throw new Error('this is not a binary STL file'); const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = d.getUint32(80, true); if (bytes.length !== 84 + 50 * n || !n) throw new Error('the STL file is cut short or is not binary');
  const T = new Float64Array(9 * n); for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) T[9 * t + k] = d.getFloat32(84 + 50 * t + 12 + 4 * k, true);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], ids = new Map(), id = new Uint32Array(3 * n); let volume = 0;
  for (let v = 0; v < 3 * n; v++) { const x = T[3 * v], y = T[3 * v + 1], z = T[3 * v + 2]; if (!Number.isFinite(x + y + z)) throw new Error('the STL file has broken numbers'); [x, y, z].forEach((q, k) => { lo[k] = Math.min(lo[k], q); hi[k] = Math.max(hi[k], q); }); const key = `${x},${y},${z}`; let i = ids.get(key); if (i === undefined) ids.set(key, i = ids.size); id[v] = i; }
  // every edge must be used once in each direction
  const seen = new Map(), M = ids.size; for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) { const a = id[3 * t + k], b = id[3 * t + (k + 1) % 3], key = a * M + b; if (seen.has(key)) throw new Error('the STL is not a sound solid: two triangles share an edge the same way round'); seen.set(key, 1); }
  for (const key of seen.keys()) { const b = key % M, a = (key - b) / M; if (!seen.has(b * M + a)) throw new Error('the STL is not a sound solid: it has a hole'); }
  const plane = new Float64Array(3 * n), up = [];
  for (let t = 0; t < n; t++) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = T.subarray(9 * t, 9 * t + 9); volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az, nz = ux * vy - uy * vx; if (nz > 1e-12) { const p = -(uy * vz - uz * vy) / nz, q = -(uz * vx - ux * vz) / nz; plane[3 * t] = p; plane[3 * t + 1] = q; plane[3 * t + 2] = az - p * ax - q * ay; up.push(t); }
  }
  if (volume <= 0) throw new Error('the STL is inside out');
  const G = Math.max(8, Math.min(600, Math.round(Math.sqrt(up.length / 2)))), cw = (hi[0] - lo[0]) / G, ch = (hi[1] - lo[1]) / G, bins = Array.from({ length: G * G }, () => []), cell = (v, k, s) => Math.max(0, Math.min(G - 1, Math.floor((v - lo[k]) / s)));
  for (const t of up) { const p = T.subarray(9 * t, 9 * t + 9), i0 = cell(Math.min(p[0], p[3], p[6]), 0, cw), i1 = cell(Math.max(p[0], p[3], p[6]), 0, cw), j0 = cell(Math.min(p[1], p[4], p[7]), 1, ch), j1 = cell(Math.max(p[1], p[4], p[7]), 1, ch); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) bins[j * G + i].push(t); }
  /** Height and slopes of the worked face above (x, y). */
  const face = (x, y, o) => {
    for (const t of bins[cell(y, 1, ch) * G + cell(x, 0, cw)]) { const k = 9 * t, s = (a, b) => (T[b] - T[a]) * (y - T[a + 1]) - (T[b + 1] - T[a + 1]) * (x - T[a]); if (s(k, k + 3) >= -1e-9 && s(k + 3, k + 6) >= -1e-9 && s(k + 6, k) >= -1e-9) { o[1] = plane[3 * t]; o[2] = plane[3 * t + 1]; o[0] = o[1] * x + o[2] * y + plane[3 * t + 2]; return true; } }
    return false;
  };
  return { face, width: hi[0] - lo[0], height: hi[1] - lo[1], thickest: hi[2] - lo[2], foot: lo[2], triangles: n, volume };
}

/** Reads G-code for a ball-nose cutter and works out the surface it leaves, ridges included. thick: thickness of the blank. */
export function fromGcode(text, { width, height, thick, polished = false }) {
  const tool = /ball nose, diameter ([\d.]+) mm/.exec(text); if (!tool) throw new Error('the G-code does not say which ball-nose cutter it is for'); if (!/\bG21\b/.test(text)) throw new Error('the G-code is not in millimetres');
  const R = +tool[1] / 2, rows = new Map(); let x = 0, y = 0, z = 0, mode = 0, moves = 0, seconds = 0, feed = 1000;
  for (let line of text.split('\n')) {
    line = line.replace(/\([^)]*\)|;.*/g, '').trim(); if (!line) continue; let nx = x, ny = y, nz = z;
    for (const [, c, v] of line.matchAll(/([A-Z])\s*(-?[\d.]+)/g)) { if (c === 'G' && (v === '0' || v === '1')) mode = +v; else if (c === 'G' && (v === '2' || v === '3')) throw new Error('arcs are not supported'); else if (c === 'X') nx = +v; else if (c === 'Y') ny = +v; else if (c === 'Z') nz = +v; else if (c === 'F') feed = +v; }
    if (nx === x && ny === y && nz === z) continue; moves++; if (!mode && Math.min(z, nz) < 0 && (nx !== x || ny !== y)) throw new Error('the cutter is moved fast through the material'); if (mode) seconds += Math.hypot(nx - x, ny - y, nz - z) / feed * 60;
    if (mode && ny === y && nx !== x) { let r = rows.get(y); if (!r) rows.set(y, r = []); let last = r.at(-1); if (!last || last.end !== x || last.z !== z) r.push(last = { pts: [[x, z]], end: x, z }); last.pts.push([nx, nz]); last.end = nx; last.z = nz; }
    x = nx; y = ny; z = nz;
  }
  // passes along x, each as heights at evenly rising x; the deepest pass wins where several lie on one line
  const lines = []; for (const [at, runs] of rows) for (const r of runs) { const p = r.pts; if (p[0][0] > p.at(-1)[0]) p.reverse(); lines.push({ y: at, x: Float64Array.from(p, (a) => a[0]), z: Float64Array.from(p, (a) => a[1]) }); }
  if (!lines.length) throw new Error('the G-code never cuts anything'); lines.sort((a, b) => a.y - b.y);
  const spot = (l, v) => { const X = l.x; let a = 0, b = X.length - 2, g = Math.floor((v - X[0]) / (X[X.length - 1] - X[0]) * (X.length - 1)); if (g >= 0 && g <= b && X[g] <= v && v <= X[g + 1]) return g; while (a < b) { const m = (a + b + 1) >> 1; if (X[m] <= v) a = m; else b = m - 1; } return a; };
  /** Lowest point of a pass's swept ball above (px, py); c receives the centre of the ball that does it. */
  const sweep = (l, px, py, c) => {
    const dy = l.y - py, r2 = R * R - dy * dy; if (r2 <= 0) return Infinity; const r = Math.sqrt(r2); let t = px, k = spot(l, px), best = Infinity;
    for (let i = 0; i < 4; i++) {
      const m = (l.z[k + 1] - l.z[k]) / (l.x[k + 1] - l.x[k]), w = Math.max(l.x[k], Math.min(l.x[k + 1], px - m * r / Math.sqrt(1 + m * m))), e = r2 - (w - px) ** 2; if (e > 0) { const cz = l.z[k] + m * (w - l.x[k]) + R, v = cz - Math.sqrt(e); if (v < best) { best = v; c[0] = w; c[1] = l.y; c[2] = cz; } }
      t = px - m * r / Math.sqrt(1 + m * m); const q = spot(l, t); if (q === k) break; k = q;
    }
    return best;
  };
  const near = (py) => { let a = 0, b = lines.length - 1; while (a < b) { const m = (a + b) >> 1; if (lines[m].y < py) a = m + 1; else b = m; } return a; }, a = [0, 0, 0], b = [0, 0, 0];
  const finish = lines.length > 2 ? lines.slice(-2)[1].y - lines.slice(-2)[0].y : 1;
  /** full: look at every pass under the ball. Otherwise walk downhill from the nearest pass. */
  const face = (px, py, o, full = false) => {
    if (Math.abs(px) > width / 2 || Math.abs(py) > height / 2) return false; let best = Infinity; const take = (i) => { if (i < 0 || i >= lines.length) return Infinity; const v = sweep(lines[i], px, py, b); if (v < best) { best = v; a[0] = b[0]; a[1] = b[1]; a[2] = b[2]; } return v; }, k = near(py);
    if (full) { for (let i = k; i >= 0 && py - lines[i].y < R; i--) take(i); for (let i = k + 1; i < lines.length && lines[i].y - py < R; i++) take(i); } else { take(k); for (const s of [1, -1]) { let miss = 0; for (let i = k + s; miss < 6 && i >= 0 && i < lines.length; i += s) { const was = best; take(i); miss = best < was ? 0 : miss + 1; } } }
    if (!(best < 1e9)) return false; const cz = a[2] - best; o[0] = best + thick; o[1] = (a[0] - px) / -cz; o[2] = (a[1] - py) / -cz; return true;
  };
  const piece = { face, width, height, thickest: thick, foot: 0, moves, minutes: seconds / 60, ball: 2 * R, passes: lines.length, gap: finish };
  // the quick walk must agree with the full search
  const p = [0, 0, 0], q = [0, 0, 0], roll = dice(5); for (let i = 0; i < 300; i++) { const u = (roll() - 0.5) * width, v = (roll() - 0.5) * height; if (face(u, v, p) !== face(u, v, q, true) || Math.abs(p[0] - q[0]) > 1e-6) piece.quick = false; }
  if (piece.quick === false) piece.face = (u, v, o) => face(u, v, o, true);
  return polished ? polish(piece) : piece;
}
/** The same piece with the ridges rubbed away: heights at the bottom of the grooves, joined smoothly. */
function polish(piece) {
  const n = 400, { width: w, height: h } = piece, z = new Float64Array((n + 1) * (n + 1)), o = [0, 0, 0], e = 1e-6, K = 9;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { let s = 0; for (let k = 0; k < K; k++) { piece.face(Math.max(-w / 2 + e, Math.min(w / 2 - e, (i / n - 0.5) * w)), Math.max(-h / 2 + e, Math.min(h / 2 - e, (j / n - 0.5) * h + ((k + 0.5) / K - 0.5) * Math.max(piece.gap, h / n))), o); s += o[0]; } z[j * (n + 1) + i] = s / K; }
  return { ...piece, polished: true, face: (x, y, r) => { const u = (x / w + 0.5) * n, v = (y / h + 0.5) * n; if (!(u >= 0 && v >= 0 && u <= n && v <= n)) return false; const i = Math.min(n - 1, u | 0), j = Math.min(n - 1, v | 0), s = u - i, t = v - j, k = j * (n + 1) + i, a = z[k], b = z[k + 1], c = z[k + n + 1], d = z[k + n + 2]; r[0] = (a * (1 - s) + b * s) * (1 - t) + (c * (1 - s) + d * s) * t; r[1] = ((b - a) * (1 - t) + (d - c) * t) * n / w; r[2] = ((c - a) * (1 - s) + (d - b) * s) * n / h; return true; } };
}

/**
 * Sends photons at a piece. setup: the numbers written in setup.json.
 * Returns the picture as a person facing the wall sees it, plus where the light went.
 */
export function shoot(piece, setup, { photons = 2e6, across = 128, seed = 1 } = {}) {
  const { kind, index, light, lampSize, lampDistance, slant, lean, distance, base, picture } = setup, mirror = kind === 'mirror', th = slant * RAD, ph = lean * RAD, roll = dice(seed);
  const [pw, phh] = picture, w = across, h = Math.max(8, Math.round(across * phh / pw)), v = new Float64Array(w * h), W = piece.width, H = piece.height;
  const going = unit([0, -Math.sin(th), mirror ? -Math.cos(th) : Math.cos(th)]), side = [1, 0, 0], rise = [0, going[2], -going[1]], leaves = [0, -Math.sin(th), Math.cos(th)];
  const wall = [0, -Math.sin(ph), Math.cos(ph)], spot = leaves.map((c, k) => c * distance + (k === 2 ? base : 0)), up = [0, Math.cos(ph), Math.sin(ph)], right = [-1, 0, 0];     // the viewer looks along +z
  const sun = Math.tan(0.533 / 2 * RAD), lamp = light === 'lamp', zs = mirror ? piece.thickest : 0, source = going.map((c, k) => -c * lampDistance + (k === 2 ? (mirror ? base : 0) : 0)), o = [0, 0, 0];
  const m = Math.ceil(Math.sqrt(photons)); // slanted light reaches the rim of a mirror from beside it, so start a little wider
  const wide = mirror ? piece.thickest * Math.tan(th) + (lamp ? piece.thickest * H / lampDistance : 0) + 0.5 : 0; let sent = 0, through = 0, inside = 0, lost = 0;
  for (let b = 0; b < m; b++) for (let a = 0; a < m; a++) {
    // aim at an evenly spread, jittered point of the entry plane, from a random point of the light's disc
    const x = ((a + roll()) / m - 0.5) * (W + 2 * wide), y = ((b + roll()) / m - 0.5) * (H + 2 * wide), r = Math.sqrt(roll()), f = 2 * Math.PI * roll(), u = r * Math.cos(f), q = r * Math.sin(f); let d, k;
    if (lamp) { const s = source.map((c, i) => c + lampSize / 2 * (u * side[i] + q * rise[i])), D = [x - s[0], y - s[1], zs - s[2]], l = Math.hypot(...D); d = D.map((c) => c / l); k = Math.abs(d[2]) * lampDistance * lampDistance / (l * l); } else { d = unit(going.map((c, i) => c + sun * (u * side[i] + q * rise[i]))); k = Math.abs(d[2]); }
    sent += k; let px = x, py = y, z = zs;
    if (!mirror) { const e = bend(d, [0, 0, -1], 1 / index); d = e.d; k *= e.pass; }
    // walk to where the ray meets the worked face
    let ok = true; const e9 = 1e-9, into = (v, h) => Math.max(-h, Math.min(h, v)); for (let i = 0; i < 12; i++) { if (!(mirror ? piece.face(into(px, W / 2 - e9), into(py, H / 2 - e9), o) : piece.face(px, py, o))) { ok = false; break; } const g = o[0] - piece.foot - z, den = d[2] - o[1] * d[0] - o[2] * d[1], t = g / den; px += t * d[0]; py += t * d[1]; z += t * d[2]; if (Math.abs(t) < 1e-7) break; }
    if (mirror && (Math.abs(px) > W / 2 || Math.abs(py) > H / 2)) ok = false;
    if (!ok) { if (mirror) sent -= k; else lost += k; continue; } const n = unit([-o[1], -o[2], 1]);
    if (mirror) { const c = dot(d, n); if (c >= 0) { lost += k; continue; } d = d.map((e, i) => e - 2 * c * n[i]); } else { const e = bend(d, n.map((c) => -c), index); if (!e) { lost += k; continue; } d = e.d; k *= e.pass; }
    const toward = dot(d, wall), P = [px, py, z], gap = [spot[0] - P[0], spot[1] - P[1], spot[2] - P[2]], t = dot(gap, wall) / toward; if (!(t > 0)) { lost += k; continue; } through += k;
    const q2 = [P[0] + t * d[0] - spot[0], P[1] + t * d[1] - spot[1], P[2] + t * d[2] - spot[2]], i = Math.floor((dot(q2, right) / pw + 0.5) * w), j = Math.floor((0.5 - dot(q2, up) / phh) * h);
    if (i >= 0 && j >= 0 && i < w && j < h) { v[j * w + i] += k; inside += k; }
  }
  const mean = inside / (w * h) || 1; for (let i = 0; i < v.length; i++) v[i] /= mean;
  return { w, h, v, photons: m * m, passed: through / sent, inFrame: inside / through, lost: lost / sent };
}

/** How well two pictures agree: -1 to 1. The second is averaged down to the size of the first. */
export function agreement(a, pic) {
  const b = new Float64Array(a.w * a.h), c = new Float64Array(a.w * a.h); for (let y = 0; y < pic.h; y++) for (let x = 0; x < pic.w; x++) { const K = 4; for (let s = 0; s < K; s++) for (let t = 0; t < K; t++) { const k = Math.min(a.h - 1, Math.floor((y + (t + 0.5) / K) / pic.h * a.h)) * a.w + Math.min(a.w - 1, Math.floor((x + (s + 0.5) / K) / pic.w * a.w)); b[k] += pic.v[y * pic.w + x]; c[k]++; } }
  const n = b.length; let sa = 0, sb = 0; for (let i = 0; i < n; i++) { b[i] = c[i] ? b[i] / c[i] : 0; sa += a.v[i]; sb += b[i]; } sa /= n; sb /= n; let aa = 0, bb = 0, ab = 0; for (let i = 0; i < n; i++) { const p = a.v[i] - sa, q = b[i] - sb; aa += p * p; bb += q * q; ab += p * q; } return aa * bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}
