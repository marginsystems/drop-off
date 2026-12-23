import * as THREE from 'three';
import type {
  BounceBox,
  BounceColor,
  BounceGroundGrid,
  BounceLightSource,
  BounceScene,
} from '../three-kit/bounce-light/index.ts';

export const REEF_BOUNCE_SCENE = {
  bounds: { minX: -32, maxX: 32, minZ: -36, maxZ: 20 } as const,
  groundCols: 96,
  groundRows: 84,
  pageMetres: 8,
  innerCells: 10,
  dirInnerCells: 5,
  heights: [0.42, 1.45, 3.5, 7.2] as readonly [number, number, number, number],
  topFade: [8.5, 14.0] as readonly [number, number],
  maxIrradiance: 14.0,
  softening: 1.05,
  maxMemoryBytes: 512 * 1024,
  sandArea: { minX: -24, maxX: 24, minZ: -22, maxZ: 16, cellSize: 2.5 } as const,
  sandMinDepth: 1.5,
  sandMaxDepth: 18.5,
  sandMinSun: 0.24,
  sandRockGap: 0.45,
  sandMaxMergeCells: 3,
  sandMaxElevStep: 0.78,
  sandLift: 0.08,
  sandPowerScale: 1.85,
  sandReachBase: 9.5,
  sandReachAreaScale: 1.15,
  sandMaxReach: 16.0,
  sandFrontBias: 0.16,
  sandBackCutoff: -0.15,
  coralMaxDepth: 14.0,
  coralMinSun: 0.28,
  coralLift: 0.08,
  coralPowerScale: 1.35,
  coralReachBase: 7.5,
  coralReachAreaScale: 0.9,
  coralMaxReach: 12.5,
  coralFrontBias: 0.36,
  coralBackCutoff: -0.32,
  deckCellSize: 2.5,
  deckMinNormalY: 0.55,
  deckMaxDepth: 14.5,
  deckLift: 0.12,
  deckPower: 3.6,
  deckReach: 10.5,
  beaconLift: 0.22,
  beaconShallowDepth: 18.0,
  beaconShallowPower: 11.5,
  beaconShallowReach: 5.5,
  beaconDeepPower: 22.0,
  beaconDeepReach: 8.0,
  beaconFrontBias: 0.34,
  beaconBackCutoff: -0.35,
  beaconColor: [1.0, 0.28, 0.06] as BounceColor,
  rockBlockerArea: { minX: -28, maxX: 28, minZ: -30, maxZ: 16, cellSize: 1.4 } as const,
  rockMinRise: 0.85,
  rockTopInset: 0,
  rockHorizInset: 0,
  rockBottomPad: 0.6,
  rockMergeTopStep: 0.45,
  rockMergeFloorStep: 0.85,
  beaconBlockerClearanceXZ: 1.4,
  beaconBlockerClearanceY: 0.45,
  cliffArea: { minX: -30, maxX: 30, minZ: -34, maxZ: 14, cellSize: 2.0 } as const,
  cliffMinDrop: 1.65,
  cliffTopInset: 0,
  cliffBottomPad: 0.6,
  hullVoxelSize: 1.1,
  hullVoxelInset: 0,
  autoFloorAlbedo: 0.34,
  autoWallAlbedo: 0.28,
  autoBounceReach: 11.5,
  autoSoftening: 1.6,
} as const;

export interface ReefBounceHullMesh {
  readonly geometry: THREE.BufferGeometry;
  readonly matrixWorld: THREE.Matrix4;
}

export interface ReefBounceBeaconInput {
  readonly id: string;
  readonly position: readonly [number, number, number];
  readonly axis: readonly [number, number, number];
}

export interface ReefBounceSceneInput {
  readonly getHeight: (x: number, z: number) => number;
  readonly getStoneTop: (x: number, z: number) => number;
  readonly getProximity: (x: number, z: number) => number;
  readonly getSunVisibility: (x: number, z: number) => number;
  readonly hullMeshes: readonly ReefBounceHullMesh[];
  readonly beacons: readonly ReefBounceBeaconInput[];
}

