// Siteswap notation: text -> events -> throws, with reasons when it cannot work.
//
// Hands are numbered 0 = right, 1 = left. Asynchronous patterns throw one hand per
// beat (right on even beats). Synchronous patterns throw both hands on even beats.

export const HAND_NAMES = ['right', 'left'];
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
export const MAX_JUGGLERS = 6;
export const MAX_PERIOD = 400;

export class PatternError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = 'PatternError';
    Object.assign(this, detail);
  }
}

export const digit = (h) => DIGITS[h];

/** Text -> { sync, jugglers, beats: rows[juggler][k] } with source positions. */
export function parsePattern(text) {
  if (typeof text !== 'string') throw new PatternError('A pattern must be text.');
  const src = text.toLowerCase();
  if (!src.trim()) throw new PatternError('Type a pattern, for example 531.', { at: 0 });
  let i = 0;
  const skip = () => { while (i < src.length && /\s/.test(src[i])) i++; };
  const fail = (msg, at = i) => { throw new PatternError(msg, { at }); };
  let passing = false;
  let sync = null;

  const readThrow = (inSync) => {
    skip();
    const c = src[i];
    const h = c === undefined ? -1 : DIGITS.indexOf(c);
    if (h < 0) fail(c === undefined ? 'The pattern stops where a throw is expected.' : `"${c}" is not a throw.`);
    if (inSync && c === 'x') fail('"x" must follow a number.');
    if (passing && c === 'p') fail('"p" must follow a number.');
    const at = i++;
    const t = { h, cross: false, pass: null, at };
    for (;;) {
      if (inSync && src[i] === 'x' && !t.cross) { t.cross = true; i++; }
      else if (passing && src[i] === 'p' && t.pass === null) {
        i++;
        t.pass = -1;
        // "3p2" names juggler 2. In solo-digit rows that is ambiguous only with three or
        // more jugglers, where the number is compulsory.
        if (jugglerCount > 2) {
          if (!/[1-9]/.test(src[i] || '')) fail('With three or more jugglers say who catches: 3p2 is a 3 to juggler 2.');
          t.pass = +src[i] - 1; i++;
        }
      } else break;
    }
    if (inSync && h % 2) fail(`Both hands throw together here, so every number must be even; ${c} is odd.`, at);
    if (h === 0 && (t.cross || t.pass !== null)) fail('0 means an empty hand, so it cannot cross or be passed.', at);
    return t;
  };
  const readHand = (inSync) => {
    skip();
    if (src[i] !== '[') return [readThrow(inSync)];
    const open = i++;
    const list = [];
    for (;;) {
      skip();
      if (i >= src.length) fail('This "[" is never closed.', open);
      if (src[i] === ']') { i++; break; }
      list.push(readThrow(inSync));
    }
    if (!list.length) fail('"[]" is empty; write 0 for an empty hand.', open);
    if (list.length > 1 && list.some((t) => t.h === 0)) fail('A 0 cannot be part of a multiplex.', open);
    return list;
  };
  const readRow = (ends) => {
    const row = [];
    let rowSync = null;
    skip();
    while (i < src.length && !ends.includes(src[i])) {
      const isPair = src[i] === '(';
      if (src[i] === '*') {
        if (!rowSync) fail('"*" repeats a two-handed pattern with hands swapped; it needs pairs like (4,2x).');
        i++; skip();
        if (i < src.length && !ends.includes(src[i])) fail('"*" must come last.');
        const n = row.length;
        for (let k = 0; k < n; k++) row.push({ pair: [row[k].pair[1], row[k].pair[0]] });
        break;
      }
      if (rowSync === null) rowSync = isPair;
      if (rowSync !== isPair) fail('Two-handed pairs like (4,4) and single throws cannot be mixed.');
      if (isPair) {
        const open = i++;
        const left = readHand(true); skip();
        if (src[i] !== ',') fail(i >= src.length ? 'This "(" is never closed.' : 'A pair needs a comma: (left,right).', i >= src.length ? open : i);
        i++;
        const right = readHand(true); skip();
        if (src[i] !== ')') fail(i >= src.length ? 'This "(" is never closed.' : 'Expected ")" here.', i >= src.length ? open : i);
        i++;
        row.push({ pair: [left, right] });
      } else row.push({ hand: readHand(false) });
      skip();
    }
    if (!row.length) fail('There are no throws here.');
    if (sync === null) sync = rowSync;
    if (sync !== rowSync) fail('Every juggler must use the same kind of timing.');
    return row;
  };

  skip();
  let rows;
  let jugglerCount = 1;
  if (src[i] === '<') {
    passing = true;
    jugglerCount = (src.match(/\|/g) || []).length + 1;
    if (jugglerCount > MAX_JUGGLERS) fail(`At most ${MAX_JUGGLERS} jugglers are supported.`);
    const open = i++;
    rows = [];
    for (;;) {
      rows.push(readRow('|>'));
      if (i >= src.length) fail('This "<" is never closed.', open);
      if (src[i++] === '>') break;
    }
    skip();
    if (i < src.length) fail('Nothing may follow ">".');
    if (rows.length < 2) fail('Passing needs at least two jugglers: <3p|3p>.', open);
    const n = rows[0].length;
    const odd = rows.findIndex((r) => r.length !== n);
    if (odd > 0) fail(`Juggler ${odd + 1} has ${rows[odd].length} beat${rows[odd].length === 1 ? '' : 's'} but juggler 1 has ${n}.`, open);
    rows.forEach((row, j) => row.forEach((b) => (b.pair ? b.pair.flat() : b.hand).forEach((t) => {
      if (t.pass === null) return;
      if (t.pass === -1) t.pass = 1 - j;
      if (t.pass >= rows.length) fail(`There is no juggler ${t.pass + 1}.`, t.at);
      if (t.pass === j) fail(`Juggler ${j + 1} cannot pass to themselves.`, t.at);
    })));
  } else rows = [readRow('')];
  const n = rows[0].length * (sync ? 2 : 1);
  if (n > MAX_PERIOD) fail(`Patterns are limited to ${MAX_PERIOD} beats.`, 0);
  return { text: text.trim(), sync, jugglers: rows.length, passing, rows, period: n };
}

