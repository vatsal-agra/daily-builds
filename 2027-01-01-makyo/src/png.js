// PNG in and out. Packing and unpacking can be handed in (zlib under Node); without it, writing stores the data unpacked.
const TABLE = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const SIGN = [137, 80, 78, 71, 13, 10, 26, 10];

function stored(d) {
  const blocks = Math.max(1, Math.ceil(d.length / 65535)), out = new Uint8Array(2 + d.length + 5 * blocks + 4); let o = 2, a = 1, b = 0; out[0] = 0x78; out[1] = 1;
  for (let k = 0; k < blocks; k++) { const part = d.subarray(k * 65535, (k + 1) * 65535), n = part.length; out.set([k === blocks - 1 ? 1 : 0, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255], o); out.set(part, o + 5); o += 5 + n; }
  for (let i = 0; i < d.length; i++) { a = (a + d[i]) % 65521; b = (b + a) % 65521; }
  out.set([b >> 8, b & 255, a >> 8, a & 255], o); return out;
}

/** values: numbers from 0 to 1, rows from the top; channels 1 or 3; bits 8 or 16. */
export function writePng(w, h, values, { channels = 1, bits = 8, pack = stored, perMetre } = {}) {
  const size = bits / 8, row = w * channels * size, d = new Uint8Array((row + 1) * h), top = bits === 16 ? 65535 : 255;
  for (let y = 0, i = 0, o = 0; y < h; y++) { d[o++] = 0; for (let x = 0; x < w * channels; x++) { const v = Math.round(Math.max(0, Math.min(1, values[i++])) * top); if (size === 2) d[o++] = v >> 8; d[o++] = v & 255; } }
  const u32 = (v) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255], parts = [Uint8Array.from(SIGN)];
  const chunk = (name, data) => { const b = new Uint8Array(8 + data.length + 4), body = b.subarray(4, 8 + data.length); b.set(u32(data.length)); b.set([...name].map((c) => c.charCodeAt(0)), 4); b.set(data, 8); b.set(u32(crc(body)), 8 + data.length); parts.push(b); };
  chunk('IHDR', [...u32(w), ...u32(h), bits, channels === 3 ? 2 : 0, 0, 0, 0]); if (perMetre) chunk('pHYs', [...u32(Math.round(perMetre[0])), ...u32(Math.round(perMetre[1])), 1]);
  chunk('IDAT', pack(d)); chunk('IEND', []);
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}

/** Reads any standard PNG. Returns { w, h, v }: brightness of the light it stands for, 0 to 1, clear parts black. */
export function readPng(b, inflate) {
  if (b.length < 33 || SIGN.some((v, i) => b[i] !== v)) throw new Error('this is not a PNG file');
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength), data = []; let o = 8, head, pal, clear;
  while (o + 12 <= b.length) {
    const n = view.getUint32(o), name = String.fromCharCode(...b.subarray(o + 4, o + 8)), body = b.subarray(o + 8, o + 8 + n); if (body.length < n) throw new Error('the PNG file is cut short');
    if (view.getUint32(o + 8 + n) !== crc(b.subarray(o + 4, o + 8 + n))) throw new Error(`the PNG file is damaged (${name})`);
    if (name === 'IHDR') head = { w: view.getUint32(o + 8), h: view.getUint32(o + 12), bits: b[o + 16], type: b[o + 17], lace: b[o + 20] };
    if (name === 'PLTE') pal = body; if (name === 'tRNS') clear = body; if (name === 'IDAT') data.push(body); if (name === 'IEND') break; o += 12 + n;
  }
  const channels = head && { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[head.type]; if (!channels || !data.length || (head.type === 3 && !pal)) throw new Error('the PNG file has no picture in it');
  const { w, h, bits, type, lace } = head; if (w * h > 6e7) throw new Error(`the picture is ${w} × ${h}: make it smaller than 60 megapixels`);
  const all = new Uint8Array(data.reduce((s, p) => s + p.length, 0)); let k = 0; for (const p of data) { all.set(p, k); k += p.length; }
  let raw; try { raw = inflate(all); } catch { throw new Error('the PNG file is damaged or cut short'); }
  const out = new Float32Array(w * h), full = 2 ** bits - 1, bpp = Math.max(1, bits * channels / 8); let at = 0;
  const pass = (x0, y0, sx, sy) => {
    const pw = Math.ceil((w - x0) / sx), ph = Math.ceil((h - y0) / sy); if (pw <= 0 || ph <= 0) return;
    const row = Math.ceil(pw * channels * bits / 8); let prev = new Uint8Array(row);
    for (let y = 0; y < ph; y++) {
      const kind = raw[at++], line = raw.slice(at, at + row); at += row; if (line.length < row || kind > 4) throw new Error('the PNG file is damaged or cut short');
      for (let i = 0; i < row; i++) { const a = i >= bpp ? line[i - bpp] : 0, u = prev[i], c = i >= bpp ? prev[i - bpp] : 0; if (kind === 1) line[i] += a; else if (kind === 2) line[i] += u; else if (kind === 3) line[i] += (a + u) >> 1; else if (kind === 4) { const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c); line[i] += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; } }
      const get = (i) => (bits === 8 ? line[i] : bits === 16 ? line[2 * i] * 256 + line[2 * i + 1] : (line[i * bits >> 3] >> (8 - bits - (i * bits & 7))) & full);
      for (let x = 0; x < pw; x++) {
        let r, g, bl, al = 1; const i = x * channels;
        if (type === 3) { const c = get(i); r = pal[3 * c] / 255; g = pal[3 * c + 1] / 255; bl = pal[3 * c + 2] / 255; if (clear && c < clear.length) al = clear[c] / 255; } else if (type === 0 || type === 4) { const c = get(i); r = g = bl = c / full; if (type === 4) al = get(i + 1) / full; else if (clear && c === clear[0] * 256 + clear[1]) al = 0; } else { const c = [get(i), get(i + 1), get(i + 2)]; [r, g, bl] = c.map((v) => v / full); if (type === 6) al = get(i + 3) / full; else if (clear && c.every((v, j) => v === clear[2 * j] * 256 + clear[2 * j + 1])) al = 0; }
        out[(y0 + y * sy) * w + x0 + x * sx] = (0.2126 * light(r) + 0.7152 * light(g) + 0.0722 * light(bl)) * al;
      }
      prev = line;
    }
  };
  if (lace) for (const p of [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]) pass(...p); else pass(0, 0, 1, 1);
  return { w, h, v: out };
}
/** Between the numbers stored in pictures and amounts of light (sRGB curve). */
export const light = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const shade = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
