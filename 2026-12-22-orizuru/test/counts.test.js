import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { buildPattern, withAssignment } from '../src/pattern.js';
import { map, miura, twist, crane, birdBase, jammedMap, blockedLetter, LIBRARY } from '../src/library.js';
import { stateAt } from '../src/layers.js';
import { verifyState } from '../src/verify.js';
import { explain, repair } from '../src/blame.js';
import { FoldSim, layerHeights, cellPieces } from '../src/sim.js';

const solve = (segs, o = {}) => analyze(buildPattern(segs), { timeMs: 60000, ...o });

// Foldings of a strip of n stamps: OEIS A000136. 2 x n maps: A001415.
// Square and other maps: A001418 and Lunnon's tables.
const PUBLISHED = {
  '2x1': 2, '3x1': 6, '4x1': 16, '5x1': 50, '6x1': 144, '7x1': 462, '8x1': 1392, '9x1': 4536,
  '2x2': 8, '3x2': 60, '4x2': 320, '5x2': 1980, '6x2': 10512, '3x3': 1368, '4x3': 15552, '4x4': 300608,
};
for (const [k, n] of Object.entries(PUBLISHED)) {
  test(`map ${k} folds in ${n} ways`, () => {
    const a = solve(map(...k.split('x').map(Number)));
    assert.equal(a.sol.count, BigInt(n));
    assert.ok(a.sol.exact);
  });
}

// 2n equal wedges close up into a ring of 2n stamps, whose foldings are the
// closed meanders (A005315: 1, 2, 8, 42, 262) times the 2n rotations.
test('equal-wedge vertices count closed meanders', () => {
  for (const [n, m] of [[2, 2], [3, 8], [4, 42], [5, 262]]) {
    const pt = (k) => [Math.cos((k * Math.PI) / n), Math.sin((k * Math.PI) / n)], s = [];
    for (let k = 0; k < 2 * n; k++) s.push({ p: pt(k), q: pt(k + 1), a: 'B' }, { p: [0, 0], q: pt(k), a: 'U' });
    assert.equal(solve(s).sol.count, BigInt(2 * n * m));
  }
});

test('every library pattern gets the expected verdict, and its states pass the referee', () => {
  for (const [name, L] of Object.entries(LIBRARY)) {
    const a = solve(L.make(...L.params.map((p) => p.value)));
    assert.equal(a.verdict, ['letter', 'jammed'].includes(name) ? 'layers' : 'flat', name);
    for (let i = 0n; a.foldable && i < 100n && i < a.sol.browsable; i++) {
      assert.deepEqual(verifyState(a.cp, a.folded, a.sol.overlay, stateAt(a.cp, a.folded, a.sol, i)).problems, [], `${name} #${i}`);
    }
  }
});

test('library sliders never leave the foldable range', () => {
  for (const [name, L] of Object.entries(LIBRARY)) {
    if (!L.params.length) continue;
    L.params.forEach((p, i) => {
      for (const v of [p.min, p.max]) {
        const a = solve(L.make(...L.params.map((q, j) => (j === i ? v : q.value))), { countAll: false });
        assert.ok(a.foldable, `${name} ${p.name}=${v}: ${a.summary}`);
      }
    });
  }
});

test('Miura-ori folds in exactly one way', () => {
  for (const t of [40, 60, 80]) assert.equal(solve(miura(5, 4, t)).sol.count, 1n);
});

test('square twists: 16 foldings each, sharing pleats between tiles', () => {
  assert.equal(solve(twist(1)).sol.count, 16n);
  assert.equal(solve(twist(2)).sol.count, 4096n);
});

test('the referee rejects a tampered state', () => {
  const a = solve(birdBase()), s = stateAt(a.cp, a.folded, a.sol);
  let caught = 0;
  s.stacks.forEach((_, c) => {
    if (s.stacks[c].length < 2) return;
    const bad = { ...s, stacks: s.stacks.map((x) => x.slice()) };
    bad.stacks[c].reverse();
    caught += verifyState(a.cp, a.folded, a.sol.overlay, bad).ok ? 0 : 1;
  });
  assert.equal(caught, s.stacks.filter((x) => x.length > 1).length);
});

test('blame is a minimal conflict', () => {
  for (const segs of [blockedLetter(), jammedMap()]) {
    const cp = buildPattern(segs), x = explain(cp);
    assert.equal(x.status, 'conflict');
    const only = (keep) => withAssignment(cp, cp.assign.map((a, e) => (a === 'B' || a === 'F' || keep.includes(e) ? a : 'U')));
    assert.ok(!analyze(only(x.edges)).foldable);
    for (const e of x.edges) assert.ok(analyze(only(x.edges.filter((y) => y !== e))).foldable);
  }
});

test('repair fixes a vandalised crane', () => {
  const cp = buildPattern(crane());
  const bad = withAssignment(cp, cp.assign.map((a, e) => (e % 17 === 3 && a !== 'B' ? (a === 'M' ? 'V' : 'M') : a)));
  assert.ok(!analyze(bad).foldable);
  const x = repair(bad);
  assert.equal(x.status, 'ok');
  assert.ok(x.flipped.length > 0 && x.flipped.length < 12);
  assert.ok(analyze(withAssignment(bad, x.assign)).foldable);
});

test('blame says when the layout itself is hopeless', () => {
  const s = [[0, 0], [1, 0], [1, 1], [0, 1]].map((p, i, l) => ({ p, q: l[(i + 1) % 4], a: 'B' }));
  for (const q of [[0, 0], [1, 0], [1, 1], [0.3, 1]]) s.push({ p: [0.5, 0.5], q, a: 'M' });
  assert.equal(explain(buildPattern(s)).status, 'geometry');
});

test('3-D simulation lands on the solved flat fold', () => {
  for (const [segs, tol] of [[miura(4, 4, 60), 0.06], [crane(), 0.12], [twist(2), 0.03]]) {
    const a = solve(segs, { countAll: false }), st = stateAt(a.cp, a.folded, a.sol), sim = new FoldSim(a.cp, st.assign);
    sim.target = 1;
    for (let i = 0; i < 900; i++) sim.step();
    assert.ok(sim.quality().strain < 0.01, `strain ${sim.quality().strain}`);
    const P = a.folded.P, k = 2 / a.cp.size;
    let err = 0;
    for (let i = 0; i < P.length; i++) for (let j = 0; j < i; j++) err = Math.max(err, Math.abs(sim.dist(i, j) - k * Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1])));
    assert.ok(err < tol, `off by ${err}`);
  }
});

test('layer heights respect every stack, and cyclic models fall back to pieces', () => {
  const c = solve(crane()), s = stateAt(c.cp, c.folded, c.sol), h = layerHeights(s, c.cp.faces.length);
  for (const st of s.stacks) for (let i = 1; i < st.length; i++) assert.ok(h[st[i]] > h[st[i - 1]]);
  const t = solve(twist(3)), u = stateAt(t.cp, t.folded, t.sol);
  assert.equal(layerHeights(u, t.cp.faces.length), null);
  const pieces = cellPieces(t.cp, t.folded, t.sol.overlay, u, new FoldSim(t.cp, u.assign));
  assert.equal(pieces.length, u.stacks.reduce((n, x) => n + x.length, 0));
});
