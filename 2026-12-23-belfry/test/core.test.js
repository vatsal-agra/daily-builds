import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRow, parseRow, order, parity, RingingError, factorial } from '../src/row.js';
import { parseNotation, formatNotation } from '../src/notation.js';
import { Method } from '../src/method.js';
import { callsFor } from '../src/calls.js';
import { parseTouch, prove, compactCalls, positionName } from '../src/touch.js';
import { compose, canonicalRotation, falseCourseHeads } from '../src/compose.js';
import { extentTheorem } from '../src/theorem.js';
import { findMethods, STANDARD_MINOR } from '../src/finder.js';
import { musicOf } from '../src/music.js';
import { lineSvg } from '../src/line.js';
import { audit } from '../src/audit.js';
import { loadLibrary } from '../src/node-library.js';

const lib = loadLibrary();
const M = (t) => lib.resolve(t);
const P = (m, c, o = {}) => prove(M(m), c, { resolve: (x, s) => lib.resolve(x, s), ...o });

test('rows: parsing, order, parity', () => {
  assert.equal(formatRow(parseRow('2143', 4)), '2143');
  assert.throws(() => parseRow('1123', 4), RingingError);
  assert.equal(order(parseRow('2314')), 3);
  assert.equal(parity(parseRow('2314')), 0);
  assert.equal(parity(parseRow('2134')), 1);
});

test('notation: implied places, symmetry blocks, errors, round trip', () => {
  const t = (s, n) => parseNotation(s, n).map((c) => c.text).join(' ');
  assert.equal(t('x1x1x1,2', 6), t('-16-16-16,12', 6));
  assert.equal(t('&-16-16-16,+12', 6), t('-16-16-16,12', 6));
  assert.equal(t('3.1', 5), '3 1');
  for (const [s, n] of [['-', 5], ['15', 6], ['17', 6], ['41', 6], ['1..1', 6], ['1,', 6], ['', 6], ['z', 6]]) assert.throws(() => parseNotation(s, n), RingingError, s);
  assert.equal(formatNotation(parseNotation('-16-16-16-16-16-12', 6)), '-16-16-16,12');
});

test('analyser agrees with the Central Council library on 22,181 methods', () => {
  const r = audit(lib);
  assert.equal(r.total, 22181);
  for (const [k, v] of Object.entries(r.fields)) assert.deepEqual(v.differ.map((d) => d.title), k === 'symmetry' ? ['Te Deum Singles'] : [], k);
});

test('Te Deum Singles really does read the same backwards', () => {
  const s = lib.entries.find((e) => e.title === 'Te Deum Singles').notation;
  assert.equal([...s].reverse().join(''), s);
});

test('prover: known extents and exact repeats', () => {
  const r = P('Cambridge Surprise Minor', '3(WHW)');
  assert.ok(r.true); assert.equal(r.length, 720);
  assert.equal(new Set(r.rows.slice(1).map(formatRow)).size, 720);
  assert.equal(P('Stedman Doubles', '10p').length, 60);
  const f = P('Plain Bob Minor', 'W');
  assert.ok(!f.true && !f.comesRound);
  for (const x of f.repeats) assert.equal(formatRow(f.rows[x.first]), formatRow(f.rows[x.again]));
  assert.ok(P('Plain Bob Minor', `${f.partsNeeded}(W)`).comesRound);
});

test('prover: every row moves each bell at most one place', () => {
  for (const [m, c] of [['Grandsire Triples', '2(bps)'], ['Stedman Triples', '3(bps)'], ['Bristol Surprise Major', 'W sH M']]) {
    const { rows } = P(m, c);
    for (let i = 1; i < rows.length; i++) rows[i].forEach((b, p) => assert.ok(Math.abs(rows[i - 1].indexOf(b) - p) <= 1));
  }
});

test('calling positions put the tenor where they say', () => {
  const r = P('Cambridge Surprise Major', 'M W sH');
  assert.deepEqual(r.calls.map((c) => c.at), ['M', 'W', 'H']);
  for (const c of r.calls) assert.equal(positionName(r.rows[c.row].indexOf(7), 8), c.at);
});