export function underwaterBounceTint(depth: number, albedo: BounceColor): BounceColor {
  const d = Math.max(0, depth - REEF_BOUNCE_SCENE.sandMinDepth);
  return [
    albedo[0] * Math.exp(-d * 0.115),
    albedo[1] * Math.exp(-d * 0.044),
    albedo[2] * Math.exp(-d * 0.022),
  ];
}

function buildGroundGrid(
  getHeight: (x: number, z: number) => number,
  getStoneTop: (x: number, z: number) => number,
): BounceGroundGrid {
  const { minX, maxX, minZ, maxZ } = REEF_BOUNCE_SCENE.bounds;
  const cols = REEF_BOUNCE_SCENE.groundCols;
  const rows = REEF_BOUNCE_SCENE.groundRows;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  const heights = new Float32Array(cols * rows);
  for (let row = 0; row < rows; row += 1) {
    const wz = minZ + (row / (rows - 1)) * spanZ;
    for (let col = 0; col < cols; col += 1) {
      const wx = minX + (col / (cols - 1)) * spanX;
      const sandY = getHeight(wx, wz);
      const stoneY = getStoneTop(wx, wz);
      heights[row * cols + col] = stoneY > sandY ? stoneY : sandY;
    }
  }
  return { minX, minZ, spanX, spanZ, cols, rows, heights };
}

function collectHullBlockersAndDeckLights(
  hullMeshes: readonly ReefBounceHullMesh[],
  getSunVisibility: (x: number, z: number) => number,
  blockers: BounceBox[],
  lights: BounceLightSource[],
): void {
  const vSize = REEF_BOUNCE_SCENE.hullVoxelSize;
  const inset = REEF_BOUNCE_SCENE.hullVoxelInset;
  const occupied = new Map<string, { readonly ix: number; readonly iy: number; readonly iz: number }>();

  const deckStep = REEF_BOUNCE_SCENE.deckCellSize;
  const deckCells = new Map<string, { sumY: number; count: number; ix: number; iz: number }>();

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const triN = new THREE.Vector3();
  const mid = new THREE.Vector3();

  const markVoxel = (p: THREE.Vector3): void => {
    const ix = Math.floor(p.x / vSize);
    const iy = Math.floor(p.y / vSize);
    const iz = Math.floor(p.z / vSize);
    const key = `${ix},${iy},${iz}`;
    if (!occupied.has(key)) occupied.set(key, { ix, iy, iz });
  };

  for (const { geometry, matrixWorld } of hullMeshes) {
    const pos = geometry.getAttribute('position');
    if (!pos || pos.count === 0) continue;
    const index = geometry.index;
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
    for (let t = 0; t < triCount; t += 1) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(matrixWorld);
      b.fromBufferAttribute(pos, i1).applyMatrix4(matrixWorld);
      c.fromBufferAttribute(pos, i2).applyMatrix4(matrixWorld);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      // Sample a barycentric grid at about half-voxel spacing so voxels crossed
      // by the triangle's edges and interior are marked, not just the corners.
      const edge = Math.max(ab.length(), ac.length(), b.distanceTo(c));
      const steps = Math.max(1, Math.ceil(edge / (vSize * 0.5)));
      for (let i = 0; i <= steps; i += 1) {
        for (let j = 0; j <= steps - i; j += 1) {
          mid.copy(a).addScaledVector(ab, i / steps).addScaledVector(ac, j / steps);
          markVoxel(mid);
        }
      }
      mid.copy(a).add(b).add(c).multiplyScalar(1 / 3);
      markVoxel(mid);

      triN.crossVectors(ab, ac);
      const area2 = triN.length();
      if (area2 > 1e-6) {
        const ny = triN.y / area2;
        if (ny >= REEF_BOUNCE_SCENE.deckMinNormalY && mid.y > -REEF_BOUNCE_SCENE.deckMaxDepth) {
          const ix = Math.floor(mid.x / deckStep);
          const iz = Math.floor(mid.z / deckStep);
          const key = `${ix},${iz}`;
          const prev = deckCells.get(key);
          if (prev) {
            prev.sumY += mid.y;
            prev.count += 1;
          } else {
            deckCells.set(key, { sumY: mid.y, count: 1, ix, iz });
          }
        }
      }
    }
  }

  const byRow = new Map<string, number[]>();
  for (const cell of occupied.values()) {
    const rowKey = `${cell.iy},${cell.iz}`;
    const list = byRow.get(rowKey);
    if (list) list.push(cell.ix);
    else byRow.set(rowKey, [cell.ix]);
  }
  for (const [rowKey, xs] of byRow) {
    xs.sort((u, v) => u - v);
    const [iyStr, izStr] = rowKey.split(',');
    const iy = Number(iyStr);
    const iz = Number(izStr);
    let runStart = xs[0]!;
    let runEnd = runStart;
    const flush = (): void => {
      blockers.push({
        minX: runStart * vSize + inset,
        maxX: (runEnd + 1) * vSize - inset,
        minY: iy * vSize + inset,
        maxY: (iy + 1) * vSize - inset,
        minZ: iz * vSize + inset,
        maxZ: (iz + 1) * vSize - inset,
      });
    };
    for (let i = 1; i < xs.length; i += 1) {
      const next = xs[i]!;
      if (next === runEnd + 1) {
        runEnd = next;
      } else {
        flush();
        runStart = next;
        runEnd = next;
      }
    }
    flush();
  }

  for (const cell of deckCells.values()) {
    if (cell.count < 8) continue;
    const cx = (cell.ix + 0.5) * deckStep;
    const cz = (cell.iz + 0.5) * deckStep;
    const avgY = cell.sumY / cell.count;
    const sunVis = Math.max(0.45, getSunVisibility(cx, cz));
    lights.push({
      kind: 'rect',
      center: [cx, avgY + REEF_BOUNCE_SCENE.deckLift, cz],
      axisU: [deckStep, 0, 0],
      axisV: [0, 0, deckStep],
      color: underwaterBounceTint(-avgY, [0.58, 0.72, 0.64]),
      power: REEF_BOUNCE_SCENE.deckPower * sunVis,
      reach: REEF_BOUNCE_SCENE.deckReach,
      samplesU: 2,
      samplesV: 2,
      facing: {
        normal: [0, 1, 0],
        frontBias: 0.25,
        backCutoff: -0.15,
      },
    });
  }
}