const throwText = (t, jugglers) => digit(t.h) + (t.cross ? 'x' : '') +
  (t.pass === null || t.pass === undefined ? '' : jugglers > 2 ? `p${t.pass + 1}` : 'p');
const handText = (list, n) => (list.length === 1 ? throwText(list[0], n) : `[${list.map((t) => throwText(t, n)).join('')}]`);

/** Parsed pattern -> canonical text ("*" is written out). */
export function formatPattern(p) {
  const rows = p.rows.map((row) => row.map((b) => (b.pair
    ? `(${handText(b.pair[0], p.jugglers)},${handText(b.pair[1], p.jugglers)})`
    : handText(b.hand, p.jugglers))).join(''));
  return p.passing ? `<${rows.join('|')}>` : rows[0];
}

/** Text from a list of async beats; each beat is an array of heights. */
export const beatsToText = (beats) => beats.map((b) => (b.length === 0 ? '0' : b.length === 1 ? digit(b[0]) : `[${b.map(digit).join('')}]`)).join('');

/**
 * Compile to a full spatial cycle. An odd asynchronous pattern swaps hands every time
 * round, so its cycle is two periods long.
 */
function expand(p) {
  const cycle = p.sync ? p.period : p.period % 2 ? p.period * 2 : p.period;
  const throws = [];
  for (let beat = 0; beat < cycle; beat += p.sync ? 2 : 1) {
    const k = (p.sync ? beat / 2 : beat) % p.rows[0].length;
    for (let j = 0; j < p.jugglers; j++) {
      const cell = p.rows[j][k];
      const hands = p.sync ? [[1, cell.pair[0]], [0, cell.pair[1]]] : [[beat % 2, cell.hand]];
      for (const [hand, list] of hands) {
        list.forEach((t, slot) => {
          if (t.h === 0) return;
          const toBeat = beat + t.h;
          const toJ = t.pass === null ? j : t.pass;
          const toHand = p.sync ? (t.cross ? 1 - hand : hand) : toBeat % 2;
          throws.push({
            id: throws.length, beat, j, hand, h: t.h, toBeat, toJ, toHand, slot, at: t.at,
            key: `${beat % p.period}.${j}.${p.sync ? hand : 0}`,
            hold: t.h === 2 && toJ === j && toHand === hand,
          });
        });
      }
    }
  }
  return { cycle, throws };
}

const siteKey = (beat, j, hand, cycle) => `${((beat % cycle) + cycle) % cycle}.${j}.${hand}`;

