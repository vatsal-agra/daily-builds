// Solid pieces as sets of unit cells. A cell (x, y, z) is packed into one integer, so a
// slide by one cell is an addition. Coordinates stay below 64; shapes are at most MAX long,
// which keeps a neighbour across the edge from being mistaken for a real cell.
export const MAX = 48;
export const pack = (x, y, z) => x + 64 * y + 4096 * z;
export const unpack = (k) => [k & 63, (k >> 6) & 63, k >> 12];
export const DIRS = [1, -1, 64, -64, 4096, -4096];
export const DIR_NAMES = ['right', 'left', 'back', 'front', 'up', 'down'];

// The 24 turns of a cube, as [axis, sign] for each new coordinate.
export const TURNS = (() => {
  const out = [];
  for (const p of [[0, 1, 2], [1, 2, 0], [2, 0, 1], [0, 2, 1], [2, 1, 0], [1, 0, 2]]) {
    const even = out.length < 12 ? 1 : -1;
    for (let s = 0; s < 8; s++) {
      const g = p.map((a, i) => [a, s >> i & 1 ? -1 : 1]);
      if (g[0][1] * g[1][1] * g[2][1] === even) out.push(g);
    }
  }
  return out;
})();

export function bounds(cells) {
  const lo = [99, 99, 99], hi = [-1, -1, -1];
  for (const k of cells) unpack(k).forEach((v, i) => { if (v < lo[i]) lo[i] = v; if (v > hi[i]) hi[i] = v; });
  return { lo, hi, size: hi.map((v, i) => v - lo[i] + 1) };
}
export const byNumber = (a, b) => a - b;

// Packs loose [x, y, z] triples into a sorted shape that touches the three zero planes.
export function normal(points) {
  const lo = [0, 1, 2].map((i) => points.reduce((m, p) => Math.min(m, p[i]), Infinity));
  return points.map((p) => pack(p[0] - lo[0], p[1] - lo[1], p[2] - lo[2])).sort(byNumber);
}
export const turn = (cells, g) => normal(cells.map((k) => { const p = unpack(k); return g.map(([a, s]) => s * p[a]); }));
export const mirror = (cells) => normal(cells.map((k) => { const p = unpack(k); return [-p[0], p[1], p[2]]; }));

// Every different way to hold the shape.
export function turns(cells) {
  const seen = new Map();
  for (const g of TURNS) { const t = turn(cells, g), id = t.join(); if (!seen.has(id)) seen.set(id, t); }
  return [...seen.values()];
}
// The same string for the same piece however it is held.
export const shapeId = (cells) => turns(cells).map((t) => t.join()).reduce((a, b) => (a < b ? a : b));

export function components(cells) {
  const left = new Set(cells), out = [];
  for (const start of cells) {
    if (!left.delete(start)) continue;
    const part = [start];
    for (let i = 0; i < part.length; i++) for (const d of DIRS) if (left.delete(part[i] + d)) part.push(part[i] + d);
    out.push(part);
  }
  return out;
}
export const connected = (cells) => cells.length > 0 && components(cells).length === 1;

export function box(w, d, h) {
  const out = [];
  for (let z = 0; z < h; z++) for (let y = 0; y < d; y++) for (let x = 0; x < w; x++) out.push(pack(x, y, z));
  return out;
}

// Text: one word per layer, bottom layer first; one line per row. '#' is wood, '.' is air.
export function toText(cells, optional = []) {
  const { lo, size } = bounds([...cells, ...optional]), a = new Set(cells), b = new Set(optional), rows = [];
  for (let y = 0; y < size[1]; y++) {
    const words = [];
    for (let z = 0; z < size[2]; z++) {
      let w = '';
      for (let x = 0; x < size[0]; x++) { const k = pack(x + lo[0], y + lo[1], z + lo[2]); w += a.has(k) ? '#' : b.has(k) ? '?' : '.'; }
      words.push(w);
    }
    rows.push(words.join(' '));
  }
  return rows.join('\n');
}

// A small repeatable random source.
export function random(seed) {
  let s = seed >>> 0;
  const f = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.int = (n) => Math.floor(f() * n);
  f.pick = (list) => list[f.int(list.length)];
  return f;
}
