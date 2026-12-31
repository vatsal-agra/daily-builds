// Takes a fitted puzzle apart. A state is where every piece sits relative to the first one.
// A move slides one group of pieces together along an axis by any distance. The search is
// breadth first, so the number of moves until something comes free is the smallest possible.
//
// The group is never guessed: push one piece, and it drags along whatever stands in its way.
import { bounds, unpack } from './cells.js';

export const FAR = 1e6;
const KEEP = 2e6;

// How far piece i can slide towards + along each axis before it touches piece j.
export class Contacts {
  constructor(pieces) {
    this.n = pieces.length;
    this.box = pieces.map((c) => bounds(c));
    this.cells = pieces.map((c) => c.map(unpack));
    this.grid = pieces.map((c, i) => { const { lo, size } = this.box[i], g = new Uint8Array(size[0] * size[1] * size[2]); for (const [x, y, z] of this.cells[i]) g[x - lo[0] + size[0] * (y - lo[1] + size[1] * (z - lo[2]))] = 1; return g; });
    this.memo = Array.from({ length: this.n * this.n }, () => new Map());
  }
  // offset (dx, dy, dz) is j's displacement minus i's
  get(i, j, dx, dy, dz) {
    const memo = this.memo[i * this.n + j], key = (dx + 512) + 1024 * (dy + 512) + 1048576 * (dz + 512), hit = memo.get(key);
    if (hit) return hit;
    const { lo, size } = this.box[j], g = this.grid[j], [w, d, h] = size, a = lo[0] + dx, b = lo[1] + dy, c = lo[2] + dz, out = [FAR, FAR, FAR];
    for (const [x0, y0, z0] of this.cells[i]) {
      const x = x0 - a, y = y0 - b, z = z0 - c, inx = x >= 0 && x < w, iny = y >= 0 && y < d, inz = z >= 0 && z < h;
      if (iny && inz) for (let v = Math.max(x + 1, 0); v < w && v - x - 1 < out[0]; v++) if (g[v + w * (y + d * z)]) { out[0] = v - x - 1; break; }
      if (inx && inz) for (let v = Math.max(y + 1, 0); v < d && v - y - 1 < out[1]; v++) if (g[x + w * (v + d * z)]) { out[1] = v - y - 1; break; }
      if (inx && iny) for (let v = Math.max(z + 1, 0); v < h && v - z - 1 < out[2]; v++) if (g[x + w * (y + d * v)]) { out[2] = v - z - 1; break; }
    }
    memo.set(key, out);
    return out;
  }
}

// Every move from one state, for the pieces in `who`. Calls each(set, axis, sign, slack):
// the group can slide 1..slack, or leave if slack is FAR. Return true from it to stop.
export function eachMove(contacts, who, at, each) {
  const m = who.length, all = 2 ** m - 1, d = new Int32Array(m * m);
  for (let axis = 0; axis < 3; axis++) {
    for (let a = 0; a < m; a++) for (let b = 0; b < m; b++) if (a !== b) d[a * m + b] = contacts.get(who[a], who[b], at[3 * b] - at[3 * a], at[3 * b + 1] - at[3 * a + 1], at[3 * b + 2] - at[3 * a + 2])[axis];
    for (const sign of [1, -1]) {
      const done = new Set(), gap = (a, b) => (sign > 0 ? d[a * m + b] : d[b * m + a]);
      for (let i = 0; i < m; i++) {
        let reach = 0, set = 1 << i, list = [i];
        while (true) {
          // everything closer than one more step comes along
          let slack = FAR;
          for (let q = 0; q < list.length; q++) for (let b = 0; b < m; b++) if (!(set & (1 << b)) && gap(list[q], b) <= reach) { set |= 1 << b; list.push(b); }
          if (set === all) break;
          for (const a of list) for (let b = 0; b < m; b++) if (!(set & (1 << b))) slack = Math.min(slack, gap(a, b));
          const id = set * 2048 + Math.min(slack, 2047);
          if (!done.has(id)) { done.add(id); if (each(set, axis, sign, reach + 1, slack)) return true; }
          if (slack === FAR) break;
          reach = slack;
        }
      }
    }
  }
  return false;
}