function collectRockAndCliffBlockers(
  getHeight: (x: number, z: number) => number,
  getStoneTop: (x: number, z: number) => number,
  beacons: readonly ReefBounceBeaconInput[],
  blockers: BounceBox[],
): void {
  const { minX, maxX, minZ, maxZ, cellSize } = REEF_BOUNCE_SCENE.rockBlockerArea;
  const cols = Math.floor((maxX - minX) / cellSize);
  const rows = Math.floor((maxZ - minZ) / cellSize);
  const hi = REEF_BOUNCE_SCENE.rockHorizInset;
  const clearXZ = REEF_BOUNCE_SCENE.beaconBlockerClearanceXZ;
  const clearY = REEF_BOUNCE_SCENE.beaconBlockerClearanceY;

  const trimAroundBeacons = (box: BounceBox): BounceBox | null => {
    let maxY = box.maxY;
    for (const b of beacons) {
      const [bx, by, bz] = b.position;
      if (
        bx >= box.minX - clearXZ &&
        bx <= box.maxX + clearXZ &&
        bz >= box.minZ - clearXZ &&
        bz <= box.maxZ + clearXZ
      ) {
        maxY = Math.min(maxY, by - clearY);
      }
    }
    if (maxY <= box.minY + 0.25) return null;
    return maxY === box.maxY ? box : { ...box, maxY };
  };

  for (let row = 0; row < rows; row += 1) {
    const z0 = minZ + row * cellSize;
    const cz = z0 + cellSize * 0.5;
    let runStart = -1;
    let runFloor = 0;
    let runTop = 0;

    const flush = (endCol: number): void => {
      if (runStart < 0) return;
      const x0 = minX + runStart * cellSize;
      const x1 = minX + endCol * cellSize;
      const trimmed = trimAroundBeacons({
        minX: x0 + hi,
        maxX: x1 - hi,
        minY: runFloor - REEF_BOUNCE_SCENE.rockBottomPad,
        maxY: runTop - REEF_BOUNCE_SCENE.rockTopInset,
        minZ: z0 + hi,
        maxZ: z0 + cellSize - hi,
      });
      if (trimmed) blockers.push(trimmed);
      runStart = -1;
    };

    for (let col = 0; col < cols; col += 1) {
      const cx = minX + (col + 0.5) * cellSize;
      const floorY = getHeight(cx, cz);
      const topY = getStoneTop(cx, cz);
      const rise = topY - floorY;
      if (rise < REEF_BOUNCE_SCENE.rockMinRise) {
        flush(col);
        continue;
      }
      if (runStart < 0) {
        runStart = col;
        runFloor = floorY;
        runTop = topY;
      } else if (
        Math.abs(topY - runTop) <= REEF_BOUNCE_SCENE.rockMergeTopStep &&
        Math.abs(floorY - runFloor) <= REEF_BOUNCE_SCENE.rockMergeFloorStep
      ) {
        runFloor = Math.min(runFloor, floorY);
        runTop = Math.max(runTop, topY);
      } else {
        flush(col);
        runStart = col;
        runFloor = floorY;
        runTop = topY;
      }
    }
    flush(cols);
  }

  const cliff = REEF_BOUNCE_SCENE.cliffArea;
  const cCols = Math.floor((cliff.maxX - cliff.minX) / cliff.cellSize);
  const cRows = Math.floor((cliff.maxZ - cliff.minZ) / cliff.cellSize);
  const step = cliff.cellSize;
  for (let row = 0; row < cRows; row += 1) {
    const z0 = cliff.minZ + row * step;
    const cz = z0 + step * 0.5;
    for (let col = 0; col < cCols; col += 1) {
      const x0 = cliff.minX + col * step;
      const cx = x0 + step * 0.5;
      const h = getHeight(cx, cz);
      const minNeighbor = Math.min(
        getHeight(cx + step, cz),
        getHeight(cx - step, cz),
        getHeight(cx, cz + step),
        getHeight(cx, cz - step),
      );
      if (h - minNeighbor >= REEF_BOUNCE_SCENE.cliffMinDrop) {
        const trimmed = trimAroundBeacons({
          minX: x0,
          maxX: x0 + step,
          minY: minNeighbor - REEF_BOUNCE_SCENE.cliffBottomPad,
          maxY: h - REEF_BOUNCE_SCENE.cliffTopInset,
          minZ: z0,
          maxZ: z0 + step,
        });
        if (trimmed) blockers.push(trimmed);
      }
    }
  }
}

