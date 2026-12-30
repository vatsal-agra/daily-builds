// Drawings in millimetres, y up, and their exports.
// A sheet is { name, title, w, h, items }, centred on the origin. Every item is a set of polylines.

export const sheet = (name, title, w, h) => ({ name, title, w, h, items: [] });

/** Adds polylines. style: stroke width in mm, or fill 'black' | 'white'. data is written into the SVG for readers of the file. */
export function add(s, cls, lines, { width = 0.25, fill = null, grey = 0, close = false, data = {} } = {}) {
  const good = lines.filter((l) => l.length > 1);
  if (good.length) s.items.push({ cls, lines: good, width, fill, grey, close: close || !!fill, data });
}
export const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
export const circle = (x, y, r, n = 48) => Array.from({ length: n }, (_, i) => [x + r * Math.cos(2 * Math.PI * i / n), y + r * Math.sin(2 * Math.PI * i / n)]);

const num = (v) => String(+v.toFixed(4));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function toSVG(s) {
  const X = (x) => num(x + s.w / 2), Y = (y) => num(s.h / 2 - y);
  const body = s.items.map((it) => {
    const d = it.lines.map((l) => 'M' + l.map((p) => `${X(p[0])} ${Y(p[1])}`).join('L') + (it.close ? 'Z' : '')).join('');
    const g = Math.round(it.grey * 255), paint = it.fill ? `fill="${it.fill}"` : `fill="none" stroke="rgb(${g},${g},${g})" stroke-width="${num(it.width)}"`;
    const data = Object.entries(it.data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
    return `<path class="${it.cls}" ${paint}${data} d="${d}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(s.w)}mm" height="${num(s.h)}mm" viewBox="0 0 ${num(s.w)} ${num(s.h)}" stroke-linecap="round" stroke-linejoin="round">\n<title>${esc(s.title)}</title>\n<rect width="100%" height="100%" fill="white"/>\n${body.join('\n')}\n</svg>\n`;
}

const PAPERS = { a4: [210, 297], letter: [215.9, 279.4], a3: [297, 420] };
export const paperNames = Object.keys(PAPERS);
const MARGIN = 10, OVERLAP = 10, FOOT = 8;

/** How a sheet falls on paper: orientation and number of pages across and down. */
export function tiling(s, paper) {
  const p = PAPERS[paper];
  if (!p) throw new Error(`unknown paper "${paper}" (use ${paperNames.join(', ')})`);
  let best = null;
  for (const [pw, ph] of [p, [p[1], p[0]]]) {
    const uw = pw - 2 * MARGIN, uh = ph - 2 * MARGIN - FOOT;
    const count = (len, room) => (len <= room + 1e-6 ? 1 : Math.ceil((len - OVERLAP - 1e-6) / (room - OVERLAP)));
    const nx = count(s.w, uw), ny = count(s.h, uh);
    if (!best || nx * ny < best.nx * best.ny) best = { pw, ph, uw, uh, nx, ny };
  }
  return best;
}

const latin = (t) => String(t).replace(/[−–—]/g, '-').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
const pdfText = (t) => '(' + latin(t).replace(/[\\()]/g, '\\$&') + ')';

/** A full-size PDF. Sheets wider than the paper are spread over pages that overlap by 10 mm. notes: { title, lines }. */
export function toPDF(sheets, { paper = 'a4', notes = null } = {}) {
  const K = 72 / 25.4, n = (v) => String(+v.toFixed(3)), pages = [];
  if (notes) {
    const [pw, ph] = PAPERS[paper] || tiling({ w: 1, h: 1 }, paper), out = [];
    let y = 0, ops = '';
    const flush = () => { if (ops) out.push({ pw, ph, ops }); ops = ''; y = ph - 22; };
    flush();
    const put = (t, size, bold, x = 20) => { if (y < 18) flush(); ops += `BT /F${bold ? 2 : 1} ${size} Tf ${n(x * K)} ${n(y * K)} Td ${pdfText(t)} Tj ET\n`; y -= size * 0.52; };
    put(notes.title, 18, true); y -= 3;
    for (const line of notes.lines) {
      const head = line.startsWith('# '), mono = line.startsWith('| ');
      if (head) { y -= 3; put(line.slice(2), 12, true); y -= 1; continue; }
      if (mono) { ops += ''; if (y < 18) flush(); ops += `BT /F3 9 Tf ${n(20 * K)} ${n(y * K)} Td ${pdfText(line.slice(2))} Tj ET\n`; y -= 4.4; continue; }
      if (!line) { y -= 2.5; continue; }
      let row = '';                                             // 92 letters of 10.5 pt Helvetica fit in 170 mm of ordinary prose
      for (const word of line.split(' ')) { if ((row + ' ' + word).length > (pw - 40) / 1.9) { put(row, 10.5); row = word; } else row = row ? row + ' ' + word : word; }
      put(row, 10.5); y -= 1.2;
    }
    flush(); pages.push(...out);
  }
  for (const s of sheets) {
    const t = tiling(s, paper);
    let art = '1 J 1 j\n';
    for (const it of s.items) {
      art += it.fill ? `${it.fill === 'white' ? 1 : 0} g\n` : `${n(it.grey)} G ${n(it.width * K)} w\n`;
      for (const l of it.lines) art += l.map((p, i) => `${n((p[0] + s.w / 2) * K)} ${n((p[1] + s.h / 2) * K)} ${i ? 'l' : 'm'}`).join(' ') + (it.close ? ' h' : '') + (it.fill ? ' f\n' : ' S\n');
    }
    for (let j = 0; j < t.ny; j++) for (let i = 0; i < t.nx; i++) {
      const one = t.nx * t.ny === 1;
      const ox = one ? (t.pw - s.w) / 2 : MARGIN - i * (t.uw - OVERLAP), oy = one ? (t.ph + FOOT - s.h) / 2 : t.ph - MARGIN - s.h + j * (t.uh - OVERLAP);
      let ops = `q ${n(MARGIN * K)} ${n((MARGIN + FOOT) * K)} ${n(t.uw * K)} ${n(t.uh * K)} re W n\n1 0 0 1 ${n(ox * K)} ${n(oy * K)} cm\n${art}Q\n`;
      if (!one) {                                                // crosses that land on each other when pages are overlapped
        ops += '0.6 G 0.3 w\n';
        for (const x of [MARGIN + OVERLAP / 2, t.pw - MARGIN - OVERLAP / 2]) for (const y of [MARGIN + FOOT + OVERLAP / 2, t.ph - MARGIN - OVERLAP / 2])
          ops += `${n((x - 3) * K)} ${n(y * K)} m ${n((x + 3) * K)} ${n(y * K)} l S ${n(x * K)} ${n((y - 3) * K)} m ${n(x * K)} ${n((y + 3) * K)} l S\n`;
      }
      ops += `0 G 0.7 w ${n(MARGIN * K)} ${n(12 * K)} m ${n((MARGIN + 50) * K)} ${n(12 * K)} l S\n`;
      for (let m = 0; m <= 50; m += 10) ops += `${n((MARGIN + m) * K)} ${n(12 * K)} m ${n((MARGIN + m) * K)} ${n((m % 50 ? 13.5 : 14.5) * K)} l S\n`;
      const where = one ? '' : `   page ${j * t.nx + i + 1} of ${t.nx * t.ny}: column ${i + 1}, row ${j + 1}. Overlap 10 mm and match the crosses.`;
      ops += `0 g BT /F1 8 Tf ${n((MARGIN + 53) * K)} ${n(12 * K)} Td ${pdfText(`50 mm: print at 100%.   ${s.title}${where}`)} Tj ET\n`;
      pages.push({ pw: t.pw, ph: t.ph, ops });
    }
  }
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', null, ...['Helvetica', 'Helvetica-Bold', 'Courier'].map((f) => `<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`)];
  const kids = [];
  for (const p of pages) {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(p.pw * K)} ${n(p.ph * K)}] /Contents ${objs.length + 2} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> >>`);
    kids.push(`${objs.length} 0 R`);
    objs.push(`<< /Length ${p.ops.length} >>\nstream\n${p.ops}\nendstream`);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const at = objs.map((o, i) => { const p = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; }), x = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Uint8Array.from(pdf, (c) => c.charCodeAt(0));
}
