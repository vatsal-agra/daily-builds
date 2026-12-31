// Solid shapes to carve: built-in ones, typed letters, and STL models.
import { MAX, normal, components } from './cells.js';

const solid = (w, d, h, inside) => { const out = []; for (let z = 0; z < h; z++) for (let y = 0; y < d; y++) for (let x = 0; x < w; x++) if (inside(x + 0.5 - w / 2, y + 0.5 - d / 2, z + 0.5)) out.push([x, y, z]); return out; };
const flat = (rows, deep) => { const out = []; rows.forEach((r, i) => [...r].forEach((c, x) => { if (c !== '.' && c !== ' ') for (let y = 0; y < deep; y++) out.push([x, y, rows.length - 1 - i]); })); return out; };

// size is roughly the longest side in cells
export const SHAPES = {
  cube: { size: 5, make: (n) => solid(n, n, n, () => true) },
  ball: { size: 7, make: (n) => solid(n, n, n, (x, y, z) => x * x + y * y + (z - n / 2) ** 2 <= (n / 2) ** 2 + 0.3) },
  pyramid: { size: 9, make: (n) => solid(n, n, Math.ceil(n / 2), (x, y, z) => Math.max(Math.abs(x), Math.abs(y)) < n / 2 - Math.floor(z)) },
  heart: { size: 9, make: (n) => solid(n, Math.max(3, Math.round(n / 3)), n, (x, y, z) => { const a = x / (n * 0.44), b = (z - n * 0.42) / (n * 0.44); return (a * a + b * b - 1) ** 3 - a * a * b ** 3 <= 0.02; }) },
  tower: { size: 10, make: (n) => { const w = Math.max(4, Math.round(n * 0.5)); return solid(w, w, n, (x, y, z) => { const r = Math.max(Math.abs(x), Math.abs(y)); return z < n - 1 ? (z > n - 3 || z < 2 || r < w / 2 - 0.9 || w < 5) : r > w / 2 - 1 && (Math.floor(x + w / 2) + Math.floor(y + w / 2)) % 2 === 0; }); } },
  duck: { size: 10, make: (n) => { const s = n / 10; return solid(n, Math.round(6 * s), n, (x, y, z) => { const X = x / s, Y = y / s, Z = z / s; return (X / 5) ** 2 + (Y / 3) ** 2 + ((Z - 2.6) / 2.7) ** 2 <= 1 || (X - 2) ** 2 + Y ** 2 + (Z - 7) ** 2 <= 6.5 || (X > 3 && X < 5 && Math.abs(Y) < 1.1 && Z > 6 && Z < 7.1) || (X < -3 && Math.abs(Y) < 1.1 && Z > 3 && Z < 5); }); } },
};

const FONT = 'A.###.#...##...#######...##...##...# B####.#...##...#####.#...##...#####. C.#####....#....#....#....#.....#### D####.#...##...##...##...##...#####. E######....#....####.#....#....##### F######....#....####.#....#....#.... G.#####....#....#..###...##...#.#### H#...##...##...#######...##...##...# I#####..#....#....#....#....#..##### J..###...#....#....#.#..#.#..#..##.. K#...##..#.#.#..##...#.#..#..#.#...# L#....#....#....#....#....#....##### M#...###.###.#.##.#.##...##...##...# N#...###..###..##.#.##..###..###...# O.###.#...##...##...##...##...#.###. P####.#...##...#####.#....#....#.... Q.###.#...##...##...##.#.##..#..##.# R####.#...##...#####.#.#..#..#.#...# S.#####....#.....###.....#....#####. T#####..#....#....#....#....#....#.. U#...##...##...##...##...##...#.###. V#...##...##...##...##...#.#.#...#.. W#...##...##...##.#.##.#.###.###...# X#...##...#.#.#...#...#.#.#...##...# Y#...##...#.#.#...#....#....#....#.. Z#####....#...#...#...#...#....##### 0.###.#...##..###.#.###..##...#.###. 1..#...##....#....#....#....#...###. 2.###.#...#....#...#...#...#...##### 3#####...#...#.....#.....##...#.###. 4...#...##..#.#.#..#.#####...#....#. 5######....####.....#....##...#.###. 6..##..#...#....####.#...##...#.###. 7#####....#...#...#...#....#....#... 8.###.#...##...#.###.#...##...#.###. 9.###.#...##...#.####....#...#..##..'.split(' ');
const GLYPHS = new Map(FONT.map((g) => [g[0], g.slice(1).match(/.{5}/g)]));

// One letter, each font dot `scale` cells wide. Strokes that touch only corner to corner
// are thickened, because such a joint would be no joint at all.
export function letter(ch, scale = 2, deep = 3) {
  const rows = GLYPHS.get(String(ch).toUpperCase());
  if (!rows) throw new Error(`there is no letter "${ch}"; use A to Z or 0 to 9`);
  const on = rows.map((r) => [...r].map((c) => c === '#'));
  for (let y = 0; y + 1 < 7; y++) for (let x = 0; x + 1 < 5; x++) { if (rows[y][x] === '#' && rows[y + 1][x + 1] === '#' && !on[y][x + 1] && !on[y + 1][x]) on[y + 1][x] = true; if (rows[y][x + 1] === '#' && rows[y + 1][x] === '#' && !on[y][x] && !on[y + 1][x + 1]) on[y + 1][x + 1] = true; }
  const big = []; for (const r of on) for (let i = 0; i < scale; i++) big.push(r.map((v) => (v ? '#' : '.').repeat(scale)).join(''));
  return normal(flat(big, deep));
}

