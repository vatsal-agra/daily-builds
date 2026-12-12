#!/usr/bin/env node
// Shockwave command-line interface.

import { readFileSync, writeFileSync } from 'node:fs';
import { Simulation } from './src/sim.js';
import { PRESETS, unstableBand, capacity, stringStability } from './src/idm.js';
import { ringScenario, highwayScenario, gridScenario, validateScenario, SUGIYAMA_PARAMS, BUILTIN } from './src/scenarios.js';
import { TrajectoryRecorder, spaceTime, waveSpeed, fundamentalDiagram, stabilityProbe, fillRow } from './src/detectors.js';
import { tournament } from './src/tournament.js';
import { spaceTimeSVG } from './src/svg.js';
import { laneClosureExperiment, movingBottleneckExperiment } from './src/incident.js';

const HELP = `shockwave: a microscopic traffic simulator and traffic-science lab

usage: node cli.js <command> [options]

commands
  ring        Sugiyama phantom-jam experiment (22 cars, 230 m ring): space-time
              diagram + measured jam wave speed
                --N 22 --length 230 --noise 0.15 --duration 600 --svg out.svg
                --preset sugiyama|car|truck|city (car: 100 veh on 2000 m)
  highway     on-ramp bottleneck: loop-detector table + space-time diagram
                --mainRate 2600 --rampRate 700 --lanes 2 --duration 1800 --svg out.svg
  grid        signalised grid: summary for one controller
                --controller fixed|webster|actuated|maxpressure --rows 3 --cols 3
                --rate 120 --ewFactor 2 --duration 2400
  fd          fundamental diagram: simulated vs analytic flow at each density
                --densities 10,20,...  --noise 0.1 --perturb 5 --warmup 900
  stability   Wilson string-stability band + simulated probes on each side
                --preset car|truck|city|sugiyama
  compare     controller tournament on a grid: mean delay with 95% CI over seeds
                --seeds 5 (plus grid options)
  incident    lane closure (queue discharge rate, capacity drop, queue extent,
              recovery time) and moving bottleneck (slow truck) experiments
                --demand 2000 --closeFrom 300 --closeUntil 900 --truckSpeed 50
  scenario    run a JSON scenario file:  scenario <file.json> --duration 1800
  serve       serve the live web visualizer:  serve --port 8080

common options
  --seed N     RNG seed (default 1)
  --dt S       time step in seconds (default 0.25)
  --json       machine-readable output
`;

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (!key) throw new Error("empty option name '--'");
      const nxt = argv[i + 1];
      if (nxt === undefined || nxt.startsWith('--')) out[key] = true;
      else { out[key] = nxt; i++; }
    } else out._.push(a);
  }
  return out;
}

function num(args, key, def, { min = -Infinity, max = Infinity, int = false } = {}) {
  if (args[key] === undefined) return def;
  const v = Number(args[key]);
  if (args[key] === true || !Number.isFinite(v)) throw new Error(`--${key} expects a number, got '${args[key]}'`);
  if (int && !Number.isInteger(v)) throw new Error(`--${key} expects an integer, got ${v}`);
  if (v < min || v > max) throw new Error(`--${key} must be in [${min}, ${max}], got ${v}`);
  return v;
}

const f1 = x => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(1));
const f0 = x => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(0));

function table(rows, cols) {
  const w = cols.map(c => Math.max(c.h.length, ...rows.map(r => String(c.f(r)).length)));
  const line = cols.map((c, i) => c.h.padStart(w[i])).join('  ');
  return [line, w.map(n => '─'.repeat(n)).join('  '), ...rows.map(r => cols.map((c, i) => String(c.f(r)).padStart(w[i])).join('  '))].join('\n');
}

/** ASCII space-time diagram: rows = time, cols = space, glyph = speed band. */
export function asciiSpaceTime(field, vmax) {
  const ramp = '.:-=+*#%@'; // fast = '.', slow = dense glyph; a blank cell means no vehicle there
  const lines = [];
  for (let k = 0; k < field.grid.length; k++) {
    const row = field.grid[k].map(v => {
      if (v === null) return ' ';
      const f = Math.min(1, Math.max(0, v / vmax));
      return ramp[Math.min(ramp.length - 1, Math.floor((1 - f) * ramp.length))];
    }).join('');
    lines.push(`${f0(field.t[k]).padStart(6)}s │${row}│`);
  }
  return lines.join('\n');
}

