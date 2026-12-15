import type { BounceBox } from './types.ts';

export const BOUNCE_OCCLUSION = {
  blockCell: 32,
  blockInset: 0.05,
  rayMargin: 0.002,
  epsilon: 1e-8,
  stride: 6,
  hashOffset: 32768,
  hashStride: 65536,
} as const;

export interface BlockerHit {
  readonly dist: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly minY: number;
  readonly maxY: number;
}

export function cellHash(x: number, z: number): number {
  return (x + BOUNCE_OCCLUSION.hashOffset) * BOUNCE_OCCLUSION.hashStride + (z + BOUNCE_OCCLUSION.hashOffset);
}

export function buildBlockerGrid(blockers: readonly BounceBox[]): Map<number, Float32Array> {
  const lists: Map<number, number[]> = new Map<number, number[]>();
  const size: number = BOUNCE_OCCLUSION.blockCell;
  for (const box of blockers) {
    if (box.maxX <= box.minX || box.maxY <= box.minY || box.maxZ <= box.minZ) continue;
    const x0: number = Math.floor(box.minX / size);
    const x1: number = Math.floor(box.maxX / size);
    const z0: number = Math.floor(box.minZ / size);
    const z1: number = Math.floor(box.maxZ / size);
    for (let z: number = z0; z <= z1; z += 1) {
      for (let x: number = x0; x <= x1; x += 1) {
        const key: number = cellHash(x, z);
        const list: number[] | undefined = lists.get(key);
        if (list !== undefined) list.push(box.minX, box.maxX, box.minY, box.maxY, box.minZ, box.maxZ);
        else lists.set(key, [box.minX, box.maxX, box.minY, box.maxY, box.minZ, box.maxZ]);
      }
    }
  }
  const packed: Map<number, Float32Array> = new Map<number, Float32Array>();
  for (const [key, values] of lists) packed.set(key, Float32Array.from(values));
  return packed;
}

export function isInsideBlocker(grid: ReadonlyMap<number, Float32Array>, x: number, y: number, z: number): boolean {
  const arr: Float32Array | undefined = grid.get(cellHash(Math.floor(x / BOUNCE_OCCLUSION.blockCell), Math.floor(z / BOUNCE_OCCLUSION.blockCell)));
  if (arr === undefined) return false;
  const inset: number = BOUNCE_OCCLUSION.blockInset;
  for (let i: number = 0; i < arr.length; i += BOUNCE_OCCLUSION.stride) {
    const minX: number = arr[i] ?? 0;
    const maxX: number = arr[i + 1] ?? 0;
    const minY: number = arr[i + 2] ?? 0;
    const maxY: number = arr[i + 3] ?? 0;
    const minZ: number = arr[i + 4] ?? 0;
    const maxZ: number = arr[i + 5] ?? 0;
    if (x > minX + inset && x < maxX - inset && y > minY + inset && y < maxY - inset && z > minZ + inset && z < maxZ - inset) return true;
  }
  return false;
}

function segmentHitsBox(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
): boolean {
  if ((ay <= minY && by <= minY) || (ay >= maxY && by >= maxY)) return false;
  if ((ax <= minX && bx <= minX) || (ax >= maxX && bx >= maxX)) return false;
  if ((az <= minZ && bz <= minZ) || (az >= maxZ && bz >= maxZ)) return false;
  const dx: number = bx - ax;
  const dy: number = by - ay;
  const dz: number = bz - az;
  let t0: number = BOUNCE_OCCLUSION.rayMargin;
  let t1: number = 1 - BOUNCE_OCCLUSION.rayMargin;
  if (Math.abs(dx) < BOUNCE_OCCLUSION.epsilon) {
    if (ax <= minX || ax >= maxX) return false;
  } else {
    let s0: number = (minX - ax) / dx;
    let s1: number = (maxX - ax) / dx;
    if (s0 > s1) {
      const swap: number = s0;
      s0 = s1;
      s1 = swap;
    }
    if (s0 > t0) t0 = s0;
    if (s1 < t1) t1 = s1;
    if (t0 >= t1) return false;
  }
  if (Math.abs(dz) < BOUNCE_OCCLUSION.epsilon) {
    if (az <= minZ || az >= maxZ) return false;
  } else {
    let s0: number = (minZ - az) / dz;
    let s1: number = (maxZ - az) / dz;
    if (s0 > s1) {
      const swap: number = s0;
      s0 = s1;
      s1 = swap;
    }
    if (s0 > t0) t0 = s0;
    if (s1 < t1) t1 = s1;
    if (t0 >= t1) return false;
  }
  if (Math.abs(dy) < BOUNCE_OCCLUSION.epsilon) {
    if (ay <= minY || ay >= maxY) return false;
  } else {
    let s0: number = (minY - ay) / dy;
    let s1: number = (maxY - ay) / dy;
    if (s0 > s1) {
      const swap: number = s0;
      s0 = s1;
      s1 = swap;
    }
    if (s0 > t0) t0 = s0;
    if (s1 < t1) t1 = s1;
    if (t0 >= t1) return false;
  }
  return true;
}