export function shape(name, size) {
  const s = Object.hasOwn(SHAPES, name) ? SHAPES[name] : null;
  if (!s) throw new Error(`there is no shape "${name}"; use ${Object.keys(SHAPES).join(', ')}, or a letter`);
  const n = size || s.size;
  if (!Number.isInteger(n) || n < 3 || n > 24) throw new Error('the size must be a whole number of cells from 3 to 24');
  return largest(normal(s.make(n)));
}
const largest = (cells) => components(cells).sort((a, b) => b.length - a.length)[0].sort((a, b) => a - b);

// Triangles from an STL file, text or binary.
export function readSTL(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), view = new DataView(b.buffer, b.byteOffset, b.byteLength), out = [];
  if (b.length >= 84 && b.length === 84 + 50 * view.getUint32(80, true)) {
    for (let i = 84; i < b.length; i += 50) out.push([0, 1, 2].map((v) => [0, 1, 2].map((c) => view.getFloat32(i + 12 + 12 * v + 4 * c, true))));
  } else {
    const nums = [...new TextDecoder().decode(b).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].map((m) => [+m[1], +m[2], +m[3]]);
    for (let i = 0; i + 2 < nums.length; i += 3) out.push(nums.slice(i, i + 3));
  }
  if (!out.length) throw new Error('this is not an STL file, or it has no triangles');
  if (out.some((t) => t.some((v) => v.some((c) => !Number.isFinite(c))))) throw new Error('the STL file has broken numbers in it');
  return out;
}
// Cells whose centre is inside the model. Three rays vote, one along each axis, so a small
// hole in the mesh does not leak.
export function voxelise(triangles, size = 12) {
  if (!Number.isInteger(size) || size < 3 || size > 24) throw new Error('the size must be a whole number of cells from 3 to 24');
  const lo = [0, 1, 2].map((i) => triangles.reduce((m, t) => Math.min(m, t[0][i], t[1][i], t[2][i]), Infinity)), hi = [0, 1, 2].map((i) => triangles.reduce((m, t) => Math.max(m, t[0][i], t[1][i], t[2][i]), -Infinity));
  const step = Math.max(...hi.map((v, i) => v - lo[i])) / size, dim = hi.map((v, i) => Math.max(1, Math.min(MAX, Math.ceil((v - lo[i]) / step - 1e-6))));
  if (!(step > 0)) throw new Error('the STL model has no size');
  const votes = new Uint8Array(dim[0] * dim[1] * dim[2]), at = (p) => p[0] + dim[0] * (p[1] + dim[1] * p[2]);
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3, hits = new Map();
    // a hair off centre, so rays do not run along the model's own edges
    const cu = (i) => lo[u] + (i + 0.5 + 1.3e-4) * step, cv = (j) => lo[v] + (j + 0.5 + 2.1e-4) * step;
    for (const [a, b, c] of triangles) {
      const area = (b[u] - a[u]) * (c[v] - a[v]) - (c[u] - a[u]) * (b[v] - a[v]); if (!area) continue;
      const r = (i, o) => [Math.max(0, Math.floor((Math.min(a[i], b[i], c[i]) - lo[i]) / step - 1)), Math.min(o - 1, Math.ceil((Math.max(a[i], b[i], c[i]) - lo[i]) / step))], [u0, u1] = r(u, dim[u]), [v0, v1] = r(v, dim[v]);
      for (let i = u0; i <= u1; i++) for (let j = v0; j <= v1; j++) {
        const x = cu(i), y = cv(j), s = ((x - a[u]) * (c[v] - a[v]) - (c[u] - a[u]) * (y - a[v])) / area, t = ((b[u] - a[u]) * (y - a[v]) - (x - a[u]) * (b[v] - a[v])) / area;
        if (s < 0 || t < 0 || s + t > 1) continue;
        const id = i + dim[u] * j; if (!hits.has(id)) hits.set(id, []); hits.get(id).push(a[axis] + s * (b[axis] - a[axis]) + t * (c[axis] - a[axis]));
      }
    }
    for (const [id, list] of hits) {
      const p = [0, 0, 0]; p[u] = id % dim[u]; p[v] = Math.floor(id / dim[u]);
      for (let k = 0; k < dim[axis]; k++) { const w = lo[axis] + (k + 0.5) * step; if (list.reduce((n, h) => n + (h > w), 0) % 2) { p[axis] = k; votes[at(p)]++; } }
    }
  }
  const pts = []; for (let z = 0; z < dim[2]; z++) for (let y = 0; y < dim[1]; y++) for (let x = 0; x < dim[0]; x++) if (votes[at([x, y, z])] >= 2) pts.push([x, y, z]);
  if (!pts.length) throw new Error('nothing solid was found in the model; is it closed?');
  const all = normal(pts), one = largest(all);
  one.lost = all.length - one.length; // cells in loose parts, left out
  return one;
}
