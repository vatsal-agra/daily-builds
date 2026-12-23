import test from 'node:test';
import assert from 'node:assert/strict';
import { bellFrequencies, bellTone, blowTime, renderRows, wavBytes } from '../src/bells.js';
import { StrikeJudge, advice } from '../src/striking.js';
import { rounds, RingingError } from '../src/row.js';

/** Strength of one frequency (Goertzel). */
function level(x, f, rate) {
  const c = 2 * Math.cos((2 * Math.PI * f) / rate); let a = 0; let b = 0;
  for (const v of x) { const t = v + c * a - b; b = a; a = t; }
  return Math.sqrt(Math.max(0, a * a + b * b - c * a * b)) / x.length;
}

test('eight bells are a major scale with a minor-third tierce in each', () => {
  const f = bellFrequencies(8);
  assert.ok(Math.abs(f[0] / f[7] - 2) < 1e-9);
  const steps = f.slice(1).map((x, i) => Math.round(12 * Math.log2(f[i] / x)));
  assert.deepEqual(steps, [1, 2, 2, 2, 1, 2, 2]);
  const t = bellTone(440, 22050, 1);
  for (const r of [0.5, 1, 1.2, 2]) assert.ok(level(t, 440 * r, 22050) > 5 * level(t, 440 * (r + 0.09), 22050), `partial ${r}`);
});

test('handstroke gap: one extra blow before every second row', () => {
  assert.ok(Math.abs(blowTime(1, 0, 6, 0.2) - blowTime(0, 5, 6, 0.2) - 0.2) < 1e-9);
  assert.ok(Math.abs(blowTime(2, 0, 6, 0.2) - blowTime(1, 5, 6, 0.2) - 0.4) < 1e-9);
});

test('rendered blows start when they should; WAV header is right', () => {
  const s = renderRows([rounds(4), rounds(4)], { gap: 0.5, tone: 0.3 });
  const rms = (t) => { const i = Math.round(t * 22050); return Math.sqrt(s.slice(i, i + 400).reduce((a, x) => a + x * x, 0) / 400); };
  for (let r = 0; r < 2; r++) for (let p = 0; p < 4; p++) { const t = blowTime(r, p, 4, 0.5); assert.ok(rms(t + 0.002) > 0.05); assert.ok(rms(t + 0.4) < 1e-6); }
  const w = wavBytes(s); const v = new DataView(w.buffer);
  assert.equal(new TextDecoder().decode(w.slice(0, 4)), 'RIFF');
  assert.equal(v.getUint32(40, true), s.length * 2); assert.equal(w.length, 44 + s.length * 2);
  assert.ok(Math.max(...s.map(Math.abs)) <= 0.9);
  assert.throws(() => renderRows([]), RingingError);
});

test('striking judge: perfect, late, uneven, missed and extra blows', () => {
  const exp = Array.from({ length: 20 }, (_, r) => ({ row: r, place: 0, time: r * 2 }));
  const run = (f) => { const j = new StrikeJudge(exp, 0.25, 6); exp.forEach((e) => { const t = f(e); if (t !== null) j.press(t); }); return j; };
  assert.equal(run((e) => e.time).summary().score, 100);
  const late = run((e) => e.time + 0.1).summary();
  assert.ok(Math.abs(late.mean - 0.1) < 1e-9); assert.match(advice(late, 0.25), /100 ms late/);
  assert.match(advice(run((e) => e.time + (e.row % 2 ? 0.1 : -0.1)).summary(), 0.25), /Uneven/);
  assert.equal(run((e) => (e.row % 2 ? null : e.time)).summary().missed, 10);
  const j = run((e) => e.time); assert.equal(j.press(1), null); assert.equal(j.summary().extra, 1);
  assert.ok(j.summary().score < 100);
});
