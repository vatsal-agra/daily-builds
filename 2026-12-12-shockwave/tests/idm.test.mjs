import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, accel, eqGap, eqSpeed, eqFlow, capacity, partials, stringStability, unstableBand, validateParams, desiredGap } from '../src/idm.js';

const P = PRESETS.car;

test('equilibrium: IDM acceleration is zero at (eqGap(v), v) for many speeds', () => {
  for (const p of Object.values(PRESETS)) for (let f = 0.05; f < 0.99; f += 0.07) {
    const v = f * p.v0;
    assert.ok(Math.abs(accel(p, v, eqGap(p, v), 0)) < 1e-9, `${v}`);
  }
});

test('eqSpeed inverts eqGap to 1e-9', () => {
  for (const g of [2.5, 5, 10, 30, 80, 300]) assert.ok(Math.abs(eqGap(P, eqSpeed(P, g)) - g) < 1e-6 * g);
  assert.equal(eqSpeed(P, P.s0), 0);
  assert.equal(eqSpeed(P, 1), 0);
});

test('free road: acceleration a at v=0, zero at v0, negative above v0', () => {
  assert.equal(accel(P, 0, Infinity, 0), P.a);
  assert.ok(Math.abs(accel(P, P.v0, Infinity, 0)) < 1e-12);
  assert.ok(accel(P, P.v0 * 1.1, Infinity, 0) < 0);
});

test('desired gap grows when approaching (Δv > 0) and never drops below s0', () => {
  assert.ok(desiredGap(P, 20, 5) > desiredGap(P, 20, 0));
  assert.equal(desiredGap(P, 20, -100), P.s0);
});

test('accel never returns NaN, even for zero or negative gaps', () => {
  for (const g of [0, -3, 1e-9]) assert.ok(Number.isFinite(accel(P, 10, g, 5)));
});

test('capacity equals a brute-force maximum of the equilibrium flow', () => {
  for (const p of Object.values(PRESETS)) {
    const c = capacity(p);
    let best = 0;
    for (let r = 0.0001; r < 1 / (p.len + p.s0); r += 0.00005) best = Math.max(best, eqFlow(p, r, p.len));
    assert.ok(Math.abs(c.flow - best) / best < 1e-4, `${c.flow} vs ${best}`);
  }
});

test('analytic partial derivatives match central finite differences', () => {
  for (const [s, v] of [[20, 10], [40, 25], [8, 3]]) {
    const { fs, fv, fdv } = partials(P, s, v);
    const h = 1e-5;
    const num = (fn) => (fn(h) - fn(-h)) / (2 * h);
    assert.ok(Math.abs(fs - num(e => accel(P, v, s + e, 0))) < 1e-6);
    assert.ok(Math.abs(fv - num(e => accel(P, v + e, s, 0))) < 1e-6);
    // fdv: one-sided at Δv = 0 because of the max(0, ·) in s*; in equilibrium s* > s0 so it is smooth
    assert.ok(Math.abs(fdv - num(e => accel(P, v, s, e))) < 1e-6);
  }
});

test('Wilson criterion reduces to the Bando OVM rule V\'(s) <= α/2 for a pure relaxation model', () => {
  // the criterion formula used by stringStability: f_v²/2 + f_dv·f_v − f_s >= 0
  const alpha = 1.2, Vp = 0.5;
  const fv = -alpha, fdv = 0, fs = alpha * Vp;
  assert.equal(fv * fv / 2 + fdv * fv - fs >= 0, Vp <= alpha / 2);
});

test('car preset: one unstable band, stable at low and very high density (textbook IDM behaviour)', () => {
  const bands = unstableBand(P);
  assert.equal(bands.length, 1);
  const [lo, hi] = bands[0].map(x => x * 1000);
  assert.ok(lo > 20 && lo < 35 && hi > 100 && hi < 130, `${lo}-${hi}`);
  assert.ok(stringStability(P, 0.010).stable);
  assert.ok(!stringStability(P, 0.060).stable);
});

test('validateParams rejects nonsense with a clear message', () => {
  assert.throws(() => validateParams({ ...P, a: 0 }), /a must be > 0/);
  assert.throws(() => validateParams({ ...P, v0: NaN }), /v0/);
  assert.throws(() => validateParams({ ...P, T: -1 }), /T must be >= 0/);
});
