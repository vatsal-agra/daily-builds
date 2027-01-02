// Files for the workshop: solid models, full-size templates, tables, a plan of the frame.
import { posts, profile, thicknessAt } from './design.js';

const mm = (v, d = 1) => (v * 1000).toFixed(d);

/** Triangles of a bar, cord holes included, as a flat Float64Array in metres. x along, y across, z up. */
export function barMesh(bar, step = 0.001) {
  const { L, b, H, holes } = bar, tri = [], RING = 32, y = [-b / 2, b / 2];
  const low = (x) => H - thicknessAt(bar.shape, L, x);
  // columns; a hole owns the stretch between two of them
  const box = holes.map((o) => { const r = o.d / 2 + Math.abs(o.slope) * b / 2 + 0.001; return [o.x - r, o.x + r]; });
  if (box.length === 2 && box[0][1] >= box[1][0] || box.some(([p, q]) => p <= 0 || q >= L)) throw new Error('the cord holes do not fit in this bar');
  if (holes.some((o) => low(o.x - o.d) > H / 2 - o.d / 2 - 0.001 || low(o.x + o.d) > H / 2 - o.d / 2 - 0.001)) throw new Error(`the cord holes of ${bar.name} break into the hollow: use thinner cord or thicker wood`);
  const marks = [0, L, ...box.flat()].sort((p, q) => p - q), xs = [];
  for (let i = 0; i + 1 < marks.length; i++) { const n = Math.max(1, Math.ceil((marks[i + 1] - marks[i]) / step)); for (let k = 0; k < n; k++) xs.push(marks[i] + (marks[i + 1] - marks[i]) * k / n); } xs.push(L);
  const put = (...p) => { for (const q of p) tri.push(q[0], q[1], q[2]); }, quad = (a, c, d, e) => { put(a, c, d); put(a, d, e); };
  const P = (x, s, z) => [x, y[s], z];
  for (let i = 0; i + 1 < xs.length; i++) {
    const p = xs[i], q = xs[i + 1], zp = low(p), zq = low(q);
    quad(P(p, 0, H), P(q, 0, H), P(q, 1, H), P(p, 1, H)); quad(P(p, 0, zp), P(p, 1, zp), P(q, 1, zq), P(q, 0, zq));
    if (box.some(([u, v]) => p >= u - 1e-12 && q <= v + 1e-12)) continue;
    quad(P(p, 0, zp), P(q, 0, zq), P(q, 0, H), P(p, 0, H)); quad(P(p, 1, zp), P(p, 1, H), P(q, 1, H), P(q, 1, zq));
  }
  quad(P(0, 0, low(0)), P(0, 0, H), P(0, 1, H), P(0, 1, low(0))); quad(P(L, 0, low(L)), P(L, 1, low(L)), P(L, 1, H), P(L, 0, H));
  holes.forEach((o, h) => {
    const inX = xs.filter((x) => x >= box[h][0] - 1e-12 && x <= box[h][1] + 1e-12), ring = [0, 1].map((s) => Array.from({ length: RING }, (_, k) => { const a = 2 * Math.PI * k / RING; return P(o.x + o.slope * y[s] + o.d / 2 * Math.cos(a), s, H / 2 + o.d / 2 * Math.sin(a)); }));
    for (const s of [0, 1]) {
      const cx = o.x + o.slope * y[s], outer = [...inX.map((x) => P(x, s, low(x))), ...inX.slice().reverse().map((x) => P(x, s, H))], ang = (q) => Math.atan2(q[2] - H / 2, q[0] - cx);
      let k0 = 0; outer.forEach((q, i) => { if (ang(q) < ang(outer[k0])) k0 = i; }); const O = outer.slice(k0).concat(outer.slice(0, k0)), I = ring[s];
      const aO = O.map(ang), sI = I.findIndex((q) => Math.abs(ang(q)) > 3.14159) , R = I.slice(sI).concat(I.slice(0, sI)), aI = R.map((_, k) => -Math.PI + 2 * Math.PI * k / RING);
      const f = (a, c, d) => (s ? put(a, d, c) : put(a, c, d)); let i = 0, j = 0;
      while (i < O.length || j < RING) {
        const nextO = i < O.length ? (i + 1 < O.length ? aO[i + 1] : aO[0] + 2 * Math.PI) : Infinity, nextI = j < RING ? (j + 1 < RING ? aI[j + 1] : aI[0] + 2 * Math.PI) : Infinity;
        if (nextO <= nextI) { f(O[i % O.length], O[(i + 1) % O.length], R[j % RING]); i++; } else { f(O[i % O.length], R[(j + 1) % RING], R[j % RING]); j++; }
      }
    }
    for (let k = 0; k < RING; k++) { const q = (k + 1) % RING; quad(ring[0][k], ring[0][q], ring[1][q], ring[1][k]); }
  });
  return Float64Array.from(tri);
}
/** Binary STL in millimetres. */
export function stl(tri, title) {
  const n = tri.length / 9, u = new Uint8Array(84 + 50 * n), v = new DataView(u.buffer); for (let i = 0; i < Math.min(79, title.length); i++) u[i] = title.charCodeAt(i) & 127;
  v.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const p = tri.subarray(9 * t, 9 * t + 9), a = [p[3] - p[0], p[4] - p[1], p[5] - p[2]], b = [p[6] - p[0], p[7] - p[1], p[8] - p[2]], m = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...m) || 1, q = 84 + 50 * t;
    for (let k = 0; k < 3; k++) v.setFloat32(q + 4 * k, m[k] / l, true); for (let k = 0; k < 9; k++) v.setFloat32(q + 12 + 4 * k, p[k] * 1000, true);
  }
  return u;
}

