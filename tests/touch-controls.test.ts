import assert from 'node:assert/strict';
import test from 'node:test';
import { stickPush } from '../src/ui/touch-controls.ts';
import { FishSwimController } from '../src/sim/fish-controller.ts';
import { REMIX } from '../src/remix.config.ts';

const flat = () => -40;
// The distances below are for a push of 11.2 and a drag of 2.35. A remix may swim at another pace.
const push = REMIX.player.swimPower / 11.2;
const brake = REMIX.player.drag / 2.35;
const pace = push / brake;
const swimFor = (fish: FishSwimController, seconds: number) => {
  let state = fish.update(1 / 60, true, flat, []);
  const from = state.pos.clone();
  for (let t = 0; t < seconds; t += 1 / 60) state = fish.update(1 / 60, true, flat, []);
  return state.pos.clone().sub(from);
};

test('the thumb stick is still near its centre, grows with the push and stops at full speed', () => {
  assert.deepEqual(stickPush(3, -3), { strafe: 0, forward: 0 });
  assert.ok(Math.abs(stickPush(0, -22).forward - 0.5) < 1e-9);
  assert.ok(Math.abs(stickPush(0, -400).forward - 1) < 1e-9);
  const corner = stickPush(300, -300);
  assert.ok(Math.abs(Math.hypot(corner.strafe, corner.forward) - 1) < 1e-9);
});

test('the stick swims like the keys, backwards too, and stops when it is let go', () => {
  const byStick = new FishSwimController();
  byStick.setStick(0, 1);
  const byKey = new FishSwimController();
  byKey.onKeyDown('KeyW');
  const stick = swimFor(byStick, 2);
  assert.ok(stick.z < -4 * pace, `swam ${stick.z}`);
  assert.ok(stick.distanceTo(swimFor(byKey, 2)) < 1e-6);
  byKey.setStick(0, 1);
  byKey.clearInputs();
  assert.ok(Math.abs(swimFor(byKey, 4).z) < (2.5 * pace) / brake);
  const back = new FishSwimController();
  back.setStick(0, -1);
  assert.ok(swimFor(back, 2).z > 3 * pace);
});

test('a half push is slower than a full one, and stick plus key is not faster than either', () => {
  const half = new FishSwimController();
  half.setStick(0, 0.5);
  const full = new FishSwimController();
  full.setStick(0, 1);
  const both = new FishSwimController();
  both.setStick(0, 1);
  both.onKeyDown('KeyW');
  const h = swimFor(half, 2).length();
  const f = swimFor(full, 2).length();
  assert.ok(h < f * 0.75, `${h} against ${f}`);
  assert.ok(Math.abs(swimFor(both, 2).length() - f) < 1e-6);
});
