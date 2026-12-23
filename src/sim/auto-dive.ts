import * as THREE from 'three';
import type { BeaconDef, ObstacleSphere } from '../world/seabed-and-reef.ts';

// The two horizontal oscillations complete 20 and 17 cycles respectively.
// Plan along that whole loop so the climb starts before the next outcrop.
const turn = 40 * Math.PI,
  rate = 0.14,
  count = 4480;
const east = (t: number) => Math.sin(t) * 8.5;
const south = (t: number) => -3.5 + Math.cos(t * 0.85) * 10.5;
const cruise = (t: number, z: number) => -5.8 - Math.max(0, -z - 5) * 0.72 + Math.sin(t * 1.7) * 1.6;

export function planHeights(
  clearance: (x: number, z: number) => number,
  plants: ObstacleSphere[],
  beacons: BeaconDef[],
) {
  const step = turn / (count * rate);
  const heights = new Float32Array(count);
  const objects = plants.concat(
    beacons.map(({ pos }) => ({
      center: new THREE.Vector3(...pos),
      radius: 0.57,
    })),
  );
  for (let i = 0; i < count; i++) {
    const t = (i * turn) / count,
      x = east(t),
      z = south(t);
    let top = clearance(x, z);
    for (const { center, radius } of objects) {
      if (Math.abs(center.x - x) > radius + 0.5 || Math.abs(center.z - z) > radius + 0.5) continue;
      top = Math.max(top, center.y + radius);
    }
    heights[i] = Math.max(cruise(t, z), top + 1.02);
  }
  // Limit climb and descent across the wrap point, then ease changes of
  // slope with two centred averages. Allow room above each sampled crest.
  for (const direction of [1, -1]) {
    for (let i = 0; i < 2 * count; i++) {
      const j = (direction * i + 2 * count) % count;
      heights[j] = Math.max(heights[j], heights[(j - direction + count) % count] - 0.78 * step);
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    const prev = heights.slice();
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (let k = -3; k <= 3; k++) sum += prev[(i + k + count) % count];
      heights[i] = sum / 7;
    }
  }
  return heights;
}

export function diveAlong(heights: Float32Array) {
  return (seconds: number, position: THREE.Vector3, target: THREE.Vector3) => {
    const t = (seconds * rate) % turn,
      sample = (t * count) / turn,
      i = Math.floor(sample);
    // Quadratic spline keeps vertical velocity continuous across samples.
    const f = sample - i;
    const y =
      0.5 * (1 - f) ** 2 * heights[(i + count - 1) % count] +
      (0.5 + f * (1 - f)) * heights[i % count] +
      0.5 * f * f * heights[(i + 1) % count];
    position.set(east(t), y, south(t));
    // Look back down toward the original survey line during an ascent.
    const aim = THREE.MathUtils.lerp(y, cruise(t, position.z), 0.93);
    target.set(Math.sin(t + 0.32) * 7, aim - 1.52 + Math.sin(t * 1.3) * 1.8, position.z - 9.5);
  };
}
