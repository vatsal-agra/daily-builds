// Compositions: the calling language, and the prover that rings them row by row.
import { RingingError, rounds, permute, formatRow, isRounds, order, SYMBOLS } from './row.js';
import { callsFor } from './calls.js';

export const MAX_ROWS = 400000;
const POSITIONS = 'HWMIBFV';

/**
 * Grammar:
 *   touch := item*      item := [count] unit      unit := '(' touch ')' | step
 *   step  := p | - (a bob) | b | s | any call letter
 *          | [call] W/H/M/I/B/F/V   (call when the tenor will arrive at that calling position)
 *          | <method name>          (change method from the next lead)
 */
export function parseTouch(src) {
  const s = src;
  let i = 0;
  const fail = (msg, at = i) => { throw new RingingError(`${msg}\n  ${s}\n  ${' '.repeat(at)}^`); };
  let size = 0;
  const grow = (k) => { size += k; if (size > MAX_ROWS) fail('that composition is absurdly long'); };
  const seq = (depth) => {
    const out = [];
    for (;;) {
      while (/[\s,.]/.test(s[i] ?? '')) i++;
      if (i >= s.length) { if (depth) fail('missing ")"'); return out; }
      if (s[i] === ')') { if (!depth) fail('unexpected ")"'); return out; }
      const start = i;
      let count = null;
      const m = /^\d+/.exec(s.slice(i));
      if (m) {
        count = +m[0]; i += m[0].length;
        if (count < 1) fail('a repeat count must be at least 1', start);
        if (count > 10000) fail('repeat count too large', start);
        while (/[\s*x×]/.test(s[i] ?? '')) i++;
      }
      let unit;
      const c = s[i];
      if (c === undefined) fail('a number must be followed by something to repeat', start);
      if (c === '(') {
        i++; unit = seq(depth + 1); i++;
        if (!unit.length) fail('empty brackets', start);
      } else if (c === '<') {
        const end = s.indexOf('>', i);
        if (end < 0) fail('missing ">"');
        unit = [{ method: s.slice(i + 1, end).trim() }];
        i = end + 1;
      } else if (POSITIONS.includes(c)) {
        unit = [{ call: 'b', at: c }]; i++;
      } else if (/[a-z-]/.test(c)) {
        const call = c === '-' ? 'b' : c;
        i++;
        if (s[i] && POSITIONS.includes(s[i]) && call !== 'p') { unit = [{ call, at: s[i] }]; i++; } else unit = [{ call }];
      } else fail(`"${c}" is not a call`);
      const times = count ?? 1;
      grow(unit.length * times);
      for (let k = 0; k < times; k++) out.push(...unit);
    }
  };
  const out = seq(0);
  if (!out.length) throw new RingingError('empty composition');
  return out;
}

/** Calling position named by the place the tenor reaches at the lead head (even stages). */
export function positionName(place, n) {
  if (place === n - 1) return 'H';
  if (place === n - 2) return 'W';
  if (n >= 8 && place === n - 3) return 'M';
  return { 1: 'I', 2: 'B', 3: 'F', 4: 'V' }[place] ?? null;
}

/**
 * Ring a composition from rounds and check it.
 * options.resolve(name) finds methods for <Name>; options.custom overrides calls.
 */
