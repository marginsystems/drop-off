import { isInsideBlocker, raycastBlocker, segmentVisible } from './occlusion.ts';
import type { BlockerHit } from './occlusion.ts';
import type { AutoBounceOptions, BounceGroundGrid, BounceLightSource, BouncePatch, BounceVec3 } from './types.ts';

export const BOUNCE_PATCHES = {
  floorOutsets: [2.8, 7.2] as readonly number[],
  floorLift: 0.12,
  floorArea: 14,
  floorAlbedo: 0.36,
  wallOutset: 0.22,
  wallBackOffset: 0.34,
  wallDrop: 1.0,
  wallArea: 7.5,
  wallAlbedo: 0.42,
  oppositeReach: 38,
  oppositeMinDist: 2.5,
  oppositeArea: 16,
  pointWallReach: 14,
  pointWallMinDist: 0.5,
  pointFloorArea: 10,
  pointWallArea: 6,
  bounceReach: 28,
  softening: 2.5,
  minFloorGap: 0.2,
  minWallHeight: 0.5,
  wallTopMargin: 0.5,
  minIncidentDist: 0.5,
  upDotCutoff: 0.7,
  verticalLineThreshold: 0.7,
  verticalWallAreaScale: 0.65,
  rectWallLift: 0.6,
} as const;

const CARDINALS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export function sampleGroundHeight(ground: BounceGroundGrid | null, x: number, z: number): number {
  if (ground === null || ground.cols <= 0 || ground.rows <= 0 || ground.spanX <= 0 || ground.spanZ <= 0) return 0;
  const u: number = Math.min(1, Math.max(0, (x - ground.minX) / ground.spanX));
  const v: number = Math.min(1, Math.max(0, (z - ground.minZ) / ground.spanZ));
  const gx: number = u * (ground.cols - 1);
  const gz: number = v * (ground.rows - 1);
  const x0: number = Math.min(ground.cols - 1, Math.floor(gx));
  const z0: number = Math.min(ground.rows - 1, Math.floor(gz));
  const x1: number = Math.min(ground.cols - 1, x0 + 1);
  const z1: number = Math.min(ground.rows - 1, z0 + 1);
  const fx: number = gx - x0;
  const fz: number = gz - z0;
  const h00: number = ground.heights[z0 * ground.cols + x0] ?? 0;
  const h10: number = ground.heights[z0 * ground.cols + x1] ?? 0;
  const h01: number = ground.heights[z1 * ground.cols + x0] ?? 0;
  const h11: number = ground.heights[z1 * ground.cols + x1] ?? 0;
  return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
}

function lightCenter(light: BounceLightSource): BounceVec3 {
  let center: BounceVec3;
  switch (light.kind) {
    case 'point':
      center = light.position;
      break;
    case 'line':
      center = [(light.start[0] + light.end[0]) * 0.5, (light.start[1] + light.end[1]) * 0.5, (light.start[2] + light.end[2]) * 0.5];
      break;
    case 'rect':
      center = light.center;
      break;
  }
  return center;
}

function isVerticalLine(light: BounceLightSource): boolean {
  if (light.kind !== 'line') return false;
  const dx: number = light.end[0] - light.start[0];
  const dy: number = light.end[1] - light.start[1];
  const dz: number = light.end[2] - light.start[2];
  const len: number = Math.hypot(dx, dy, dz);
  return len > 1e-5 && Math.abs(dy) / len >= BOUNCE_PATCHES.verticalLineThreshold;
}

function normalized(v: BounceVec3): BounceVec3 {
  const len: number = Math.hypot(v[0], v[1], v[2]);
  return len > 1e-5 ? [v[0] / len, v[1] / len, v[2] / len] : [0, 1, 0];
}

