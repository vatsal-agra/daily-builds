// Enumerate every symmetric single-hunt method obeying a set of rules.
import { RingingError, rounds, permute, parity, SYMBOLS } from './row.js';
import { parseChange, joinChanges } from './notation.js';
import { Method } from './method.js';

/** Every legal change on n bells except the one where nothing moves. */
export function allChanges(n) {
  const out = [];
  const go = (i, places) => {
    if (i >= n) { if (places.length < n) out.push(places.length ? places.map((p) => SYMBOLS[p]).join('') : '-'); return; }
    go(i + 1, [...places, i]);
    if (i + 1 < n) go(i + 2, places);
  };
  go(0, []);
  return out.map((t) => parseChange(t, n));
}

/** Treble's places over a half-lead, up to and including its two blows behind. */
export function treblePath(n, kind) {
  if (kind === 'plain') return [...rounds(n), n - 1];
  if (kind !== 'dodging') throw new RingingError('treble path must be "plain" or "dodging"');
  if (n % 2) throw new RingingError('a dodging treble needs an even number of bells');
  const p = [];
  for (let s = 0; s < n; s += 2) p.push(s, s + 1, s, s + 1);
  return [...p, n - 1];
}

/** The lead heads of Plain Bob, as strings. */
function plainBobHeads(n) {
  const end = n % 2 ? `12${SYMBOLS[n - 1]}` : '12';
  const cross = n % 2 ? SYMBOLS[n - 1] : '-'; const place = n % 2 ? '1' : `1${SYMBOLS[n - 1]}`;
  const pb = new Method(`${joinChanges(Array.from({ length: n }, (_, i) => parseChange(i % 2 ? place : cross, n)))},${end}`, n);
  const heads = new Set();
  let r = pb.leadHead;
  for (let i = 1; i < pb.leadsInCourse; i++) { heads.add(r.join()); r = permute(r, pb.leadHead); }
  return heads;
}

/**
 * rules:
 *   maxBlows     longest stay in one place (default 2)
 *   singles      allow changes where only one pair swaps (default false)
 *   regular      Plain Bob lead heads only (default true)
 *   nearBack     allow places next to the back while the treble is below them (default true)
 *   inCourse     both parities at every treble place, equally often: needed for a bobs-only extent
 *   klass        only this class, e.g. "Surprise"
 *   sample       random dives instead of a full enumeration, for spaces too big to finish
 *   seed         for sampling
 *   limit, time  stop after this many methods / milliseconds
 */
export function findMethods(stage, path, rules = {}) {
  const {
    maxBlows = 2, singles = false, regular = true, nearBack = true, inCourse = false, klass = null, limit = 100000, time = 20000, sample = false, seed = 1,
  } = rules;
  if (stage < 4 || stage > 10) throw new RingingError('the finder works on 4 to 10 bells');
  const n = stage;
  const treble = treblePath(n, path);
  const half = treble.length - 1;
  const changes = allChanges(n).filter((c) => singles || n < 5 || n - c.places.length >= 4);
  // Changes usable at each step: the treble must follow its path.
  const menu = Array.from({ length: half }, (_, i) => changes.filter((c) => {
    if (c.perm[treble[i + 1]] !== treble[i]) return false;
    if (!nearBack && c.places.includes(n - 2) && treble[i] < n - 2 && treble[i + 1] < n - 2) return false;
    return true;
  }));
  const usual = n % 2 ? [`12${SYMBOLS[n - 1]}`, '1'] : ['12', `1${SYMBOLS[n - 1]}`];
  const ends = changes.filter((c) => c.places[0] === 0 && (regular ? usual.includes(c.text) : nearBack || !c.places.includes(n - 2)));
  const deadline = Date.now() + time;
  const regularHeads = plainBobHeads(n);
  const known = new Set();
  const out = []; let visited = 0; let complete = true;
  const seq = [];

  const blowsOk = (full) => {
    const L = full.length;
    for (let p = 0; p < n; p++) {
      let run = 1;
      for (let i = 0; i < 2 * L; i++) {
        run = full[i % L].places.includes(p) ? run + 1 : 1;
        if (run > maxBlows) return false;
      }
    }
    return true;
  };

  const finish = () => {
    for (const end of ends) {
      const full = [...seq, ...seq.slice(0, half - 1).reverse(), end];
      if (!blowsOk(full)) continue;
      let r = rounds(n);
      const sums = Array.from({ length: n }, () => 0);
      for (let i = 0; i < full.length; i++) {
        sums[r.indexOf(0)] += parity(r) ? 1 : -1;
        r = permute(r, full[i].perm);
      }
      if (regular && !regularHeads.has(r.join())) continue;
      if (inCourse && sums.some((s) => s !== 0)) continue;
      const m = new Method(`${joinChanges(seq)},${end.text}`, n);
      const f = m.analyse();
      if (regular && !f.regular) continue;
      if (!f.truth.true || (klass && f.class !== klass)) continue;
      if (sample) { if (known.has(m.notation)) continue; known.add(m.notation); }
      out.push(m);
      if (out.length >= limit) { complete = false; return; }
    }
  };

  // Would adding seq's last change hold some place too long? (k equal places in a row is k+1 blows.)
  const lastOk = () => {
    for (const p of seq.at(-1).places) {
      let run = 1;
      for (let j = seq.length - 1; j >= 0 && seq[j].places.includes(p); j--) run += 1;
      if (run > maxBlows) return false;
    }
    return true;
  };

  if (sample) {
    let a = seed >>> 0;
    const rand = (k) => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return Math.floor((a / 4294967296) * k); };
    if (menu.some((m) => !m.length)) return { methods: [], exhausted: true, visited: 0 };
    while (out.length < limit && ((++visited & 255) || Date.now() < deadline)) {
      seq.length = 0;
      for (let i = 0; i < half; i++) {
        seq.push(menu[i][rand(menu[i].length)]);
        if (!lastOk()) break;
      }
      if (seq.length === half && lastOk()) finish();
    }
    return { methods: out, exhausted: false, visited };
  }

  const go = (i) => {
    if (!complete) return;
    if ((++visited & 255) === 0 && Date.now() > deadline) { complete = false; return; }
    if (i === half) { finish(); return; }
    for (const c of menu[i]) {
      seq.push(c);
      if (lastOk()) go(i + 1);
      seq.pop();
      if (!complete) return;
    }
  };
  go(0);
  return { methods: out, exhausted: complete, visited };
}

/** Rules behind the "standard 147" regular treble-dodging Minor methods. */
export const STANDARD_MINOR = { maxBlows: 2, singles: false, regular: true, nearBack: false, inCourse: true };
