// Invents burrs. A design says who owns each shared cell in the middle: one of the sticks
// that pass through it, or nobody. Annealing flips cells and keeps what takes more moves to
// open. Promising designs are then solved from scratch, to see if they fit another way.
import { DIRS, components, bounds, unpack, pack, random, shapeId } from './cells.js';
import { frameGoal, numberFromStick } from './burr.js';
import { fits } from './fit.js';
import { takeApart } from './apart.js';

// How far a piece is from being usable: loose parts, and slices no saw could leave.
function faults(cells, axis, sawable) {
  if (!cells.length) return 9;
  let f = components(cells).length - 1;
  if (sawable) {
    const slices = new Map();
    for (const k of cells) { const p = unpack(k), s = p[axis]; if (!slices.has(s)) slices.set(s, []); p[axis] = 0; slices.get(s).push(pack(...p)); }
    for (const s of slices.values()) { const z = bounds(s).size; if (z[0] * z[1] * z[2] !== s.length) f++; }
  }
  return f;
}

export class Inventor {
  constructor(frame, { sawable = false, unique = true, holes = 12, seed = 1 } = {}) {
    // thicker sticks are legal puzzles, but this search has never opened one
    if (frame.kind === 'three' && frame.args[0] !== 3) throw new Error('three-piece burrs can only be invented 3 cells thick');
    if (!Number.isInteger(holes) || holes < 0) throw new Error('the number of holes must be zero or more');
    Object.assign(this, { frame, sawable, unique, maxHoles: Math.min(holes, frame.shared.length), rnd: random(seed), tried: 0, solved: 0, best: null, checked: new Set() });
    this.goal = frameGoal(frame);
    this.fixed = frame.sticks.map(() => []); for (const [k, i] of frame.fixed) this.fixed[i].push(k);
    this.index = new Map(frame.shared.map(([k], i) => [k, i]));
    this.restart();
  }
  restart() {
    const { frame, rnd } = this;
    this.owner = frame.shared.map(([, who]) => rnd.pick(who)); this.holes = 0; this.idle = 0; this.heat = 1;
    this.faults = frame.sticks.map((_, i) => faults(this.cells(i), frame.sticks[i].axis, this.sawable));
    this.score = this.judge();
    this.top = this.score;
  }
  cells(i) { const out = this.fixed[i].slice(); this.frame.shared.forEach(([k], n) => { if (this.owner[n] === i) out.push(k); }); return out; }
  judge() {
    this.level = 0;
    const f = this.faults.reduce((a, b) => a + b, 0);
    if (f) return -2 * f;
    const pieces = this.frame.sticks.map((_, i) => this.cells(i)), r = takeApart(pieces, { maxStates: 4000 });
    this.solved++;
    if (r.status !== 'apart') return r.status === 'stuck' ? Math.min(0.6, 0.15 * Math.log2(r.states)) : 0;
    this.level = r.levels[0];
    return this.level + 0.05 * (r.moves.length - this.level) - (this.unique ? 0.08 * this.holes : 0);
  }
  propose() {
    const { frame, rnd, owner } = this, n = rnd.int(owner.length), undo = [];
    const set = (i, v) => { if (owner[i] !== v) { undo.push([i, owner[i]]); this.holes += (v < 0) - (owner[i] < 0); owner[i] = v; } };
    const choices = frame.shared[n][1].filter((w) => w !== owner[n]); if (owner[n] >= 0 && this.maxHoles) choices.push(-1);
    const v = rnd.pick(choices); set(n, v);
    // cuts for a saw are wider than a cell, so often change a neighbour along with it
    if (rnd() < (this.sawable ? 0.75 : 0.35)) { const m = this.index.get(frame.shared[n][0] + rnd.pick(DIRS)); if (m !== undefined && (v < 0 || frame.shared[m][1].includes(v))) set(m, v); }
    if (rnd() < 0.15) { const a = rnd.int(owner.length); set(a, rnd.pick(frame.shared[a][1])); }
    return undo;
  }
  // Runs n trials. Returns the new best design if there is one.
  run(n) {
    const { frame, rnd } = this; let news = null;
    for (let t = 0; t < n; t++) {
      this.tried++;
      const owner = this.owner; // a restart replaces it
      const undo = this.propose(), oldF = this.faults.slice(), oldS = this.score, oldL = this.level, back = () => { for (const [i, v] of undo.reverse()) { this.holes += (v < 0) - (owner[i] < 0); owner[i] = v; } this.faults = oldF; this.score = oldS; this.level = oldL; };
      if (this.holes > this.maxHoles || !undo.length) { back(); continue; }
      const touched = new Set(); for (const [i, v] of undo) { if (v >= 0) touched.add(v); if (owner[i] >= 0) touched.add(owner[i]); }
      for (const i of touched) this.faults[i] = faults(this.cells(i), frame.sticks[i].axis, this.sawable);
      const s = this.judge();
      if (s >= oldS || rnd() < Math.exp((s - oldS) / (0.08 + 0.5 * this.heat))) this.score = s; else { back(); this.idle++; this.cool(); continue; }
      if (s > this.top + 1e-9) { this.top = s; this.idle = 0; } else this.idle++;
      if (this.level > (this.best ? this.best.level : 0)) { const b = this.examine(); if (b) news = this.best = b; }
      this.cool();
    }
    return news;
  }
  cool() { this.heat *= 0.9985; if (this.idle > 2500) this.restart(); else if (this.heat < 0.02) this.heat = 0.6; }
  // Solves the pieces afresh. The level of a puzzle is that of its easiest solution.
  examine() {
    const cells = this.frame.sticks.map((_, i) => this.cells(i)), id = cells.map(shapeId).sort().join('/');
    if (this.checked.has(id)) return null;
    this.checked.add(id);
    const floor = this.best ? this.best.level : 0, pieces = cells.map((c) => ({ cells: c })), all = fits(this.goal, pieces, { limit: 3000, nodeLimit: 60000 });
    if (!all.complete) return null;
    let solutions = 0, level = Infinity, fit = null, answer = null;
    for (const f of all.fits) {
      const r = takeApart(f, { maxStates: 20000 });
      if (r.status === 'unknown') return null;
      if (r.status !== 'apart') continue;
      solutions++;
      if (this.unique && solutions > 1) return null;
      if (r.levels[0] < level) { level = r.levels[0]; fit = f; answer = r; }
      if (level <= floor) return null;
    }
    if (!fit) return null;
    const numbers = this.frame.kind === 'burr' ? fit.map(numberFromStick) : null;
    return { level, solutions, looksRight: all.fits.length, holes: all.holes, fit, answer, numbers, puzzle: this.toPuzzle(fit, level, numbers) };
  }
  toPuzzle(fit, level, numbers) {
    const labels = numbers ? numbers.map(String) : fit.map((_, i) => String.fromCharCode(65 + i)), count = new Map();
    const pieces = fit.map((c, i) => { const n = (count.get(labels[i]) || 0) + 1; count.set(labels[i], n); return { label: n > 1 ? `${labels[i]}#${n}` : labels[i], cells: c }; });
    return { name: `${this.frame.kind === 'burr' ? 'Six-piece burr' : 'Three-piece burr'}, level ${level}`, goal: this.goal, frame: this.frame, pieces };
  }
}