test('spliced touches change method at the lead end', () => {
  const r = P('Plain Bob Minor', '<Kent> p <Cambridge> p <Plain Bob> p');
  assert.deepEqual(r.leads.map((l) => l.method.title), ['Kent Treble Bob Minor', 'Cambridge Surprise Minor', 'Plain Bob Minor']);
  assert.deepEqual(r.leads.map((l) => l.start), [0, 24, 48]);
});

test('calling language errors', () => {
  for (const s of ['', '3(p', 'p)', '0p', '()', 'X', '3', '<Kent', '9999(9999(99p))']) assert.throws(() => parseTouch(s), RingingError, s);
  assert.throws(() => P('Plain Bob Minor', 'q'), RingingError);
  assert.throws(() => P('Grandsire Triples', 'W'), RingingError);
  assert.equal(parseTouch('2(3p b)').length, 8);
  assert.equal(compactCalls('ppbppbppb'), '3(2pb)');
});

test('calls never equal a plain lead', () => {
  for (const e of lib.entries.filter((_, i) => i % 7 === 0)) {
    const m = new Method(e.notation, e.stage); const c = callsFor(m);
    for (const b of Object.values(c.calls)) {
      const tail = m.changes.slice(c.points[0] + 1 - b.length, c.points[0] + 1);
      assert.notEqual(b.map((x) => x.text).join('.'), tail.map((x) => x.text).join('.'), e.title);
    }
  }
});

/** Independent enumeration for methods with calls at the lead end: strings, a Set, no shortcuts. */
function bruteForce(m, use) {
  const { calls } = callsFor(m); const home = '123456'.slice(0, m.stage); const found = new Set();
  const walk = (row, seen, calling) => {
    for (const c of ['p', ...use]) {
      const list = c === 'p' ? m.changes : [...m.changes.slice(0, m.length - calls[c].length), ...calls[c]];
      const s = new Set(seen); let r = row; let ok = true; let end = false;
      list.forEach((ch, i) => {
        if (!ok || end) return;
        r = ch.perm.map((p) => r[p]).join('');
        if (r === home) { end = true; ok = i === list.length - 1; } else if (s.has(r)) ok = false; else s.add(r);
      });
      if (ok && end) found.add(canonicalRotation(calling + c)); else if (ok) walk(r, s, calling + c);
    }
  };
  walk(home, new Set(), '');
  return found;
}

test('composer finds exactly the touches brute force finds', () => {
  let compared = 0;
  const pick = lib.entries.filter((e, i) => e.stage <= 5 && e.stage >= 4 && e.hunts > 0 && i % 11 === 0);
  for (const e of [...pick, ...['Plain Bob Doubles', 'Grandsire Doubles'].map((t) => lib.entries.find((x) => x.title === t))]) {
    const m = new Method(e.notation, e.stage); const use = Object.keys(callsFor(m).calls);
    if (m.length < 6) continue;
    const r = compose(m, { min: 1, max: 120, count: 1e6, time: 20000 });
    assert.ok(r.exhausted, e.title);
    assert.deepEqual(new Set(r.touches.map((t) => canonicalRotation(t.calling))), bruteForce(m, use), e.title);
    compared += 1;
  }
  assert.ok(compared > 100, `${compared} methods compared`);
});

test('composer: parts, fixed bells, honest limits', () => {
  const r = compose(M('Bristol Surprise Major'), { min: 5000, max: 5200, parts: 5, fix: [6, 7], count: 1 });
  assert.equal(r.touches[0].length, 5120);
  assert.ok(P('Bristol Surprise Major', r.touches[0].short).true);
  const none = compose(M('Plain Bob Minor'), { min: 361, max: 720, use: 'b' });
  assert.ok(none.exhausted && none.touches.length === 0);
  const cut = compose(M('Grandsire Triples'), { min: 5040, max: 5040, use: 'b', time: 200 });
  assert.equal(cut.exhausted, false, 'an interrupted search must not claim to be complete');
  assert.throws(() => compose(M('Plain Bob Minor'), { min: 9, max: 3 }), RingingError);
  assert.throws(() => compose(M('Bristol Surprise Maximus'), { min: 5000, max: 5100 }), RingingError);
});

