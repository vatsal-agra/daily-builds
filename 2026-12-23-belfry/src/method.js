// What a block of place notation *is*: hunts, class, symmetry, lead head, truth.
import {
  STAGE_NAMES, RingingError, rounds, permute, cycles, order, formatRow, isRounds, sameRow, factorial, SYMBOLS,
} from './row.js';
import { parseNotation, formatNotation, parseChange } from './notation.js';

const flipText = (c, n) => c.perm.map((_, i) => n - 1 - c.perm[n - 1 - i]).join();
const uniq = (a) => [...new Set(a)];

/** The rows of one block starting from (not repeating) `start`; the last row is the lead head. */
export function ringBlock(start, changes) {
  const out = [];
  let r = start;
  for (const c of changes) { r = permute(r, c.perm); out.push(r); }
  return out;
}

/** Symmetries of the lead, treated as a loop of changes. */
function symmetryOf(changes, n) {
  const t = changes.map((c) => c.perm.join());
  const f = changes.map((c) => flipText(c, n));
  const L = t.length;
  let palindromic = false; let double = false; let rotational = false;
  for (let s = 0; s < L; s++) {
    if (!palindromic && t.every((x, i) => x === t[(s - i + 2 * L) % L])) palindromic = true;
    if (!rotational && t.every((x, i) => x === f[(s - i + 2 * L) % L])) rotational = true;
    if (!double && t.every((x, i) => x === f[(s + i) % L])) double = true;
  }
  return { palindromic, double, rotational };
}

/** Place of `bell` at each row of the lead, starting from rounds. */
function pathOf(bell, rows) { return rows.map((r) => r.indexOf(bell)); }

function blowCounts(path) {
  const m = new Map();
  path.forEach((p) => m.set(p, (m.get(p) || 0) + 1));
  return m;
}

/** Same path backwards. By default it must turn where the bell lies still for two blows. */
function pathIsPalindromic(p, step = 2) {
  const L = p.length;
  for (let s = 1; s < 2 * L; s += step) if (p.every((x, i) => x === p[(((s - i) % L) + L) % L])) return true;
  return false;
}

/** Does any bell step to a neighbouring place and straight back? */
function hasDodge(leadHead, rows, stage, hunts) {
  const L = rows.length;
  const ext = rows.concat(rows.slice(0, 2).map((r) => permute(leadHead, r)));
  for (let b = 0; b < stage; b++) {
    for (let i = 0; i < L; i++) {
      const p = ext[i].indexOf(b);
      if (p !== ext[i + 1].indexOf(b) && p === ext[i + 2].indexOf(b)) return true;
    }
  }
  return false;
}

/**
 * Class of the method from the path of one hunt bell:
 *  plain          two blows in each place it visits
 *  treble dodging same number (more than two) in each, dodging, never making a place except to turn round
 *  treble place   same number in each, but not treble dodging
 *  alliance       different numbers in different places
 *  hybrid         path is not the same backwards
 */
function classify(path, changes, dodges) {
  const L = path.length;
  const counts = [...blowCounts(path).values()];
  if (uniq(counts).length === 1 && counts[0] === 1) return dodges ? 'Bob' : 'Place';
  if (uniq(counts).length > 1) return pathIsPalindromic(path, 1) ? 'Alliance' : 'Hybrid';
  if (!pathIsPalindromic(path)) return 'Hybrid';
  if (counts[0] === 2) return dodges ? 'Bob' : 'Place';
  const lo = Math.min(...path); const hi = Math.max(...path);
  const makesPlace = path.some((p, i) => p === path[(i + 1) % L] && p !== lo && p !== hi);
  if (makesPlace || (hi - lo) % 2 === 0) return 'Treble Place';
  // Cross-sections: the hunt passes from one dodging pair of places to the next.
  let cross = 0; let withPlace = 0;
  for (let i = 0; i < L; i++) {
    const a = path[i]; const b = path[(i + 1) % L];
    if (a === b) continue;
    if (Math.floor((a - lo) / 2) === Math.floor((b - lo) / 2)) continue;
    cross += 1;
    const n = changes[i].perm.length;
    if (changes[i].places.some((p) => p !== 0 && p !== n - 1)) withPlace += 1;
  }
  // A bell that hunts up and down several times per lead is not dodging its way through once.
  const still = path.filter((p, i) => p === path[(i + 1) % L]).length;
  if (still !== 2 || cross !== hi - lo - 1) return 'Treble Place';
  if (withPlace === 0) return 'Treble Bob';
  return withPlace === cross ? 'Surprise' : 'Delight';
}

/** Plain Bob style lead heads: k-th lead head when the given number of bells hunt. */
function plainLeadHead(n, hunts, k) {
  const m = n - hunts;
  // Coursing order of the working bells: evens up, odds down.
  const ring = [];
  for (let i = 0; i < m; i += 2) ring.push(i);
  for (let i = m - 1 - (m % 2 ? 1 : 0); i > 0; i -= 2) ring.push(i);
  const at = Array(m);
  ring.forEach((p, i) => { at[p] = i; });
  const row = rounds(n);
  for (let p = 0; p < m; p++) row[hunts + p] = hunts + ring[(((at[p] - k) % m) + m) % m];
  return row;
}

/** Letters for lead heads 1..count: named from the front, then from the back (a b c c1 | d1 d e f). */
function lettersFor(count, front, back) {
  const name = (set, i) => (i < set.length ? set[i] : set.at(-1) + (i - set.length + 1));
  const f = Array.from({ length: Math.ceil(count / 2) }, (_, i) => name(front, i));
  const b = Array.from({ length: Math.floor(count / 2) }, (_, i) => name(back, i));
  return [...f, ...b.reverse()];
}