function commonSimOpts(args) {
  return { seed: num(args, 'seed', 1, { int: true }), dt: num(args, 'dt', 0.25, { min: 0.01, max: 2 }) };
}

function presetParams(name) {
  const p = name === 'sugiyama' ? SUGIYAMA_PARAMS : PRESETS[name];
  if (!p) throw new Error(`--preset must be one of sugiyama, car, truck, city (got '${name}')`);
  return p;
}

function cmdRing(args) {
  const preset = args.preset ?? 'sugiyama';
  const params = presetParams(preset);
  const isSug = preset === 'sugiyama';
  const N = num(args, 'N', isSug ? 22 : 100, { min: 1, max: 5000, int: true });
  const length = num(args, 'length', isSug ? 230 : 2000, { min: 20 });
  const noise = num(args, 'noise', 0.15, { min: 0, max: 5 });
  const duration = num(args, 'duration', isSug ? 600 : 1200, { min: 10 });
  const spec = ringScenario({ N, length, noise, params });
  const sim = new Simulation(spec, commonSimOpts(args));
  const rec = new TrajectoryRecorder('ring', 1);
  sim.recorders.push(rec);
  sim.run(duration);
  const settled = rec.samples.filter(s => s.t >= Math.min(120, duration / 3));
  const field = spaceTime(settled, length, Math.min(60, Math.max(10, Math.round(length / 5))));
  const wave = waveSpeed(field, { ring: true });
  const st = stringStability(params, N / length);
  const speeds = [...sim.vehicles].map(v => v.v * 3.6);
  const res = {
    N, length, densityPerKm: (N / length) * 1000, equilibriumSpeedKmh: st.v * 3.6,
    wilsonCriterion: st.criterion, predictedStable: st.stable,
    finalMeanSpeedKmh: speeds.reduce((a, b) => a + b, 0) / speeds.length,
    finalMinSpeedKmh: Math.min(...speeds), finalMaxSpeedKmh: Math.max(...speeds),
    jam: wave ? { waveSpeedKmh: wave.cKmh, correlation: wave.correlation } : null,
    collisions: sim.stats.collisions,
  };
  const filled = f => ({ ...f, grid: f.grid.map(r => { const x = fillRow(r, true); return x ? Array.from(x) : r; }) });
  if (args.svg) { writeFileSync(args.svg, spaceTimeSVG(filled(spaceTime(rec.samples, length, Math.min(120, N * 2))), { title: `Ring: ${N} vehicles on ${length} m (${preset})`, vmax: params.v0 })); res.svg = args.svg; }
  if (args.json) return console.log(JSON.stringify(res, null, 2));
  const coarse = filled(spaceTime(rec.samples.filter((_, i) => i % Math.max(1, Math.round(duration / 40)) === 0), length, Math.min(64, Math.max(16, N * 2))));
  console.log(`Ring road (${preset} drivers): ${N} vehicle${N === 1 ? '' : 's'} on ${length} m (${f1(res.densityPerKm)} veh/km), noise ${noise}`);
  console.log(`Equilibrium speed ${f1(res.equilibriumSpeedKmh)} km/h; Wilson criterion ${res.wilsonCriterion.toFixed(4)} → ${st.stable ? 'string-STABLE' : 'string-UNSTABLE (expect phantom jams)'}\n`);
  console.log('space-time diagram (x → along ring, t ↓; dense glyph = slow)');
  console.log(asciiSpaceTime(coarse, params.v0));
  console.log(`\nfinal speeds: mean ${f1(res.finalMeanSpeedKmh)}  min ${f1(res.finalMinSpeedKmh)}  max ${f1(res.finalMaxSpeedKmh)} km/h`);
  console.log(wave ? `jam wave speed: ${f1(wave.cKmh)} km/h (negative = travels upstream; correlation ${wave.correlation.toFixed(3)})` : 'no stop-and-go wave detected (flow is homogeneous)');
  console.log(`collisions: ${res.collisions}${res.svg ? `\nSVG written to ${res.svg}` : ''}`);
}

