import { text, textWidth } from './font.js';

// A picture is { w, h, v }: amounts of light from 0 to 1, rows from the top, as someone facing the wall should see it.

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), step = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const ball = (x, y, cx, cy, rx, ry = rx) => (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);     // below 0 inside
const poly = (x, y, p) => { let d = Infinity, s = 1; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const ex = p[j][0] - p[i][0], ey = p[j][1] - p[i][1], wx = x - p[i][0], wy = y - p[i][1], t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey)); d = Math.min(d, Math.hypot(wx - ex * t, wy - ey * t)); const a = y >= p[i][1], b = y < p[j][1], c = ex * wy > ey * wx; if ((a && b && c) || (!a && !b && !c)) s = -s; } return s * d; };
const seg = (x, y, a, b) => { const ex = b[0] - a[0], ey = b[1] - a[1], t = clamp(((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey)); return Math.hypot(x - a[0] - ex * t, y - a[1] - ey * t); };
const star = (n, r, q, cx = 0, cy = 0) => Array.from({ length: 2 * n }, (_, i) => { const a = Math.PI * (i / n + 0.5), l = i & 1 ? q : r; return [cx + l * Math.cos(a), cy + l * Math.sin(a)]; });
const STAR = star(5, 0.85, 0.36), TINY = [[-0.45, 0.5, 0.13], [-0.68, -0.15, 0.08], [0.02, 0.1, 0.1], [-0.12, -0.3, 0.07], [0.72, 0.74, 0.07]].map(([x, y, r]) => star(5, r, r * 0.42, x, y));
const E = 0.012, fill = (d) => step(E, -E, d);

/** Built-in drawings: brightness at (x, y), each from -1 to 1, y up. */
export const DRAWINGS = {
  heart: (x, y) => { const X = Math.abs(x) / 1.5, Y = (y + 0.82) / 1.5, d = Y + X > 1 ? Math.hypot(X - 0.25, Y - 0.75) - Math.SQRT2 / 4 : Math.min(Math.hypot(X, Y - 1), Math.hypot(X - Math.max(X + Y, 0) / 2, Y - Math.max(X + Y, 0) / 2)) * Math.sign(X - Y); return fill(d) * (0.62 + 0.38 * step(0.9, 0, Math.hypot(x + 0.32, y - 0.38))); },
  star: (x, y) => { const a = Math.atan2(x, y + 0.05), k = ((a / (Math.PI / 5)) % 2 + 2) % 2; return fill(poly(x, y + 0.05, STAR)) * (k < 1 ? 1 : 0.5); },
  moon: (x, y) => Math.max(fill(Math.max(ball(x, y, 0.1, 0, 0.78), -ball(x, y, -0.28, 0.16, 0.66))) * (0.75 + 0.25 * Math.sin(9 * x + 3 * Math.sin(7 * y))), ...TINY.map((p) => fill(poly(x, y, p)))),
  cat: (x, y) => {
    const m = Math.abs(x), body = Math.min(ball(x, y, 0, 0.3, 0.42, 0.36), ball(x, y, 0, -0.5, 0.46, 0.5), poly(m, y, [[0.1, 0.5], [0.41, 0.35], [0.43, 0.9]]), ball(m, y, 0.24, -0.88, 0.2, 0.1));
    let tail = Infinity; for (let i = 0, p = [0.3, -0.84]; i < 14; i++) { const t = (i + 1) / 14, q = [0.3 + 0.5 * Math.sin(t * 2.6) , -0.84 + 0.95 * t]; tail = Math.min(tail, seg(x, y, p, q) - 0.075); p = q; }
    const eye = ball(m, y, 0.17, 0.34, 0.1, 0.075), slit = ball(m, y, 0.17, 0.34, 0.025, 0.07), nose = poly(m, y, [[0, 0.16], [0.05, 0.21], [-0.05, 0.21]]), lip = Math.abs(Math.hypot(m - 0.06, y - 0.15) - 0.06) + (y > 0.15 ? 1 : 0) - 0.012;
    const fur = 0.62 + 0.18 * step(-0.1, 0.1, Math.sin(14 * y + 5 * m)) * step(0.15, 0.4, m);
    return Math.max(fill(Math.min(body, tail)) * fur * (1 - fill(Math.min(nose, lip))) * (1 - fill(eye)), fill(eye) * (1 - fill(slit)));
  },
  rings: (x, y) => { const r = Math.hypot(x, y); return step(0.95, 0.9, r) * (0.5 + 0.5 * Math.cos(r * 20)) ** 2; },
  waves: (x, y) => { let v = 0.9 * fill(ball(x, y, 0.35, 0.5, 0.26)); for (let k = 0; k < 6; k++) { const c = 0.12 - 0.2 * k + (0.05 + 0.012 * k) * Math.sin(5.2 * x + 1.9 * k), d = y - c; if (d < 0) v = (0.2 + 0.13 * (k & 1)) + 0.75 * Math.exp(d / 0.045); } return clamp(v); },
};

export function drawing(name, size = 512) {
  const f = DRAWINGS[name]; if (!f) throw new Error(`no drawing called "${name}". There is ${Object.keys(DRAWINGS).join(', ')}`);
  const v = new Float32Array(size * size); for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) v[j * size + i] = f((2 * i + 1) / size - 1, 1 - (2 * j + 1) / size);
  return { w: size, h: size, v };
}

