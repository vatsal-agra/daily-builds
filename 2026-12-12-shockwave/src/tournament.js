// Controller tournament: run every signal controller on the same grid over the same seeds
// (common random numbers: seed k produces the same arrival stream for every controller)
// and report means with 95% confidence intervals.

import { Simulation } from './sim.js';
import { gridScenario } from './scenarios.js';
import { CONTROLLERS } from './signals.js';

// two-sided 97.5% Student-t quantiles for df = 1..30
const T975 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];

export function meanCI(xs) {
  const n = xs.length;
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  if (n < 2) return { mean, sd: 0, ci95: Infinity, n };
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  const t = n - 1 <= 30 ? T975[n - 2] : 1.96;
  return { mean, sd, ci95: (t * sd) / Math.sqrt(n), n };
}

export function tournament({ gridOptions = {}, seeds = 5, duration = 2400, controllers = Object.keys(CONTROLLERS) } = {}) {
  for (const c of controllers) if (!CONTROLLERS[c]) throw new Error(`unknown controller '${c}'`);
  if (!(seeds >= 1)) throw new Error('seeds must be >= 1');
  const results = controllers.map(controller => {
    const runs = [];
    for (let seed = 1; seed <= seeds; seed++) {
      const sim = new Simulation(gridScenario({ ...gridOptions, controller }), { seed });
      sim.run(duration);
      const s = sim.summary();
      const stops = sim.stats.completed.length ? sim.stats.completed.reduce((a, c) => a + c.stops, 0) / sim.stats.completed.length : 0;
      runs.push({ seed, delay: s.delayPerArrival, completedDelay: s.meanDelay, travelTime: s.meanTravelTime, exited: s.exited, inNetwork: s.inNetwork + s.queued, stops, collisions: s.collisions });
    }
    const agg = k => meanCI(runs.map(r => r[k]));
    return { controller, delay: agg('delay'), completedDelay: agg('completedDelay'), travelTime: agg('travelTime'), exited: agg('exited'), inNetwork: agg('inNetwork'), stops: agg('stops'), collisions: runs.reduce((a, r) => a + r.collisions, 0), runs };
  });
  const ranked = results.slice().sort((a, b) => a.delay.mean - b.delay.mean);
  const [first, second] = ranked;
  const significant = !!second && first.delay.mean + first.delay.ci95 < second.delay.mean - second.delay.ci95;
  return { gridOptions, seeds, duration, results, ranking: ranked.map(r => r.controller), best: first.controller, significant };
}
