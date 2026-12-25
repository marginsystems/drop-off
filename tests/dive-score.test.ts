import assert from 'node:assert/strict';
import test from 'node:test';
import { REMIX } from '../src/remix.config.ts';
import { beaconPoints } from '../src/sim/dive-score.ts';

const COUNT = 5;

test('a beacon is worth more when it is found quickly, and never less than its points', () => {
  assert.equal(beaconPoints(0), REMIX.beacons.points + REMIX.beacons.quickPoints);
  assert.ok(beaconPoints(20) > beaconPoints(40));
  assert.equal(beaconPoints(REMIX.beacons.quickSeconds), REMIX.beacons.points);
  assert.equal(beaconPoints(3600), REMIX.beacons.points);
});

test('one more beacon beats any speed', () => {
  for (let found = 1; found < COUNT; found++) {
    assert.ok((found + 1) * beaconPoints(3600) > found * beaconPoints(0), `${found} quick ones`);
  }
});
