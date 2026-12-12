import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateScenario, gridScenario, ringScenario, highwayScenario } from '../src/scenarios.js';
import { Simulation } from '../src/sim.js';

test('validator reports every problem at once, with JSON paths', () => {
  try {
    validateScenario({ nodes: [{ id: 'a', x: 0, y: 0 }], links: [{ id: 'l', from: 'a', to: 'zz', lanes: 0 }], sources: [{ link: 'nope', rate: -1 }], controllers: [{ node: 'q', type: 'magic' }] });
    assert.fail('should throw');
  } catch (e) {
    for (const s of ["links[0].to: unknown node 'zz'", 'links[0].lanes', "sources[0].link: unknown link 'nope'", 'sources[0].rate', "controllers[0].node", "controllers[0].type: 'magic'"]) assert.ok(e.message.includes(s), `missing: ${s}\n${e.message}`);
  }
});

test('builtin scenarios via JSON, with overrides', () => {
  const spec = validateScenario({ builtin: 'grid', options: { rows: 2, cols: 2, controller: 'webster' }, duration: 99 });
  assert.equal(spec.duration, 99);
  assert.equal(spec.controllers.length, 4);
  assert.throws(() => validateScenario({ builtin: 'moon' }), /unknown 'moon'/);
  assert.throws(() => validateScenario([]), /JSON object/);
});

test('route connectivity and approach endpoints are enforced by the simulator', () => {
  const spec = JSON.parse(readFileSync(new URL('../examples/two-signal-arterial.json', import.meta.url)));
  const broken = structuredClone(spec);
  broken.sources[0].route = ['W>A', 'B>E'];
  assert.throws(() => new Simulation(broken), /not connected/);
  const bad2 = structuredClone(spec);
  bad2.controllers[0].approaches = ['B>E'];
  assert.throws(() => validateScenario(bad2), /does not end at 'A'/);
});

test('example scenarios validate and run collision-free', () => {
  for (const f of ['two-signal-arterial.json', 'highway-incident.json']) {
    const spec = validateScenario(JSON.parse(readFileSync(new URL(`../examples/${f}`, import.meta.url))));
    const sim = new Simulation(spec, { seed: 1 });
    sim.run(900);
    assert.equal(sim.stats.collisions, 0, f);
    assert.equal(sim.stats.emergencyBrakes, 0, f);
    assert.ok(sim.stats.exited > 100, f);
  }
});

test('builder argument checks', () => {
  assert.throws(() => gridScenario({ controller: 'x' }), /unknown controller/);
  assert.throws(() => gridScenario({ block: 10 }), /block/);
  assert.throws(() => ringScenario({ N: 100, length: 100 }), /do not fit/);
  assert.throws(() => highwayScenario({ mergeStart: 500, mergeEnd: 400 }), /mergeStart/);
});