/** Why the pattern cannot be juggled, or null. */
export function findFault(p, x = expand(p)) {
  const out = new Map(); const inn = new Map();
  for (const t of x.throws) {
    const a = siteKey(t.beat, t.j, t.hand, x.cycle); const b = siteKey(t.toBeat, t.toJ, t.toHand, x.cycle);
    if (!out.has(a)) out.set(a, []);
    out.get(a).push(t);
    if (!inn.has(b)) inn.set(b, []);
    inn.get(b).push(t);
  }
  const who = (t) => (p.jugglers > 1 ? `juggler ${t.toJ + 1}'s ` : 'the ');
  const name = (t) => `the ${digit(t.h)} thrown${p.jugglers > 1 ? ` by juggler ${t.j + 1}` : ''} on beat ${(t.beat % p.period) + 1}${p.sync ? ` (${HAND_NAMES[t.hand]})` : ''}`;
  const avg = x.throws.reduce((s, t) => s + t.h, 0) / x.cycle;
  for (const [site, list] of inn) {
    const room = (out.get(site) || []).length;
    if (list.length > room) {
      const t = list[0];
      const tally = new Map(); for (const q of list) tally.set(name(q), (tally.get(name(q)) || 0) + 1);
      const names = [...tally].map(([w, n]) => (n > 1 ? w.replace(/^the (.) thrown/, `${['', '', 'two', 'three', 'four', 'five'][n] || n} throws of $1`) : w));
      const landing = (t.toBeat % p.period) + 1;
      const msg = room === 0
        ? `${names.join(' and ')} land${list.length > 1 ? '' : 's'} in ${who(t)}${HAND_NAMES[t.toHand]} hand on beat ${landing}, where the pattern says the hand is empty (0).`
        : `${names.join(' and ')} ${list.length > 2 ? 'all' : 'both'} land in ${who(t)}${HAND_NAMES[t.toHand]} hand on beat ${landing}, which only throws ${room}.`;
      return { kind: 'landing', message: msg[0].toUpperCase() + msg.slice(1), average: avg, at: list.map((q) => q.at) };
    }
  }
  // Total in equals total out, so an unfilled site always comes with an overfull one.
  return null;
}

/** Full compile. Throws PatternError if the pattern is impossible. */
export function compile(input) {
  const p = typeof input === 'string' ? parsePattern(input) : input;
  const { cycle, throws } = expand(p);
  const fault = findFault(p, { cycle, throws });
  if (fault) throw new PatternError(fault.message, { fault, parsed: p, at: fault.at[0] });
  // Link each arriving ball to a throw leaving the same hand on that beat. Balls that were
  // simply held come first so that a held ball stays held.
  const arrivals = new Map(); const leaves = new Map();
  for (const t of throws) {
    const a = siteKey(t.toBeat, t.toJ, t.toHand, cycle);
    if (!arrivals.has(a)) arrivals.set(a, []);
    arrivals.get(a).push(t);
    const b = siteKey(t.beat, t.j, t.hand, cycle);
    if (!leaves.has(b)) leaves.set(b, []);
    leaves.get(b).push(t);
  }
  for (const [site, list] of arrivals) {
    const go = [...leaves.get(site)].sort((a, b) => b.hold - a.hold || a.slot - b.slot);
    list.sort((a, b) => b.hold - a.hold || a.h - b.h || a.beat - b.beat).forEach((t, k) => { t.next = go[k].id; });
  }
  // Orbits: follow a ball until it repeats; an orbit of k cycles is shared by k balls.
  const seen = new Set(); const orbits = [];
  for (const t of throws) {
    if (seen.has(t.id)) continue;
    const path = []; let q = t; let beats = 0;
    while (!seen.has(q.id)) { seen.add(q.id); path.push(q.id); beats += q.h; q = throws[q.next]; }
    orbits.push({ throws: path, beats, balls: beats / cycle });
  }
  const balls = orbits.reduce((s, o) => s + o.balls, 0);
  let first = 0;
  for (const o of orbits) { o.firstBall = first; first += o.balls; for (const id of o.throws) throws[id].orbit = o; }
  return { ...p, parsed: p, cycle, throws, orbits, balls, maxHeight: throws.reduce((m, t) => Math.max(m, t.h), 0) };
}

/** Which balls are due where, seen from just before beat t. */
export function stateAt(c, beat) {
  const rows = [];
  const H = Math.max(c.maxHeight, 1);
  for (let j = 0; j < c.jugglers; j++) {
    const lanes = c.sync ? [[], []] : [[]];
    for (let k = 0; k < H; k++) lanes.forEach((l) => l.push(0));
    rows.push(lanes);
  }
  for (const t of c.throws) {
    // Copies of this throw are made at t.beat + m*cycle for every integer m.
    for (let b = t.beat + Math.floor((beat - 1 - t.beat) / c.cycle) * c.cycle; b + t.h >= beat; b -= c.cycle) {
      const k = b + t.h - beat;
      if (k >= 0) rows[t.toJ][c.sync ? 1 - t.toHand : 0][k]++;
    }
  }
  return rows;
}
export const stateText = (rows) => rows.map((lanes) => lanes.map((l) => l.map((n) => (n > 9 ? '+' : n)).join('')).join('/')).join(' | ');

