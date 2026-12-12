// Phase 3 gate: re-run every scenario that exposed a review finding and assert it is gone.
import { Simulation } from '../src/sim.js';
import { gridScenario, highwayScenario, ringScenario } from '../src/scenarios.js';

let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) fail++; };

for (const c of ['fixed', 'webster', 'actuated', 'maxpressure']) {
  for (const seed of [1, 2, 3]) {
    const sim = new Simulation(gridScenario({ controller: c }), { seed });
    sim.run(2400);
    const s = sim.summary();
    check(s.collisions === 0 && s.emergencyBrakes === 0 && sim.stats.minAcc > -9,
      `grid ${c} seed ${seed}: collisions ${s.collisions}, emergency ${s.emergencyBrakes}, worst decel ${sim.stats.minAcc.toFixed(1)} m/s²`);
  }
}
{
  const sim = new Simulation(highwayScenario(), { seed: 1 });
  sim.run(1800);
  check(sim.stats.collisions === 0 && sim.stats.minAcc > -9, `highway: collisions ${sim.stats.collisions}, worst decel ${sim.stats.minAcc.toFixed(1)}`);
}
{
  const sim = new Simulation(ringScenario({ N: 60, length: 1000, lanes: 2, noise: 0.2 }), { seed: 2 });
  sim.run(900);
  check(sim.stats.collisions === 0, `two-lane ring: collisions ${sim.stats.collisions}, lane changes ${sim.stats.laneChanges}`);
}
{
  // survivorship: delayPerArrival must count unfinished vehicles
  const sim = new Simulation(gridScenario({ controller: 'fixed', rate: 200, ewFactor: 2 }), { seed: 1 });
  sim.run(1800);
  const s = sim.summary();
  check(s.delayPerArrival > 0 && s.inNetwork + s.queued > 0, `delayPerArrival ${s.delayPerArrival.toFixed(1)} s counts ${s.inNetwork + s.queued} unfinished vehicles`);
}
console.log(fail ? `\n${fail} FAILED` : '\nreview gate: all clear');
process.exit(fail ? 1 : 0);
