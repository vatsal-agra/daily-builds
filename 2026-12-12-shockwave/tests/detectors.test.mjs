import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../src/sim.js';
import { highwayScenario, ringScenario } from '../src/scenarios.js';
import { waveSpeed, spaceTime, fillRow, TrajectoryRecorder } from '../src/detectors.js';
import { spaceTimeSVG, speedColor } from '../src/svg.js';

test('waveSpeed recovers the speed of a synthetic travelling wave exactly (oracle)', () => {
  // v(x, t) = 10 + 5 sin(2π (x - c t) / λ) on a 1000 m ring, c = -4.2 m/s
  for (const c of [-4.2, -2, 3]) {
    const L = 1000, nx = 200, lam = 250;
    const samples = [];
    for (let t = 0; t <= 300; t += 1) {
      const cars = [];
      for (let i = 0; i < nx; i++) { const x = (i + 0.5) * (L / nx); cars.push({ pos: x, v: 10 + 5 * Math.sin((2 * Math.PI * (x - c * t)) / lam) }); }
      samples.push({ t, cars });
    }
    const w = waveSpeed(spaceTime(samples, L, nx), { ring: true, lag: 10 });
    assert.ok(Math.abs(w.c - c) < 0.05, `c=${c}: got ${w.c}`);
    assert.ok(w.correlation > 0.99);
  }
});

test('waveSpeed returns null on a flat (jam-free) field', () => {
  const samples = Array.from({ length: 50 }, (_, t) => ({ t, cars: Array.from({ length: 40 }, (_, i) => ({ pos: i * 10, v: 20 })) }));
  assert.equal(waveSpeed(spaceTime(samples, 400, 40)), null);
});

test('fillRow interpolates gaps (circularly on a ring)', () => {
  assert.deepEqual(Array.from(fillRow([2, null, 4, null], true)), [2, 3, 4, 3]);
  assert.deepEqual(Array.from(fillRow([null, 2, null, 6], false)), [2, 2, 4, 6]);
  assert.equal(fillRow([null, null], true), null);
});

test('loop detector counts equal the true number of vehicles crossing it; occupancy in [0, 1]', () => {
  const sim = new Simulation(highwayScenario({ mainRate: 2400, rampRate: 600 }), { seed: 4 });
  const truth = new Map(sim.detectors.map(d => [d.id, 0]));
  sim.run(1200, s => { for (const v of s.vehicles) for (const d of s.detectors) if (v.prevPos < d.pos && v.pos >= d.pos) truth.set(d.id, truth.get(d.id) + 1); });
  for (const d of sim.detectors) {
    const counted = d.records.reduce((a, r) => a + r.count, 0);
    // records cover whole intervals only; the tail after the last full interval is excluded
    assert.ok(counted <= truth.get(d.id) && truth.get(d.id) - counted < 60, `${d.id}: ${counted} vs ${truth.get(d.id)}`);
    for (const r of d.records) assert.ok(r.occupancy >= 0 && r.occupancy <= 1);
  }
});

test('ring loop detector counts across the wrap-around', () => {
  const spec = ringScenario({ N: 10, length: 300, noise: 0 });
  spec.detectors = [{ id: 'x0', link: 'ring', pos: 1, interval: 30 }];
  const sim = new Simulation(spec, { seed: 1 });
  const rec = new TrajectoryRecorder('ring', 1);
  sim.recorders.push(rec);
  sim.run(300);
  const d = sim.detectors[0];
  const total = d.records.reduce((a, r) => a + r.count, 0);
  const laps = [...sim.vehicles].reduce((a, v) => a + (v.laps ?? 0), 0);
  assert.ok(Math.abs(total - laps) <= 10, `${total} crossings vs ${laps} laps`);
  assert.ok(total > 0);
});

test('SVG export is well-formed and escapes titles', () => {
  const f = { t: [0, 1], nx: 2, dx: 50, grid: [[1, null], [5, 10]] };
  const svg = spaceTimeSVG(f, { title: 'a <b> & "c"', vmax: 10 });
  assert.ok(svg.startsWith('<svg') && svg.trim().endsWith('</svg>'));
  assert.ok(svg.includes('a &lt;b&gt; &amp; &quot;c&quot;'));
  assert.equal(speedColor(0), 'rgb(200,30,45)');
  assert.equal(speedColor(1), 'rgb(40,170,130)');
});