/** States through one period, prime test and split into prime loops. */
export function analyse(c) {
  const step = c.sync ? 2 : 1;
  const states = [];
  for (let b = 0; b < c.period; b += step) states.push(stateText(stateAt(c, b)));
  const texts = c.rows[0].map((_, k) => {
    const cells = c.rows.map((row) => formatPattern({ ...c.parsed, passing: false, rows: [[row[k]]] }));
    return c.passing ? cells : cells[0];
  });
  // Walk round; whenever a state comes back, the loop since then is a prime pattern.
  const loops = []; const stack = [];
  const n = states.length;
  for (let k = 0; k < n; k++) {
    stack.push(k);
    const next = states[(k + 1) % n];
    const at = stack.findIndex((q) => states[q] === next);
    if (at >= 0) loops.push(stack.splice(at));
  }
  const joinLoop = (ks) => (c.passing ? `<${c.rows.map((_, j) => ks.map((k) => texts[k][j]).join('')).join('|')}>` : ks.map((k) => texts[k]).join(''));
  const ground = groundText(c);
  return {
    states, prime: loops.length === 1, loops: loops.map(joinLoop), ground: ground === null ? null : states.includes(ground),
    beatTexts: texts,
  };
}

/** The lowest state, defined for one juggler without multiplexing. */
function groundText(c) {
  if (c.jugglers > 1 || c.rows[0].some((b) => (b.pair || [b.hand]).some((l) => l.length > 1))) return null;
  const H = Math.max(c.maxHeight, 1);
  if (!c.sync) return Array.from({ length: H }, (_, k) => (k < c.balls ? 1 : 0)).join('');
  if (c.balls % 2) return null;
  const lane = Array.from({ length: H }, (_, k) => (k % 2 === 0 && k / 2 < c.balls / 2 ? 1 : 0)).join('');
  return `${lane}/${lane}`;
}

/** Valid patterns reached by changing as few numbers as possible (at most two). */
export function repair(p, limit = 6) {
  const cells = [];
  p.rows.forEach((row) => row.forEach((b) => (b.pair ? b.pair : [b.hand]).forEach((l) => l.forEach((t) => cells.push(t)))));
  const top = Math.max(p.sync ? 8 : 7, ...cells.map((t) => t.h));
  const step = p.sync ? 2 : 1;
  const found = [];
  const good = () => {
    if (cells.every((t) => t.h === 0)) return;
    if (!findFault(p)) found.push({ text: formatPattern(p), cost: cells.reduce((s, t, k) => s + Math.abs(t.h - orig[k]), 0) });
  };
  const orig = cells.map((t) => t.h);
  const legal = (t) => (t.cross || t.pass !== null || soloFalse(p, t) ? 1 : 0);
  const tryAll = (t, fn) => { const h = t.h; for (let v = legal(t) * step; v <= top; v += step) if (v !== h) { t.h = v; fn(); } t.h = h; };
  for (const t of cells) tryAll(t, good);
  if (!found.length && cells.length <= 16) {
    for (let a = 0; a < cells.length; a++) for (let b = a + 1; b < cells.length; b++) tryAll(cells[a], () => tryAll(cells[b], good));
  }
  found.sort((a, b) => a.cost - b.cost || (a.text < b.text ? -1 : 1));
  return [...new Set(found.map((f) => f.text))].slice(0, limit);
}
/** True when t sits in a multiplex, where 0 is not allowed. */
const soloFalse = (p, t) => p.rows.some((row) => row.some((b) => (b.pair || [b.hand]).some((l) => l.length > 1 && l.includes(t))));

/**
 * Exchange the landing sites of two throws: the move siteswap is named after. The result
 * is always valid as long as both throws still go forward in time.
 */
export function swapLandings(c, idA, idB) {
  const [a, b] = [c.throws[idA], c.throws[idB]];
  if (!a || !b) throw new PatternError('No such throw.');
  if (c.jugglers > 1) throw new PatternError('Swapping landings works for one juggler.');
  const base = (t) => ({ beat: t.beat % c.period, k: Math.floor((t.beat % c.period) / (c.sync ? 2 : 1)), slot: t.slot, hand: t.hand });
  const A = base(a); const B = base(b);
  if (A.k === B.k && A.slot === B.slot && (!c.sync || A.hand === B.hand)) throw new PatternError('Pick two different throws.');
  const p = JSON.parse(JSON.stringify(c.parsed)); // a real copy: "*" patterns share their pairs
  const cell = (q) => (c.sync ? p.rows[0][q.k].pair[1 - q.hand] : p.rows[0][q.k].hand)[q.slot];
  // Work with the drawn positions, so the swap is the one the reader can see.
  const ha = b.toBeat - a.beat; const hb = a.toBeat - b.beat;
  if (ha <= 0 || hb <= 0 || ha > 35 || hb > 35) throw new PatternError('That swap would need a ball to land before it is thrown.');
  Object.assign(cell(A), { h: ha, cross: c.sync && b.toHand !== a.hand });
  Object.assign(cell(B), { h: hb, cross: c.sync && a.toHand !== b.hand });
  return formatPattern(p);
}
