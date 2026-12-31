// The puzzle text format.
//
//   name: Small lock
//   goal: burr            six-stick burr (also: burr 8, three 4 8, box 3 3 3)
//   piece A: burr 1024    by number; x2 makes two of them
//   piece B x2
//     ##. #..             one word per layer, bottom first; one line per row
//     .#. ...
//
// In a goal, '?' marks a cell that may stay empty.
import { MAX, box, pack, unpack, normal, connected, toText } from './cells.js';
import { sixFrame, threeFrame, frameGoal, stickFromNumber, numberFromStick } from './burr.js';

export class PuzzleError extends Error { constructor(line, text) { super(line ? `line ${line}: ${text}` : text); this.line = line; } }
const LIMIT = 24;

function blocks(rows, allowOptional) {
  const words = rows.map((r) => r.text.trim().split(/\s+/)), wood = [], optional = [], h = words[0].length, w = words[0][0].length;
  words.forEach((ws, y) => {
    const at = rows[y].line;
    if (ws.length !== h) throw new PuzzleError(at, `this row has ${ws.length} layer${ws.length === 1 ? '' : 's'}, the first row has ${h}`);
    ws.forEach((word, z) => {
      if (word.length !== w) throw new PuzzleError(at, `"${word}" is ${word.length} wide, the others are ${w}`);
      [...word].forEach((ch, x) => { if (ch === '#') wood.push([x, y, z]); else if (ch === '?' && allowOptional) optional.push([x, y, z]); else if (ch !== '.') throw new PuzzleError(at, `"${ch}" is not allowed here; use ${allowOptional ? '#, ? and .' : '# and .'}`); });
    });
  });
  if (Math.max(w, words.length, h) > MAX) throw new PuzzleError(rows[0].line, `too big; the limit is ${MAX} cells each way`);
  return { wood, optional };
}

