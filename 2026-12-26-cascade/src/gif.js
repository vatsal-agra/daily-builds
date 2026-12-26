// GIF89a writer and reader, and a detector that turns moving pictures into dots.
import { PatternError } from './notation.js';

export function writeGIF({ width, height, palette, frames, delay }) {
  let bits = 1; while (1 << bits < palette.length) bits++;
  const out = []; const u16 = (v) => out.push(v & 255, (v >> 8) & 255); const str = (s) => { for (const ch of s) out.push(ch.charCodeAt(0)); };
  str('GIF89a'); u16(width); u16(height); out.push(0xf0 | (bits - 1), 0, 0);
  for (let i = 0; i < 1 << bits; i++) out.push(...(palette[i] || [0, 0, 0]));
  out.push(0x21, 0xff, 11); str('NETSCAPE2.0'); out.push(3, 1); u16(0); out.push(0);
  let prev = null;
  for (const px of frames) {
    // Only the rectangle that changed is stored.
    let x0 = 0; let y0 = 0; let x1 = width - 1; let y1 = height - 1;
    if (prev) {
      x0 = width; y0 = height; x1 = -1; y1 = -1;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (px[y * width + x] !== prev[y * width + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) { x0 = y0 = x1 = y1 = 0; }
    }
    const w = x1 - x0 + 1; const h = y1 - y0 + 1; const part = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) part.set(px.subarray((y0 + y) * width + x0, (y0 + y) * width + x0 + w), y * w);
    out.push(0x21, 0xf9, 4, 0x04); u16(Math.round(delay)); out.push(0, 0);
    out.push(0x2c); u16(x0); u16(y0); u16(w); u16(h); out.push(0);
    const min = Math.max(2, bits); out.push(min);
    const data = lzw(part, min);
    for (let i = 0; i < data.length; i += 255) { const n = Math.min(255, data.length - i); out.push(n); for (let k = 0; k < n; k++) out.push(data[i + k]); }
    out.push(0); prev = px;
  }
  out.push(0x3b);
  return Uint8Array.from(out);
}

function lzw(px, min) {
  const out = []; let acc = 0; let nb = 0; let size = min + 1; const clear = 1 << min; let next = clear + 2; let dict = new Map();
  const emit = (c) => { acc |= c << nb; nb += size; while (nb >= 8) { out.push(acc & 255); acc >>>= 8; nb -= 8; } };
  emit(clear); let cur = px[0];
  for (let i = 1; i < px.length; i++) {
    const k = (cur << 8) | px[i]; const hit = dict.get(k);
    if (hit !== undefined) { cur = hit; continue; }
    emit(cur);
    if (next < 4096) { dict.set(k, next); if (next === 1 << size && size < 12) size++; next++; } else { emit(clear); dict = new Map(); next = clear + 2; size = min + 1; }
    cur = px[i];
  }
  emit(cur); emit(clear + 1); if (nb > 0) out.push(acc & 255);
  return out;
}

