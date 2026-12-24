import { HeddleError, distinctColumns, distinctRows, makeDraft } from './draft.js';

// From a cloth back to a loom.
//
// Shafts: ends that move alike share a shaft and ends that differ cannot, so the least number of shafts is the
// number of distinct columns. Treadles, one pressed at a time: the number of distinct non-empty rows.
//
// If the weaver may press several treadles together, the shed is the union of what they lift, and fewer treadles
// can do. Finding the fewest is the set-basis problem. Instead of guessing treadles, the search guesses which
// treadles each lift presses. A treadle can then always be taken as large as possible, the intersection of the lifts
// that press it, so every decision only ever shrinks treadles, and a branch dies as soon as some lift already placed
// is no longer covered. Trying 1, 2, 3, ... treadles in turn proves the first success minimal.

const popcount = x => { let c = 0; while (x) { x &= x - 1; c++; } return c; };

/** Fewest treadles so that each lift (a bit mask) is a union of at most `feet` of them. */
export function skeleton(lifts, feet, { budget = 3000000, seed = 1 } = {}) {
  const want = [...new Set(lifts)].filter(x => x !== 0);
  if (!want.length) return finish({ treadles: [], proved: true, lower: 0 }, lifts, feet, 0);
  if (feet < 2) return finish({ treadles: want.slice(), proved: true, lower: want.length }, lifts, feet, 0);

  // With k treadles there are only so many combinations, and different lifts need different ones.
  const combos = k => { let sets = 0; for (let i = 1, c = 1; i <= Math.min(feet, k); i++) { c = c * (k - i + 1) / i; sets += c; } return sets; };
  let lower = 1;
  while (combos(lower) < want.length) lower++;

  let best = heuristic(want, feet, lower, seed);
  let nodes = 0;
  while (lower < best.length && nodes < budget) {
    const r = exact(want, feet, lower, budget - nodes);
    nodes += r.nodes;
    if (r.treadles) best = r.treadles;
    else if (r.done) lower++;
    else break;
  }
  return finish({ treadles: best, proved: best.length <= lower, lower: Math.min(lower, best.length) }, lifts, feet, nodes);
}

// All sets of 1..feet treadles out of k, as arrays.
function subsets(k, feet) {
  const out = [];
  const go = (from, got) => {
    if (got.length) out.push(got);
    if (got.length < feet) for (let i = from; i < k; i++) go(i + 1, [...got, i]);
  };
  go(0, []);
  return out.sort((a, b) => a.length - b.length);
}

function exact(want, feet, k, budget) {
  const subs = subsets(k, feet);
  const T = Array(k).fill(-1);           // -1 is every shaft
  const users = Array.from({ length: k }, () => []); // lifts pressing each treadle
  const placed = new Map();              // lift -> its set of treadles
  let nodes = 0, out = false;
  const fits = (lift, S) => {
    // unused treadles are interchangeable: take them lowest number first
    let fresh = -1;
    for (const t of S) if (!users[t].length) { if (fresh < 0) { for (let i = 0; i < t; i++) if (!users[i].length) return false; } else for (let i = fresh + 1; i < t; i++) if (!users[i].length) return false; fresh = t; }
    let u = 0;
    for (const t of S) u |= T[t] & lift;
    if (u !== lift) return false;
    for (const t of S) for (const l of users[t]) {
      let v = 0;
      for (const x of placed.get(l)) v |= S.includes(x) ? T[x] & lift : T[x];
      if (v !== l) return false;
    }
    return true;
  };
  const go = () => {
    if (placed.size === want.length) return true;
    if (++nodes > budget) { out = true; return false; }
    let pick = null, options = null;
    for (const l of want) {
      if (placed.has(l)) continue;
      const o = subs.filter(S => fits(l, S));
      if (!o.length) return false;
      if (!options || o.length < options.length) { pick = l; options = o; if (o.length === 1) break; }
    }
    for (const S of options) {
      const old = S.map(t => T[t]);
      S.forEach(t => { T[t] &= pick; users[t].push(pick); });
      placed.set(pick, S);
      if (go()) return true;
      placed.delete(pick);
      S.forEach((t, i) => { T[t] = old[i]; users[t].pop(); });
      if (out) return false;
    }
    return false;
  };
  // each node looks at every lift and combination, so charge for that
  budget = Math.max(200, Math.floor(budget / Math.max(1, want.length * subs.length / 40)));
  const ok = go();
  return { treadles: ok ? T.filter((_, t) => users[t].length) : null, done: !out, nodes: nodes * Math.max(1, Math.ceil(want.length * subs.length / 40)) };
}

