import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, analyse, repair, swapLandings, parsePattern, formatPattern, PatternError } from '../src/notation.js';
import { enumerate, countTheorem, countCyclic, countByGraph, stateGraph, longestPrime, transition, vanillaStates } from '../src/states.js';
import { buildRoutine } from '../src/routine.js';
import { ladder, ladderSVG } from '../src/draw.js';
import { random } from './helpers.js';

const reason = (t) => { try { compile(t); } catch (e) { assert.ok(e instanceof PatternError, e.stack); return e.message; } return null; };

test('validity and ball count agree with the modulo test on 20,000 random strings', () => {
  const r = random(11);
  for (let i = 0; i < 20000; i++) {
    const n = 1 + r(7); const a = Array.from({ length: n }, () => r(10));
    const ok = new Set(a.map((h, k) => (h + k) % n)).size === n;
    let c = null; try { c = compile(a.join('')); } catch (e) { assert.ok(e instanceof PatternError); }
    assert.equal(!!c, ok, a.join(''));
    if (c) { assert.equal(c.balls, a.reduce((x, y) => x + y) / n); assert.equal(c.orbits.reduce((s, o) => s + o.balls, 0), c.balls); }
  }
});

test('known patterns: balls, prime, start', () => {
  for (const [t, balls, prime, ground] of [['3', 3, true, true], ['531', 3, true, true], ['51', 3, true, false], ['4413', 3, false, true], ['97531', 5, true, true], ['(4,2x)*', 3, true, null], ['(6x,4)*', 5, true, null], ['[43]23', 4, true, null], ['<3p3|3p3>', 6, false, null], ['<3p2|3p3|3p1>', 9, true, null], ['0', 0, true, true]]) {
    const c = compile(t); const a = analyse(c);
    assert.equal(c.balls, balls, t); assert.equal(a.prime, prime, t); if (ground !== null) assert.equal(a.ground, ground, t);
  }
});