/** Bytes -> { width, height, frames: [{ t, rgb }], duration }. */
export function readGIF(bytes) {
  const bad = (m) => { throw new PatternError(`This GIF cannot be read: ${m}.`); };
  const b = bytes; let i = 0; const u8 = () => { if (i >= b.length) bad('the file is cut short'); return b[i++]; }; const u16 = () => u8() | (u8() << 8);
  const sig = String.fromCharCode(...b.slice(0, 6)); if (!/^GIF8[79]a$/.test(sig)) throw new PatternError('That is not a GIF file.');
  i = 6; const width = u16(); const height = u16(); const flags = u8(); const bgIndex = u8(); u8();
  if (!width || !height || width * height > 4e6) bad('the picture size is not usable');
  const table = (n) => Array.from({ length: n }, () => [u8(), u8(), u8()]);
  const global = flags & 0x80 ? table(2 << (flags & 7)) : null;
  const canvas = new Uint8ClampedArray(width * height * 3);
  const bg = (global && global[bgIndex]) || [0, 0, 0];
  for (let p = 0; p < width * height; p++) canvas.set(bg, p * 3);
  const frames = []; let t = 0; let gce = { delay: 10, clear: -1, dispose: 0 };
  const sub = () => { const parts = []; for (;;) { const n = u8(); if (!n) break; if (i + n > b.length) bad('the file is cut short'); parts.push(b.subarray(i, i + n)); i += n; } return parts; };
  for (;;) {
    const c = i < b.length ? b[i++] : 0x3b;
    if (c === 0x3b) break;
    if (c === 0x21) {
      const label = u8();
      if (label === 0xf9) { u8(); const f = u8(); const d = u16(); const tr = u8(); u8(); gce = { delay: d < 2 ? 10 : d, clear: f & 1 ? tr : -1, dispose: (f >> 2) & 7 }; } else sub();
      continue;
    }
    if (c !== 0x2c) bad('unknown block');
    const x0 = u16(); const y0 = u16(); const w = u16(); const h = u16(); const f = u8();
    const pal = f & 0x80 ? table(2 << (f & 7)) : global; if (!pal) bad('no colours');
    const min = u8(); if (min < 1 || min > 11) bad('bad code size');
    const parts = sub(); const data = new Uint8Array(parts.reduce((s, q) => s + q.length, 0)); let o = 0; for (const q of parts) { data.set(q, o); o += q.length; }
    const px = unlzw(data, min, w * h);
    if ((frames.length + 1) * width * height > 4e8) bad('it is too long');
    const before = gce.dispose === 3 ? canvas.slice() : null;
    const rowsOrder = f & 0x40 ? [...step(h, 0, 8), ...step(h, 4, 8), ...step(h, 2, 4), ...step(h, 1, 2)] : null;
    for (let y = 0; y < h; y++) { const Y = y0 + (rowsOrder ? rowsOrder[y] : y); if (Y >= height) continue; for (let x = 0; x < w && x0 + x < width; x++) { const v = px[y * w + x]; if (v === gce.clear || !pal[v]) continue; const p = (Y * width + x0 + x) * 3; const q = pal[v]; canvas[p] = q[0]; canvas[p + 1] = q[1]; canvas[p + 2] = q[2]; } }
    frames.push({ t: t / 100, rgb: canvas.slice() }); t += gce.delay;
    if (before) canvas.set(before);
    else if (gce.dispose === 2) for (let y = y0; y < Math.min(height, y0 + h); y++) for (let x = x0; x < Math.min(width, x0 + w); x++) canvas.set(bg, (y * width + x) * 3);
    gce = { delay: 10, clear: -1, dispose: 0 };
  }
  if (!frames.length) bad('there are no pictures in it');
  return { width, height, frames, duration: t / 100 };
}
const step = (h, a, d) => { const r = []; for (let y = a; y < h; y += d) r.push(y); return r; };

function unlzw(data, min, count) {
  const out = new Uint8Array(count); let o = 0; const clear = 1 << min; let size = min + 1; let next = clear + 2;
  const prefix = new Uint16Array(4096); const suffix = new Uint8Array(4096); const stack = new Uint8Array(4097);
  for (let k = 0; k < clear; k++) suffix[k] = k;
  let acc = 0; let nb = 0; let i = 0; let prev = -1; let first = 0;
  while (o < count) {
    while (nb < size) { if (i >= data.length) return out; acc |= data[i++] << nb; nb += 8; }
    const code = acc & ((1 << size) - 1); acc >>>= size; nb -= size;
    if (code === clear) { size = min + 1; next = clear + 2; prev = -1; continue; }
    if (code === clear + 1) break;
    if (code > next || (prev < 0 && code >= clear)) throw new PatternError('This GIF cannot be read: damaged picture data.');
    let c = code; let n = 0;
    if (code === next) { stack[n++] = first; c = prev; }
    while (c >= clear + 2) { stack[n++] = suffix[c]; c = prefix[c]; }
    first = suffix[c]; stack[n++] = first;
    while (n > 0 && o < count) out[o++] = stack[--n];
    if (prev >= 0 && next < 4096) { prefix[next] = prev; suffix[next] = first; next++; if (next === 1 << size && size < 12) size++; }
    prev = code;
  }
  return out;
}