function cmdHighway(args) {
  const opts = {
    mainRate: num(args, 'mainRate', 2600, { min: 0, max: 12000 }), rampRate: num(args, 'rampRate', 700, { min: 0, max: 4000 }),
    lanes: num(args, 'lanes', 2, { min: 1, max: 5, int: true }), truckFraction: num(args, 'truckFraction', 0.1, { min: 0, max: 1 }),
  };
  const duration = num(args, 'duration', 1800, { min: 60 });
  const spec = highwayScenario(opts);
  const sim = new Simulation(spec, commonSimOpts(args));
  const rec = new TrajectoryRecorder('main', 10);
  sim.recorders.push(rec);
  sim.run(duration);
  const sum = sim.summary();
  const det = sim.detectors.map(d => {
    const r = d.records.slice(Math.floor(d.records.length / 3));
    const mean = k => r.length ? r.reduce((s, x) => s + (x[k] ?? 0), 0) / r.length : null;
    return { id: d.id, pos: d.pos, flow: mean('flow'), speed: mean('speed'), occupancy: mean('occupancy') };
  });
  const out = { scenario: spec.name, ...opts, duration, summary: sum, detectors: det, sources: sim.sources.map(s => ({ id: s.id, spawned: s.spawned, waiting: s.queue.length })) };
  if (args.svg) { writeFileSync(args.svg, spaceTimeSVG(spaceTime(rec.samples, 3000, 150), { title: 'Highway on-ramp: speed field', vmax: 120 / 3.6, marks: [{ x: 1800, label: 'merge start' }, { x: 2100, label: 'merge end' }] })); out.svg = args.svg; }
  if (args.json) return console.log(JSON.stringify(out, null, 2));
  console.log(`Highway with on-ramp: ${opts.lanes} lanes + acceleration lane (1800–2100 m), mainline ${opts.mainRate} veh/h, ramp ${opts.rampRate} veh/h\n`);
  console.log(table(det, [
    { h: 'detector', f: r => r.id }, { h: 'pos (m)', f: r => r.pos }, { h: 'flow (veh/h)', f: r => f0(r.flow) },
    { h: 'speed (km/h)', f: r => f1(r.speed) }, { h: 'occupancy', f: r => r.occupancy == null ? '—' : (r.occupancy * 100).toFixed(1) + '%' },
  ]));
  const coarse = spaceTime(rec.samples.filter((_, i) => i % Math.max(1, Math.round(duration / 10 / 30)) === 0), 3000, 60);
  console.log('\nspace-time diagram (x → 0..3000 m, t ↓; dense glyph = slow; merge zone at columns 36–42)');
  console.log(asciiSpaceTime(coarse, 120 / 3.6));
  console.log(`\nexited ${sum.exited}, in network ${sum.inNetwork}, waiting at entries ${sum.queued}; mean travel time ${f1(sum.meanTravelTime)} s, mean delay ${f1(sum.meanDelay)} s`);
  console.log(`lane changes ${sum.laneChanges}, collisions ${sum.collisions}${out.svg ? `\nSVG written to ${out.svg}` : ''}`);
}

function gridOpts(args) {
  return {
    rows: num(args, 'rows', 3, { min: 1, max: 8, int: true }), cols: num(args, 'cols', 3, { min: 1, max: 8, int: true }),
    rate: num(args, 'rate', 120, { min: 0, max: 2000 }), ewFactor: num(args, 'ewFactor', 2, { min: 0, max: 10 }),
    block: num(args, 'block', 200, { min: 60, max: 2000 }),
    controller: args.controller ?? 'actuated',
  };
}