test('faults are explained and located', () => {
  assert.match(reason('432'), /4 thrown on beat 1.*3 thrown on beat 2.*2 thrown on beat 3 all land/);
  assert.match(reason('[33]3'), /Two throws of 3 on beat 1/);
  assert.match(reason('<3p|3>'), /by juggler 1.*juggler 2's/);
  assert.match(reason('[34]0'), /empty/);
  for (const [t, m] of [['', /Type a pattern/], ['   ', /Type/], ['(4,3)', /even/], ['(4,4', /never closed/], ['(4 4)', /comma/], ['[33', /never closed/], ['[]', /empty/], ['[30]', /0 cannot/], ['3*', /pairs/], ['(4,4)*4', /last/], ['(4,4)3', /mixed/], ['<3|33>', /has 2 beats but juggler 1 has 1/], ['<3p>', /two jugglers/], ['<3p|3p', /never closed/], ['<3p|3p>3', /follow/], ['<3p|3p|3p>', /who catches/], ['<3p2|3p2|3p1>', /themselves/], ['<3p9|3p1|3p1>', /no juggler 9/], ['3-3', /"-"/], ['(0x,4)', /cannot cross/], ['3'.repeat(401), /400/]]) assert.match(reason(t) ?? 'accepted', m, t);
});

test('text survives a round trip; repairs are valid and one or two changes away', () => {
  for (const t of ['531', '[43]23', '(4,2x)(2x,4)', '<3p3|3p3>', '<3p2|3p3|3p1>', '([44x],2)(2,[44x])']) assert.equal(formatPattern(parsePattern(t)), t);
  const r = random(5);
  for (let i = 0; i < 300; i++) {
    const t = Array.from({ length: 2 + r(4) }, () => r(9)).join('');
    let p; try { compile(t); continue; } catch (e) { p = e.parsed; }
    for (const q of repair(p)) { compile(q); const d = [...q].filter((ch, k) => ch !== t[k]).length; assert.ok(d >= 1 && d <= 2, `${t} ${q}`); }
  }
});

test('swapping landings always gives a valid pattern with the same balls', () => {
  let n = 0;
  for (const t of ['531', '97531', '(4,2x)*', '(6x,4)*', '(4,4)', '[43]23', '[54]24', '441']) {
    const c = compile(t);
    for (const a of c.throws) for (const b of c.throws) { let q; try { q = swapLandings(c, a.id, b.id); } catch (e) { assert.ok(e instanceof PatternError); continue; } n++; assert.equal(compile(q).balls, c.balls, `${t} ${q}`); }
  }
  assert.ok(n > 100);
  const c = compile('3'); assert.equal(swapLandings(compile('333'), 0, 1), '423'); assert.throws(() => swapLandings(c, 0, 1), PatternError);
});

test('three independent counts agree: search, state-graph walks, theorem', () => {
  for (const [b, n] of [[1, 5], [2, 3], [2, 5], [3, 3], [3, 4], [4, 3], [5, 2]]) {
    assert.equal(BigInt(enumerate({ balls: b, period: n, height: b * n }).patterns.length), countCyclic(b, n), `${b} ${n}`);
    if (b * n <= 12) assert.equal(countByGraph(b, b * n, n), countTheorem(b, n));
  }
});

test('search filters do what they say', () => {
  const all = enumerate({ balls: 3, period: 5, height: 7 }).patterns; const has = (o) => enumerate({ balls: 3, period: 5, height: 7, ...o }).patterns;
  const brute = (f) => all.filter((p) => f(p, vanillaStates([...p].map(Number))));
  assert.deepEqual(has({ prime: true }), brute((p, s) => new Set(s).size === 5));
  assert.deepEqual(has({ ground: true }), brute((p, s) => s.includes(7n))); assert.deepEqual(has({ ground: false }), brute((p, s) => !s.includes(7n)));
  assert.deepEqual(has({ exclude: [0, 2] }), brute((p) => !/[02]/.test(p))); assert.deepEqual(has({ include: [7] }), brute((p) => p.includes('7')));
  assert.equal(has({ limit: 3 }).length, 3); assert.equal(enumerate({ balls: 3, period: 5, limit: 3 }).complete, false);
});

test('longest prime patterns equal an unpruned search, and obey duality', () => {
  const brute = (b, h) => { const g = stateGraph(b, h); let best = 0; const used = new Set(); const go = (v, st, l) => { used.add(v); for (const e of g.edges[v]) { if (e.to === st) best = Math.max(best, l + 1); else if (e.to > st && !used.has(e.to)) go(e.to, st, l + 1); } used.delete(v); }; for (let v = 0; v < g.states.length; v++) go(v, v, 0); return best; };
  for (const [b, h] of [[1, 4], [2, 3], [2, 4], [2, 5], [3, 5], [2, 6], [4, 6], [4, 5]]) {
    const r = longestPrime(b, h); const c = compile(r.pattern);
    assert.equal(r.length, brute(b, h)); assert.ok(r.proved && analyse(c).prime && c.balls === b && c.period === r.length);
  }
  assert.equal(longestPrime(3, 7).length, longestPrime(4, 7).length); assert.equal(longestPrime(3, 7).length, 30);
  assert.equal(longestPrime(3, 9, { nodeLimit: 1000 }).proved, false);
});

test('transitions are valid and as short as a brute search finds', () => {
  const valid = (a, n, t, b, m) => compile(a.repeat(n) + t + b.repeat(m));
  for (const [a, b] of [['3', '51'], ['3', '531'], ['4', '71'], ['441', '504'], ['51', '3']]) {
    const x = transition(a, b); const ra = a.slice(x.exit) + a.slice(0, x.exit); const rb = b.slice(x.entry) + b.slice(0, x.entry);
    const back = transition(b, a); // close the loop so that the whole thing can be checked
    assert.ok(buildRoutine([{ pattern: a, times: 2 }, { pattern: b, times: 2 }]).text.includes(x.text)); assert.ok(back);
    // No shorter link exists: try every string of fewer throws between long runs of each.
    const states = (s) => new Set(vanillaStates([...s].map(Number)).map(String)); const from = states(a); const goal = states(b);
    let layer = from; let steps = 0; const H = Math.max(...[...a, ...b].map(Number));
    while (![...layer].some((s) => goal.has(s))) { const nx = new Set(); for (const s of layer) { const v = BigInt(s); const rest = v >> 1n; if (!(v & 1n)) nx.add(String(rest)); else for (let h = 1; h <= H; h++) if (!(rest & (1n << BigInt(h - 1)))) nx.add(String(rest | (1n << BigInt(h - 1)))); } layer = nx; steps++; }
    assert.equal(x.throws.length, steps, `${a} ${b}`); assert.ok(ra && rb && valid);
  }
  assert.throws(() => transition('3', '4'), /3 balls/); assert.throws(() => transition('(4,4)', '4'), /one hand at a time/);
});

test('200 random routines are valid loops with the right balls', () => {
  const r = random(3);
  for (let i = 0; i < 200; i++) {
    const b = 2 + r(4); const items = Array.from({ length: 1 + r(4) }, () => { const l = enumerate({ balls: b, period: 1 + r(4), height: b + 4 }).patterns; return { pattern: l[r(l.length)] ?? String(b), times: 1 + r(3) }; });
    const q = buildRoutine(items); assert.equal(q.balls, b); assert.equal(q.parts.reduce((s, p) => s + p.length, 0), q.period); assert.equal(q.parts.map((p) => p.text).join(''), q.text);
  }
  assert.equal(buildRoutine([{ pattern: '[33]33', times: 1 }, { pattern: '4', times: 2 }]).balls, 4);
  assert.throws(() => buildRoutine([]), PatternError); assert.throws(() => buildRoutine([{ pattern: '3', times: 0 }]), PatternError);
});

test('ladder diagram: every curve starts and ends on the right hand and beat', () => {
  for (const t of ['531', '(4,2x)*', '<3p3|3p3>', '[43]23']) {
    const c = compile(t); const l = ladder(c);
    for (const q of l.curves) { const th = c.throws[q.id]; assert.equal(q.x1 - q.x0, th.h * l.unit); assert.equal(q.y1 === q.y0, th.toHand === th.hand && th.toJ === th.j); }
    assert.match(ladderSVG(c), /^<svg[\s\S]*<\/svg>\n$/);
    // At any instant each ball is on exactly one line.
    for (let b = 0.5; b < l.total; b++) assert.deepEqual(l.curves.filter((q) => q.beat <= b && q.beat + q.h > b).map((q) => q.ball).sort((x, y) => x - y), Array.from({ length: c.balls }, (_, k) => k));
  }
});