test('false course heads: Bristol is clean in course, Cambridge has its published ones', () => {
  const inCourse = (t) => falseCourseHeads(M(t), [6, 7]).filter((x) => x.inCourse).map((x) => x.head);
  assert.deepEqual(inCourse('Bristol Surprise Major'), []);
  for (const h of ['24365', '32465', '46253']) assert.ok(inCourse('Cambridge Surprise Major').includes(h));
});

test('Thompson 1886: no bobs-only extent of Grandsire Triples', () => {
  const t = extentTheorem(M('Grandsire Triples'));
  assert.equal(t.verdict, 'impossible'); assert.equal(t.argument, 'parity');
  assert.deepEqual(t.qsets, [[5, 72]]); assert.equal(t.courses, 72);
});

test('the theorem never contradicts an exhaustive search', () => {
  for (const e of lib.entries.filter((x) => (x.stage === 5 || x.stage === 4) && x.hunts === 1)) {
    const m = new Method(e.notation, e.stage);
    if (!callsFor(m).calls.b || m.length < 6) continue;
    const t = extentTheorem(m);
    if (t.verdict !== 'impossible') continue;
    const r = compose(m, { min: 1, max: factorial(m.stage), use: 'b', count: 1e6 });
    assert.ok(r.exhausted);
    for (const x of r.touches) assert.ok(x.length <= t.bound, `${e.title} ${x.short}`);
  }
});

test('finder reproduces the published 147 (29 + 77 + 41) and 178, all named', () => {
  const r = findMethods(6, 'dodging', STANDARD_MINOR);
  assert.ok(r.exhausted);
  const count = (k) => r.methods.filter((m) => m.analyse().class === k).length;
  assert.deepEqual([r.methods.length, count('Treble Bob'), count('Delight'), count('Surprise')], [147, 29, 77, 41]);
  assert.ok(r.methods.every((m) => lib.nameOf(m.changes)));
  assert.equal(findMethods(6, 'dodging', { ...STANDARD_MINOR, singles: true }).methods.length, 178);
});

test('finder sampling obeys the rules and never claims completeness', () => {
  const r = findMethods(8, 'dodging', { sample: true, limit: 3, time: 20000 });
  assert.equal(r.exhausted, false); assert.equal(r.methods.length, 3);
  for (const m of r.methods) { const f = m.analyse(); assert.ok(f.regular && f.truth.true && f.maxBlows <= 2); }
});

test('music over a whole extent matches direct counting', () => {
  const { rows } = P('Cambridge Surprise Minor', '3(WHW)');
  const m = musicOf(rows.slice(1), 6);
  assert.deepEqual(Object.values(m.named), [1, 1, 1, 1]);
  // Runs at the back: 1234..6543 upward and downward in 3 starting values, times 2 orders of the other bells.
  assert.equal(m.backRuns, 12); assert.equal(m.frontRuns, 12);
});

test('blue lines are well-formed for every kind of method', () => {
  for (const t of ['Plain Bob Minor', 'Stedman Triples', 'Grandsire Caters', 'Bristol Surprise Maximus', 'Cross Minimus']) {
    const s = lineSvg(M(t));
    assert.ok(s.startsWith('<svg') && s.endsWith('</svg>') && !/NaN|undefined/.test(s), t);
  }
});

test('library: names resolve, ambiguity is explained', () => {
  assert.equal(M('bristol major').title, 'Bristol Surprise Major');
  assert.equal(M("st simon's bob doubles").title, "St Simon's Bob Doubles");
  assert.equal(M('6:-16-16-16,12').title, 'Plain Bob Minor');
  assert.throws(() => M('cambridge'), /could be/); assert.throws(() => M('qqqq'), /no method/);
});