// pieces: lists of cells, in place. start: optional displacements, three numbers a piece.
// Returns { status: 'apart' | 'stuck' | 'unknown', moves, levels, states }.
// moves: [{ pieces, axis, sign, steps, group }], steps 0 meaning "until it is out"; group is
// everything still together before the move.
// levels[0] is the usual measure of difficulty: moves up to and including the first removal.
export function takeApart(pieces, { start = null, maxStates = 300000, contacts = null } = {}) {
  const con = contacts || new Contacts(pieces), first = new Int32Array(3 * pieces.length), result = { status: 'apart', moves: [], levels: [], states: 0, group: null };
  if (pieces.length > 30) throw new Error('at most 30 pieces');
  if (start) first.set(start);
  const jobs = [[pieces.map((_, i) => i), first]];
  while (jobs.length) {
    const [who, from] = jobs.pop();
    if (who.length < 2) continue;
    const r = free(con, who, from, maxStates - result.states);
    result.states += r.states;
    if (!r.ok) { result.status = r.full ? 'unknown' : 'stuck'; result.group = who; return result; }
    result.levels.push(r.path.length);
    for (const s of r.path) {
      // moving most of the puzzle one way is moving the rest the other way
      const on = who.filter((_, a) => s.set >> a & 1), flip = 2 * on.length > who.length;
      result.moves.push({ pieces: flip ? who.filter((p) => !on.includes(p)) : on, axis: s.axis, sign: flip ? -s.sign : s.sign, steps: s.steps, group: who });
    }
    // carry on with both halves; the larger one first
    const halves = [[], []], places = [[], []];
    who.forEach((p, a) => { const h = r.path.at(-1).set >> a & 1; halves[h].push(p); places[h].push(...r.at.slice(3 * a, 3 * a + 3)); });
    const order = halves[0].length >= halves[1].length ? [1, 0] : [0, 1];
    for (const h of order) jobs.push([halves[h], places[h]]);
  }
  return result;
}

function free(con, who, from, budget) {
  const m = who.length, w = 3 * m, seen = new Set(), queue = [], came = [];
  const key = (s) => { let t = ''; for (let i = 3; i < w; i++) t += String.fromCharCode(s[i] - s[i % 3] + 1000); return t; };
  const start = Array.from(from.slice(0, w)); seen.add(key(start)); queue.push(start); came.push(null);
  const path = (n, last) => { const out = [last]; while (came[n]) { out.push(came[n]); n = came[n].from; } return out.reverse(); };
  for (let n = 0; n < queue.length; n++) {
    if (n >= budget || seen.size > KEEP) return { ok: false, full: true, states: n };
    const at = queue[n]; let out = null;
    eachMove(con, who, at, (set, axis, sign, lowest, slack) => {
      if (slack === FAR) { out = { set, axis, sign, steps: 0 }; return true; }
      for (let steps = lowest; steps <= slack; steps++) {
        const to = at.slice(); for (let a = 0; a < m; a++) if (set >> a & 1) to[3 * a + axis] += sign * steps;
        const k = key(to); if (!seen.has(k)) { seen.add(k); queue.push(to); came.push({ set, axis, sign, steps, from: n }); }
      }
      return false;
    });
    if (out) return { ok: true, path: path(n, out), at, states: n + 1 };
  }
  return { ok: false, full: false, states: queue.length };
}

// How big is the maze? Counts every position reachable without anything coming out, and
// how many of them allow a removal. Stops counting at `max`.
export function maze(pieces, max = 100000) {
  const con = new Contacts(pieces), who = pieces.map((_, i) => i), start = new Array(3 * pieces.length).fill(0), seen = new Set(), queue = [start], w = start.length;
  const key = (s) => { let t = ''; for (let i = 3; i < w; i++) t += String.fromCharCode(s[i] - s[i % 3] + 1000); return t; };
  seen.add(key(start)); let exits = 0, n = 0;
  for (; n < queue.length && n < max; n++) {
    const at = queue[n]; let out = false; const next = [];
    eachMove(con, who, at, (set, axis, sign, lowest, slack) => {
      if (slack === FAR) { out = true; return true; }
      for (let steps = lowest; steps <= slack; steps++) { const to = at.slice(); for (let a = 0; a < who.length; a++) if (set >> a & 1) to[3 * a + axis] += sign * steps; next.push(to); }
      return false;
    });
    if (out) { exits++; continue; }
    for (const to of next) { const k = key(to); if (!seen.has(k)) { seen.add(k); queue.push(to); } }
  }
  return { positions: queue.length, exits, complete: n >= queue.length };
}
