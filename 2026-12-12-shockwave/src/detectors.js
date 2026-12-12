// Measurement instruments: loop detectors, trajectory recording, space-time diagrams,
// the fundamental-diagram sweep, the string-stability probe and the jam wave-speed estimator.

import { Simulation } from './sim.js';
import { eqFlow, eqSpeed, stringStability, PRESETS } from './idm.js';

export { LoopDetector } from './loop.js';

/** Records (t, pos, v, lane, id) for every vehicle on a link every `every` seconds. */
export class TrajectoryRecorder {
  constructor(linkId, every = 1) { this.linkId = linkId; this.every = every; this.samples = []; this._next = 0; }
  sample(sim) {
    if (sim.t + 1e-9 < this._next) return;
    this._next = sim.t + this.every;
    const link = sim.net.links.get(this.linkId);
    const snap = { t: sim.t, cars: [] };
    for (let lane = 0; lane < link.lanes; lane++) for (const v of link.vehicles[lane]) snap.cars.push({ id: v.id, pos: v.pos, v: v.v, lane });
    this.samples.push(snap);
  }
}

/**
 * Space-time speed field: bins (time × space) of mean speed (m/s), null for empty cells.
 * This is the classic picture of stop-and-go waves as diagonal stripes.
 */
export function spaceTime(samples, length, nx = 100) {
  const grid = samples.map(s => {
    const sum = new Float64Array(nx), cnt = new Uint32Array(nx);
    for (const c of s.cars) {
      const i = Math.min(nx - 1, Math.max(0, Math.floor((c.pos / length) * nx)));
      sum[i] += c.v; cnt[i]++;
    }
    return Array.from(sum, (v, i) => (cnt[i] ? v / cnt[i] : null));
  });
  return { t: samples.map(s => s.t), nx, dx: length / nx, grid };
}

/** Fill empty bins by circular (ring) or linear interpolation between neighbours. */
export function fillRow(row, ring) {
  const n = row.length, out = new Float64Array(n);
  const idx = [];
  for (let i = 0; i < n; i++) if (row[i] !== null) idx.push(i);
  if (!idx.length) return null;
  for (let i = 0; i < n; i++) {
    if (row[i] !== null) { out[i] = row[i]; continue; }
    // nearest known neighbours
    let L = -1, R = -1;
    for (let d = 1; d < n; d++) {
      if (L < 0) { const j = ring ? (i - d + n) % n : i - d; if (j >= 0 && row[j] !== null) L = j; }
      if (R < 0) { const j = ring ? (i + d) % n : i + d; if (j < n && row[j] !== null) R = j; }
      if (L >= 0 && R >= 0) break;
    }
    if (L < 0) out[i] = row[R]; else if (R < 0) out[i] = row[L];
    else {
      const dl = ring ? (i - L + n) % n : i - L, dr = ring ? (R - i + n) % n : R - i;
      out[i] = (row[L] * dr + row[R] * dl) / (dl + dr);
    }
  }
  return out;
}

/**
 * Estimate the propagation speed of stop-and-go waves from a space-time field.
 * For a time lag τ, find the spatial shift δ that maximises the correlation between the
 * (mean-removed) speed profiles at t and t+τ, averaged over all t. The wave speed is
 * c = δ / τ: negative means the wave travels upstream, against the traffic.
 * Returns { c (m/s), cKmh, correlation, lagSteps } or null if the field is flat (no waves).
 */
export function waveSpeed(field, { ring = true, lag = 10, maxSpeed = 40 / 3.6 } = {}) {
  const rows = field.grid.map(r => fillRow(r, ring));
  const dtS = field.t.length > 1 ? field.t[1] - field.t[0] : 1;
  const lagSteps = Math.max(1, Math.round(lag / dtS));
  const nx = field.nx;
  const maxShift = Math.min(Math.floor(nx / 2) - 1, Math.ceil((maxSpeed * lagSteps * dtS) / field.dx));
  // variance check: no waves -> no estimate
  let varSum = 0, varN = 0;
  for (const r of rows) if (r) { const m = r.reduce((a, b) => a + b, 0) / nx; for (const v of r) { varSum += (v - m) ** 2; varN++; } }
  if (!varN || Math.sqrt(varSum / varN) < 0.3) return null;
  let best = { shift: 0, corr: -Infinity };
  const corrs = new Map();
  for (let sh = -maxShift; sh <= maxShift; sh++) {
    let num = 0, d1 = 0, d2 = 0;
    for (let k = 0; k + lagSteps < rows.length; k++) {
      const a = rows[k], b = rows[k + lagSteps];
      if (!a || !b) continue;
      const ma = a.reduce((x, y) => x + y, 0) / nx, mb = b.reduce((x, y) => x + y, 0) / nx;
      for (let i = 0; i < nx; i++) {
        let j = i + sh;
        if (ring) j = ((j % nx) + nx) % nx; else if (j < 0 || j >= nx) continue;
        const x = a[i] - ma, y = b[j] - mb;
        num += x * y; d1 += x * x; d2 += y * y;
      }
    }
    const corr = d1 > 0 && d2 > 0 ? num / Math.sqrt(d1 * d2) : -Infinity;
    corrs.set(sh, corr);
    if (corr > best.corr) best = { shift: sh, corr };
  }
  // sub-bin refinement: vertex of the parabola through the best shift and its neighbours
  let shift = best.shift;
  const cm = corrs.get(best.shift - 1), cp = corrs.get(best.shift + 1);
  if (Number.isFinite(cm) && Number.isFinite(cp)) {
    const den = cm - 2 * best.corr + cp;
    if (den < 0) shift += Math.max(-0.5, Math.min(0.5, (cm - cp) / (2 * den)));
  }
  const c = (shift * field.dx) / (lagSteps * dtS);
  return { c, cKmh: c * 3.6, correlation: best.corr, lagSteps };
}

