import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePattern, writeRound } from '../src/pattern.js';

const second = (body, prev) => parsePattern(`R1: ${prev} sc in magic ring\nR2: ${body}`);

test('reads the ways people write rounds', () => {
  const cases = [
    ['2 sc in each st around (12)', 6, 12], ['*sc in next 2 sts, inc in next st*, repeat 6 times (24)', 18, 24], ['*sc 3, dec; rep from * 5 more times (24)', 30, 24],
    ['[Sc in next 3 sts, inc] x6 (30 sc)', 24, 30], ['(4sc, inc)x6 (36)', 30, 36], ['sc in next 5 sts, inc, sc in rest', 12, 13], ['1 sc in next st, 2 sc in next st, repeat around (18)', 12, 18],
    ['*Sc 4, inc 1* six times (36)', 30, 36], ['sc2tog 6 times', 12, 6], ['dec around (6)', 12, 6], ['inc in each st around <12>', 6, 12], ['in BLO, sc in each st around (12)', 12, 12],
    ['ch 1, sc in same st, sc in next 11 sts, join with sl st to first sc (12)', 12, 12], ['3 sc, 3 hdc, 3 dc, 3 sc (12)', 12, 12], ['Work even (24)', 24, 24], ['(sc, 2 dc, sc) in next st, sc around', 6, 9],
    ['sc3tog, sc around (10)', 12, 10], ['(sc in next 4 sts, 2 sc in next st) around. 36 sts', 30, 36], ['skip 1, sc around', 12, 11], ['3 sc in next 3 sts, sc around', 6, 6], ['3 sc in each of next 3 sts, sc around', 6, 12],
  ];
  for (const [body, prev, out] of cases) { const p = second(body, prev); assert.deepEqual([body, p.problems, p.pieces[0].rounds[1].out], [body, [], out]); }
});

test('counts that do not add up are located, with a fix that works', () => {
  for (const [body, prev, fix] of [['(3 sc, dec) x 5 (24)', 30, '(3 sc, dec) x 6 (24)'], ['(4 sc, inc) x 6 (30)', 24, '(3 sc, inc) x 6 (30)'], ['(2 sc, inc) x 6 (42)', 18, '(2 sc, inc) x 6 (24)']]) {
    const p = second(body, prev); assert.equal(p.ok, false); assert.equal(p.problems[0].line, 2);
    assert.ok(p.problems[0].fixes.some(f => f.text === fix), `${body}: ${JSON.stringify(p.problems[0].fixes)}`);
    for (const f of p.problems[0].fixes) assert.equal(second(f.text, prev).ok, true);
  }
});

test('one mistake is one report, and the next round decides between fixes', () => {
  const p = parsePattern('R1: 6 sc in mr (6)\nR2: 6 inc (12)\nR3: (sc, inc) x 5 (18)\nR4: (2 sc, inc) x 6 (24)');
  assert.equal(p.problems.length, 1); assert.equal(p.problems[0].fixes[0].text, '(sc, inc) x 6 (18)');
});

test('UK terms, chain starts, several pieces, open and closed ends', () => {
  const uk = parsePattern('Terms: UK\nR1: 6 dc in magic ring\nR2: 6 htr'); assert.ok(uk.ok); assert.deepEqual(uk.pieces[0].rounds.map(r => r.ops[0].h), [1, 1.5]);
  assert.equal(parsePattern('Terms: UK\nR1: 6 sc in magic ring').ok, false);
  assert.equal(parsePattern('Ch 12, join with sl st\nR1: sc around (12)').pieces[0].start, 'chain');
  const p = parsePattern('Cat\n\nHEAD (make 1)\nR1: 6 sc in mr\nR2: 6 inc\nR3: 6 dec\nClose the hole.\n\nEar x2\nR1: 6 sc in mr\nR2: 6 inc\nLeave open.\n\n== Assembly ==\nSew Ear to the closed end of Head.');
  assert.deepEqual(p.pieces.map(q => [q.name, q.make, q.closed]), [['HEAD', 1, true], ['Ear', 2, false]]); assert.equal(p.title, 'Cat');
});

test('nonsense is refused in words, never by crashing', () => {
  for (const t of ['', 'hello', 'R1:', 'R1: 0 sc in mr', 'R1: 6 dec', 'R1: 99999999 sc in mr', 'R1-999999: sc', 'Row 1: ch 10, turn', 'R1: 6 sc in mr\nR2: (sc, inc', 'R1: 6 sc in mr\nR2: sc) x 6', 'R1: 6 sc in mr\nR2: ((sc x 99) x 99) x 99', 'R1: 6 sc in mr\nR2: 🧶', 'R1: 6 sc in mr\nR2: * *', 'R1: 6 sc in mr\nR2: repeat round 1']) {
    const p = parsePattern(t); assert.equal(p.ok, false, t); assert.ok(p.problems.every(q => q.msg.length > 10 && q.line >= 1));
  }
  // random token soup
  const words = ['sc', 'inc', 'dec', '(', ')', '*', 'x', '6', 'around', 'in', 'next', 'st', ',', 'rep', 'from', 'change', 'to', 'red', 'skip', '[', ']', 'blo', 'hdc', '2'];
  let s = 5; const r = n => (s = (s * 1103515245 + 12345) % 2147483648) % n;
  for (let i = 0; i < 3000; i++) parsePattern(`R1: 6 sc in mr\nR2: ${Array.from({ length: 1 + r(12) }, () => words[r(words.length)]).join(' ')}`);
});

test('what is written reads back as the same stitches', () => {
  let s = 11; const r = n => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648 * n | 0, kinds = [['sc', 1, 1, 1], ['inc', 1, 2, 1], ['dec', 2, 1, 1], ['hdc', 1, 1, 1.5], ['hdc inc', 1, 2, 1.5], ['hdc2tog', 2, 1, 1.5], ['3 in one', 1, 3, 1]];
  for (let i = 0; i < 400; i++) {
    const unit = Array.from({ length: 1 + r(5) }, () => { const [t, into, out, h] = kinds[r(7)]; return { t, into, out, h, color: ['red', 'red', 'blue'][r(3)] }; });
    const ops = Array.from({ length: 1 + r(4) }, () => unit).flat().concat(unit.slice(0, r(3))), prev = ops.reduce((a, o) => a + o.into, 0);
    const text = writeRound(ops, null).text, p = second(text, prev); assert.deepEqual(p.problems, [], text);
    assert.deepEqual(p.pieces[0].rounds[1].ops.map(o => [o.into, o.out, o.h, o.color]), ops.map(o => [o.into, o.out, o.h, o.color]), text);
  }
});
