import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../src/sim.js';
import { PRESETS, eqSpeed } from '../src/idm.js';
import { ringScenario, highwayScenario, gridScenario, SUGIYAMA_PARAMS } from '../src/scenarios.js';
import { fundamentalDiagram, stabilityProbe, TrajectoryRecorder, spaceTime, waveSpeed, ringSpec } from '../src/detectors.js';

const conserved = sim => {
  const s = sim.summary();
  return s.created === s.entered + s.queued && s.entered === s.exited + s.inNetwork;
};

test('determinism: same seed gives identical state, different seed differs', () => {
  const run = seed => { const sim = new Simulation(gridScenario({ controller: 'actuated' }), { seed }); sim.run(600); return JSON.stringify(sim.summary()); };
  assert.equal(run(5), run(5));
  assert.notEqual(run(5), run(6));
});

test('noise-free equilibrium ring stays exactly in equilibrium (stable density)', () => {
  const p = PRESETS.car;
  const spec = ringSpec({ N: 15, length: 1000, params: { car: p } });
  const sim = new Simulation(spec, { noise: 0, speedSpread: 0 });
  const ve = eqSpeed(p, 1000 / 15 - p.len);
  sim.run(300);
  for (const v of sim.vehicles) assert.ok(Math.abs(v.v - ve) < 1e-6, `${v.v} vs ${ve}`);
});

test('fundamental diagram: simulated flow matches the analytic IDM curve within 1% at stable densities', () => {
  const rows = fundamentalDiagram({ params: PRESETS.car, densities: [5, 10, 15, 20, 25, 125], noise: 0.1, perturb: 5, warmup: 600, measure: 200 });
  for (const r of rows) {
    assert.ok(r.predictedStable, `${r.rhoKm} should be Wilson-stable`);
    assert.ok(Math.abs(r.qSim - r.qEq) < Math.max(0.01 * r.qEq, 10), `ρ=${r.rhoKm}: ${r.qSim} vs ${r.qEq}`);
    assert.ok(r.speedStd < 1, `homogeneous at ${r.rhoKm}`);
    assert.equal(r.collisions, 0);
  }
});

test('fundamental diagram: inside the unstable band, stop-and-go forms and flow drops below the curve', () => {
  const rows = fundamentalDiagram({ params: PRESETS.car, densities: [40, 60, 80], noise: 0.1, perturb: 5, warmup: 900, measure: 200 });
  for (const r of rows) {
    assert.ok(!r.predictedStable);
    assert.ok(r.speedStd > 2, `stop&go expected at ${r.rhoKm}: σ=${r.speedStd}`);
    assert.ok(r.qSim < r.qEq, `capacity drop at ${r.rhoKm}`);
  }
});

test('Wilson string-stability prediction agrees with simulated perturbation growth', () => {
  for (const [p, rhos] of [[PRESETS.car, [15, 50, 90, 128]], [SUGIYAMA_PARAMS, [40, 100]]]) {
    for (const rhoKm of rhos) {
      // unstable modes can grow slowly (×2.4 in 1200 s at 90 veh/km), so run long enough
      const r = stabilityProbe({ params: p, rhoKm, duration: 1500 });
      assert.equal(r.observedStable, r.predictedStable, `ρ=${rhoKm}: predicted ${r.predictedStable}, growth ${r.growth}`);
      assert.equal(r.collisions, 0);
    }
  }
});