export function prove(method, touch, options = {}) {
  const program = typeof touch === 'string' ? parseTouch(touch) : touch;
  const n = method.stage;
  const custom = options.custom ?? {};
  const cache = new Map();
  const setup = (m) => {
    if (m.stage !== n) throw new RingingError(`${m.title ?? m.notation} is on ${m.stage} bells, not ${n}`);
    return { method: m, ...callsFor(m, custom) };
  };
  let cur = setup(method);
  let pc = 0;
  let row = rounds(n);
  const rows = [row];
  const calls = [];      // {row: index of the first affected row, call, at?}
  const leads = [{ start: 0, method: cur.method, head: formatRow(row) }];
  let sinceCall = 0; let round = false; let i = 0;
  const positional = program.some((p) => p.at);
  if (positional && n % 2) throw new RingingError('calling positions (W, H, M...) need an even stage; use p, b and s instead');

  const switchMethod = () => {
    while (pc < program.length && program[pc].method !== undefined) {
      const name = program[pc++].method;
      if (!cache.has(name)) {
        if (!options.resolve) throw new RingingError('spliced methods need a method library');
        cache.set(name, setup(options.resolve(name, n)));
      }
      cur = cache.get(name);
    }
  };
  switchMethod();
  leads[0].method = cur.method;

  let tail = null; // changes still to ring once the calls have run out
  while (!round) {
    const L = cur.method.length;
    let replacement = null;
    let point = cur.points.find((p) => p >= i) ?? null;
    // Is a call window opening here? Windows differ in length per call, so look at the next instruction.
    const next = program[pc];
    if (next && next.call !== undefined && point !== null) {
      const isPlain = next.call === 'p';
      const body = isPlain ? [cur.method.changes[point]] : cur.calls[next.call];
      if (!body) {
        const have = Object.keys(cur.calls).join(', ') || 'none';
        throw new RingingError(`${cur.method.title ?? 'this method'} has no call "${next.call}" (available: ${have}). Define one with --bob, --single or --call`);
      }
      if (i === point - body.length + 1) {
        if (next.at) {
          let r = row;
          for (const c of body) r = permute(r, c.perm);
          if (positionName(r.indexOf(n - 1), n) === next.at) { replacement = body; sinceCall = 0; }
          else if (++sinceCall > 4 * n) throw new RingingError(`the tenor never reaches ${next.at} for call ${calls.length + 1} (${next.call}${next.at})`);
        } else replacement = body;
        if (replacement) {
          pc += 1;
          if (!isPlain) calls.push({ row: rows.length, call: next.call, at: next.at ?? null, lead: leads.length - 1 });
        }
      }
    }
    const todo = replacement ?? [cur.method.changes[i]];
    for (const c of todo) {
      row = permute(row, c.perm);
      rows.push(row);
      i += 1;
      if (isRounds(row)) { round = true; break; }
      if (tail !== null) tail -= 1;
    }
    if (rows.length > MAX_ROWS) throw new RingingError(`gave up after ${MAX_ROWS} rows without coming round`);
    if (round) break;
    if (i === L) {
      i = 0;
      switchMethod();
      if (pc < program.length || tail !== 0) leads.push({ start: rows.length - 1, method: cur.method, head: formatRow(row) });
    }
    if (pc >= program.length && tail === null) {
      // Calling positions run on to the end of the course; plain call strings stop at the end of the division.
      const at = cur.points.at(-1);
      tail = positional ? cur.method.length * cur.method.leadsInCourse : at === L - 1 ? (i === 0 ? 0 : L - i) : L - 1 - at;
    }
    if (tail !== null && tail <= 0) break;
  }
  if (leads.length > 1 && leads.at(-1).start === rows.length - 1) leads.pop();

  // Truth: every row once. The opening rounds is not counted; the closing one is.
  const seen = new Map();
  const repeats = [];
  for (let k = 1; k < rows.length; k++) {
    const key = formatRow(rows[k]);
    if (seen.has(key)) repeats.push({ row: key, first: seen.get(key), again: k });
    else seen.set(key, k);
  }
  const length = rows.length - 1;
  const result = {
    stage: n, length, comesRound: round, true: round && repeats.length === 0, repeats, rows, leads, calls,
    unused: program.slice(pc).filter((p) => p.call !== undefined).length,
    end: formatRow(row),
  };
  if (!round) result.partsNeeded = order(row);
  return result;
}

/** Turn a flat string of calls into something short: "ppbppbppb" → "3(2pb)". */
export function compactCalls(str) {
  const best = new Map();
  const solve = (t) => {
    if (t.length <= 1) return t;
    if (best.has(t)) return best.get(t);
    // Whole-string repeat first.
    for (let d = 1; d <= t.length / 2; d++) {
      if (t.length % d === 0 && t === t.slice(0, d).repeat(t.length / d)) {
        const inner = solve(t.slice(0, d));
        const r = d === 1 ? `${t.length}${inner}` : `${t.length / d}(${inner})`;
        best.set(t, r); return r;
      }
    }
    // Otherwise group runs of equal calls.
    const r = t.replace(/(.)\1+/g, (m, c) => `${m.length}${c}`);
    best.set(t, r); return r;
  };
  return solve(str);
}

export { SYMBOLS };