/**
 * Find balls in each frame: compact blobs of strong colour that are not part of the still
 * background. Hands and clothes must be duller than the balls.
 */
export function detectBalls({ width, height, frames }, { saturation = 0.42 } = {}) {
  const N = width * height; const rows = []; const all = [];
  // Background: the most common colour of each pixel over a sample of frames.
  const pick = frames.filter((_, k) => k % Math.max(1, Math.floor(frames.length / 25)) === 0); const back = new Uint8Array(N * 3);
  for (let p = 0; p < N * 3; p += 3) {
    let best = 0; const seen = new Map();
    for (const f of pick) { const k = (f.rgb[p] << 16) | (f.rgb[p + 1] << 8) | f.rgb[p + 2]; const n = (seen.get(k) || 0) + 1; seen.set(k, n); if (n > best) { best = n; back[p] = f.rgb[p]; back[p + 1] = f.rgb[p + 1]; back[p + 2] = f.rgb[p + 2]; } }
  }
  const vivid = (r, g, b) => { const hi = Math.max(r, g, b); return hi > 70 ? (hi - Math.min(r, g, b)) / hi : 0; };
  const hueKey = (r, g, b) => { const hi = Math.max(r, g, b); const lo = Math.min(r, g, b); const d = hi - lo || 1; return hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4; };
  frames.forEach((f, k) => {
    const mask = new Float32Array(N).fill(-1); const s = f.rgb;
    for (let q = 0; q < N; q++) {
      const p = q * 3; const v = vivid(s[p], s[p + 1], s[p + 2]);
      // A ball held still for the whole film is background as well, so judge by colour there.
      if (v > saturation && (Math.abs(s[p] - back[p]) + Math.abs(s[p + 1] - back[p + 1]) + Math.abs(s[p + 2] - back[p + 2]) > 40 || Math.max(s[p], s[p + 1], s[p + 2]) > 170)) mask[q] = hueKey(s[p], s[p + 1], s[p + 2]);
    }
    const blobs = []; const stack = [];
    for (let q = 0; q < N; q++) {
      if (mask[q] < 0) continue;
      let hue = mask[q]; mask[q] = -1; stack.push(q); let area = 0; let sx = 0; let sy = 0; let x0 = width; let x1 = 0; let y0 = height; let y1 = 0;
      while (stack.length) {
        const c = stack.pop(); const x = c % width; const y = (c - x) / width; area++; sx += x; sy += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue; const e = ny * width + nx; if (mask[e] < 0) continue;
          const d = Math.abs(mask[e] - hue); if (Math.min(d, 6 - d) < 0.3) { mask[e] = -1; stack.push(e); }
        }
      }
      if (area >= 6) blobs.push({ k, area, x: sx / area + 0.5, y: sy / area + 0.5, w: x1 - x0 + 1, h: y1 - y0 + 1 });
    }
    all.push(blobs);
  });
  const sizes = all.flat().map((q) => q.area).sort((a, b) => a - b);
  if (!sizes.length) throw new PatternError('No brightly coloured balls were found in the picture.');
  const usual = sizes[Math.floor(sizes.length * 0.6)];
  all.forEach((blobs, k) => { for (const q of blobs) if (q.area > usual * 0.6 && q.area < usual * 1.5 && Math.max(q.w, q.h) < 1.6 * Math.min(q.w, q.h)) rows.push({ t: frames[k].t, x: q.x, y: q.y }); });
  return rows;
}

/** Repeat a looping film so that short loops can still be read. */
export function unroll(rows, duration, times) {
  const out = []; for (let k = 0; k < times; k++) for (const r of rows) out.push({ ...r, t: r.t + k * duration }); return out;
}
