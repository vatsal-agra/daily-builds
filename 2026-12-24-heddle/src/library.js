import { HeddleError, draftFromCloth, makeDraft } from './draft.js';

// Weave notation. Every weave here is generated from its rule, never stored as a picture.

const mod = (a, n) => ((a % n) + n) % n;
const grid = (picks, ends, f) => Array.from({ length: picks }, (_, p) => Uint8Array.from({ length: ends }, (_, e) => (f(p, e) ? 1 : 0)));

export function parseTwill(text) {
  const parts = text.split('/').map(Number);
  if (parts.length < 2 || parts.length % 2 || parts.some(x => !Number.isInteger(x) || x < 1)) {
    throw new HeddleError(`"${text}" is not a twill. Write over/under pairs, such as 2/2 or 3/1/1/3.`);
  }
  const line = [];
  parts.forEach((len, i) => { for (let k = 0; k < len; k++) line.push(i % 2 ? 0 : 1); });
  if (line.length > 64) throw new HeddleError(`A ${line.length}-shaft twill is beyond the 64-shaft limit.`);
  return line;
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
export function satinCounters(n) {
  const out = [];
  for (let k = 2; k < n - 1; k++) if (gcd(k, n) === 1) out.push(k);
  return out;
}

// A straight or pointed threading with a twill tie-up: the everyday loom set-up.
function twillDraft(line, threading, treadling, title, colours = {}) {
  const n = line.length;
  return makeDraft({
    title, shafts: n, threading, treadling,
    tieup: Array.from({ length: n }, (_, t) => line.flatMap((v, i) => (v ? [mod(t - i, n)] : [])).sort((a, b) => a - b)),
    ...colours,
  });
}
const straight = n => Array.from({ length: n }, (_, i) => i);
const point = n => [...straight(n), ...straight(n).slice(1, -1).reverse()];

const DARK = '#1f3352', LIGHT = '#efe6d2', RED = '#a8322a', GOLD = '#c9962f';
const stripes = (...pairs) => pairs.flatMap(([c, n]) => Array(n).fill(c));

const int = (v, name, lo, hi, dflt) => {
  if (v === undefined && dflt !== undefined) return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new HeddleError(`${name} should be a whole number from ${lo} to ${hi}.`);
  return n;
};

export const LIBRARY = [
  { name: 'plain', usage: 'plain', about: 'over one, under one', make: () => twillDraft([1, 0], straight(2), straight(2), 'Plain weave') },
  { name: 'twill', usage: 'twill 2/2', about: 'diagonal lines; any over/under list', make: a => {
    const line = parseTwill(a[0] || '2/2'), n = line.length;
    return twillDraft(line, straight(n), straight(n), `${a[0] || '2/2'} twill`);
  } },
  { name: 'point', usage: 'point 2/2', about: 'pointed twill: the diagonal turns back across the cloth', make: a => {
    const line = parseTwill(a[0] || '2/2'), n = line.length;
    return twillDraft(line, n > 2 ? point(n) : straight(n), straight(n), `${a[0] || '2/2'} pointed twill`);
  } },
  { name: 'diamond', usage: 'diamond 1/3', about: 'the diagonal turns back both ways', make: a => {
    const line = parseTwill(a[0] || '1/3'), n = line.length;
    return twillDraft(line, n > 2 ? point(n) : straight(n), n > 2 ? point(n) : straight(n), `${a[0] || '1/3'} diamond twill`);
  } },
  { name: 'herringbone', usage: 'herringbone 2/2 8', about: 'broken reversals every so many ends', make: a => {
    const line = parseTwill(a[0] || '2/2'), n = line.length;
    const w = int(a[1], 'The herringbone width', 2, 200, 2 * n);
    const up = Array.from({ length: w }, (_, i) => i % n);
    // the return begins half a repeat away, which breaks the line instead of making a point
    const start = mod(up[w - 1] + Math.floor(n / 2), n);
    return twillDraft(line, [...up, ...Array.from({ length: w }, (_, i) => mod(start - i, n))], straight(n), `${a[0] || '2/2'} herringbone`);
  } },
  { name: 'satin', usage: 'satin 8 3', about: 'shafts and counter; long floats, scattered ties', make: a => sateen(a, true) },
  { name: 'sateen', usage: 'sateen 5 2', about: 'satin seen from the weft side', make: a => sateen(a, false) },
  { name: 'basket', usage: 'basket 2', about: 'plain weave with threads in groups', make: a => {
    const k = int(a[0], 'The basket size', 2, 32, 2);
    return draftFromCloth(grid(2 * k, 2 * k, (p, e) => (Math.floor(p / k) + Math.floor(e / k)) % 2 === 0), { title: `${k}/${k} basket` });
  } },
  { name: 'waffle', usage: 'waffle 5', about: 'floats build square cells', make: a => {
    const n = int(a[0], 'Waffle shafts', 4, 16, 5), t = point(n), m = t.length;
    // diamond outlines, with every other diamond filled by warp floats and the rest left to weft floats
    const C = grid(m, m, (p, e) => t[e] + t[p] === n - 1 || t[e] + t[p] <= n - 3);
    return draftFromCloth(C, { title: `${n}-shaft waffle` });
  } },
  { name: 'doubleweave', usage: 'doubleweave', about: 'two separate plain cloths at once', make: () =>
    double(() => true, 1, 1, 'Double plain weave') },
  { name: 'doubleblocks', usage: 'doubleblocks 4', about: 'two cloths that change places in squares, which joins them', make: a => {
    const k = int(a[0], 'The block size', 1, 32, 4);
    return double((p, e) => (Math.floor(p / k) + Math.floor(e / k)) % 2 === 0, 2 * k, 2 * k, 'Double weave blocks');
  } },
  { name: 'houndstooth', usage: 'houndstooth', about: '2/2 twill, four dark and four light both ways', make: () =>
    colourTwill('2/2', stripes([DARK, 4], [LIGHT, 4]), 'Houndstooth') },
  { name: 'shepherd', usage: 'shepherd', about: "shepherd's check: 2/2 twill, six and six", make: () =>
    colourTwill('2/2', stripes([DARK, 6], [LIGHT, 6]), "Shepherd's check") },
  { name: 'logcabin', usage: 'logcabin 8', about: 'plain weave that seems to turn: dark/light order flips', make: a => {
    const k = int(a[0], 'The block size', 2, 64, 8);
    const seq = [];
    for (let b = 0; b < 2; b++) for (let i = 0; i < k; i++) seq.push((i + b) % 2 ? LIGHT : DARK);
    return twillDraft([1, 0], seq.map((_, i) => i % 2), seq.map((_, i) => i % 2), 'Log cabin', { warpColors: seq, weftColors: seq });
  } },
  { name: 'tartan', usage: 'tartan "B8 R2 B8 Y2"', about: 'stripes as letter and count: B R Y W K G N L O P', make: a => {
    const seq = parseSett(a.length ? a.join(' ') : 'B16 K2 B2 K2 B2 K8 G8 R2 G8 K8 B8 K2 B2');
    return colourTwill('2/2', seq, 'Tartan');
  } },
];

const LETTERS = { B: DARK, R: RED, Y: GOLD, W: LIGHT, K: '#1b1a1c', G: '#2e5b41', N: '#8a8780', L: '#6f93b8', O: '#c8642b', P: '#5d3a63' };

export function parseSett(text) {
  const half = [];
  for (const tok of text.trim().split(/[\s,]+/)) {
    const m = /^([A-Za-z])\/?(\d+)$/.exec(tok);
    if (!m || !LETTERS[m[1].toUpperCase()] || +m[2] < 1) {
      throw new HeddleError(`"${tok}" is not a tartan stripe. Use a letter (${Object.keys(LETTERS).join(' ')}) and a count, such as B8.`);
    }
    half.push([LETTERS[m[1].toUpperCase()], +m[2]]);
  }
  // a sett reads to its last stripe (the pivot) and back, without repeating either pivot
  const seq = stripes(...half, ...half.slice(1, -1).reverse());
  if (seq.length > 1000) throw new HeddleError('That sett is over 1,000 threads.');
  return seq;
}

function colourTwill(tw, seq, title) {
  const line = parseTwill(tw), n = line.length;
  let len = seq.length;
  while (len % n) len += seq.length;
  const colours = Array.from({ length: len }, (_, i) => seq[i % seq.length]);
  const t = colours.map((_, i) => i % n);
  return twillDraft(line, t, t, title, { warpColors: colours, weftColors: colours });
}

function sateen(a, warpFaced) {
  const n = int(a[0], 'The number of shafts', 3, 64, a.length ? undefined : 5);
  const ks = satinCounters(n);
  if (!ks.length) {
    throw new HeddleError(`There is no regular satin on ${n} shafts: the counter must share no factor with ${n} and not be 1 or ${n - 1}, which would make a twill.`);
  }
  const k = a[1] === undefined ? ks[0] : int(a[1], 'The counter', 1, n - 1);
  if (!ks.includes(k)) throw new HeddleError(`Counter ${k} does not make a satin on ${n} shafts. Possible counters: ${ks.join(', ')}.`);
  const tie = p => mod(p * k, n);
  return makeDraft({
    title: `${n}-shaft ${warpFaced ? 'satin' : 'sateen'}, counter ${k}`, shafts: n, threading: straight(n), treadling: straight(n),
    tieup: straight(n).map(p => (warpFaced ? straight(n).filter(s => s !== tie(p)) : [tie(p)])),
  });
}

// Threads alternate between cloth A and cloth B; where aOnTop, A is the upper layer.
function double(aOnTop, blockEnds, blockPicks, title) {
  const E = 4 * blockEnds, P = 4 * blockPicks;
  const C = grid(P, E, (p, e) => {
    const ce = e % 2, cp = p % 2, top = aOnTop(Math.floor(p / 4), Math.floor(e / 4)) ? 0 : 1;
    if (ce === cp) return (Math.floor(e / 2) + Math.floor(p / 2)) % 2 === 0; // plain weave inside a layer
    return ce === top; // between layers the upper cloth's thread is on top
  });
  const colours = Array.from({ length: 2 }, (_, i) => (i ? LIGHT : RED));
  return draftFromCloth(C, { title, warpColors: colours, weftColors: colours });
}

/** Build a draft from words such as "twill 2/2" or "satin 8 3". */
export function fromSpec(text) {
  const [name, ...args] = text.trim().split(/\s+/);
  const item = LIBRARY.find(l => l.name === (name || '').toLowerCase());
  if (!item) throw new HeddleError(`No weave called "${name}". Known weaves: ${LIBRARY.map(l => l.name).join(', ')}.`);
  return item.make(args);
}