// Annealing over the same choice (who presses what), working down from one treadle per lift.
function heuristic(want, feet, lower, seed) {
  let a = seed >>> 0;
  const rand = () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 4294967296; };
  let best = want.slice();
  for (let k = Math.min(best.length - 1, 14); k >= lower; k--) {
    const subs = subsets(k, feet);
    let found = null;
    for (let run = 0; run < 6 && !found; run++) {
      const choice = want.map(() => Math.floor(rand() * subs.length));
      const cost = () => {
        const T = Array(k).fill(-1);
        want.forEach((l, i) => { for (const t of subs[choice[i]]) T[t] &= l; });
        let c = 0;
        want.forEach((l, i) => { let u = 0; for (const t of subs[choice[i]]) u |= T[t]; c += popcount(l & ~u); });
        return [c, T];
      };
      let [c, T] = cost();
      const steps = 2500;
      for (let s = 0; s < steps && c; s++) {
        const i = Math.floor(rand() * want.length), was = choice[i];
        choice[i] = Math.floor(rand() * subs.length);
        const [c2, T2] = cost();
        if (c2 <= c || rand() < Math.exp((c - c2) / (0.15 + 1.6 * (1 - s / steps)))) { c = c2; T = T2; } else choice[i] = was;
      }
      if (!c) { const used = new Set(choice.flatMap(j => subs[j])); found = T.filter((_, t) => used.has(t)); }
    }
    if (!found) break;
    best = found;
  }
  return best;
}

/** Which treadles (at most `feet`) make this lift, fewest first; null if none do. */
export function press(lift, treadles, feet) {
  if (!lift) return [];
  const use = treadles.map((t, i) => [t, i]).filter(([t]) => (t & lift) === t);
  for (let n = 1; n <= feet; n++) {
    const go = (made, from, got) => {
      if (made === lift) return got;
      if (got.length === n) return null;
      for (let i = from; i < use.length; i++) {
        if (n > 1 && (use[i][0] & ~made) === 0) continue;
        const r = go(made | use[i][0], i + 1, [...got, use[i][1]]);
        if (r) return r;
      }
      return null;
    };
    const r = go(0, 0, []);
    if (r) return r;
  }
  return null;
}

function finish(r, lifts, feet, nodes) {
  // number treadles by first use, so the treadling reads naturally
  const order = [];
  for (const l of lifts) for (const i of press(l, r.treadles, feet)) if (!order.includes(i)) order.push(i);
  const treadles = order.map(i => r.treadles[i]);
  return { treadles, presses: lifts.map(l => press(l, treadles, feet).sort((a, b) => a - b)), proved: r.proved, lower: r.lower, nodes };
}

const bits = (m, n) => Array.from({ length: n }, (_, i) => i).filter(i => (m >> i) & 1);

/**
 * Find a loom set-up for a cloth.
 * opts: feet (treadles pressed at once), rising, treadles / shafts (what the loom has), colours, title
 */
export function fitCloth(D, opts = {}) {
  const feet = opts.feet || 1, rising = opts.rising !== false;
  const cols = distinctColumns(D), rows = distinctRows(D);
  const shafts = cols.reps.length;
  const result = { shafts, lifts: rows.reps.length, feet, rising };
  if (shafts > 31) {
    result.draft = null;
    result.reason = `This cloth needs ${shafts} shafts, too many to tie to treadles; it wants a dobby or a drawloom.`;
  } else {
    const full = 2 ** shafts - 1;
    const masks = D.map(row => {
      let m = 0;
      cols.reps.forEach((e, s) => { if (row[e]) m |= 1 << s; });
      return rising ? m : full & ~m;
    });
    const sk = skeleton(masks, feet, opts);
    result.treadles = sk.treadles.length;
    result.proved = sk.proved;
    result.lower = sk.lower;
    result.mostPressed = Math.max(...sk.presses.map(p => p.length));
    result.draft = makeDraft({
      title: opts.title, notes: opts.notes, shafts, rising, threading: cols.classOf,
      tieup: sk.treadles.map(t => bits(t, shafts)), treadling: sk.presses,
      warpColors: opts.warpColors, weftColors: opts.weftColors,
    });
  }
  if (opts.shafts && shafts > opts.shafts) {
    result.fits = false;
    result.why = `It needs ${shafts} shafts and the loom has ${opts.shafts}. No threading can avoid that: ${shafts} ends all move differently.`;
  } else if (opts.treadles && result.draft) {
    if (result.treadles <= opts.treadles) result.fits = true;
    else if (result.lower > opts.treadles) {
      result.fits = false;
      result.why = `It needs ${result.proved ? '' : 'at least '}${result.lower} treadles pressing up to ${feet} at once, and the loom has ${opts.treadles}.`;
    } else {
      result.fits = null;
      result.why = `The best set-up found uses ${result.treadles} treadles; whether ${opts.treadles} could do was not settled.`;
    }
  } else if (opts.shafts && result.draft) result.fits = true;
  return result;
}

export function parseFeet(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 4) throw new HeddleError('--feet should be 1, 2, 3 or 4 treadles pressed at once.');
  return n;
}