// ---- PDF

const MM = 72 / 25.4;
/** A small PDF writer: pages of lines, dots and standard fonts, in millimetres from the top left. */
export function pdf(pages, w = 297, h = 210) {
  const objs = [], X = (x) => (x * MM).toFixed(3), Y = (y) => ((h - y) * MM).toFixed(3), esc = (t) => String(t).replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, '\\$&');
  objs.push('<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${6 + 2 * i} 0 R`).join(' ')}] >>`);
  for (const f of ['Helvetica', 'Helvetica-Bold', 'Courier']) objs.push(`<< /Type /Font /Subtype /Type1 /BaseFont /${f} >>`);
  for (const [i, p] of pages.entries()) {
    const s = ['0 G 0 g 1 j'];
    for (const o of p) {
      if (o.text !== undefined) s.push(`BT /F${o.font ?? 0} ${o.size ?? 9} Tf ${o.grey ?? 0} g ${X(o.x)} ${Y(o.y)} Td (${esc(o.text)}) Tj ET`);
      else if (o.path) s.push(`${((o.width ?? 0.2) * MM).toFixed(3)} w [${(o.dash || []).map((d) => (d * MM).toFixed(2)).join(' ')}] 0 d ${o.grey ?? 0} G`, o.path.map(([x, y], k) => `${X(x)} ${Y(y)} ${k ? 'l' : 'm'}`).join(' ') + (o.close ? ' s' : ' S'));
    }
    const body = s.join('\n'); objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${(w * MM).toFixed(2)} ${(h * MM).toFixed(2)}] /Resources << /Font << /F0 3 0 R /F1 4 0 R /F2 5 0 R >> >> /Contents ${7 + 2 * i} 0 R >>`, `<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  }
  let out = '%PDF-1.4\n'; const at = []; objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}
const ring = (x, y, r) => Array.from({ length: 24 }, (_, k) => [x + r * Math.cos(k * Math.PI / 12), y + r * Math.sin(k * Math.PI / 12)]);

