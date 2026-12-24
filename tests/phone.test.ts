import assert from 'node:assert/strict';
import test from 'node:test';
import { LOOKS, isPhone, lensFor, pixelRatio } from '../src/phone.ts';

test('a coarse pointer gets the phone version and the address can overrule it', () => {
  assert.equal(isPhone('', true), true);
  assert.equal(isPhone('', false), false);
  assert.equal(isPhone('?phone=1', false), true);
  assert.equal(isPhone('?preset=2&phone=0', true), false);
});

test('a computer draws as many pixels as before', () => {
  const before = (density: number, w: number, h: number) =>
    Math.min(density, 2, Math.max(1, Math.sqrt(4_000_000 / (w * h))));
  for (const [density, w, h] of [[1, 1280, 720], [2, 1512, 982], [2, 2560, 1440], [1, 3840, 2160], [3, 430, 932]])
    assert.equal(pixelRatio(LOOKS.full, density, w, h), before(density, w, h));
  assert.equal(lensFor(false, 0.4), 62);
  assert.deepEqual(LOOKS.full.sardines, { share: 1, size: 1, room: 1 });
  assert.deepEqual(LOOKS.full.waterLight, { side: 256, turns: 1, steps: 10 });
});

test('a phone or tablet never draws more pixels than its memory allows', () => {
  for (const [w, h] of [[430, 932], [932, 430], [375, 667], [1024, 1366]]) {
    const ratio = pixelRatio(LOOKS.phone, 3, w, h);
    assert(ratio <= 1.5 && w * h * ratio * ratio <= 720_001, `${w}x${h}`);
  }
});

test('the lens opens on an upright phone only', () => {
  assert.equal(lensFor(true, 932 / 430), 62);
  const upright = lensFor(true, 430 / 932);
  assert(upright > 78 && upright <= 84);
});
