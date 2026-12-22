// The solver against exhaustive search. The search tries every stacking of
// every region and keeps what the referee accepts; it knows nothing of the
// solver's rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPattern, withAssignment } from '../src/pattern.js';
import { foldFaces } from '../src/fold.js';
import { analyze } from '../src/analyze.js';
import { buildOverlay, solveLayers, stateAt, OverlayError } from '../src/layers.js';
import { verifyState } from '../src/verify.js';
import { crimpable } from '../src/local.js';
import { random, handFolded } from './helpers.js';

const perms = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));

function bruteCount(cp, f, cap) {
  const o = buildOverlay(cp, f), opts = o.cells.map((c) => (c.faces.length > 6 ? null : perms(c.faces)));
  if (opts.includes(null) || opts.reduce((n, x) => n * x.length, 1) > cap) return null;
  const st = [];
  let n = 0;
  const rec = (i) => {
    if (i < opts.length) { for (const p of opts[i]) { st[i] = p; rec(i + 1); } return; }
    const assign = cp.assign.map((a, e) => {
      if (a !== 'U') return a;
      const [x, y] = cp.edgeFaces[e], c = st.find((s) => s.includes(x) && s.includes(y));
      return (c.indexOf(y) > c.indexOf(x)) !== f.flipped[x] ? 'V' : 'M';
    });
    if (verifyState(cp, f, o, { stacks: st, assign }).ok) n++;
  };
  rec(0);
  return n;
}

test('counts equal brute force on random, partly unmarked, partly sabotaged sheets', () => {
  const rnd = random(3);
  let yes = 0, no = 0;
  for (let t = 0; t < 700; t++) {
    const s = handFolded(rnd, 1 + Math.floor(rnd() * 3));
    const cp = withAssignment(s.cp, s.cp.assign.map((a) => (a === 'B' ? a : rnd() < 0.25 ? 'U' : rnd() < 0.35 ? (a === 'M' ? 'V' : 'M') : a)));
    const b = bruteCount(cp, s.folded, 8000);
    if (b === null) continue;
    assert.equal(Number(solveLayers(cp, s.folded).count), b, `sheet ${t}`);
    assert.equal(analyze(cp).foldable, b > 0, `verdict ${t}`);
    if (b) yes++; else no++;
  }
  assert.ok(yes > 200 && no > 20, `${yes} foldable, ${no} not`);
});

test('any sheet folded by hand is recognised as foldable', () => {
  const rnd = random(11);
  for (let t = 0; t < 400; t++) {
    const s = handFolded(rnd, 1 + Math.floor(rnd() * 6));
    assert.deepEqual(verifyState(s.cp, s.folded, s.overlay, s.state).problems, []);
    const a = analyze(s.cp, { folded: s.folded, countAll: false });
    assert.ok(a.foldable, `sheet ${t}: ${a.summary}`);
    assert.ok(verifyState(s.cp, s.folded, a.sol.overlay, stateAt(s.cp, s.folded, a.sol)).ok);
  }
});

test('single-vertex test agrees with the layer solver', () => {
  const rnd = random(5), TAU = 2 * Math.PI;
  let yes = 0, n = 0;
  for (let t = 0; t < 1200; t++) {
    const half = 2 + Math.floor(rnd() * 3), smooth = rnd() < 0.3;
    const wedge = () => { const w = Array.from({ length: half }, () => (smooth ? rnd() + 0.2 : 1 + Math.floor(rnd() * 3))), s = w.reduce((a, b) => a + b); return w.map((x) => (x * Math.PI) / s); };
    const A = wedge(), B = wedge(), angles = A.flatMap((a, i) => [a, B[i]]), marks = angles.map(() => (rnd() < 0.5 ? 'M' : 'V'));
    let at = rnd();
    const rays = angles.map((a) => { const d = at; at += a; return d; });
    const rim = [...rays, ...Array.from({ length: 24 }, (_, k) => (k * TAU) / 24 + 0.0123)].map((x) => x % TAU).sort((a, b) => a - b);
    const pt = (d) => [Math.cos(d), Math.sin(d)];
    const cp = buildPattern([...rim.map((d, i) => ({ p: pt(d), q: pt(rim[(i + 1) % rim.length]), a: 'B' })), ...rays.map((d, i) => ({ p: [0, 0], q: pt(d), a: marks[i] }))]);
    let r;
    try { r = solveLayers(cp, foldFaces(cp), { countAll: false }); } catch (e) { if (e instanceof OverlayError) continue; throw e; }
    assert.equal(crimpable(angles, marks), r.status === 'sat', `${angles} ${marks}`);
    n++; if (r.status === 'sat') yes++;
  }
  assert.ok(n > 1150 && yes > 100, `${yes} of ${n}`);
});