/** Half-bar templates at full size, cut list and frame plan. `spare` is the wood left on for tuning. */
export function templates(inst, mat, spare = 0.0008) {
  const pages = [], M = 12, W = 297 - 2 * M, bars = inst.bars, s = inst.settings;

  const head = (t, sub) => [{ text: t, x: M, y: 16, size: 15, font: 1 }, { text: sub, x: M, y: 22, size: 8.5, grey: 0.35 }];
  const cols = ['bar', 'pitch Hz', 'length', 'width', 'blank', 'thinnest', 'hole from end', 'hole slant F/B', 'tube length', 'tube bore', 'tuned to (Hz)'], wid = [4, 9, 8, 7, 7, 9, 14, 15, 12, 10, 22];
  const row = (c) => c.map((t, i) => String(t).padStart(wid[i])).join(' ');
  for (let i = 0; i < bars.length; i += 30) {
    const p = head(`${mat.name}, ${bars[0].name} to ${bars[bars.length - 1].name}`, `Cut list. Millimetres. A4 = ${s.a4} Hz. Hole slant: mm the hole shifts along the bar per 10 mm of width, front and back hole.`); let y = 32;
    p.push({ text: row(cols), x: M, y, font: 2, size: 8 }); y += 1.8; p.push({ path: [[M, y], [M + W - 48, y]], width: 0.15 }); y += 4;
    for (const b of bars.slice(i, i + 30)) { p.push({ text: row([b.name, b.f.toFixed(1), mm(b.L), mm(b.b), mm(b.H), mm(b.thin), b.holes.length ? mm(b.holes[0].x) : '-', b.holes.length ? b.holes.map((o) => (o.slope * 10).toFixed(1)).join('/') : '-', mm(b.tube.L), mm(b.tube.d), b.targets.map((t) => t.toFixed(0)).join(' ')]), x: M, y, font: 2, size: 8 }); y += 5; }
    p.push({ text: 'Tubes: closed at the bottom with a plug you can slide. The length is a start; slide the plug until the note is loudest.', x: M, y: 200, size: 8, grey: 0.35 }); pages.push(p);
  }
  // strips: one half of each bar, longer halves in pieces that overlap by 10 mm
  const ROOM = 262, strips = [];
  for (const b of bars) { const half = b.L / 2 * 1000, n = Math.ceil(Math.max(1, (half - 10) / (ROOM - 10))); for (let k = 0; k < n; k++) strips.push({ b, half, k, n, from: k * (ROOM - 10), to: Math.min(half, k * (ROOM - 10) + ROOM) }); }
  const tall = Math.max(...bars.map((b) => b.H)) * 1000 + 19, per = Math.max(1, Math.floor(160 / tall));
  for (let i = 0; i < strips.length; i += per) {
    const p = head('Side templates, full size', 'Print at 100%. Cut out, stick on the edge of the bar with the centre line on its middle; turn over for the other half. Solid: finished. Dashed: saw here, then tap and sand.');
    p.push({ path: [[M, 203], [M + 100, 203]], width: 0.25 }, { path: [[M, 201], [M, 205]], width: 0.25 }, { path: [[M + 100, 201], [M + 100, 205]], width: 0.25 }, { text: 'this line must measure exactly 100 mm', x: M + 103, y: 204, size: 8 });
    strips.slice(i, i + per).forEach((t, r) => {
      const { b } = t, y0 = 31 + r * tall, H = b.H * 1000, T = (d) => thicknessAt(b.shape, b.L, b.L / 2 + d / 1000) * 1000, X = (d) => M + d - t.from, pts = (add) => { const q = []; for (let d = t.from; d < t.to; d += 1) q.push([X(d), y0 + Math.min(H, T(d) + add)]); q.push([X(t.to), y0 + Math.min(H, T(t.to) + add)]); return q; };
      p.push({ path: [[X(t.from), y0], [X(t.to), y0]], width: 0.25 }, { path: pts(0), width: 0.25, mark: `${b.name}/${t.k}` }, { path: pts(spare * 1000), width: 0.15, dash: [2, 1.2] });
      if (t.k === 0) p.push({ path: [[X(0), y0 - 3], [X(0), y0 + H + 4]], width: 0.15, dash: [4, 1, 1, 1] }, { text: 'centre', x: X(0) + 1, y: y0 + H + 4, size: 6 }); else p.push({ path: [[X(t.from + 10), y0], [X(t.from + 10), y0 + H]], width: 0.1, dash: [0.6, 0.8], grey: 0.5 });
      if (t.k === t.n - 1) p.push({ path: [[X(t.half), y0], [X(t.half), y0 + H]], width: 0.25 }); else p.push({ path: [[X(t.to - 10), y0], [X(t.to - 10), y0 + H]], width: 0.1, dash: [0.6, 0.8], grey: 0.5 }, { text: 'join', x: X(t.to) + 1, y: y0 + H / 2, size: 6 });
      for (const o of b.holes) { const d = (o.x - b.L / 2) * 1000; if (d > 0 && d > t.from && d < t.to) p.push({ path: ring(X(d), y0 + H / 2, o.d * 500), close: true, width: 0.15 }, { path: [[X(d) - 5, y0 + H / 2], [X(d) + 5, y0 + H / 2]], width: 0.1 }, { path: [[X(d), y0 + 1], [X(d), y0 + H - 1]], width: 0.1 }); }
      for (let d = Math.ceil(t.from / 20) * 20; d < t.to - 4; d += 20) p.push({ path: [[X(d), y0 + T(d)], [X(d), y0 + T(d) + 1.5]], width: 0.1 }, { text: T(d).toFixed(1), x: X(d) + (d === 0 ? 1.2 : 0.5), y: y0 + Math.min(H, T(d)) + (d === 0 ? 3.4 : 7.4), size: 5.5, grey: 0.3 });
      p.push({ text: `${b.name}${t.n > 1 ? `  part ${t.k + 1} of ${t.n}` : ''}`, x: M + 1.5, y: y0 - 1.2, size: 9, font: 1 }, { text: `whole bar ${mm(b.L)} x ${mm(b.b)} x ${mm(b.H)}`, x: M + 34, y: y0 - 1.2, size: 7, grey: 0.35 });
    }); pages.push(p);
  }
  const P = posts(bars, s), all = [...bars.flatMap((b) => [[b.cx - b.b / 2, b.y0], [b.cx + b.b / 2, b.y0 + b.L]]), ...P.map((q) => [q.x, q.y])], x0 = Math.min(...all.map((q) => q[0])), x1 = Math.max(...all.map((q) => q[0])), ya = Math.min(...all.map((q) => q[1])), yb = Math.max(...all.map((q) => q[1]));
  const k = Math.min(W / (x1 - x0), 160 / (yb - ya)), FX = (x) => M + (x - x0) * k, FY = (y) => 32 + (yb - y) * k, f = head('Frame plan, seen from above', `Scale 1 : ${(1000 / k).toFixed(1)}. Low notes left, player at the bottom. Dots are cord posts; exact places in posts.csv, full size in plan.svg.`);
  for (const b of bars) { f.push({ path: [[FX(b.cx - b.b / 2), FY(b.y0)], [FX(b.cx + b.b / 2), FY(b.y0)], [FX(b.cx + b.b / 2), FY(b.y0 + b.L)], [FX(b.cx - b.b / 2), FY(b.y0 + b.L)]], close: true, width: 0.15 }, { text: b.name, x: FX(b.cx) - 1.6, y: FY(b.y0 + b.L / 2), size: Math.min(7, b.b * k * 1.1) }); for (const o of b.holes) f.push({ path: [-1, 1].map((e) => [FX(b.cx + e * b.b / 2), FY(b.y0 + o.x + e * o.slope * b.b / 2)]), width: 0.1, dash: [0.8, 0.6] }); }
  for (const q of P) f.push({ path: ring(FX(q.x), FY(q.y), 0.5), close: true, width: 0.3 }); pages.push(f);
  return pdf(pages);
}

