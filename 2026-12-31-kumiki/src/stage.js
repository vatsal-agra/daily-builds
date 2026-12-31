// Where every piece is after each move, so a solution can be drawn.
import { bounds, unpack } from './cells.js';

// How far a group must slide to be fully clear of the rest of its group.
export function clearance(boxes, at, m) {
  const rest = m.group.filter((p) => !m.pieces.includes(p)), a = m.axis, lo = (p) => boxes[p].lo[a] + at[p][a], hi = (p) => boxes[p].hi[a] + at[p][a];
  return Math.max(1, m.sign > 0 ? Math.max(...rest.map(hi)) - Math.min(...m.pieces.map(lo)) + 1 : Math.max(...m.pieces.map(hi)) - Math.min(...rest.map(lo)) + 1);
}
// Returns moves.length + 1 lists of displacements. Pieces that are out keep the place where
// they came clear; whoever draws them decides where to put them down.
export function trace(fit, moves, extra = 1) {
  const boxes = fit.map(bounds), at = fit.map(() => [0, 0, 0]), out = [at.map((p) => p.slice())];
  for (const m of moves) {
    const d = m.steps || clearance(boxes, at, m) + extra;
    for (const p of m.pieces) at[p][m.axis] += m.sign * d;
    out.push(at.map((p) => p.slice()));
  }
  return out;
}
export const shifted = (cells, d) => cells.map((k) => { const p = unpack(k); return [p[0] + d[0], p[1] + d[1], p[2] + d[2]]; });