/** Words as a picture; | starts a new line. */
export function lettering(s, size = 512) {
  const lines = String(s).split('|').map((l) => l.trim()).filter(Boolean); if (!lines.length) throw new Error('there is no text to draw');
  if (lines.some((l) => l.length > 24) || lines.length > 6) throw new Error('at most 6 lines of 24 letters: more would be too fine to show');
  const wide = Math.max(...lines.map((l) => textWidth(l, 10))), tall = lines.length * 15 - 5, m = 4, W = wide + 2 * m + 3, H = tall + 2 * m + 3, k = size / Math.max(W, H), w = Math.round(W * k), h = Math.round(H * k), v = new Float32Array(w * h), r = 0.95;
  lines.forEach((l, n) => { for (const line of text(l, W / 2, H - m - 1.5 - 5 - 15 * n, 10)) for (let i = 1; i < line.length; i++) { const a = line[i - 1], b = line[i], x0 = Math.floor((Math.min(a[0], b[0]) - 2) * k), x1 = Math.ceil((Math.max(a[0], b[0]) + 2) * k), y0 = Math.floor((H - Math.max(a[1], b[1]) - 2) * k), y1 = Math.ceil((H - Math.min(a[1], b[1]) + 2) * k); for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) { const d = seg((x + 0.5) / k, H - (y + 0.5) / k, a, b), o = y * w + x; v[o] = Math.max(v[o], step(r + 0.15, r - 0.15, d)); } } });
  return { w, h, v };
}

/**
 * Averages a picture onto the nodes of a grid, in the frame of the piece: node (0, 0) is at
 * the viewer's bottom right, because the viewer looks at the wall along +z.
 * turn: 'mirror' flips left and right (to look from behind a screen).
 */
export function onGrid(pic, nx, ny, { invert = false, flip = false } = {}) {
  const { w, h, v } = pic, sum = new Float64Array((w + 1) * (h + 1)), out = new Float64Array((nx + 1) * (ny + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y + 1) * (w + 1) + x + 1; sum[o] = v[y * w + x] + sum[o - 1] + sum[o - w - 1] - sum[o - w - 2]; }
  const read = (x, y) => { const i = Math.min(w - 1, Math.floor(x)), j = Math.min(h - 1, Math.floor(y)), s = x - i, t = y - j, o = j * (w + 1) + i; return (sum[o] * (1 - s) + sum[o + 1] * s) * (1 - t) + (sum[o + w + 1] * (1 - s) + sum[o + w + 2] * s) * t; };
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const a = flip ? i : nx - i, b = ny - j, x0 = clamp((a - 0.5) / nx) * w, x1 = clamp((a + 0.5) / nx) * w, y0 = clamp((b - 0.5) / ny) * h, y1 = clamp((b + 0.5) / ny) * h;
    const m = Math.max(0, (read(x1, y1) - read(x0, y1) - read(x1, y0) + read(x0, y0)) / ((x1 - x0) * (y1 - y0))); out[j * (nx + 1) + i] = invert ? Math.max(0, 1 - m) : m;
  }
  return out;
}
/** Nodes back to a picture as the viewer sees it. */
export function asSeen(nx, ny, v) { const w = nx + 1, h = ny + 1, out = new Float32Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out[(ny - j) * w + nx - i] = v[j * w + i]; return { w, h, v: out }; }
