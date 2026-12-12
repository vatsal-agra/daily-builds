import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../src/sim.js';
import { gridScenario } from '../src/scenarios.js';
import { makeController, FixedTime, Webster, MaxPressure } from '../src/signals.js';
import { capacity, PRESETS } from '../src/idm.js';
import { tournament, meanCI } from '../src/tournament.js';

const fakeLinks = n => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, lanes: 1, length: 200, entered: 0, vehicles: [[]], count() { return this.vehicles[0].length; } }));
const fakeSim = { t: 0, dt: 0.25, net: { links: new Map(), nodes: new Map() } };

test('fixed-time: exact stage timing G → amber 3 → all-red 2 → next phase', () => {
  const c = new FixedTime('J', fakeLinks(2), { green: [10, 20] });
  const changes = [];
  let prev = `${c.phase}${c.stage}`;
  for (let i = 1; i <= 320; i++) {
    c.update(fakeSim, 0.25);
    const k = `${c.phase}${c.stage}`;
    if (k !== prev) { changes.push([i * 0.25, k]); prev = k; }
  }
  assert.deepEqual(changes.slice(0, 6), [[10, '0amber'], [13, '0allred'], [15, '1green'], [35, '1amber'], [38, '1allred'], [40, '0green']]);
  assert.equal(c.cycleLength(), 40);
});

test('aspect: exactly one approach is non-red at any time (conflict-free by construction)', () => {
  const c = new FixedTime('J', fakeLinks(4), { green: 7 });
  for (let i = 0; i < 1000; i++) {
    c.update(fakeSim, 0.25);
    const nonRed = c.approaches.filter(a => c.aspect(a.id) !== 'red').length;
    assert.ok(nonRed <= 1);
  }
});

test('Webster: plan follows C0 = (1.5L + 5)/(1 − Y) and g_i ∝ y_i', () => {
  const links = fakeLinks(2);
  const c = new Webster('J', links, { minGreen: 1 });
  const sim = { t: 0 };
  c.plan(sim);
  links[0].entered = 120; links[1].entered = 40; sim.t = 600;
  c.plan(sim);
  const s = capacity(PRESETS.city, PRESETS.city.len).flow;
  const y = [120 / 600 / s, 40 / 600 / s];
  const Y = y[0] + y[1], L = 2 * 5;
  const C0 = (1.5 * L + 5) / (1 - Y);
  assert.ok(Y < 0.95);
  assert.ok(Math.abs(c.lastPlan.cycle - Math.max(C0, 30)) < 1e-9, `${c.lastPlan.cycle} vs ${C0}`);
  assert.ok(Math.abs(c.greens[0] / c.greens[1] - 3) < 1e-9);
});

test('max-pressure: picks the approach with the highest pressure, never an empty one', () => {
  const links = fakeLinks(3);
  const mk = (n, next) => Array.from({ length: n }, () => ({ v: 0, pos: 190, len: 5, route: ['x', next], ri: 0 }));
  links[1].vehicles[0] = mk(5, 'out1');
  links[2].vehicles[0] = mk(2, 'out2');
  const out1 = { id: 'out1', to: 'K', vehicles: [[{ pos: 180, len: 5 }, { pos: 160, len: 5 }, { pos: 140, len: 5 }, { pos: 120, len: 5 }]], count() { return 4; } };
  const out2 = { id: 'out2', to: 'B', vehicles: [[]], count() { return 0; } };
  const sim = { t: 0, dt: 0.25, net: { links: new Map([['out1', out1], ['out2', out2]]), nodes: new Map([['K', { kind: 'signal' }], ['B', { kind: 'boundary' }]]) } };
  const c = new MaxPressure('J', links, { switchCost: 0, minGreen: 0, step: 0 });
  const P = c.pressures(sim);
  assert.equal(P[0], -Infinity);        // empty approach is ineligible
  assert.equal(P[1], 5 - 4);
  assert.equal(P[2], 2 - 0);            // exit to boundary has no downstream queue
  c.update(sim, 0.25);
  assert.equal(c.nextPhase, 2);
});

test('unknown controller type is rejected with the list of valid ones', () => {
  assert.throws(() => makeController('psychic', 'J', fakeLinks(1), {}), /fixed, webster, actuated, maxpressure/);
});

test('tournament: common random numbers (identical arrivals per seed), CIs, and a ranking', () => {
  const res = tournament({ gridOptions: { rows: 2, cols: 2, rate: 120 }, seeds: 3, duration: 900 });
  assert.equal(res.results.length, 4);
  // CRN: the arrival stream depends only on the seed, so total arrivals match across controllers
  const arrivals = res.results.map(r => r.runs.map(x => x.exited + x.inNetwork).join(','));
  assert.equal(new Set(arrivals).size, 1);
  for (const r of res.results) { assert.ok(r.delay.ci95 > 0 && Number.isFinite(r.delay.ci95)); assert.equal(r.collisions, 0); }
  assert.equal(res.ranking[0], res.best);
});

test('meanCI: Student-t interval', () => {
  const r = meanCI([1, 2, 3, 4, 5]);
  assert.equal(r.mean, 3);
  assert.ok(Math.abs(r.ci95 - 2.776 * Math.sqrt(2.5) / Math.sqrt(5)) < 1e-9);
});

test('actuated control in a real grid skips phases with no demand and rests on green', () => {
  const spec = gridScenario({ rows: 1, cols: 1, rate: 0, controller: 'actuated' });
  spec.sources[0].rate = 400; // only one approach has traffic
  const sim = new Simulation(spec, { seed: 1 });
  sim.run(600);
  const c = [...sim.controllers.values()][0];
  assert.ok(c.switches <= 1, `switches ${c.switches}: with a single demand stream the signal should stay with it`);
  assert.ok(sim.stats.exited > 40);
});
