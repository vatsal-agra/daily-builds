// Burrs: square sticks crossing at the middle.
import { pack, unpack, connected, normal, box, turns, bounds } from './cells.js';

// Six sticks, 2 x 2 x length, in three crossing pairs. `sticks` lists the cells each stick
// could own; a cell claimed by one stick only is always wood.
export function sixFrame(length = 6) {
  if (!Number.isInteger(length) || length < 6 || length > 12 || length % 2) throw new Error('a six-piece burr needs an even length from 6 to 12');
  const c = length / 2, sticks = [];
  for (let axis = 0; axis < 3; axis++) for (const side of [-2, 0]) {
    const cells = [];
    for (let l = 0; l < length; l++) for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      const p = [0, 0, 0]; p[axis] = l; p[(axis + 1) % 3] = c + side + a; p[(axis + 2) % 3] = c - 1 + b;
      cells.push(pack(...p));
    }
    sticks.push({ axis, cells });
  }
  return finish({ kind: 'burr', args: [length], length, sticks });
}
// Three thick sticks through one point.
export function threeFrame(width = 4, length = 8) {
  if (![width, length].every(Number.isInteger) || width < 2 || width > 6 || length < width + 2 || length > 16 || (length - width) % 2) throw new Error('a three-piece burr needs a width from 2 to 6, and a length at least 2 more and at most 16, both even or both odd');
  const a = (length - width) / 2, sticks = [];
  for (let axis = 0; axis < 3; axis++) {
    const cells = [];
    for (let l = 0; l < length; l++) for (let u = 0; u < width; u++) for (let v = 0; v < width; v++) {
      const p = [0, 0, 0]; p[axis] = l; p[(axis + 1) % 3] = a + u; p[(axis + 2) % 3] = a + v;
      cells.push(pack(...p));
    }
    sticks.push({ axis, cells });
  }
  return finish({ kind: 'three', args: [width, length], length, sticks });
}
function finish(frame) {
  const owners = new Map();
  frame.sticks.forEach((s, i) => { for (const k of s.cells) owners.has(k) ? owners.get(k).push(i) : owners.set(k, [i]); });
  frame.fixed = []; frame.shared = [];
  for (const [k, who] of owners) if (who.length === 1) frame.fixed.push([k, who[0]]); else frame.shared.push([k, who]);
  return frame;
}
export const frameGoal = (f) => ({ required: f.fixed.map((c) => c[0]), optional: f.shared.map((c) => c[0]) });

// Standard numbering of six-piece burr sticks. Lay the stick along x. Twelve cells may be
// cut away: the top rows (1 2 4 8 and 16 32 64 128) and the middle of the bottom rows
// (256 512 and 1024 2048). The number is one more than the sum of what is missing.
const CUTS = [];
for (const y of [0, 1]) for (let i = 0; i < 4; i++) CUTS.push([i, y, 1]);
for (const y of [0, 1]) for (const i of [1, 2]) CUTS.push([i, y, 0]);

export function stickFromNumber(n, length = 6) {
  if (!Number.isInteger(n) || n < 1 || n > 4096) throw new Error(`burr piece numbers run from 1 to 4096, not ${n}`);
  const a = length / 2 - 2, gone = new Set(CUTS.filter((_, i) => (n - 1) >> i & 1).map(([i, y, z]) => pack(a + i, y, z)));
  return box(length, 2, 2).filter((k) => !gone.has(k));
}
// The lowest number that describes the piece, or null if it is not such a stick.
export function numberFromStick(cells) {
  const { size } = bounds(cells), length = Math.max(...size);
  if (length < 6 || length % 2 || size.filter((s) => s === 2).length !== 2) return null;
  const a = length / 2 - 2; let best = null;
  for (const t of turns(cells)) {
    const have = new Set(t); let n = 1, count = 4 * length;
    CUTS.forEach(([i, y, z], b) => { if (!have.has(pack(a + i, y, z))) { n += 1 << b; count--; } });
    if (count === t.length && t.every((k) => unpack(k)[1] < 2 && k >> 12 < 2) && (best === null || n < best)) best = n;
  }
  return best;
}

// Can a saw cut it? Every cut runs the full width of a face, so what is left of each
// slice across the stick must be a solid rectangle.
export function sawable(cells, axis) {
  const slices = new Map();
  for (const k of cells) { const p = unpack(k), s = p[axis]; if (!slices.has(s)) slices.set(s, []); p[axis] = 0; slices.get(s).push(pack(...p)); }
  for (const s of slices.values()) { const z = bounds(s).size; if (z[0] * z[1] * z[2] !== s.length) return false; }
  return true;
}
export const isSawable = (cells) => { const { size } = bounds(cells), long = size.indexOf(Math.max(...size)); return connected(cells) && sawable(normal(cells.map(unpack)), long); };