export function generateBouncePatches(
  lights: readonly BounceLightSource[],
  blockersGrid: ReadonlyMap<number, Float32Array>,
  ground: BounceGroundGrid | null = null,
  options?: AutoBounceOptions,
): BouncePatch[] {
  const patches: BouncePatch[] = [];
  const floorOutsets: readonly number[] = options?.floorOutsets ?? BOUNCE_PATCHES.floorOutsets;
  const floorLift: number = options?.floorLift ?? BOUNCE_PATCHES.floorLift;
  const floorArea: number = options?.floorArea ?? BOUNCE_PATCHES.floorArea;
  const floorAlbedo: number = options?.floorAlbedo ?? BOUNCE_PATCHES.floorAlbedo;
  const wallBackOffset: number = options?.wallBackOffset ?? BOUNCE_PATCHES.wallBackOffset;
  const wallDrop: number = options?.wallDrop ?? BOUNCE_PATCHES.wallDrop;
  const wallArea: number = options?.wallArea ?? BOUNCE_PATCHES.wallArea;
  const wallAlbedo: number = options?.wallAlbedo ?? BOUNCE_PATCHES.wallAlbedo;
  const oppositeReach: number = options?.oppositeReach ?? BOUNCE_PATCHES.oppositeReach;
  const oppositeMinDist: number = options?.oppositeMinDist ?? BOUNCE_PATCHES.oppositeMinDist;
  const oppositeArea: number = options?.oppositeArea ?? BOUNCE_PATCHES.oppositeArea;
  const pointWallReach: number = options?.pointWallReach ?? BOUNCE_PATCHES.pointWallReach;
  const pointFloorArea: number = options?.pointFloorArea ?? BOUNCE_PATCHES.pointFloorArea;
  const pointWallArea: number = options?.pointWallArea ?? BOUNCE_PATCHES.pointWallArea;
  const bounceReach: number = options?.bounceReach ?? BOUNCE_PATCHES.bounceReach;
  const softening: number = options?.softening ?? BOUNCE_PATCHES.softening;
  const r0Sq: number = softening * softening;

  for (const light of lights) {
    if (light.power <= 0 || light.reach <= 0) continue;
    const [cx, cy, cz] = lightCenter(light);
    const localReach: number = Math.min(bounceReach, light.reach);

    if (light.facing !== undefined) {
      const [nx, ny, nz] = normalized(light.facing.normal);
      if (ny >= BOUNCE_PATCHES.upDotCutoff) {
        const probeY: number = cy + BOUNCE_PATCHES.rectWallLift;
        const maxWallDist: number = Math.min(pointWallReach, light.reach);
        for (const [dx, dz] of CARDINALS) {
          const hit: BlockerHit | null = raycastBlocker(blockersGrid, cx, probeY, cz, dx, 0, dz, maxWallDist, BOUNCE_PATCHES.pointWallMinDist);
          if (hit === null) continue;
          const hitX: number = cx + dx * hit.dist + hit.nx * BOUNCE_PATCHES.wallOutset;
          const hitZ: number = cz + dz * hit.dist + hit.nz * BOUNCE_PATCHES.wallOutset;
          const hitY: number = Math.min(hit.maxY - BOUNCE_PATCHES.wallTopMargin, Math.max(hit.minY + BOUNCE_PATCHES.minWallHeight, probeY));
          if (hitY <= hit.minY || isInsideBlocker(blockersGrid, hitX, hitY, hitZ)) continue;
          const incident: number = light.power / (hit.dist * hit.dist + r0Sq);
          patches.push({ kind: 'wall', position: [hitX, hitY, hitZ], normal: [hit.nx, 0, hit.nz], color: light.color, incident, area: pointWallArea, albedo: wallAlbedo, reach: localReach });
        }
        continue;
      }

      const horizLen: number = Math.hypot(nx, nz);
      if (ny <= -BOUNCE_PATCHES.upDotCutoff || horizLen < 1e-4) {
        const downSpotY: number = sampleGroundHeight(ground, cx, cz) + floorLift;
        if (cy > downSpotY + BOUNCE_PATCHES.minFloorGap && !isInsideBlocker(blockersGrid, cx, downSpotY, cz) && segmentVisible(blockersGrid, cx, downSpotY, cz, cx, cy, cz)) {
          const dy: number = cy - downSpotY;
          const incident: number = light.power / (dy * dy + r0Sq);
          patches.push({ kind: 'floor', position: [cx, downSpotY, cz], normal: [0, 1, 0], color: light.color, incident, area: pointFloorArea, albedo: floorAlbedo, reach: localReach });
        }
        continue;
      }

      const hnx: number = nx / horizLen;
      const hnz: number = nz / horizLen;
      const vertical: boolean = isVerticalLine(light);
      if (!vertical) {
        for (const outset of floorOutsets) {
          const spotX: number = cx + hnx * outset;
          const spotZ: number = cz + hnz * outset;
          const spotY: number = sampleGroundHeight(ground, spotX, spotZ) + floorLift;
          if (cy <= spotY + BOUNCE_PATCHES.minFloorGap) continue;
          if (isInsideBlocker(blockersGrid, spotX, spotY, spotZ)) continue;
          if (!segmentVisible(blockersGrid, spotX, spotY, spotZ, cx, cy, cz)) continue;
          const dx: number = cx - spotX;
          const dy: number = cy - spotY;
          const dz: number = cz - spotZ;
          const d2: number = dx * dx + dy * dy + dz * dz;
          const incident: number = (light.power * (dy / Math.max(BOUNCE_PATCHES.minIncidentDist, Math.sqrt(d2)))) / (d2 + r0Sq);
          patches.push({ kind: 'floor', position: [spotX, spotY, spotZ], normal: [0, 1, 0], color: light.color, incident, area: floorArea, albedo: floorAlbedo, reach: localReach });
        }
      }

      const wallSpotX: number = cx - hnx * wallBackOffset;
      const wallSpotZ: number = cz - hnz * wallBackOffset;
      const baseFloorY: number = sampleGroundHeight(ground, wallSpotX, wallSpotZ);
      const wallY: number = vertical ? cy : Math.max(baseFloorY + 1.0, cy - wallDrop);
      if (!isInsideBlocker(blockersGrid, wallSpotX, wallY, wallSpotZ)) {
        const dropUsed: number = cy - wallY;
        const wallD2: number = dropUsed * dropUsed + wallBackOffset * wallBackOffset;
        const area: number = vertical ? wallArea * BOUNCE_PATCHES.verticalWallAreaScale : wallArea;
        patches.push({
          kind: 'wall',
          position: [wallSpotX, wallY, wallSpotZ],
          normal: [hnx, 0, hnz],
          color: light.color,
          incident: light.power / (wallD2 + r0Sq),
          area,
          albedo: wallAlbedo,
          reach: localReach,
        });
      }

      if (!vertical) {
        const hit: BlockerHit | null = raycastBlocker(blockersGrid, cx, cy, cz, hnx, 0, hnz, Math.min(oppositeReach, light.reach), oppositeMinDist);
        if (hit !== null) {
          const hitX: number = cx + hnx * hit.dist + hit.nx * BOUNCE_PATCHES.wallOutset;
          const hitZ: number = cz + hnz * hit.dist + hit.nz * BOUNCE_PATCHES.wallOutset;
          const hitY: number = Math.min(hit.maxY - BOUNCE_PATCHES.wallTopMargin, cy);
          if (hitY > hit.minY + BOUNCE_PATCHES.minWallHeight && !isInsideBlocker(blockersGrid, hitX, hitY, hitZ)) {
            patches.push({
              kind: 'wall',
              position: [hitX, hitY, hitZ],
              normal: [hit.nx, 0, hit.nz],
              color: light.color,
              incident: light.power / (hit.dist * hit.dist + r0Sq),
              area: oppositeArea,
              albedo: wallAlbedo,
              reach: localReach,
            });
          }
        }
      }
      continue;
    }

    const spotY: number = sampleGroundHeight(ground, cx, cz) + floorLift;
    if (cy > spotY + BOUNCE_PATCHES.minFloorGap && !isInsideBlocker(blockersGrid, cx, spotY, cz) && segmentVisible(blockersGrid, cx, spotY, cz, cx, cy, cz)) {
      const dy: number = cy - spotY;
      const d2: number = dy * dy;
      const incident: number = light.power / (d2 + r0Sq);
      patches.push({ kind: 'floor', position: [cx, spotY, cz], normal: [0, 1, 0], color: light.color, incident, area: pointFloorArea, albedo: floorAlbedo, reach: localReach });
    }
    const maxWallDist: number = Math.min(pointWallReach, light.reach);
    for (const [dx, dz] of CARDINALS) {
      const hit: BlockerHit | null = raycastBlocker(blockersGrid, cx, cy, cz, dx, 0, dz, maxWallDist, BOUNCE_PATCHES.pointWallMinDist);
      if (hit === null) continue;
      const hitX: number = cx + dx * hit.dist + hit.nx * BOUNCE_PATCHES.wallOutset;
      const hitZ: number = cz + dz * hit.dist + hit.nz * BOUNCE_PATCHES.wallOutset;
      const hitY: number = Math.min(hit.maxY - BOUNCE_PATCHES.wallTopMargin, Math.max(hit.minY + BOUNCE_PATCHES.minWallHeight, cy));
      if (hitY <= hit.minY || isInsideBlocker(blockersGrid, hitX, hitY, hitZ)) continue;
      const incident: number = light.power / (hit.dist * hit.dist + r0Sq);
      patches.push({ kind: 'wall', position: [hitX, hitY, hitZ], normal: [hit.nx, 0, hit.nz], color: light.color, incident, area: pointWallArea, albedo: wallAlbedo, reach: localReach });
    }
  }
  return patches;
}