interface RadiosityCell {
  readonly kind: 'sand' | 'coral';
  readonly y: number;
  readonly weight: number;
  readonly color: BounceColor;
}

function collectSunlitRadiosityLights(
  input: ReefBounceSceneInput,
  lights: BounceLightSource[],
): void {
  const { minX, maxX, minZ, maxZ, cellSize } = REEF_BOUNCE_SCENE.sandArea;
  const cols = Math.floor((maxX - minX) / cellSize);
  const rows = Math.floor((maxZ - minZ) / cellSize);
  const grid: (RadiosityCell | null)[] = Array.from({ length: cols * rows }, () => null);
  const q = cellSize * 0.25;

  for (let row = 0; row < rows; row += 1) {
    const cz = minZ + (row + 0.5) * cellSize;
    for (let col = 0; col < cols; col += 1) {
      const cx = minX + (col + 0.5) * cellSize;
      const sunVis =
        (input.getSunVisibility(cx - q, cz - q) +
          input.getSunVisibility(cx + q, cz - q) +
          input.getSunVisibility(cx - q, cz + q) +
          input.getSunVisibility(cx + q, cz + q)) *
        0.25;
      const floorY = input.getHeight(cx, cz);
      const topY = input.getStoneTop(cx, cz);
      const isCoralOutcrop = topY > floorY + REEF_BOUNCE_SCENE.sandRockGap;

      if (isCoralOutcrop) {
        const depth = -topY;
        if (depth < REEF_BOUNCE_SCENE.sandMinDepth || depth > REEF_BOUNCE_SCENE.coralMaxDepth) continue;
        if (sunVis < REEF_BOUNCE_SCENE.coralMinSun) continue;
        grid[row * cols + col] = {
          kind: 'coral',
          y: topY,
          weight: sunVis,
          color: underwaterBounceTint(depth, [0.84, 0.68, 0.54]),
        };
      } else {
        const depth = -floorY;
        if (depth < REEF_BOUNCE_SCENE.sandMinDepth || depth > REEF_BOUNCE_SCENE.sandMaxDepth) continue;
        if (sunVis < REEF_BOUNCE_SCENE.sandMinSun) continue;
        const contact = input.getProximity(cx, cz);
        const sandness = Math.max(0.32, 1 - contact * 0.68);
        grid[row * cols + col] = {
          kind: 'sand',
          y: floorY,
          weight: sunVis * sandness,
          color: underwaterBounceTint(depth, [0.72, 0.98, 0.90]),
        };
      }
    }
  }

  const used = new Uint8Array(cols * rows);
  const maxSpan = REEF_BOUNCE_SCENE.sandMaxMergeCells;
  const maxStep = REEF_BOUNCE_SCENE.sandMaxElevStep;

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const idx = row * cols + col;
      if (used[idx] === 1) continue;
      const seed = grid[idx];
      if (!seed) continue;

      let width = 1;
      while (width < maxSpan && col + width < cols) {
        const nIdx = row * cols + (col + width);
        const next = grid[nIdx];
        if (used[nIdx] === 1 || !next || next.kind !== seed.kind || Math.abs(next.y - seed.y) > maxStep) break;
        width += 1;
      }

      let depthSpan = 1;
      while (depthSpan < maxSpan && row + depthSpan < rows) {
        let rowOk = true;
        for (let dx = 0; dx < width; dx += 1) {
          const nIdx = (row + depthSpan) * cols + (col + dx);
          const next = grid[nIdx];
          if (used[nIdx] === 1 || !next || next.kind !== seed.kind || Math.abs(next.y - seed.y) > maxStep) {
            rowOk = false;
            break;
          }
        }
        if (!rowOk) break;
        depthSpan += 1;
      }

      let sumY = 0;
      let sumW = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      const count = width * depthSpan;
      for (let dz = 0; dz < depthSpan; dz += 1) {
        for (let dx = 0; dx < width; dx += 1) {
          const cIdx = (row + dz) * cols + (col + dx);
          used[cIdx] = 1;
          const cell = grid[cIdx] ?? seed;
          sumY += cell.y;
          sumW += cell.weight;
          sumR += cell.color[0];
          sumG += cell.color[1];
          sumB += cell.color[2];
        }
      }

      const avgY = sumY / count;
      const avgW = sumW / count;
      const spanX = width * cellSize;
      const spanZ = depthSpan * cellSize;
      const rootArea = Math.sqrt(spanX * spanZ);
      const centerX = minX + (col + width * 0.5) * cellSize;
      const centerZ = minZ + (row + depthSpan * 0.5) * cellSize;
      const color: BounceColor = [sumR / count, sumG / count, sumB / count];

      if (seed.kind === 'sand') {
        const reach = Math.min(
          REEF_BOUNCE_SCENE.sandMaxReach,
          REEF_BOUNCE_SCENE.sandReachBase + rootArea * REEF_BOUNCE_SCENE.sandReachAreaScale,
        );
        lights.push({
          kind: 'rect',
          center: [centerX, avgY + REEF_BOUNCE_SCENE.sandLift, centerZ],
          axisU: [spanX, 0, 0],
          axisV: [0, 0, spanZ],
          color,
          power: avgW * rootArea * REEF_BOUNCE_SCENE.sandPowerScale,
          reach,
          samplesU: 2,
          samplesV: 2,
          facing: {
            normal: [0, 1, 0],
            frontBias: REEF_BOUNCE_SCENE.sandFrontBias,
            backCutoff: REEF_BOUNCE_SCENE.sandBackCutoff,
          },
        });
      } else {
        const reach = Math.min(
          REEF_BOUNCE_SCENE.coralMaxReach,
          REEF_BOUNCE_SCENE.coralReachBase + rootArea * REEF_BOUNCE_SCENE.coralReachAreaScale,
        );
        lights.push({
          kind: 'rect',
          center: [centerX, avgY + REEF_BOUNCE_SCENE.coralLift, centerZ],
          axisU: [spanX, 0, 0],
          axisV: [0, 0, spanZ],
          color,
          power: avgW * rootArea * REEF_BOUNCE_SCENE.coralPowerScale,
          reach,
          samplesU: 2,
          samplesV: 2,
          facing: {
            normal: [0, 1, 0],
            frontBias: REEF_BOUNCE_SCENE.coralFrontBias,
            backCutoff: REEF_BOUNCE_SCENE.coralBackCutoff,
          },
        });
      }
    }
  }
}

