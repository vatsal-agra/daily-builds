import { HeddleError, drawdown } from './draft.js';
import { layers, repeatOf } from './structure.js';

// How close should the threads be, and how much yarn is that?
//
// Ashenhurst's rule: a yarn lies D diameters to the centimetre. In a repeat of R ends where the pick passes between
// the ends I times, the ends must leave room for those I crossings, so at most D * R / (R + I) ends fit.
// D is measured here as 0.9 * sqrt(yards per pound) per inch, his figure for spun yarn.

const YPP_PER_MKG = 0.4960546;
export const diametersPerCm = mPerKg => 0.9 * Math.sqrt(mPerKg * YPP_PER_MKG) / 2.54;

const crossings = line => line.reduce((s, v, i) => s + (v !== line[(i + line.length - 1) % line.length] ? 1 : 0), 0);

/** Closest possible sett in ends per cm. In a many-layered cloth the layers stack, so their setts add. */
export function fullestSett(D, mPerKg) {
  const C = repeatOf(D).cloth, d = diametersPerCm(mPerKg);
  let sum = 0;
  for (const l of layers(C)) {
    if (!l.woven) { if (l.ends.length) sum += d; continue; }
    const rows = l.picks.map(p => l.ends.map(e => C[p][e]));
    const I = rows.reduce((s, r) => s + crossings(r), 0) / rows.length, R = l.ends.length;
    sum += d * R / (R + I);
  }
  return sum;
}

export const FIRMNESS = { firm: 0.85, medium: 0.75, soft: 0.65 };

/**
 * o: width, length (cm, finished), yarn (metres per kg), firmness, sett and picks (per cm; default from the rule),
 *    shrink and takeup (fractions), waste (cm of warp the loom cannot weave)
 */
export function plan(draft, o) {
  const num = (k, lo, hi, dflt) => {
    const v = o[k] === undefined || o[k] === '' ? dflt : Number(o[k]);
    if (v === undefined) throw new HeddleError(`The ${k} is needed.`);
    if (!Number.isFinite(v) || v < lo || v > hi) throw new HeddleError(`The ${k} should be between ${lo} and ${hi}.`);
    return v;
  };
  const width = num('width', 1, 1000), length = num('length', 1, 100000);
  const yarn = num('yarn', 50, 200000), shrink = num('shrink', 0, 0.5, 0.1), takeup = num('takeup', 0, 0.5, 0.1);
  const waste = num('waste', 0, 500, 70), firmness = o.firmness || 'medium';
  if (!(firmness in FIRMNESS)) throw new HeddleError(`Firmness should be one of ${Object.keys(FIRMNESS).join(', ')}.`);
  const D = drawdown(draft), full = fullestSett(D, yarn);
  const sett = num('sett', 0.5, 200, Math.max(0.5, Math.round(full * FIRMNESS[firmness] * 2) / 2));
  const picksCm = num('picks', 0.5, 200, sett);

  const onLoomWidth = width / (1 - shrink);
  const unit = draft.threading.length;
  const ends = Math.round(onLoomWidth * sett), repeats = ends / unit;
  const woven = length / (1 - shrink);
  const warpEach = woven * (1 + takeup) + waste;           // cm of warp per end
  const picks = Math.round(woven * picksCm);
  const weftEach = onLoomWidth * (1 + takeup);             // cm of weft per pick

  const tally = new Map();
  const add = (c, key, cm) => {
    if (!tally.has(c)) tally.set(c, { colour: c, warp: 0, weft: 0 });
    tally.get(c)[key] += cm / 100;
  };
  const count = (total, n) => i => Math.floor(total / n) + (i < total % n ? 1 : 0);
  const ce = count(ends, unit), cp = count(picks, draft.weftColors.length);
  draft.warpColors.forEach((c, i) => add(c, 'warp', ce(i) * warpEach));
  draft.weftColors.forEach((c, i) => add(c, 'weft', cp(i) * weftEach));
  const heddles = Array(draft.shafts).fill(0);
  draft.threading.forEach((s, i) => s.forEach(x => { heddles[x] += ce(i); }));
  const colours = [...tally.values()].map(t => ({ ...t, total: t.warp + t.weft, grams: (t.warp + t.weft) / yarn * 1000 }));
  return {
    fullest: full, sett, picksCm, tooDense: sett > full, onLoomWidth, ends, repeats, picks, warpEach, weftEach, heddles, colours,
    metres: colours.reduce((s, c) => s + c.total, 0), grams: colours.reduce((s, c) => s + c.grams, 0),
  };
}
