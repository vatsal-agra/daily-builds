import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, PatternError } from '../src/notation.js';
import { enumerate } from '../src/states.js';
import { buildMotion, clearances, bodyReport, angleTolerance, pieceAt, G, GRACE } from '../src/physics.js';
import { tune } from '../src/tune.js';
import { random } from './helpers.js';

const PATTERNS = ['3', '4', '531', '51', '42', '423', '7131', '97531', 'b97531', '1', '2', '0', '(4,2x)*', '(4x,4x)', '(6x,4)*', '[43]23', '[54]24', '[33]33', '[22]2', '<3p3|3p3>', '<3p2|3p3|3p1>', '<(4p,4)|(4p,4)>'];
const gap = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]);

test('ball paths are continuous, periodic and obey gravity in the air', () => {
  for (const t of PATTERNS) {
    const m = buildMotion(compile(t));
    for (const p of m.paths) {
      let covered = 0;
      p.segs.forEach((s, k) => {
        const n = p.segs[(k + 1) % p.segs.length]; covered += s.t1 - s.t0;
        assert.ok(gap(pieceAt(s, s.t1), pieceAt(n, n.t0)) < 1e-9, `${t} jumps`);
        if (s.kind === 'air') { assert.equal(s.c[1][2], -G / 2); assert.equal(s.c[0][2], 0); }
      });
      assert.ok(Math.abs(covered - p.length) < 1e-9);
    }
    // One cycle later the same places are occupied, by the next balls.
    for (const x of [0.1, 0.77]) { const a = m.balls.map((_, i) => m.ballAt(i, x)); const b = m.balls.map((_, i) => m.ballAt(i, x + m.period)); for (const q of b) assert.ok(a.some((r) => gap(q, r) < 1e-9), t); }
  }
});

test('hands leave at the speed of the ball, and hold every ball they should', () => {
  for (const t of ['3', '531', '(4,2x)*', '42', '<3p3|3p3>']) {
    const m = buildMotion(compile(t));
    for (const f of m.flights.values()) {
      const e = 1e-5; const h = (x) => m.handAt(f.t.j, f.t.hand, x);
      assert.ok(gap(h(f.t0), f.p0) < 1e-9); const v = h(f.t0).map((q, k) => (q - h(f.t0 - e)[k]) / e);
      assert.ok(gap(v, f.v) < 0.02, `${t} ${v} ${f.v}`); assert.ok(gap(m.handAt(f.t.toJ, f.t.toHand, f.t1), f.p1) < 1e-9);
    }
  }
});

test('closest approach equals dense sampling of the finished motion', () => {
  for (const t of PATTERNS) {
    const m = buildMotion(compile(t)); if (m.balls.length < 2) continue;
    // Skip only what the engine declares to be handling: near a shared release or catch.
    const near = (A, B) => { for (const [u, v] of [[A, B], [B, A]]) { const s = u.seg; if (s.kind !== 'air') continue; for (const [edge, hand] of [[s.t0, s.out], [s.t1, s.into]]) if (Math.abs(u.s - edge) <= GRACE + 1e-3 && (v.seg.kind === 'held' ? v.seg.hand === hand : v.seg.out === hand || v.seg.into === hand)) return true; } return false; };
    let low = Infinity; const N = 5000;
    for (let i = 0; i < N; i++) {
      const x = (m.period * i) / N; const st = m.balls.map((b, k) => { const p = m.paths[b.orbit]; let s = (x - b.delay - p.start) % p.length; if (s < 0) s += p.length; return { seg: m.ballState(k, x), s: s + p.start, p: m.ballAt(k, x) }; });
      for (let a = 0; a < st.length; a++) for (let b = a + 1; b < st.length; b++) { if (st[a].seg.kind === 'held' && st[b].seg.kind === 'held' && st[a].seg.hand === st[b].seg.hand) continue; if (near(st[a], st[b])) continue; low = Math.min(low, gap(st[a].p, st[b].p)); }
    }
    // Not above anything sampling finds, and really attained at the time and by the balls named.
    const c = clearances(m)[0]; const got = c.clearance + 0.07; const [a, b] = c.balls.map((id) => m.ballAt(m.balls.findIndex((q) => q.id === id), c.t));
    assert.ok(got <= low + 1e-6, `${t}: engine ${got} misses ${low}`); assert.ok(Math.abs(gap(a, b) - got) < 1e-6, `${t}: ${got} is really ${gap(a, b)}`);
  }
});

test('collisions that must happen are found; the exact case is exact', () => {
  assert.ok(Math.abs(clearances(buildMotion(compile('(4x,4x)')))[0].clearance + 0.07) < 1e-9);
  assert.ok(clearances(buildMotion(compile('b97531')))[0].clearance < 0);
  assert.equal(bodyReport(buildMotion(compile('3'))).hits.length, 0);
});

test('angle tolerance matches a simulated throw', () => {
  for (const f of buildMotion(compile('7531')).flights.values()) {
    const reach = 0.1; const tol = (angleTolerance(f, reach) * Math.PI) / 180;
    const miss = (d) => { const w = Math.hypot(f.v[0], f.v[2]); const s = Math.hypot(w, f.v[1]); const a = Math.atan2(f.v[1], w) + d; let x = 0; let y = 0; const vx = s * Math.cos(a); let vy = s * Math.sin(a); const dt = 1e-5; const drop = f.p1[1] - f.p0[1]; do { x += vx * dt; y += vy * dt; vy -= G * dt; } while (vy > 0 || y > drop); return Math.abs(x - w * f.air); };
    assert.ok(miss(tol * 0.97) <= reach + 1e-3 && miss(-tol * 0.97) <= reach + 1e-3); assert.ok(Math.max(miss(tol * 1.03), miss(-tol * 1.03)) >= reach - 1e-3);
  }
});

test('tuner: never worse, repeatable, and clean on 64 random patterns', () => {
  const r = random(21); let hit = 0;
  for (let b = 3; b <= 6; b++) for (const n of [3, 4]) { const l = enumerate({ balls: b, period: n, height: b + 4 }).patterns; for (let i = 0; i < 8; i++) { const c = compile(l[r(l.length)]); const was = clearances(buildMotion(c))[0].clearance; const u = tune(c); if (was < 0) hit++; assert.ok(u.clean, l); assert.equal(clearances(buildMotion(c, u.options, u.offsets))[0].clearance, u.clearance); } }
  assert.ok(hit > 3, `only ${hit} needed work`);
  const c = compile('(4x,4x)'); assert.deepEqual(tune(c), tune(c)); assert.ok(tune(c).clean);
});

test('silly bodies are refused', () => {
  for (const o of [{ dwell: 2 }, { dwell: NaN }, { beat: 0 }, { throwX: 9 }, { catchX: 'a' }]) assert.throws(() => buildMotion(compile('3'), o), PatternError);
});