function collectBeaconLights(
  beacons: readonly ReefBounceBeaconInput[],
  lights: BounceLightSource[],
): void {
  for (const beacon of beacons) {
    const [bx, by, bz] = beacon.position;
    const [ax, ay, az] = beacon.axis;
    const len = Math.hypot(ax, ay, az);
    const nx = len > 1e-4 ? ax / len : 0;
    const ny = len > 1e-4 ? ay / len : 1;
    const nz = len > 1e-4 ? az / len : 0;
    const deep = -by >= REEF_BOUNCE_SCENE.beaconShallowDepth;
    lights.push({
      kind: 'point',
      position: [
        bx + nx * REEF_BOUNCE_SCENE.beaconLift,
        by + ny * REEF_BOUNCE_SCENE.beaconLift,
        bz + nz * REEF_BOUNCE_SCENE.beaconLift,
      ],
      color: REEF_BOUNCE_SCENE.beaconColor,
      power: deep ? REEF_BOUNCE_SCENE.beaconDeepPower : REEF_BOUNCE_SCENE.beaconShallowPower,
      reach: deep ? REEF_BOUNCE_SCENE.beaconDeepReach : REEF_BOUNCE_SCENE.beaconShallowReach,
      facing: {
        normal: [nx, ny, nz],
        frontBias: REEF_BOUNCE_SCENE.beaconFrontBias,
        backCutoff: REEF_BOUNCE_SCENE.beaconBackCutoff,
      },
    });
  }
}