export function parsePuzzle(text) {
  const lines = String(text).split(/\r?\n/).map((t, i) => ({ text: t.replace(/\/\/.*$/, ''), line: i + 1 })), items = [];
  let name = 'Untitled';
  for (const l of lines) {
    const t = l.text.trim();
    if (!t) continue;
    let m;
    if ((m = /^name\s*:\s*(.*)$/i.exec(t))) { name = m[1].trim() || name; continue; }
    if ((m = /^(goal|piece)\b\s*([^:]*?)\s*(?::\s*(.*))?$/i.exec(t))) { items.push({ kind: m[1].toLowerCase(), label: m[2], value: (m[3] || '').trim(), line: l.line, rows: [] }); continue; }
    if (/^[#.?\s]+$/.test(t)) { if (!items.length) throw new PuzzleError(l.line, 'cells before any "goal" or "piece"'); items.at(-1).rows.push(l); continue; }
    throw new PuzzleError(l.line, `"${t.length > 30 ? t.slice(0, 30) + '…' : t}" makes no sense here; expected "name:", "goal", "piece" or rows of # and .`);
  }
  const goals = items.filter((i) => i.kind === 'goal');
  if (!goals.length) throw new PuzzleError(0, 'there is no goal; add for example "goal: burr" or "goal: box 3 3 3"');
  if (goals.length > 1) throw new PuzzleError(goals[1].line, 'a second goal; a puzzle has one');
  const nums = (item, words) => words.map((w) => { if (!/^\d+$/.test(w)) throw new PuzzleError(item.line, `"${w}" is not a whole number`); return +w; });
  const boxed = (item, args) => { if (args.length !== 3 || args.some((a) => a < 1 || a > MAX)) throw new PuzzleError(item.line, `box needs three sizes from 1 to ${MAX}`); return box(...args); };
  const g = goals[0]; let goal, frame = null;
  const [word, ...rest] = g.value.split(/\s+/).filter(Boolean);
  if (g.value && g.rows.length) throw new PuzzleError(g.rows[0].line, 'the goal has both a name and rows of cells');
  if (word) {
    const args = nums(g, rest);
    try {
      if (/^burr$/i.test(word)) { frame = sixFrame(...args); goal = frameGoal(frame); } else if (/^three$/i.test(word)) { frame = threeFrame(...args); goal = frameGoal(frame); } else if (/^box$/i.test(word)) goal = { required: boxed(g, args), optional: [] };
      else throw new PuzzleError(g.line, `unknown goal "${word}"; use burr, three, box, or rows of cells`);
    } catch (e) { throw e instanceof PuzzleError ? e : new PuzzleError(g.line, e.message); }
  } else {
    if (!g.rows.length) throw new PuzzleError(g.line, 'the goal is empty');
    const b = blocks(g.rows, true), all = normal([...b.wood, ...b.optional]);
    if (!b.wood.length) throw new PuzzleError(g.line, 'the goal has no # cells');
    const lo = [0, 1, 2].map((i) => Math.min(...b.wood.concat(b.optional).map((p) => p[i]))), key = (p) => pack(p[0] - lo[0], p[1] - lo[1], p[2] - lo[2]);
    goal = { required: b.wood.map(key), optional: b.optional.map(key) }; if (all.length !== goal.required.length + goal.optional.length) throw new PuzzleError(g.line, 'bad goal');
  }
  const pieces = [];
  for (const p of items) {
    if (p.kind !== 'piece') continue;
    const m = /^(.*?)\s*(?:\bx\s*(\d+))?$/i.exec(p.label), count = m[2] === undefined ? 1 : +m[2]; let label = m[1].trim(), cells;
    if (!label) label = p.value && /^burr/i.test(p.value) ? p.value.split(/\s+/)[1] : String.fromCharCode(65 + pieces.length % 26);
    if (/(^|\s)[#.?]+(\s|$)/.test(label)) throw new PuzzleError(p.line, 'put the cells on the lines below the piece name');
    if (count < 1 || count > LIMIT) throw new PuzzleError(p.line, `make between 1 and ${LIMIT} of a piece`);
    if (p.value && p.rows.length) throw new PuzzleError(p.rows[0].line, 'the piece has both a name and rows of cells');
    if (p.value) {
      const [w, ...r] = p.value.split(/\s+/), args = nums(p, r);
      if (/^burr$/i.test(w)) {
        if (args.length !== 1) throw new PuzzleError(p.line, 'write "burr" and one piece number, for example "burr 1024"');
        try { cells = stickFromNumber(args[0], frame && frame.kind === 'burr' ? frame.length : 6); } catch (e) { throw new PuzzleError(p.line, e.message); }
      } else if (/^box$/i.test(w)) cells = boxed(p, args);
      else throw new PuzzleError(p.line, `unknown piece "${w}"; use burr, box, or rows of cells`);
    } else {
      if (!p.rows.length) throw new PuzzleError(p.line, `piece ${label} has no cells`);
      const b = blocks(p.rows, false); if (!b.wood.length) throw new PuzzleError(p.line, `piece ${label} has no # cells`);
      cells = normal(b.wood);
    }
    if (!connected(cells)) throw new PuzzleError(p.line, `piece ${label} is in more than one part; cells must share a face`);
    for (let i = 0; i < count; i++) pieces.push({ label: count > 1 ? `${label}${i + 1}` : label, cells });
  }
  if (!pieces.length) throw new PuzzleError(0, 'there are no pieces');
  if (pieces.length > LIMIT) throw new PuzzleError(0, `${pieces.length} pieces; the limit is ${LIMIT}`);
  const used = new Map();
  for (const p of pieces) { const n = (used.get(p.label) || 0) + 1; used.set(p.label, n); if (n > 1) p.label += `#${n}`; }
  return { name, goal, frame, pieces };
}

export function printPuzzle({ name, goal, frame, pieces }) {
  const out = [`name: ${name}`];
  if (frame) out.push(`goal: ${frame.kind} ${frame.args.join(' ')}`); else out.push('goal', toText(goal.required, goal.optional));
  for (const p of pieces) {
    const n = frame && frame.kind === 'burr' ? numberFromStick(p.cells) : null;
    out.push(n ? `piece ${p.label}: burr ${n}` : `piece ${p.label}\n${toText(p.cells)}`);
  }
  return out.join('\n') + '\n';
}
export const cellCount = (p) => p.pieces.reduce((s, q) => s + q.cells.length, 0);
export const spots = (goal) => goal.required.concat(goal.optional).map(unpack);
