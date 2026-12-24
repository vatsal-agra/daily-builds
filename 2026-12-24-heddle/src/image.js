import { HeddleError } from './draft.js';
import { MAX_PICTURE, mulberry } from './colour.js';

/** Shrink an RGBA image to `ends` wide and reduce it to a few yarn colours. Returns {P, palette}. */
export function imageToPicture({ w, h, data }, { ends = 48, colours = 2, seed = 1 } = {}) {
  if (!Number.isInteger(ends) || ends < 2 || ends > MAX_PICTURE) throw new HeddleError(`The width should be from 2 to ${MAX_PICTURE} ends.`);
  if (!Number.isInteger(colours) || colours < 2 || colours > 8) throw new HeddleError('Use from 2 to 8 colours.');
  const n = Math.min(ends, w), m = Math.max(2, Math.min(MAX_PICTURE, Math.round(h * n / w)));
  const pts = [];
  for (let p = 0; p < m; p++) for (let e = 0; e < n; e++) {
    // average the block, laid over white where transparent
    const x0 = Math.floor(e * w / n), x1 = Math.max(x0 + 1, Math.floor((e + 1) * w / n));
    const y0 = Math.min(h - 1, Math.floor(p * h / m)), y1 = Math.max(y0 + 1, Math.floor((p + 1) * h / m));
    const s = [0, 0, 0]; let k = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4, a = data[i + 3] / 255;
      for (let c = 0; c < 3; c++) s[c] += data[i + c] * a + 255 * (1 - a);
      k++;
    }
    pts.push(s.map(v => v / k));
  }
  // k-means, seeded far apart
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const rand = mulberry(seed);
  const mid = [pts[Math.floor(rand() * pts.length)]];
  while (mid.length < colours) {
    let far = null, fd = 0;
    for (const p of pts) { const d = Math.min(...mid.map(c => d2(p, c))); if (d > fd) { fd = d; far = p; } }
    if (!far) break; // fewer different colours than asked for
    mid.push(far);
  }
  let of = [];
  for (let it = 0; it < 30; it++) {
    of = pts.map(p => { let b = 0; for (let i = 1; i < mid.length; i++) if (d2(p, mid[i]) < d2(p, mid[b])) b = i; return b; });
    let moved = false;
    mid.forEach((c, i) => {
      const mine = pts.filter((_, k) => of[k] === i);
      if (!mine.length) return;
      const nc = [0, 1, 2].map(k => mine.reduce((s, p) => s + p[k], 0) / mine.length);
      if (d2(nc, c) > 0.01) moved = true;
      mid[i] = nc;
    });
    if (!moved) break;
  }
  const palette = mid.map(c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join(''));
  return { P: Array.from({ length: m }, (_, p) => of.slice(p * n, (p + 1) * n)), palette };
}