const csv = (rows) => rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')).join('\r\n') + '\r\n';
/** Thickness every 10 mm from the centre, one column per bar. */
export function depthTable(inst) { const far = Math.max(...inst.bars.map((b) => b.L / 2)) * 1000, rows = [['mm from centre', ...inst.bars.map((b) => b.name)]]; for (let d = 0; d <= far; d += 10) rows.push([d, ...inst.bars.map((b) => (d <= b.L * 500 ? mm(thicknessAt(b.shape, b.L, b.L / 2 + d / 1000), 2) : ''))]); return csv(rows); }
export function barTable(inst) { return csv([['bar', 'pitch_hz', 'length_mm', 'width_mm', 'blank_mm', 'thinnest_mm', 'hole1_mm', 'hole2_mm', 'hole_bore_mm', 'slant1', 'slant2', 'tube_mm', 'tube_bore_mm', 'partial1_hz', 'partial2_hz', 'partial3_hz'], ...inst.bars.map((b) => [b.name, b.f.toFixed(2), mm(b.L, 2), mm(b.b, 2), mm(b.H, 2), mm(Math.min(...profile(b.shape, b.L)), 2), ...[0, 1].map((k) => (b.holes[k] ? mm(b.holes[k].x, 2) : '')), b.holes[0] ? mm(b.holes[0].d, 1) : '', ...[0, 1].map((k) => (b.holes[k] ? b.holes[k].slope.toFixed(3) : '')), mm(b.tube.L), mm(b.tube.d), ...[0, 1, 2].map((k) => (b.targets[k] ? b.targets[k].toFixed(1) : ''))])]); }
export const postTable = (inst) => csv([['row', 'cord', 'x_mm', 'y_mm'], ...posts(inst.bars, inst.settings).map((p) => [p.row ? 'sharps' : 'naturals', p.cord ? 'far' : 'near', mm(p.x, 2), mm(p.y, 2)])]);
/** Full-size drawing of bars, cords and posts. */
export function plan(inst) {
  const P = posts(inst.bars, inst.settings), xs = [...inst.bars.flatMap((b) => [b.cx - b.b / 2, b.cx + b.b / 2]), ...P.map((p) => p.x)], ys = [...inst.bars.flatMap((b) => [b.y0, b.y0 + b.L]), ...P.map((p) => p.y)], x0 = Math.min(...xs) * 1000 - 10, y1 = Math.max(...ys) * 1000 + 10, w = Math.max(...xs) * 1000 + 10 - x0, h = y1 - Math.min(...ys) * 1000 + 10, X = (x) => (x * 1000 - x0).toFixed(2), Y = (y) => (y1 - y * 1000).toFixed(2);
  const cords = [0, 1].flatMap((r) => [0, 1].map((c) => P.filter((p) => p.row === r && p.cord === c))).filter((c) => c.length);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w.toFixed(2)}mm" height="${h.toFixed(2)}mm" viewBox="0 0 ${w.toFixed(2)} ${h.toFixed(2)}" fill="none" stroke="#000" stroke-width="0.3" font-family="sans-serif" font-size="8">\n${inst.bars.map((b) => `<rect x="${X(b.cx - b.b / 2)}" y="${Y(b.y0 + b.L)}" width="${mm(b.b, 2)}" height="${mm(b.L, 2)}"/><text x="${X(b.cx)}" y="${Y(b.y0 + b.L / 2)}" text-anchor="middle" fill="#000" stroke="none">${b.name}</text>`).join('\n')}\n${cords.map((c) => `<polyline stroke="#b33" points="${c.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}"/>`).join('\n')}\n${P.map((p) => `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="2"/>`).join('\n')}\n</svg>\n`;
}
/** Every file of a design: [name, bytes or text]. */
export function allFiles(inst, mat) {
  return [['instrument.json', JSON.stringify(inst, (k, v) => (typeof v === 'number' ? Number(v.toPrecision(10)) : v), 1)], ['templates.pdf', templates(inst, mat)], ['bars.csv', barTable(inst)], ['thickness.csv', depthTable(inst)], ['posts.csv', postTable(inst)], ['plan.svg', plan(inst)], ...inst.bars.map((b) => [`stl/${b.name.replace('#', 's')}.stl`, stl(barMesh(b), `Tonewood ${b.name}`)])];
}

