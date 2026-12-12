// Incident experiments: a temporary lane closure and a moving bottleneck (slow truck) on a
// two-lane road. Loop detectors measure what each does to flow. The closure reports queue
// discharge rate, congestion extent and recovery time.

import { Simulation } from './sim.js';
import { capacity, PRESETS } from './idm.js';

function road({ length, lanes, demand, truckFraction, detectorEvery, interval }) {
  const detectors = [];
  for (let x = detectorEvery; x < length; x += detectorEvery) detectors.push({ id: `d${x}`, link: 'road', pos: x, interval });
  return {
    name: 'two-lane road',
    nodes: [{ id: 'in', x: 0, y: 0, kind: 'boundary' }, { id: 'out', x: length, y: 0, kind: 'boundary' }],
    links: [{ id: 'road', from: 'in', to: 'out', lanes, length, speedLimit: 120 / 3.6 }],
    sources: [{ id: 'in', link: 'road', rate: demand, truckFraction }],
    detectors,
  };
}

/**
 * Lane closure: lane `lane` is closed over [start, end] between tFrom and tUntil.
 * Returns the time series from the detector just downstream of the closure (discharge) and
 * one far upstream, plus:
 *   dischargeFlow   mean flow past the closure while it is active and a queue exists (veh/h)
 *   laneCapacity    analytic IDM capacity of one lane (veh/h), for comparison
 *   maxQueueExtent  furthest upstream extent of congestion (speed < 40 km/h) behind the closure (m)
 *   recoverySeconds time after reopening until every detector is above 70 km/h again
 */
export function laneClosureExperiment({ length = 4000, demand = 2000, closeStart = 2800, closeEnd = 3000, lane = 1, tFrom = 300, tUntil = 900, duration = 2400, truckFraction = 0.05, seed = 1, dt = 0.25 } = {}) {
  if (!(closeStart > 0 && closeEnd > closeStart && closeEnd < length)) throw new Error('closure must satisfy 0 < start < end < length');
  if (!(tUntil > tFrom && duration > tUntil)) throw new Error('need tFrom < tUntil < duration');
  const interval = 30;
  const spec = road({ length, lanes: 2, demand, truckFraction, detectorEvery: 200, interval });
  spec.closures = [{ link: 'road', lane, start: closeStart, end: closeEnd, from: tFrom, until: tUntil }];
  const sim = new Simulation(spec, { seed, dt });
  sim.run(duration);
  const dets = sim.detectors;
  const downstream = dets.find(d => d.pos > closeEnd);
  const upstreamDets = dets.filter(d => d.pos < closeStart).sort((a, b) => b.pos - a.pos);
  // discharge: downstream flow during the closure, once a queue has formed behind it
  const nearUp = upstreamDets[0];
  const during = downstream.records.filter((r, i) => r.t > tFrom + 120 && r.t <= tUntil && (nearUp.records[i]?.speed ?? 999) < 40);
  const dischargeFlow = during.length ? during.reduce((a, r) => a + r.flow, 0) / during.length : null;
  // congestion extent: furthest-upstream detector that ever sees < 40 km/h during the closure
  let maxQueueExtent = 0;
  for (const d of upstreamDets) {
    if (d.records.some(r => r.t > tFrom && r.t <= tUntil + 600 && r.speed !== null && r.speed < 40)) maxQueueExtent = Math.max(maxQueueExtent, closeStart - d.pos);
  }
  // recovery: first interval after reopening where every detector reports > 70 km/h
  let recoverySeconds = null;
  const nRec = Math.min(...dets.map(d => d.records.length));
  for (let i = 0; i < nRec; i++) {
    const t = dets[0].records[i].t;
    if (t <= tUntil) continue;
    if (dets.every(d => d.records[i].speed === null || d.records[i].speed > 70)) { recoverySeconds = t - tUntil; break; }
  }
  const cap = capacity(PRESETS.car).flow * 3600;
  return {
    demand, closure: { lane, start: closeStart, end: closeEnd, from: tFrom, until: tUntil },
    dischargeFlow, laneCapacity: cap, twoLaneCapacity: 2 * cap, maxQueueExtent, recoverySeconds,
    collisions: sim.stats.collisions, exited: sim.stats.exited,
    series: {
      t: downstream.records.map(r => r.t),
      downstreamFlow: downstream.records.map(r => r.flow),
      upstreamSpeed: nearUp.records.map(r => r.speed),
    },
  };
}

/**
 * Moving bottleneck: a truck with desired speed v0 is inserted at `at` seconds. Compares
 * the mean speed of the vehicles that finished in the window before vs after it entered,
 * and the flow measured right behind the truck as it drives. Overtaking on the other lane
 * keeps this from being a full blockage.
 */
export function movingBottleneckExperiment({ length = 6000, demand = 2400, v0 = 50 / 3.6, at = 300, duration = 1500, seed = 1, lanes = 2, dt = 0.25 } = {}) {
  if (!(v0 > 0)) throw new Error('bottleneck v0 must be > 0');
  const spec = road({ length, lanes, demand, truckFraction: 0, detectorEvery: 500, interval: 60 });
  spec.bottlenecks = [{ link: 'road', lane: 0, pos: 200, at, v0, type: 'truck' }];
  const sim = new Simulation(spec, { seed, dt });
  let truck = null;
  const behind = []; // (t, number of vehicles within 300 m behind the truck, their mean speed)
  sim.run(duration, s => {
    if (!truck && s.bottlenecks[0].vehicleId) truck = [...s.vehicles].find(v => v.id === s.bottlenecks[0].vehicleId);
    if (truck && truck.link && s.steps % 40 === 0) {
      let n = 0, vs = 0;
      for (const lane of truck.link.vehicles) for (const v of lane) if (v !== truck && v.pos < truck.pos && v.pos > truck.pos - 300) { n++; vs += v.v; }
      behind.push({ t: s.t, pos: truck.pos, n, meanSpeed: n ? (vs / n) * 3.6 : null });
    }
  });
  const pre = sim.stats.completed.filter(c => c.t < at + length / (120 / 3.6));
  const post = sim.stats.completed.filter(c => c.t > at + 200 && !c.bottleneck);
  const meanTT = arr => (arr.length ? arr.reduce((a, c) => a + c.tt, 0) / arr.length : null);
  const late = behind.filter(b => b.t > at + 300);
  return {
    demand, truckSpeedKmh: v0 * 3.6, inserted: !!truck, insertionFailed: sim.bottlenecks[0].failed ?? null,
    meanTravelTimeBefore: meanTT(pre), meanTravelTimeAfter: meanTT(post),
    platoonBehindTruck: late.length ? late.reduce((a, b) => a + b.n, 0) / late.length : null,
    platoonSpeedKmh: late.filter(b => b.meanSpeed !== null).length ? late.filter(b => b.meanSpeed !== null).reduce((a, b) => a + b.meanSpeed, 0) / late.filter(b => b.meanSpeed !== null).length : null,
    collisions: sim.stats.collisions, trace: behind,
  };
}
