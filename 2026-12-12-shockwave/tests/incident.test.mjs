import test from 'node:test';
import assert from 'node:assert/strict';
import { laneClosureExperiment, movingBottleneckExperiment } from '../src/incident.js';

test('lane closure: discharge below one-lane capacity, queue forms, network recovers after reopening', () => {
  const r = laneClosureExperiment({ demand: 2000, duration: 2400 });
  assert.ok(r.dischargeFlow > 900 && r.dischargeFlow < r.laneCapacity, `${r.dischargeFlow}`);
  assert.ok(r.maxQueueExtent >= 200);
  assert.ok(r.recoverySeconds !== null && r.recoverySeconds < 1200);
  assert.equal(r.collisions, 0);
});

test('moving bottleneck: on one lane the platoon is locked to the truck speed; overtaking helps on two', () => {
  const one = movingBottleneckExperiment({ lanes: 1, demand: 1000, v0: 50 / 3.6 });
  const two = movingBottleneckExperiment({ lanes: 2, demand: 2000, v0: 50 / 3.6 });
  assert.ok(one.inserted && two.inserted);
  assert.ok(Math.abs(one.platoonSpeedKmh - 50) < 2, `${one.platoonSpeedKmh}`);
  assert.ok(two.platoonSpeedKmh > one.platoonSpeedKmh + 5);
  assert.ok(one.meanTravelTimeAfter > one.meanTravelTimeBefore);
  assert.equal(one.collisions + two.collisions, 0);
});