/** ZIP without compression. files: [name, bytes or text]. */
export function zip(files) {
  const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; }), crc = (u) => { let c = ~0; for (const b of u) c = T[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const enc = new TextEncoder(), parts = [], dir = []; let at = 0;
  const rec = (sig, f, off) => { const c = sig === 0x02014b50, u = new Uint8Array((c ? 46 : 30) + f.n.length), v = new DataView(u.buffer); let p = 0; const w = (x) => { v.setUint16(p, x, true); p += 2; }, d = (x) => { v.setUint32(p, x, true); p += 4; }; d(sig); if (c) w(20); w(20); w(0x800); w(0); w(0); w(0x5a21); d(f.c); d(f.u.length); d(f.u.length); w(f.n.length); w(0); if (c) { w(0); w(0); w(0); d(0); d(off); } u.set(f.n, p); return u; };
  for (const [name, data] of files) { const u = typeof data === 'string' ? enc.encode(data) : data, f = { n: enc.encode(name), u, c: crc(u) }, h = rec(0x04034b50, f); parts.push(h, u); dir.push(rec(0x02014b50, f, at)); at += h.length + u.length; }
  const size = dir.reduce((s, d) => s + d.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer); v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true);
  const all = [...parts, ...dir, end], out = new Uint8Array(all.reduce((s, p) => s + p.length, 0)); let p = 0; for (const a of all) { out.set(a, p); p += a.length; } return out;
}
