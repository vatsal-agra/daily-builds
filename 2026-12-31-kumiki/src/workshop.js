// Files for making a puzzle: STL for a printer, and a booklet with patterns and steps.
import { bounds, turns, unpack, pack } from './cells.js';
import { numberFromStick, isSawable } from './burr.js';
import { trace, shifted } from './stage.js';
import { picture } from './iso.js';
import { moveText, plural, list } from './words.js';

export const WOODS = ['#d9a760', '#8a5a3a', '#c0673b', '#e6cf9b', '#a8433a', '#6f7f56', '#5b3d4f', '#c99a8a', '#4c5f73', '#b98a2f', '#7a6a58', '#9fb1a5', '#d07f5f', '#59483c', '#cdbb86', '#87606f'];
export const wood = (i) => WOODS[i % WOODS.length];

// The surface of a piece shrunk by `inset` on every side. Each cell is divided at `marks`
// (distances from its faces); a slice at the rim is solid only if everything it touches is.
// Returns quads as corner indices into points, turning outwards.
export function surface(cells, inset, marks = []) {
  const have = new Set(cells), cuts = [0, inset, ...marks.map((m) => inset + m)], line = [...cuts, ...cuts.map((c) => 1 - c).reverse()], n = line.length - 1, points = [], index = new Map(), quads = [];
  const { lo } = bounds(cells), rim = (i) => (inset && i === 0 ? -1 : inset && i === n - 1 ? 1 : 0), first = inset ? 0 : 1, last = inset ? n - 1 : n - 2;
  const solid = (k, i) => {
    if (!have.has(k)) return false;
    const r = i.map(rim);
    for (let m = 1; m < 8; m++) { let q = k, counts = true; for (let a = 0; a < 3; a++) if (m >> a & 1) { if (!r[a]) counts = false; q += r[a] * [1, 64, 4096][a]; } if (counts && !have.has(q)) return false; }
    return true;
  };
  const point = (p) => { const id = p.map((v) => Math.round(v * 1e6)).join(); let i = index.get(id); if (i === undefined) { i = points.length; index.set(id, i); points.push(p); } return i; };
  for (const k of cells) {
    const base = unpack(k).map((v, a) => v - lo[a]);
    for (let x = first; x <= last; x++) for (let y = first; y <= last; y++) for (let z = first; z <= last; z++) {
      const i = [x, y, z]; if (!solid(k, i)) continue;
      for (let a = 0; a < 3; a++) for (const s of [1, -1]) {
        const j = i.slice(); let q = k; j[a] += s; if (j[a] < first) { j[a] = last; q -= [1, 64, 4096][a]; } else if (j[a] > last) { j[a] = first; q += [1, 64, 4096][a]; }
        if (solid(q, j)) continue;
        const u = (a + 1) % 3, v = (a + 2) % 3, at = (du, dv) => { const p = [0, 0, 0]; p[a] = base[a] + line[i[a] + (s > 0 ? 1 : 0)]; p[u] = base[u] + line[i[u] + du]; p[v] = base[v] + line[i[v] + dv]; return point(p); };
        const c = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)]; quads.push({ corners: s > 0 ? c : c.reverse(), axis: a, sign: s });
      }
    }
  }
  return { points, quads };
}