/** Build a single-lane (or multi-lane) ring spec with N vehicles evenly spaced at equilibrium. */
export function ringSpec({ N, length, lanes = 1, params = {}, type = 'car', perturb = 0, seedJitter = 0, rng = null }) {
  const p = { ...PRESETS[type] ?? PRESETS.car, ...(params[type] ?? params) };
  const perLane = Math.ceil(N / lanes);
  const gap = length / perLane - p.len;
  const v = eqSpeed(p, gap);
  const initial = [];
  let k = 0;
  for (let lane = 0; lane < lanes; lane++) {
    const n = Math.min(perLane, N - lane * perLane);
    for (let i = 0; i < n; i++) {
      let pos = (i * length) / n + (lane * length) / (2 * n);
      // the displacement is capped at half the gap: a larger one would start the run with an
      // overlap (a collision built into the initial state)
      if (k === 0 && perturb) pos += Math.sign(perturb) * Math.min(Math.abs(perturb), Math.max(0, gap) / 2);
      if (seedJitter && rng) pos += (rng.next() - 0.5) * seedJitter;
      pos = ((pos % length) + length) % length;
      initial.push({ link: 'ring', lane, pos, v, type });
      k++;
    }
  }
  return {
    name: 'ring',
    links: [{ id: 'ring', ring: true, length, lanes }],
    params: { [type]: p },
    initial,
  };
}

/** Edie's generalised flow/density over the whole ring at one instant (veh/s, veh/m). */
export function ringFlowDensity(sim, linkId = 'ring') {
  const link = sim.net.links.get(linkId);
  let n = 0, vs = 0;
  for (const lane of link.vehicles) for (const v of lane) { n++; vs += v.v; }
  const rho = n / (link.length * link.lanes);
  return { rho, q: n ? rho * (vs / n) : 0, vMean: n ? vs / n : 0 };
}

/**
 * Fundamental-diagram sweep. For each density, simulate a single-lane ring, discard
 * `warmup` seconds and average Edie's flow over `measure` seconds. Compare with the
 * analytic IDM equilibrium flow and with Wilson's stability prediction.
 */
export function fundamentalDiagram({ params = PRESETS.car, densities, length = 1000, warmup = 300, measure = 300, noise = 0, perturb = 0, dt = 0.25, seed = 1 } = {}) {
  const rows = [];
  for (const rhoKm of densities) {
    const rho = rhoKm / 1000;
    const N = Math.max(1, Math.round(rho * length));
    const spec = ringSpec({ N, length, params: { car: params }, perturb });
    const sim = new Simulation(spec, { dt, noise, seed });
    sim.run(warmup);
    let qSum = 0, vSum = 0, k = 0, vVar = 0, minV = Infinity;
    const steps = Math.round(measure / dt);
    for (let i = 0; i < steps; i++) {
      sim.step();
      const fd = ringFlowDensity(sim);
      qSum += fd.q; vSum += fd.vMean; k++;
      let sd = 0;
      const lane = sim.net.links.get('ring').vehicles[0];
      for (const v of lane) { sd += (v.v - fd.vMean) ** 2; if (v.v < minV) minV = v.v; }
      vVar += Math.sqrt(sd / lane.length);
    }
    const rhoReal = N / length;
    const st = stringStability(params, rhoReal, params.len);
    rows.push({
      rhoKm: rhoReal * 1000,
      N,
      qSim: (qSum / k) * 3600,
      qEq: eqFlow(params, rhoReal, params.len) * 3600,
      vSim: (vSum / k) * 3.6,
      vEq: st.v * 3.6,
      speedStd: (vVar / k) * 3.6,
      minSpeed: minV * 3.6,
      predictedStable: st.stable,
      criterion: st.criterion,
      collisions: sim.stats.collisions,
    });
  }
  return rows;
}

/**
 * String-stability probe. Start N vehicles in exact equilibrium on a ring, displace one by
 * `perturb` metres, and measure the amplitude of the speed disturbance (max |v - v_e|) as it
 * evolves. Returns the growth factor between an early window and the end of the run.
 * For the long-wavelength analysis, use N >= 100.
 */
export function stabilityProbe({ params = PRESETS.car, rhoKm, N = 120, perturb = 1, duration = 600, dt = 0.1 } = {}) {
  const rho = rhoKm / 1000;
  const length = N / rho;
  const spec = ringSpec({ N, length, params: { car: params }, perturb });
  const sim = new Simulation(spec, { dt, noise: 0, seed: 1 });
  const st = stringStability(params, N / length, params.len);
  const amp = () => {
    let m = 0;
    for (const v of sim.net.links.get('ring').vehicles[0]) m = Math.max(m, Math.abs(v.v - st.v));
    return m;
  };
  // amplitude after initial transient (the displaced car's gap mismatch excites everything)
  sim.run(Math.min(60, duration / 4));
  const early = amp();
  sim.run(duration - Math.min(60, duration / 4));
  const late = amp();
  return {
    rhoKm: (N / length) * 1000, N, vEqKmh: st.v * 3.6, criterion: st.criterion,
    predictedStable: st.stable, early, late, growth: late / Math.max(early, 1e-12),
    observedStable: late <= early, collisions: sim.stats.collisions,
  };
}
