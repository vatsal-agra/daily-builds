import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/sun.js';
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m ?? ''} ${a} should be within ${tol} of ${b}`);

test('Sun position matches the worked example in Meeus, chapter 25', () => {
  const s = S.solar(Date.UTC(1992, 9, 13) - 69000);           // 1992 October 13.0, dynamical time
  near(s.ra, 198.38083, 0.001); near(s.dec, -7.78507, 0.001);
});
test('altitude, bearing, equation of time and sunrise match the NREL solar position example', () => {
  const a = S.sunAt(Date.UTC(2003, 9, 17, 19, 30, 30), 39.742476, -105.1786);
  near(90 - a.alt, 50.11162, 0.01); near(a.az, 194.34024, 0.01); near(a.eot, 14.6415, 0.05);
  const e = S.dayEvents(2003, 10, 17, 39.742476, -105.1786, 'America/Denver');
  near(e.rise, Date.UTC(2003, 9, 17, 12 + 1, 12, 43), 5000);
});
test('the equation of time has its known extremes', () => {
  const v = Array.from({ length: 365 }, (_, i) => S.solar(Date.UTC(2027, 0, 1 + i, 12)).eot);
  near(Math.max(...v), 16.4, 0.15); near(Math.min(...v), -14.2, 0.15);
  assert.equal(S.dayName(Date.UTC(2027, 0, 1 + v.indexOf(Math.max(...v)))), '3 Nov');
});
test('clock changes are handled, in both hemispheres and at odd offsets', () => {
  assert.equal(S.fromClock(2027, 7, 1, 12, 'Europe/London'), Date.UTC(2027, 6, 1, 11));
  assert.equal(S.offsetAt(Date.UTC(2027, 0, 1), 'Australia/Sydney'), 660);
  assert.equal(S.offsetAt(Date.UTC(2027, 0, 1), 'Asia/Kathmandu'), 345);
  assert.equal(S.fromClock(2027, 3, 28, 1.5, 'Europe/London'), Date.UTC(2027, 2, 28, 1, 30)); // skipped hour
  assert.throws(() => S.offsetAt(0, 'Mars/Base'), /unknown time zone/);
});
test('polar day and polar night', () => {
  const j = S.dayEvents(2027, 6, 21, 69.65, 18.96, 'Europe/Oslo'), d = S.dayEvents(2027, 12, 21, 69.65, 18.96, 'Europe/Oslo');
  assert.deepEqual([j.rise, j.set, j.up], [null, null, true]); assert.deepEqual([d.rise, d.set, d.up], [null, null, false]);
});
test('surface axes: a south wall has east on the right and sky at the top', () => {
  const f = S.surface(180, 90); near(f.x[0], 1, 1e-9); near(f.y[2], 1, 1e-9); near(f.n[1], -1, 1e-9);
});