test('Sugiyama ring: a phantom jam forms; wave speed is upstream at 8–20 km/h; independent tracker agrees', () => {
  const sim = new Simulation(ringScenario(), { seed: 1 });
  const rec = new TrajectoryRecorder('ring', 0.5);
  sim.recorders.push(rec);
  sim.run(600);
  const s = rec.samples.filter(x => x.t >= 150);
  const minV = Math.min(...[...sim.vehicles].map(v => v.v));
  assert.ok(minV < 1, 'some car is (nearly) stopped in the jam');
  const w = waveSpeed(spaceTime(s, 230, 46), { ring: true });
  assert.ok(w && w.cKmh < -8 && w.cKmh > -20, `wave ${w?.cKmh}`);
  // independent estimate: unwrap the slowest car's position over time and fit a line
  let off = 0, prev = null; const pts = [];
  for (const snap of s) { const m = snap.cars.reduce((a, c) => (c.v < a.v ? c : a)); if (prev !== null) { if (m.pos - prev > 115) off -= 230; if (m.pos - prev < -115) off += 230; } prev = m.pos; pts.push([snap.t, m.pos + off]); }
  const n = pts.length, mt = pts.reduce((a, p) => a + p[0], 0) / n, mx = pts.reduce((a, p) => a + p[1], 0) / n;
  const slope = pts.reduce((a, p) => a + (p[0] - mt) * (p[1] - mx), 0) / pts.reduce((a, p) => a + (p[0] - mt) ** 2, 0);
  assert.ok(Math.abs(slope * 3.6 - w.cKmh) < 1.5, `tracker ${slope * 3.6} vs correlation ${w.cKmh}`);
  assert.equal(sim.stats.collisions, 0);
});

test('highway on-ramp: vehicles conserved, ramp cars merge before the lane ends, congestion at the merge', () => {
  const sim = new Simulation(highwayScenario({ mainRate: 3000, rampRate: 900 }), { seed: 2 });
  let beyond = 0;
  sim.run(1500, s => { for (const v of s.net.links.get('main').vehicles[0]) if (v.pos > 2100 + 1e-6) beyond++; });
  assert.equal(beyond, 0, 'no vehicle ever drives past the end of the acceleration lane');
  assert.ok(conserved(sim));
  const up = sim.detectors.find(d => d.id === 'upstream'), mg = sim.detectors.find(d => d.id === 'merge');
  const late = d => d.records.slice(-10).reduce((a, r) => a + (r.speed ?? 0), 0) / 10;
  assert.ok(late(mg) < late(up), `merge ${late(mg)} km/h should be slower than upstream ${late(up)}`);
  assert.ok(sim.stats.laneChanges > 200);
  assert.equal(sim.stats.collisions, 0);
  assert.equal(sim.stats.emergencyBrakes, 0);
});

test('grid: conservation, no collisions, no red-light running for every controller', () => {
  for (const controller of ['fixed', 'webster', 'actuated', 'maxpressure']) {
    const sim = new Simulation(gridScenario({ controller, rate: 140 }), { seed: 3 });
    sim.run(1800);
    assert.equal(sim.stats.redLightViolations, 0, `${controller}: red-light violations`);
    assert.ok(conserved(sim), controller);
    assert.equal(sim.stats.collisions, 0, controller);
    assert.ok(sim.stats.exited > 300, `${controller} completes trips`);
  }
});

test('dynamic routing runs and differs from static routing under congestion', () => {
  const a = new Simulation(gridScenario({ controller: 'fixed', rate: 150 }), { seed: 1, routing: 'static' }).run(1500).summary();
  const b = new Simulation(gridScenario({ controller: 'fixed', rate: 150 }), { seed: 1, routing: 'dynamic' }).run(1500).summary();
  assert.notEqual(JSON.stringify(a), JSON.stringify(b));
  assert.throws(() => new Simulation(gridScenario(), { routing: 'teleport' }), /routing/);
});

test('delayPerArrival counts unfinished vehicles (no survivorship bias)', () => {
  const sim = new Simulation(gridScenario({ controller: 'fixed', rate: 220, ewFactor: 2 }), { seed: 1 });
  sim.run(1200);
  const s = sim.summary();
  const finishedOnly = sim.stats.delays.reduce((a, b) => a + b, 0) / s.created;
  assert.ok(s.delayPerArrival > finishedOnly * 1.5, `${s.delayPerArrival} vs ${finishedOnly}`);
});

test('invalid simulation inputs throw clear errors', () => {
  assert.throws(() => new Simulation({}), /links/);
  assert.throws(() => new Simulation(gridScenario(), { dt: 0 }), /dt/);
  assert.throws(() => new Simulation(gridScenario(), { speedSpread: 2 }), /speedSpread/);
  assert.throws(() => new Simulation(ringScenario()).run(-1), /duration/);
});