/** Where each beacon shines, and along which axis. */
export function beaconLamps(beacons: readonly { id: string; pos: THREE.Vector3; group: THREE.Object3D }[]) {
  return beacons.map((b) => {
    const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(b.group.quaternion).normalize();
    return {
      id: b.id,
      position: [b.pos.x, b.pos.y, b.pos.z] as const,
      axis: [axis.x, axis.y, axis.z] as const,
    };
  });
}

export function buildReefBounceScene(input: ReefBounceSceneInput): BounceScene {
  const ground = buildGroundGrid(input.getHeight, input.getStoneTop);
  const blockers: BounceBox[] = [];
  const lights: BounceLightSource[] = [];

  collectHullBlockersAndDeckLights(input.hullMeshes, input.getSunVisibility, blockers, lights);
  collectRockAndCliffBlockers(input.getHeight, input.getStoneTop, input.beacons, blockers);
  collectSunlitRadiosityLights(input, lights);
  collectBeaconLights(input.beacons, lights);

  return {
    lights,
    blockers,
    settings: {
      bounds: REEF_BOUNCE_SCENE.bounds,
      ground,
      pageMetres: REEF_BOUNCE_SCENE.pageMetres,
      innerCells: REEF_BOUNCE_SCENE.innerCells,
      dirInnerCells: REEF_BOUNCE_SCENE.dirInnerCells,
      heights: REEF_BOUNCE_SCENE.heights,
      topFade: REEF_BOUNCE_SCENE.topFade,
      maxMemoryBytes: REEF_BOUNCE_SCENE.maxMemoryBytes,
      maxIrradiance: REEF_BOUNCE_SCENE.maxIrradiance,
      softening: REEF_BOUNCE_SCENE.softening,
      includeAutoBounce: true,
      autoBounce: {
        floorAlbedo: REEF_BOUNCE_SCENE.autoFloorAlbedo,
        wallAlbedo: REEF_BOUNCE_SCENE.autoWallAlbedo,
        bounceReach: REEF_BOUNCE_SCENE.autoBounceReach,
        softening: REEF_BOUNCE_SCENE.autoSoftening,
      },
    },
  };
}