export function segmentVisible(
  grid: ReadonlyMap<number, Float32Array>,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): boolean {
  const size: number = BOUNCE_OCCLUSION.blockCell;
  const x0: number = Math.floor(Math.min(ax, bx) / size);
  const x1: number = Math.floor(Math.max(ax, bx) / size);
  const z0: number = Math.floor(Math.min(az, bz) / size);
  const z1: number = Math.floor(Math.max(az, bz) / size);
  for (let z: number = z0; z <= z1; z += 1) {
    for (let x: number = x0; x <= x1; x += 1) {
      const arr: Float32Array | undefined = grid.get(cellHash(x, z));
      if (arr === undefined) continue;
      for (let i: number = 0; i < arr.length; i += BOUNCE_OCCLUSION.stride) {
        if (segmentHitsBox(ax, ay, az, bx, by, bz, arr[i] ?? 0, arr[i + 1] ?? 0, arr[i + 2] ?? 0, arr[i + 3] ?? 0, arr[i + 4] ?? 0, arr[i + 5] ?? 0)) {
          return false;
        }
      }
    }
  }
  return true;
}

export function raycastBlocker(
  grid: ReadonlyMap<number, Float32Array>,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  minDist: number,
): BlockerHit | null {
  const len: number = Math.hypot(dx, dy, dz);
  if (len < BOUNCE_OCCLUSION.epsilon || maxDist <= minDist) return null;
  const ndx: number = dx / len;
  const ndy: number = dy / len;
  const ndz: number = dz / len;
  const ex: number = ox + ndx * maxDist;
  const ez: number = oz + ndz * maxDist;
  const size: number = BOUNCE_OCCLUSION.blockCell;
  const x0: number = Math.floor(Math.min(ox, ex) / size);
  const x1: number = Math.floor(Math.max(ox, ex) / size);
  const z0: number = Math.floor(Math.min(oz, ez) / size);
  const z1: number = Math.floor(Math.max(oz, ez) / size);
  let bestDist: number = maxDist;
  let bestNx: number = -ndx;
  let bestNy: number = -ndy;
  let bestNz: number = -ndz;
  let bestMinY: number = 0;
  let bestMaxY: number = 0;
  let found: boolean = false;
  for (let z: number = z0; z <= z1; z += 1) {
    for (let x: number = x0; x <= x1; x += 1) {
      const arr: Float32Array | undefined = grid.get(cellHash(x, z));
      if (arr === undefined) continue;
      for (let i: number = 0; i < arr.length; i += BOUNCE_OCCLUSION.stride) {
        const minX: number = arr[i] ?? 0;
        const maxX: number = arr[i + 1] ?? 0;
        const minY: number = arr[i + 2] ?? 0;
        const maxY: number = arr[i + 3] ?? 0;
        const minZ: number = arr[i + 4] ?? 0;
        const maxZ: number = arr[i + 5] ?? 0;
        let tMin: number = minDist;
        let tMax: number = bestDist;
        let hitAxis: number = 0;
        if (Math.abs(ndx) < BOUNCE_OCCLUSION.epsilon) {
          if (ox <= minX || ox >= maxX) continue;
        } else {
          let s0: number = (minX - ox) / ndx;
          let s1: number = (maxX - ox) / ndx;
          if (s0 > s1) {
            const swap: number = s0;
            s0 = s1;
            s1 = swap;
          }
          if (s0 > tMin) {
            tMin = s0;
            hitAxis = 1;
          }
          if (s1 < tMax) tMax = s1;
          if (tMin >= tMax) continue;
        }
        if (Math.abs(ndy) < BOUNCE_OCCLUSION.epsilon) {
          if (oy <= minY || oy >= maxY) continue;
        } else {
          let s0: number = (minY - oy) / ndy;
          let s1: number = (maxY - oy) / ndy;
          if (s0 > s1) {
            const swap: number = s0;
            s0 = s1;
            s1 = swap;
          }
          if (s0 > tMin) {
            tMin = s0;
            hitAxis = 2;
          }
          if (s1 < tMax) tMax = s1;
          if (tMin >= tMax) continue;
        }
        if (Math.abs(ndz) < BOUNCE_OCCLUSION.epsilon) {
          if (oz <= minZ || oz >= maxZ) continue;
        } else {
          let s0: number = (minZ - oz) / ndz;
          let s1: number = (maxZ - oz) / ndz;
          if (s0 > s1) {
            const swap: number = s0;
            s0 = s1;
            s1 = swap;
          }
          if (s0 > tMin) {
            tMin = s0;
            hitAxis = 3;
          }
          if (s1 < tMax) tMax = s1;
          if (tMin >= tMax) continue;
        }
        if (hitAxis > 0 && tMin < bestDist) {
          bestDist = tMin;
          bestNx = hitAxis === 1 ? (ndx > 0 ? -1 : 1) : 0;
          bestNy = hitAxis === 2 ? (ndy > 0 ? -1 : 1) : 0;
          bestNz = hitAxis === 3 ? (ndz > 0 ? -1 : 1) : 0;
          bestMinY = minY;
          bestMaxY = maxY;
          found = true;
        }
      }
    }
  }
  return found ? { dist: bestDist, nx: bestNx, ny: bestNy, nz: bestNz, minY: bestMinY, maxY: bestMaxY } : null;
}