// Lay a piece down so that little of it hangs in the air, and it is low.
export function layFlat(cells) {
  let best = null, cost = Infinity;
  for (const t of turns(cells)) { const have = new Set(t); let hang = 0; for (const k of t) if (k >= 4096 && !have.has(k - 4096)) hang++; const c = hang * 10 + bounds(t).size[2]; if (c < cost) { cost = c; best = t; } }
  return best;
}
function stl(solids) {
  const count = solids.reduce((n, s) => n + 2 * s.mesh.quads.length, 0), buf = new ArrayBuffer(84 + 50 * count), v = new DataView(buf); let o = 84;
  [...'Kumiki puzzle, millimetres'].forEach((c, i) => v.setUint8(i, c.charCodeAt(0))); v.setUint32(80, count, true);
  for (const { mesh, scale, move } of solids) for (const q of mesh.quads) for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]]) {
    [0, 1, 2].forEach((i) => v.setFloat32(o + 4 * i, i === q.axis ? q.sign : 0, true)); o += 12;
    for (const i of [a, b, c]) { mesh.points[q.corners[i]].forEach((p, d) => v.setFloat32(o + 4 * d, p * scale + move[d], true)); o += 12; }
    o += 2;
  }
  return new Uint8Array(buf);
}
const down = (gap) => -gap / 2; // the shrunk piece must still sit on the bed
export const pieceSTL = (cells, { cell = 10, gap = 0.3 } = {}) => stl([{ mesh: surface(layFlat(cells), gap / 2 / cell), scale: cell, move: [0, 0, down(gap)] }]);
// All pieces side by side in rows, 5 mm apart.
export function plateSTL(pieces, { cell = 10, gap = 0.3 } = {}) {
  const laid = pieces.map(layFlat), size = laid.map((c) => bounds(c).size), area = size.reduce((s, z) => s + (z[0] * cell + 5) * (z[1] * cell + 5), 0), wide = Math.max(Math.sqrt(area) * 1.15, ...size.map((z) => z[0] * cell)); let x = 0, y = 0, deep = 0;
  return stl(laid.map((c, i) => {
    const w = size[i][0] * cell; if (x && x + w > wide) { x = 0; y += deep + 5; deep = 0; }
    const s = { mesh: surface(c, gap / 2 / cell), scale: cell, move: [x, y, down(gap)] }; x += w + 5; deep = Math.max(deep, size[i][1] * cell); return s;
  }));
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// The four long faces of a square stick, unrolled, at full size. For each cell of a face,
// how deep the wood is cut away behind it.
export function stickFaces(cells) {
  const { size } = bounds(cells), long = size.indexOf(Math.max(...size)), w = size[(long + 1) % 3]; if (w !== size[(long + 2) % 3]) return null;
  const have = new Set(cells), { lo } = bounds(cells), L = size[long], u = (long + 1) % 3, v = (long + 2) % 3;
  const at = (l, a, b) => { const p = [0, 0, 0]; p[long] = lo[long] + l; p[u] = lo[u] + a; p[v] = lo[v] + b; return have.has(pack(...p)); };
  // rolling the stick a quarter turn brings the next face up; row r runs from the edge shared
  // with the face above
  const views = [(r, d) => [w - 1 - r, w - 1 - d], (r, d) => [d, w - 1 - r], (r, d) => [r, d], (r, d) => [w - 1 - d, r]];
  return views.map((f) => Array.from({ length: w }, (_, r) => Array.from({ length: L }, (_, l) => { let d = 0; while (d < w && !at(l, ...f(r, d))) d++; return d; })));
}
function pattern(cells, cell, colour) {
  const faces = stickFaces(cells), L = faces[0][0].length, w = faces[0].length, W = L * cell, H = w * cell; let s = '';
  faces.forEach((f, i) => {
    const y = i * H; s += `<rect x="0" y="${y}" width="${W}" height="${H}" fill="#fff"/>`;
    f.forEach((row, r) => row.forEach((d, l) => {
      if (d) s += `<rect x="${l * cell}" y="${y + r * cell}" width="${cell}" height="${cell}" fill="${colour}" fill-opacity="${d >= w ? 0.85 : 0.2 + 0.4 * (d / w)}"/><text x="${(l + 0.5) * cell}" y="${y + (r + 0.5) * cell + cell * 0.12}" font-size="${cell * 0.34}" text-anchor="middle" fill="${d >= w ? '#fff' : '#222'}">${d >= w ? 'cut' : +(d * cell).toFixed(1)}</text>`;
      // a line wherever the depth changes
      if (l && row[l - 1] !== d) s += `<path d="M${l * cell} ${y + r * cell}v${cell}"/>`; if (r && f[r - 1][l] !== d) s += `<path d="M${l * cell} ${y + r * cell}h${cell}"/>`;
    }));
    s += `<rect x="0" y="${y}" width="${W}" height="${H}"/>`;
  });
  for (let l = 0; l <= L; l++) s += `<path d="M${l * cell} ${-1.5}v1.5"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W + 2}mm" height="${4 * H + 4}mm" viewBox="-1 -3 ${W + 2} ${4 * H + 4}" fill="none" stroke="#222" stroke-width=".25" font-family="sans-serif"><style>text{stroke:none}</style>${s}</svg>`;
}
const layers = (cells, colour) => {
  const { lo, size } = bounds(cells), have = new Set(cells); let s = '';
  for (let z = 0; z < size[2]; z++) for (let y = 0; y < size[1]; y++) for (let x = 0; x < size[0]; x++) s += `<rect x="${z * (size[0] + 1) + x}" y="${size[1] - 1 - y}" width="1" height="1" fill="${have.has(pack(x + lo[0], y + lo[1], z + lo[2])) ? colour : 'none'}"/>`;
  const w = size[2] * (size[0] + 1) - 1; return `<svg viewBox="-.1 -.1 ${w + 0.2} ${size[1] + 0.2}" width="${Math.min(640, w * 12)}" stroke="#888" stroke-width=".06" fill="none">${s}</svg>`;
};

export function booklet(puzzle, { fit, answer }, { cell = 10, gap = 0.3 } = {}) {
  const names = puzzle.pieces.map((p) => p.label), moves = answer.moves, stage = trace(fit, moves), all = bounds(fit.flat()), mm = (v) => +(v * cell).toFixed(1);
  const sticks = puzzle.frame && puzzle.frame.kind === 'burr' && puzzle.pieces.every((p) => numberFromStick(p.cells));
  const cards = puzzle.pieces.map((p, i) => {
    const flatPiece = layFlat(p.cells), n = sticks ? numberFromStick(p.cells) : null;
    return `<figure><div>${picture([{ points: flatPiece.map(unpack), colour: wood(i) }], { unit: Math.max(4, Math.min(13, 130 / Math.max(...bounds(flatPiece).size))), label: 'piece ' + p.label })}</div><figcaption><b>${esc(p.label)}</b> ${plural(p.cells.length, 'cell')}${n ? `<br>burr piece ${n}${isSawable(p.cells) ? '' : ', has a blind corner'}` : ''}</figcaption></figure>`;
  }).join('');
  const plans = puzzle.pieces.map((p, i) => `<section class="plan"><h3>${esc(p.label)}</h3>${sticks ? pattern(p.cells, cell, wood(i)) : layers(layFlat(p.cells), wood(i))}</section>`).join('');
  const steps = moves.map((m, k) => k).reverse().map((k, n) => {
    const m = moves[k], at = stage[k + 1], back = { ...m, sign: -m.sign }, out = !m.steps, who = `${m.pieces.length > 1 ? 'pieces' : 'piece'} ${list(m.pieces.map((p) => names[p]))}`;
    const parts = m.group.map((p) => ({ points: shifted(fit[p], at[p]), colour: m.pieces.includes(p) ? wood(p) : mix(wood(p)) }));
    const b = m.pieces.map((p) => bounds(fit[p])), mid = [0, 1, 2].map((a) => m.pieces.reduce((s, p, i) => s + (b[i].lo[a] + b[i].hi[a] + 1) / 2 + at[p][a], 0) / m.pieces.length), d = stage[k + 1][m.pieces[0]][m.axis] - stage[k][m.pieces[0]][m.axis], from = mid.slice(), to = mid.slice(); to[m.axis] -= Math.sign(d) * Math.max(2.2, Math.min(4, Math.abs(d)));
    const rest = m.group.filter((p) => !m.pieces.includes(p)), text = out ? `Bring ${who} in and slide ${['right', 'left', 'away from you', 'towards you', 'up', 'down'][2 * back.axis + (back.sign > 0 ? 0 : 1)]} ${rest.length > 1 ? 'into' : 'against'} ${rest.length > 1 ? 'the rest' : 'piece ' + names[rest[0]]}, ${plural(Math.abs(d) - 1, 'cell')} from touching to home.` : moveText(back, names);
    return `<li><div>${picture(parts, { unit: Math.min(12, 150 / Math.max(...all.size)), arrow: { from, to }, label: text })}</div><p><b>${n + 1}</b> ${esc(text)}</p></li>`;
  }).join('');
  const size = all.size.map(mm).join(' × ');
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(puzzle.name)}</title><style>
body{font:15px/1.5 "Avenir Next","Segoe UI",system-ui,sans-serif;color:#22262e;max-width:190mm;margin:12mm auto;padding:0 5mm}h1{font-size:30px;line-height:1.15;margin:0 0 4px}h2{font-size:20px;margin:36px 0 8px;border-top:2px solid #22262e;padding-top:10px}h3{margin:0 0 4px;font-size:16px}
.top{display:flex;gap:24px;align-items:center;flex-wrap:wrap}.top p{max-width:60ch;margin:6px 0}.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px}figure{margin:0;text-align:center;break-inside:avoid}figure div{height:120px;display:grid;place-items:center}figure svg{max-width:100%;max-height:118px}figcaption{font-size:13px}
.plan{break-inside:avoid;margin:0 0 9mm}.plan svg{max-width:none}.scroll{overflow-x:auto}ol{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:18px}li{break-inside:avoid}li div{height:190px;display:grid;place-items:center}li svg{max-width:100%;max-height:186px}li p{margin:4px 0 0}li b{color:#c8371f}@media print{body{margin:0;max-width:none}h2{break-after:avoid}}
</style><div class="top"><div>${picture(fit.map((c, i) => ({ points: c.map(unpack), colour: wood(i) })), { unit: Math.min(16, 170 / Math.max(...all.size)), label: puzzle.name })}</div><div><h1>${esc(puzzle.name)}</h1><p>${plural(names.length, 'piece')}, ${size} mm when closed. ${answer.levels.length ? `The first piece comes free on move ${answer.levels[0]}; ${plural(moves.length, 'move')} in all.` : ''}</p><p>One cell is ${cell} mm. The STL files are ${+gap.toFixed(2)} mm smaller where pieces meet, so they slide.</p></div></div>
<h2>Pieces</h2><div class="cards">${cards}</div>
<h2>${sticks ? 'Patterns' : 'Layers'}</h2><p>${sticks ? `Print at 100%. Each pattern shows the four long sides of a stick ${mm(2)} × ${mm(2)} × ${mm(puzzle.frame.length)} mm, in the order they come up as you roll it away from you. Numbers say how many millimetres deep to cut; “cut” means nothing is left there. Wrap the pattern round the stick, or copy the marks. Check a printed square: it should measure ${cell} mm.` : 'Each piece from the bottom layer to the top, left to right, lying the way it is printed.'}</p><div class="scroll">${plans}</div>
${moves.length ? `<h2>Putting it together</h2><p>This gives the solution away. Hide it from whoever gets the puzzle.</p><ol>${steps}</ol>` : ''}</html>`;
}
const mix = (hex) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.3 + 236 * 0.7).toString(16).padStart(2, '0')).join('');
