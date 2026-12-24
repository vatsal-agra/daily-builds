// The loom model.
//
// A drawdown is an array of picks (rows), each a Uint8Array over ends (columns); 1 = the warp end is on top.
// A draft says how a loom produces it:
//   threading[e]  shafts carrying end e (normally exactly one; WIF permits several, or none)
//   tieup[t]      shafts tied to treadle t
//   treadling[p]  treadles pressed on pick p
//   liftplan[p]   shafts raised on pick p (dobby and table looms; replaces tie-up and treadling)
//   rising        true: a treadle raises its shafts; false: it pulls them down (counterbalance, sinking shed)
// All shaft and treadle numbers are 0-based here and 1-based in every file and message.

export class HeddleError extends Error {}

export const MAX_THREADS = 4000;

export function makeDraft(f) {
  const d = {
    title: f.title || '',
    notes: f.notes || '',
    shafts: f.shafts,
    threading: f.threading.map(s => (Array.isArray(s) ? s.slice() : [s])),
    tieup: f.liftplan ? [] : (f.tieup || []).map(t => t.slice()),
    treadling: f.liftplan ? null : (f.treadling || []).map(t => (Array.isArray(t) ? t.slice() : [t])),
    liftplan: f.liftplan ? f.liftplan.map(l => l.slice()) : null,
    rising: f.rising !== false,
    warpColors: null,
    weftColors: null,
  };
  const ends = d.threading.length, picks = (d.liftplan || d.treadling).length;
  if (!ends || !picks) throw new HeddleError('A draft needs at least one end and one pick.');
  if (ends > MAX_THREADS || picks > MAX_THREADS) {
    throw new HeddleError(`This draft is ${ends} x ${picks} threads; the limit is ${MAX_THREADS} each way.`);
  }
  if (!Number.isInteger(d.shafts) || d.shafts < 1) throw new HeddleError('A draft needs at least one shaft.');
  const inRange = (list, n, what) => {
    for (const v of list) {
      if (!Number.isInteger(v) || v < 0 || v >= n) throw new HeddleError(`${what} ${v + 1} does not exist (there are ${n}).`);
    }
  };
  d.threading.forEach(s => inRange(s, d.shafts, 'Shaft'));
  d.tieup.forEach(s => inRange(s, d.shafts, 'Shaft'));
  if (d.liftplan) d.liftplan.forEach(s => inRange(s, d.shafts, 'Shaft'));
  else d.treadling.forEach(t => inRange(t, d.tieup.length, 'Treadle'));
  d.warpColors = stretchColors(f.warpColors, ends, '#f2ead8');
  d.weftColors = stretchColors(f.weftColors, picks, '#27476e');
  return d;
}

/** Repeat a colour sequence to length n. */
export function stretchColors(seq, n, fallback) {
  if (!seq || !seq.length) return Array(n).fill(fallback);
  return Array.from({ length: n }, (_, i) => seq[i % seq.length]);
}

/** Shafts standing raised on pick p, as a Uint8Array over shafts. */
export function shedOf(d, p) {
  const up = new Uint8Array(d.shafts);
  if (d.liftplan) {
    for (const s of d.liftplan[p]) up[s] = 1;
    return up;
  }
  for (const t of d.treadling[p]) for (const s of d.tieup[t]) up[s] = 1;
  if (!d.rising) for (let s = 0; s < d.shafts; s++) up[s] ^= 1;
  return up;
}

export function drawdown(d) {
  const picks = (d.liftplan || d.treadling).length;
  const rows = [];
  for (let p = 0; p < picks; p++) {
    const up = shedOf(d, p);
    rows.push(Uint8Array.from(d.threading, list => (list.some(s => up[s]) ? 1 : 0)));
  }
  return rows;
}

/** Build a draft directly from a drawdown: one shaft per distinct end, lifts per pick. */
export function draftFromCloth(D, opts = {}) {
  const { classOf, reps } = distinctColumns(D);
  return makeDraft({
    title: opts.title, notes: opts.notes, shafts: reps.length, threading: classOf,
    liftplan: D.map(row => reps.flatMap((e, s) => (row[e] ? [s] : []))),
    warpColors: opts.warpColors, weftColors: opts.weftColors,
  });
}

export function distinctColumns(D) {
  const seen = new Map(), classOf = [], reps = [];
  for (let e = 0; e < D[0].length; e++) {
    let k = '';
    for (const row of D) k += row[e];
    if (!seen.has(k)) { seen.set(k, reps.length); reps.push(e); }
    classOf.push(seen.get(k));
  }
  return { classOf, reps };
}

export function distinctRows(D) {
  const seen = new Map(), classOf = [], reps = [];
  D.forEach((row, p) => {
    const k = row.join('');
    if (!seen.has(k)) { seen.set(k, reps.length); reps.push(p); }
    classOf.push(seen.get(k));
  });
  return { classOf, reps };
}

/** The same loom set-up expressed as a lift plan. */
export function toLiftplan(d) {
  if (d.liftplan) return d;
  const liftplan = d.treadling.map((_, p) => [...shedOf(d, p)].flatMap((u, s) => (u ? [s] : [])));
  return makeDraft({ ...d, liftplan });
}

/** Repeat a draft across and down. */
export function tileDraft(d, across, down) {
  const rep = (a, n) => Array.from({ length: a.length * n }, (_, i) => a[i % a.length]);
  return makeDraft({
    ...d, threading: rep(d.threading, across),
    treadling: d.treadling && rep(d.treadling, down), liftplan: d.liftplan && rep(d.liftplan, down),
    warpColors: rep(d.warpColors, across), weftColors: rep(d.weftColors, down),
  });
}

/** Turn a cloth a quarter: warp becomes weft, so "warp on top" becomes "weft on top". */
export function turnCloth(D) {
  return Array.from({ length: D[0].length }, (_, e) => Uint8Array.from(D, row => row[e] ^ 1));
}

/** The back of the cloth, turned over like a page. */
export function backOf(D) {
  return D.map(row => Uint8Array.from(row, v => v ^ 1).reverse());
}

export function parseGrid(text) {
  const lines = text.split(/\r?\n/).map(l => l.replace(/\s+/g, '')).filter(l => l && !l.startsWith('//'));
  if (!lines.length) throw new HeddleError('The grid is empty.');
  const w = lines[0].length;
  return lines.map((l, i) => {
    if (l.length !== w) throw new HeddleError(`Row ${i + 1} of the grid has ${l.length} cells; row 1 has ${w}.`);
    return Uint8Array.from(l, c => {
      if ('#1Xx/'.includes(c)) return 1;
      if ('.0-o'.includes(c)) return 0;
      throw new HeddleError(`Unexpected "${c}" in row ${i + 1}. Use # for warp on top and . for weft on top.`);
    });
  });
}

export function gridText(D) {
  return D.map(r => Array.from(r, v => (v ? '#' : '.')).join('')).join('\n');
}