function cmdGrid(args) {
  const opts = gridOpts(args);
  const duration = num(args, 'duration', 2400, { min: 60 });
  const sim = new Simulation(gridScenario(opts), { ...commonSimOpts(args), routing: args.routing ?? 'static' });
  sim.run(duration);
  const s = sim.summary();
  const ctrl = [...sim.controllers.values()];
  const out = { ...opts, duration, summary: s, switchesPerJunction: ctrl.reduce((a, c) => a + c.switches, 0) / ctrl.length };
  if (args.json) return console.log(JSON.stringify(out, null, 2));
  console.log(`${opts.rows}×${opts.cols} grid, ${opts.controller} control, ${opts.rate} veh/h per entry (×${opts.ewFactor} east–west), ${duration} s\n`);
  const none = s.exited === 0;
  console.log(`completed trips   ${s.exited}`);
  console.log(`mean travel time  ${none ? '— (no completed trips)' : f1(s.meanTravelTime) + ' s'}`);
  console.log(`mean delay        ${none ? '—' : f1(s.meanDelay)} s per finished trip (vs free flow, incl. waiting to enter)`);
  console.log(`delay / arrival   ${f1(s.delayPerArrival)} s (all arrivals, incl. unfinished: no survivorship bias)`);
  console.log(`throughput        ${f0(s.throughputPerHour)} veh/h`);
  console.log(`in network        ${s.inNetwork}   waiting at entries ${s.queued}   mean speed ${f1(s.meanSpeed * 3.6)} km/h`);
  console.log(`signal switches   ${f1(out.switchesPerJunction)} per junction   collisions ${s.collisions}`);
}

