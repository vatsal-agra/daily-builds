import test from 'node:test';
import assert from 'node:assert/strict';
import { mobilDecision } from '../src/mobil.js';

const base = { ac: 0, acNew: 0, an: 0, anNew: 0, ao: 0, aoNew: 0, bsafeN: 4, toRight: false, mandatory: false, hasN: true, hasO: true };

test('a clear advantage triggers a change', () => {
  assert.ok(mobilDecision({ ...base, ac: -1, acNew: 0.5 }).change);
});
test('safety criterion vetoes any change that makes the new follower brake harder than b_safe', () => {
  const d = mobilDecision({ ...base, ac: -3, acNew: 1, anNew: -4.5 });
  assert.equal(d.safe, false);
  assert.equal(d.change, false);
});
test('politeness: a selfish gain that costs the followers more is refused when p is high', () => {
  const d = { ...base, ac: -0.5, acNew: 0.3, an: 0, anNew: -1.5 };
  assert.ok(mobilDecision(d, { politeness: 0 }).change);
  assert.ok(!mobilDecision(d, { politeness: 1 }).change);
});
test('keep-right bias: an equal situation moves right but not left', () => {
  assert.ok(mobilDecision({ ...base, toRight: true }).change);
  assert.ok(!mobilDecision({ ...base, toRight: false }).change);
});
test('mandatory change (lane ends) accepts any safe gap, even with a slight disadvantage', () => {
  const d = { ...base, ac: 0, acNew: -1, anNew: -2 };
  assert.ok(!mobilDecision(d).change);
  assert.ok(mobilDecision({ ...d, mandatory: true }).change);
  assert.ok(!mobilDecision({ ...d, mandatory: true, anNew: -5 }).change); // still never unsafe
});
test('missing followers contribute nothing', () => {
  assert.ok(mobilDecision({ ...base, hasN: false, hasO: false, anNew: -100, ac: -1, acNew: 0 }).change);
});