/** The conventional letter for a Plain Bob lead head, or null if the method is not regular. */
function leadHeadCode(changes, leadHead, hunts, stage, rows) {
  if (hunts < 1 || hunts > 2 || !leadHead.slice(0, hunts).every((b, i) => b === i)) return null;
  // Twin hunts: only when the second bell covers the same places as the treble, as in Grandsire.
  const reach = (b) => new Set(pathOf(b, rows)).size;
  if (hunts === 2 && reach(0) !== reach(1)) return null;
  const work = stage - hunts;
  let k = 0;
  for (let i = 1; i < work; i++) if (sameRow(leadHead, plainLeadHead(stage, hunts, i))) { k = i; break; }
  if (!k) return null;
  if (hunts === 2) k = work - k;
  const last = changes.at(-1).text; const first = changes[0].text;
  const top = SYMBOLS[stage - 1];
  let set;
  if (hunts === 1 && stage % 2 === 0) set = last === '12' ? 0 : last === `1${top}` ? 1 : -1;
  else if (hunts === 1) set = last === `12${top}` ? 2 : last === '1' ? 3 : -1;
  else if (stage % 2) set = first === '3' ? 0 : first === top ? 1 : -1;
  else set = first === `3${top}` ? 2 : first === '-' ? 3 : -1;
  if (set < 0) return null;
  if (work === 2 && set > 1) return hunts === 1 ? 'pr'[set - 2] : 'qs'[set - 2]; // only one lead head exists
  if (set < 2) return lettersFor(work - 1, [['a', 'b', 'c'], ['g', 'h', 'j']][set], [['f', 'e', 'd'], ['m', 'l', 'k']][set])[k - 1] ?? null;
  return lettersFor(work - 1, set === 2 ? ['p'] : ['r'], set === 2 ? ['q'] : ['s'])[k - 1] ?? null;
}

export class Method {
  constructor(notation, stage, title = null) {
    this.stage = stage;
    this.changes = parseNotation(notation, stage);
    this.length = this.changes.length;
    this.title = title;
    const block = ringBlock(rounds(stage), this.changes);
    this.leadHead = block.at(-1);
    this.rows = [rounds(stage), ...block.slice(0, -1)];
  }

  get notation() { return formatNotation(this.changes); }

  get hunts() { return this.leadHead.flatMap((b, i) => (b === i ? [i] : [])); }

  get leadsInCourse() { return order(this.leadHead); }

  /** All facts the CLI and web app show. */
  analyse() {
    if (this._facts) return this._facts;
    const { stage, changes, rows, leadHead, hunts } = this;
    const facts = {
      stage,
      stageName: STAGE_NAMES[stage] ?? `${stage} bells`,
      notation: this.notation,
      leadLength: this.length,
      leadHead: formatRow(leadHead),
      hunts: hunts.map((b) => SYMBOLS[b]),
      leadsInCourse: this.leadsInCourse,
      courseLength: this.leadsInCourse * this.length,
      extent: factorial(stage),
    };
    let klass = null; let little = false; let huntBell = null;
    if (hunts.length) {
      const dodges = hasDodge(leadHead, rows, stage, hunts);
      const options = hunts.map((h) => {
        const path = pathOf(h, rows);
        return { h, path, places: new Set(path).size, klass: classify(path, changes, dodges) };
      });
      const best = pickHunt(options);
      klass = best.klass; little = best.places < stage; huntBell = best.h;
    }
    const working = cycles(leadHead).map((c) => c.length).filter((l) => l > 1);
    facts.class = klass;
    facts.little = little;
    facts.differential = uniq(working).length > 1;
    facts.classTitle = [facts.differential && 'Differential', little && 'Little', klass ?? 'Principle'].filter(Boolean).join(' ');
    facts.huntBell = huntBell === null ? null : SYMBOLS[huntBell];
    facts.symmetry = symmetryOf(changes, stage);
    facts.code = leadHeadCode(changes, leadHead, hunts.length, stage, rows);
    facts.regular = facts.code !== null;
    facts.maxBlows = this.maxBlows();
    facts.truth = this.plainCourseTruth();
    this._facts = facts;
    return facts;
  }

  /** Longest run of blows any bell makes in one place, in the plain course. */
  maxBlows() {
    const { changes, stage } = this;
    const L = changes.length;
    let best = 1;
    for (let p = 0; p < stage; p++) {
      let run = 1;
      for (let i = 0; i < 2 * L; i++) {
        run = changes[i % L].places.includes(p) ? run + 1 : 1;
        if (run > best) best = run;
        if (run > L) return Infinity;
      }
    }
    return best;
  }

  plainCourse() {
    const out = [rounds(this.stage)];
    do out.push(...ringBlock(out.at(-1), this.changes)); while (!isRounds(out.at(-1)));
    return out;
  }

  plainCourseTruth() {
    const seen = new Map();
    const rows = this.plainCourse();
    for (let i = 0; i < rows.length - 1; i++) {
      const k = formatRow(rows[i]);
      if (seen.has(k)) return { true: false, row: k, first: seen.get(k), again: i };
      seen.set(k, i);
    }
    return { true: true };
  }
}

const RANK = ['Bob', 'Place', 'Surprise', 'Delight', 'Treble Bob', 'Treble Place', 'Alliance', 'Hybrid'];
/** With several hunts, the simplest class wins, then the one visiting most places, then the lightest. */
function pickHunt(options) {
  return [...options].sort((a, b) => RANK.indexOf(a.klass) - RANK.indexOf(b.klass)
    || b.places - a.places || a.h - b.h)[0];
}

export function describeSymmetry(s) {
  return [s.palindromic && 'palindromic', s.double && 'double', s.rotational && 'rotational'].filter(Boolean).join(', ') || 'none';
}

export { RingingError, parseChange };
