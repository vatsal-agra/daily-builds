import { deflateSync, inflateSync } from 'node:zlib';
import { HeddleError } from './draft.js';

const table = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function encodePng({ w, h, data }) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(data.buffer, data.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  const chunk = (type, body) => {
    const t = Buffer.concat([Buffer.from(type, 'latin1'), body]), out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0); t.copy(out, 4); out.writeUInt32BE(crc(t), body.length + 8);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export const isPng = b => b.length > 8 && b.readUInt32BE(0) === 0x89504e47;

/** Decode any non-interlaced PNG to RGBA. */
export function decodePng(b) {
  if (!isPng(b)) throw new HeddleError('This is not a PNG file.');
  let at = 8, head = null, plte = null, trns = null;
  const idat = [];
  while (at + 12 <= b.length) {
    const len = b.readUInt32BE(at), type = b.toString('latin1', at + 4, at + 8), body = b.subarray(at + 8, at + 8 + len);
    if (body.length < len) throw new HeddleError('The PNG file is cut short.');
    if (type === 'IHDR') head = { w: body.readUInt32BE(0), h: body.readUInt32BE(4), depth: body[8], kind: body[9], lace: body[12] };
    else if (type === 'PLTE') plte = body; else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') idat.push(body); else if (type === 'IEND') break;
    at += len + 12;
  }
  if (!head || !idat.length) throw new HeddleError('The PNG file is damaged.');
  const { w, h, depth, kind } = head;
  if (head.lace) throw new HeddleError('Interlaced PNG files are not supported; save it again without interlacing.');
  if (w * h > 50e6) throw new HeddleError('That image is larger than 50 megapixels.');
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[kind];
  if (!ch) throw new HeddleError('The PNG file is damaged.');
  let raw;
  try { raw = inflateSync(Buffer.concat(idat)); } catch { throw new HeddleError('The PNG file is damaged.'); }
  const bpp = Math.max(1, (ch * depth) >> 3), stride = Math.ceil((w * ch * depth) / 8);
  if (raw.length < (stride + 1) * h) throw new HeddleError('The PNG file is cut short.');
  const px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, u = y ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      let p = 0;
      if (f === 1) p = a; else if (f === 2) p = u; else if (f === 3) p = (a + u) >> 1;
      else if (f === 4) { const q = a + u - c, da = Math.abs(q - a), du = Math.abs(q - u), dc = Math.abs(q - c); p = da <= du && da <= dc ? a : du <= dc ? u : c; }
      px[y * stride + x] = raw[y * (stride + 1) + 1 + x] + p;
    }
  }
  const data = new Uint8ClampedArray(w * h * 4), max = 2 ** depth - 1;
  const sample = (y, i) => depth === 8 ? px[y * stride + i] : depth === 16 ? px[y * stride + i * 2] : (px[y * stride + ((i * depth) >> 3)] >> (8 - depth - ((i * depth) & 7))) & max;
  const scale = depth < 8 ? 255 / max : 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = k => sample(y, x * ch + k), o = (y * w + x) * 4;
    let r, g, bl, al = 255;
    if (kind === 3) { const i = s(0); if (!plte || i * 3 + 2 >= plte.length) throw new HeddleError('The PNG file is damaged.'); [r, g, bl] = plte.subarray(i * 3, i * 3 + 3); if (trns && i < trns.length) al = trns[i]; }
    else if (kind === 0 || kind === 4) { r = g = bl = s(0) * scale; if (kind === 4) al = s(1); }
    else { r = s(0); g = s(1); bl = s(2); if (kind === 6) al = s(3); }
    data.set([r, g, bl, al], o);
  }
  return { w, h, data };
}
