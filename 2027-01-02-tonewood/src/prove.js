// Works out the notes of a bar from its STL file alone, with the slow model.
import { solidModes } from './solid.js';
import { cents } from './design.js';

/** Triangles of a binary STL in metres, with checks that it is one closed body. */
export function readStl(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), v = new DataView(u.buffer, u.byteOffset, u.byteLength), n = u.length > 84 ? v.getUint32(80, true) : 0;
  if (!n || u.length !== 84 + 50 * n) throw new Error('not a complete binary STL file');
  const t = new Float64Array(9 * n), edges = new Map(), id = new Map(); let vol = 0;
  for (let i = 0; i < n; i++) {
    const k = [0, 1, 2].map((c) => { const q = 84 + 50 * i + 12 + 12 * c, p = [0, 4, 8].map((o) => v.getFloat32(q + o, true)); p.forEach((x, a) => { t[9 * i + 3 * c + a] = x / 1000; }); const key = p.map((x) => x.toFixed(3)).join(); if (!id.has(key)) id.set(key, id.size); return id.get(key); });
    for (let c = 0; c < 3; c++) { const a = k[c], b = k[(c + 1) % 3]; if (a === b) continue; edges.set(a * 1e6 + b, (edges.get(a * 1e6 + b) || 0) + 1); }
    const p = t.subarray(9 * i); vol += (p[0] * (p[4] * p[8] - p[5] * p[7]) + p[1] * (p[5] * p[6] - p[3] * p[8]) + p[2] * (p[3] * p[7] - p[4] * p[6])) / 6;
  }
  let open = 0; for (const [e, c] of edges) { const a = Math.floor(e / 1e6), b = e % 1e6; if (edges.get(b * 1e6 + a) !== c) open++; }
  if (open) throw new Error(`the STL surface is not closed (${open} loose edges)`); if (!(vol > 0)) throw new Error('the STL surface is inside out');
  return { tri: t, volume: vol };
}

/** Partials of the body in an STL: a bar lying along x, flat on top, hollowed from below. */
export function notesOfStl(bytes, mat, { n = 54, nz = 6 } = {}) {
  const { tri, volume } = readStl(bytes), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.length; i++) { lo[i % 3] = Math.min(lo[i % 3], tri[i]); hi[i % 3] = Math.max(hi[i % 3], tri[i]); }
  const L = hi[0] - lo[0], b = hi[1] - lo[1], mid = (lo[1] + hi[1]) / 2, bins = 400, bin = Array.from({ length: bins }, () => []);
  for (let i = 0; i < tri.length; i += 9) { const a = Math.min(tri[i], tri[i + 3], tri[i + 6]), c = Math.max(tri[i], tri[i + 3], tri[i + 6]); for (let k = Math.max(0, Math.floor((a - lo[0]) / L * bins - 1e-6)); k <= Math.min(bins - 1, Math.floor((c - lo[0]) / L * bins + 1e-6)); k++) bin[k].push(i); }
  /** Heights where the upright line at (x, y) passes through the surface. */
  const cross = (x, y) => {
    const out = []; for (const i of bin[Math.min(bins - 1, Math.max(0, Math.floor((x - lo[0]) / L * bins)))]) {
      const ax = tri[i], ay = tri[i + 1], bx = tri[i + 3], by = tri[i + 4], cx = tri[i + 6], cy = tri[i + 7], d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay); if (Math.abs(d) < 1e-16) continue;
      const s = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / d, t = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / d; if (s >= 0 && t >= 0 && s + t <= 1) out.push(tri[i + 2] + s * (tri[i + 5] - tri[i + 2]) + t * (tri[i + 8] - tri[i + 2]));
    } return out.sort((p, q) => p - q).filter((z, k, a) => !k || z - a[k - 1] > 1e-7);
  };
  const clamp = (x) => Math.min(hi[0] - 1e-7, Math.max(lo[0] + 1e-7, x + lo[0])) + 1.3e-8, offs = [0.0312, -0.0217, 0.113].map((o) => mid + o * b);
  const under = (x) => Math.min(...offs.map((y) => cross(clamp(x), y)[0]).filter(Number.isFinite));
  const top = (x) => Math.max(...offs.map((y) => cross(clamp(x), y).at(-1)).filter(Number.isFinite));
  // where something more than two surfaces is crossed there is a hole
  const holed = new Array(bins).fill(false); for (let k = 0; k < bins; k++) for (let j = 0; j < 9; j++) if (cross(clamp((k + 0.5) / bins * L), lo[1] + b * (j + 0.47) / 9).length > 2) { for (let q = Math.max(0, k - 1); q <= Math.min(bins - 1, k + 1); q++) holed[q] = true; }
  const near = (p, q) => { for (let k = Math.max(0, Math.floor(p / L * bins)); k <= Math.min(bins - 1, Math.ceil(q / L * bins) - 1); k++) if (holed[k]) return true; return false; };
  const lines = [0]; for (let i = 0; i < n; i++) { const p = i * L / n, q = (i + 1) * L / n, c = near(p, q) ? Math.max(1, Math.ceil((q - p) / 0.004)) : 1; for (let k = 1; k <= c; k++) lines.push(p + (q - p) * k / c); }
  const memo = new Map(), solidAt = (x, y, z) => { const key = Math.round(x * 1e8) * 1e4 + Math.round((y + b / 2) * 1e5 / 2); let c = memo.get(key); if (!c) memo.set(key, c = cross(clamp(x), y + mid + 1.7e-8)); let k = 0; for (const h of c) if (h < z) k++; return k % 2 === 1; };
  const modes = solidModes({ b, lines, top, bottom: under, holeNear: near, solidAt: holed.some(Boolean) ? solidAt : null }, mat, { steps: 34, nz });
  const turns = (m) => { const big = Math.max(...m.uz.map(Math.abs)) * 0.02, u = m.uz.filter((w) => Math.abs(w) > big); return u.reduce((c, w, i) => c + (i > 0 && w * u[i - 1] < 0), 0); };
  const bend = [2, 3, 4].map((k) => modes.find((m) => m.kind === 'bend' && turns(m) === k)?.f);
  return { bend, twist: modes.filter((m) => m.kind === 'twist').map((m) => m.f), mass: volume * mat.rho, L, b, H: hi[2] - lo[2], holes: holed.some(Boolean) };
}
export function judge(bar, got) { const off = bar.targets.map((t, i) => (got.bend[i] ? cents(got.bend[i], t) : NaN)); return { off, ok: off.every((c, i) => Math.abs(c) <= [3, 6, 12][i]) }; }