function cmdFD(args) {
  const preset = args.preset ?? 'car';
  const params = preset === 'sugiyama' ? SUGIYAMA_PARAMS : PRESETS[preset];
  if (!params) throw new Error(`--preset must be one of car, truck, city, sugiyama`);
  const densities = args.densities ? String(args.densities).split(',').map(Number) : [5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
  const maxRho = 1000 / (params.len + params.s0);
  if (densities.some(d => !(d > 0 && d < maxRho))) throw new Error(`--densities must be in (0, ${f1(maxRho)}) veh/km for this preset`);
  const rows = fundamentalDiagram({
    params, densities, noise: num(args, 'noise', 0.1, { min: 0, max: 5 }), perturb: num(args, 'perturb', 5, { min: 0, max: 20 }),
    warmup: num(args, 'warmup', 900, { min: 0 }), measure: num(args, 'measure', 300, { min: 10 }), dt: num(args, 'dt', 0.25, { min: 0.01, max: 2 }),
    seed: num(args, 'seed', 1, { int: true }),
  });
  const cap = capacity(params);
  if (args.json) return console.log(JSON.stringify({ preset, capacity: { rhoKm: cap.rho * 1000, flowPerHour: cap.flow * 3600 }, rows }, null, 2));
  console.log(`Fundamental diagram (${preset}): single-lane ring, ${f0(cap.flow * 3600)} veh/h analytic capacity at ${f1(cap.rho * 1000)} veh/km\n`);
  console.log(table(rows, [
    { h: 'ρ (veh/km)', f: r => f1(r.rhoKm) }, { h: 'Q sim', f: r => f0(r.qSim) }, { h: 'Q analytic', f: r => f0(r.qEq) },
    { h: 'err %', f: r => r.qEq > 0 ? f1((100 * (r.qSim - r.qEq)) / r.qEq) : '—' }, { h: 'v sim', f: r => f1(r.vSim) },
    { h: 'speed σ', f: r => f1(r.speedStd) }, { h: 'Wilson', f: r => (r.predictedStable ? 'stable' : 'UNSTABLE') },
    { h: 'observed', f: r => (r.speedStd < 1 ? 'homogeneous' : 'stop&go') },
  ]));
  const dtUsed = num(args, 'dt', 0.25, { min: 0.01, max: 2 });
  if (dtUsed > 0.5) console.log(`\nnote: dt = ${dtUsed} s. Wilson's criterion is a continuous-time result, and a coarse time step adds\nnumerical instability, so densities just inside the stable band may wobble. Use dt <= 0.5 for comparisons.`);
  console.log('\nIn the stable band the simulated flow sits on the analytic curve. In the unstable band');
  console.log('a jam forms, and the flow falls below the equilibrium curve (capacity drop).');
}

function cmdStability(args) {
  const preset = args.preset ?? 'car';
  const params = preset === 'sugiyama' ? SUGIYAMA_PARAMS : PRESETS[preset];
  if (!params) throw new Error(`--preset must be one of car, truck, city, sugiyama`);
  const bands = unstableBand(params);
  const probes = [];
  for (const [lo, hi] of bands) {
    const loK = lo * 1000, hiK = hi * 1000;
    for (const rho of [loK * 0.6, (loK + hiK) / 2, Math.min(hiK * 1.05, 1000 / (params.len + params.s0) * 0.97)]) {
      probes.push(stabilityProbe({ params, rhoKm: rho, duration: num(args, 'duration', 600, { min: 60 }) }));
    }
  }
  if (args.json) return console.log(JSON.stringify({ preset, unstableBandsPerKm: bands.map(b => b.map(x => x * 1000)), probes }, null, 2));
  console.log(`Wilson linear string stability (${preset}): f_v²/2 − f_Δv·f_v − f_s ≥ 0  ⇔  stable`);
  console.log(bands.length ? `unstable band(s): ${bands.map(([a, b]) => `${f1(a * 1000)}–${f1(b * 1000)} veh/km`).join(', ')}\n` : 'string-stable at every density\n');
  console.log(table(probes, [
    { h: 'ρ (veh/km)', f: r => f1(r.rhoKm) }, { h: 'v_e (km/h)', f: r => f1(r.vEqKmh) }, { h: 'criterion', f: r => r.criterion.toFixed(4) },
    { h: 'predicted', f: r => (r.predictedStable ? 'stable' : 'unstable') }, { h: 'amp early', f: r => r.early.toExponential(2) },
    { h: 'amp late', f: r => r.late.toExponential(2) }, { h: 'observed', f: r => (r.observedStable ? 'decays' : 'grows') },
    { h: 'agree', f: r => (r.predictedStable === r.observedStable ? '✓' : '✗') },
  ]));
}

function cmdCompare(args) {
  const opts = gridOpts(args);
  const seeds = num(args, 'seeds', 5, { min: 1, max: 50, int: true });
  const duration = num(args, 'duration', 2400, { min: 60 });
  const res = tournament({ gridOptions: opts, seeds, duration, controllers: args.controllers ? String(args.controllers).split(',') : undefined });
  if (args.json) return console.log(JSON.stringify(res, null, 2));
  console.log(`Controller tournament: ${opts.rows}×${opts.cols} grid, ${opts.rate} veh/h/entry ×${opts.ewFactor} E–W, ${seeds} seeds × ${duration} s\n`);
  console.log(table(res.results, [
    { h: 'controller', f: r => r.controller }, { h: 'delay/veh (s)', f: r => `${f1(r.delay.mean)} ± ${f1(r.delay.ci95)}` },
    { h: 'finished-trip delay', f: r => f1(r.completedDelay.mean) },
    { h: 'travel (s)', f: r => f1(r.travelTime.mean) }, { h: 'trips', f: r => f0(r.exited.mean) },
    { h: 'stops/veh', f: r => r.stops.mean.toFixed(2) }, { h: 'left in net', f: r => f0(r.inNetwork.mean) },
  ]));
  console.log('\ndelay/veh counts every vehicle that arrived, including those still in the network or');
  console.log('waiting to enter. Finished-trip delay alone rewards controllers that gridlock.');
  console.log(`best (lowest delay per vehicle): ${res.best}. ${res.significant ? 'Its 95% CI does not overlap the runner-up.' : 'Its 95% CI overlaps the runner-up, so the ranking is not conclusive.'}`);
}

function cmdIncident(args) {
  const demand = num(args, 'demand', 2000, { min: 100, max: 5000 });
  const tFrom = num(args, 'closeFrom', 300, { min: 0 });
  const tUntil = num(args, 'closeUntil', 900, { min: tFrom + 30 });
  const duration = num(args, 'duration', Math.max(2400, tUntil + 1200), { min: tUntil + 60 });
  const seed = num(args, 'seed', 1, { int: true });
  const lc = laneClosureExperiment({ demand, tFrom, tUntil, duration, seed });
  const truckKmh = num(args, 'truckSpeed', 50, { min: 5, max: 110 });
  const mb2 = movingBottleneckExperiment({ demand: Math.min(demand * 1.2, 3000), v0: truckKmh / 3.6, seed, lanes: 2 });
  const mb1 = movingBottleneckExperiment({ demand: Math.min(demand * 0.6, 1500), v0: truckKmh / 3.6, seed, lanes: 1 });
  if (args.json) return console.log(JSON.stringify({ laneClosure: lc, movingBottleneck: { twoLane: mb2, oneLane: mb1 } }, null, 2));
  console.log(`Lane closure: 2-lane road, ${demand} veh/h, right lane closed at 2800–3000 m from t=${tFrom} to ${tUntil} s\n`);
  const drop = lc.dischargeFlow ? 100 * (1 - lc.dischargeFlow / lc.laneCapacity) : null;
  console.log(`  queue discharge past the closure  ${f0(lc.dischargeFlow)} veh/h`);
  console.log(`  analytic one-lane capacity        ${f0(lc.laneCapacity)} veh/h  → capacity drop ${drop === null ? '—' : f1(drop) + '%'}`);
  console.log(`  congestion reached                ${f0(lc.maxQueueExtent)} m upstream of the closure`);
  console.log(`  recovery after reopening          ${lc.recoverySeconds === null ? 'not within the run' : lc.recoverySeconds + ' s'}`);
  console.log(`  collisions                        ${lc.collisions}`);
  const ramp = '▁▂▃▄▅▆▇█';
  const spark = xs => xs.map(x => x === null ? ' ' : ramp[Math.min(7, Math.max(0, Math.floor((x / 120) * 8)))]).join('');
  console.log(`\n  speed just upstream (30 s bins, ▁ slow … █ 120 km/h):\n  ${spark(lc.series.upstreamSpeed)}`);
  console.log(`\nMoving bottleneck: a ${truckKmh} km/h truck enters at t=300 s\n`);
  for (const [name, m] of [['two lanes (overtaking possible)', mb2], ['one lane (no overtaking)', mb1]]) {
    console.log(`  ${name}, ${m.demand} veh/h`);
    if (!m.inserted) { console.log(`    truck could not be inserted: ${m.insertionFailed}`); continue; }
    console.log(`    mean travel time ${f1(m.meanTravelTimeBefore)} s before → ${f1(m.meanTravelTimeAfter)} s after`);
    console.log(`    platoon within 300 m behind the truck: ${f1(m.platoonBehindTruck)} vehicles at ${f1(m.platoonSpeedKmh)} km/h`);
  }
}

function cmdScenario(args) {
  const file = args._[1];
  if (!file) throw new Error('usage: scenario <file.json> [--duration s]');
  let raw;
  try { raw = readFileSync(file, 'utf8'); } catch (e) { throw new Error(`cannot read '${file}': ${e.code ?? e.message}`); }
  let json;
  try { json = JSON.parse(raw); } catch (e) { throw new Error(`'${file}' is not valid JSON: ${e.message}`); }
  const spec = validateScenario(json);
  const duration = num(args, 'duration', spec.duration ?? 1200, { min: 1 });
  const sim = new Simulation(spec, commonSimOpts(args));
  sim.run(duration);
  const s = sim.summary();
  const det = sim.detectors.map(d => ({ id: d.id, records: d.records.length, meanFlow: d.records.length ? d.records.reduce((a, r) => a + r.flow, 0) / d.records.length : null }));
  const out = { scenario: spec.name ?? file, duration, summary: s, detectors: det, bottlenecks: sim.bottlenecks.map(b => ({ at: b.at, inserted: !!b.vehicleId, failed: b.failed ?? null })) };
  if (args.json) return console.log(JSON.stringify(out, null, 2));
  console.log(`${out.scenario}: ${duration} s simulated`);
  for (const [k, v] of Object.entries(s)) console.log(`  ${k.padEnd(18)} ${typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(2)) : v}`);
  for (const d of det) console.log(`  detector ${d.id}: mean flow ${f0(d.meanFlow)} veh/h over ${d.records} intervals`);
}

async function cmdServe(args) {
  const { serve } = await import('./src/server.js');
  const port = num(args, 'port', 8080, { min: 0, max: 65535, int: true });
  const srv = await serve(port);
  console.log(`Shockwave visualizer at http://localhost:${srv.address().port}/  (Ctrl-C to stop)`);
}

export async function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  const cmds = { ring: cmdRing, highway: cmdHighway, grid: cmdGrid, fd: cmdFD, stability: cmdStability, compare: cmdCompare, incident: cmdIncident, scenario: cmdScenario, serve: cmdServe };
  if (!cmd || args.help || cmd === 'help') { console.log(HELP); return 0; }
  if (!cmds[cmd]) throw new Error(`unknown command '${cmd}'. Run 'node cli.js help'.`);
  await cmds[cmd](args);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('cli.js')) {
  main(process.argv.slice(2)).catch(e => { console.error(`error: ${e.message}`); process.exit(1); });
}

export { BUILTIN };
