import { generateBouncePatches, sampleGroundHeight } from './bounce-patches.ts';
import { buildBlockerGrid, cellHash, isInsideBlocker, segmentVisible } from './occlusion.ts';
import { createEmptyVolume, packLitPages } from './pack.ts';
import type { BakedPage, PackConfig } from './pack.ts';
import { BOUNCE_DEFAULTS } from './types.ts';
import type {
  BounceBounds,
  BounceLightSource,
  BouncePatch,
  BounceScene,
  BounceVec3,
  BounceVolumeData,
} from './types.ts';

export { sampleBounceVolume } from './sample.ts';

export const BOUNCE_BAKE = {
  defaultBackCutoff: -0.55,
  floorBackCutoff: 0.02,
  wallBackCutoff: 0.01,
  minDistance: 1e-5,
  boundsEpsilon: 1e-6,
} as const;

interface EmitterPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface CompiledEmitter {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly hasFacing: boolean;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly frontBias: number;
  readonly backCutoff: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly power: number;
  readonly luma: number;
  readonly reach: number;
  readonly reachSq: number;
  readonly extent: number;
  readonly bounce: boolean;
  readonly points: readonly EmitterPoint[];
}

interface ResolvedConfig extends PackConfig {
  readonly bounds: BounceBounds | null;
  readonly softening: number;
  readonly pageThreshold: number;
  readonly multiVisDist: number;
  readonly sliceMs: number;
  readonly emitterCell: number;
  readonly includeAutoBounce: boolean;
}

function resolveConfig(scene: BounceScene): ResolvedConfig {
  const s = scene.settings;
  return {
    bounds: s?.bounds ?? null,
    ground: s?.ground ?? null,
    pageMetres: s?.pageMetres ?? BOUNCE_DEFAULTS.pageMetres,
    innerCells: s?.innerCells ?? BOUNCE_DEFAULTS.innerCells,
    dirInnerCells: s?.dirInnerCells ?? BOUNCE_DEFAULTS.dirInnerCells,
    heights: s?.heights ?? BOUNCE_DEFAULTS.heights,
    topFade: s?.topFade ?? BOUNCE_DEFAULTS.topFade,
    maxMemoryBytes: s?.maxMemoryBytes ?? BOUNCE_DEFAULTS.maxMemoryBytes,
    maxIrradiance: s?.maxIrradiance ?? BOUNCE_DEFAULTS.maxIrradiance,
    softening: s?.softening ?? BOUNCE_DEFAULTS.softening,
    pageThreshold: s?.pageThreshold ?? BOUNCE_DEFAULTS.pageThreshold,
    multiVisDist: s?.multiVisDist ?? BOUNCE_DEFAULTS.multiVisDist,
    sliceMs: s?.sliceMs ?? BOUNCE_DEFAULTS.sliceMs,
    emitterCell: s?.emitterCell ?? BOUNCE_DEFAULTS.emitterCell,
    includeAutoBounce: s?.includeAutoBounce ?? false,
  };
}

function lumaOf(r: number, g: number, b: number): number {
  return r * BOUNCE_DEFAULTS.lumaWeights[0] + g * BOUNCE_DEFAULTS.lumaWeights[1] + b * BOUNCE_DEFAULTS.lumaWeights[2];
}

function normalized(v: BounceVec3): BounceVec3 {
  const len: number = Math.hypot(v[0], v[1], v[2]);
  return len > BOUNCE_BAKE.minDistance ? [v[0] / len, v[1] / len, v[2] / len] : [0, 1, 0];
}

function compileLight(light: BounceLightSource): CompiledEmitter | null {
  if (light.power <= 0 || light.reach <= 0) return null;
  const [r, g, b] = light.color;
  const luma: number = lumaOf(r, g, b);
  if (luma <= 0) return null;
  const hasFacing: boolean = light.facing !== undefined;
  const [nx, ny, nz] = light.facing !== undefined ? normalized(light.facing.normal) : [0, 1, 0];
  const frontBias: number = light.facing !== undefined ? Math.min(1, Math.max(0, light.facing.frontBias)) : 1;
  const backCutoff: number = light.facing?.backCutoff ?? BOUNCE_BAKE.defaultBackCutoff;

  let cx: number = 0;
  let cy: number = 0;
  let cz: number = 0;
  let extent: number = 0;
  const points: EmitterPoint[] = [];

  switch (light.kind) {
    case 'point': {
      [cx, cy, cz] = light.position;
      points.push({ x: cx, y: cy, z: cz });
      break;
    }
    case 'line': {
      const [sx, sy, sz] = light.start;
      const [ex, ey, ez] = light.end;
      cx = (sx + ex) * 0.5;
      cy = (sy + ey) * 0.5;
      cz = (sz + ez) * 0.5;
      const dx: number = ex - sx;
      const dy: number = ey - sy;
      const dz: number = ez - sz;
      extent = Math.hypot(dx, dy, dz) * 0.5;
      const count: number = Math.max(1, Math.round(light.samples ?? BOUNCE_DEFAULTS.lineSamples));
      for (let i: number = 0; i < count; i += 1) {
        const t: number = (i + 0.5) / count;
        points.push({ x: sx + dx * t, y: sy + dy * t, z: sz + dz * t });
      }
      break;
    }
    case 'rect': {
      [cx, cy, cz] = light.center;
      const [ux, uy, uz] = light.axisU;
      const [vx, vy, vz] = light.axisV;
      extent = Math.hypot(Math.abs(ux) + Math.abs(vx), Math.abs(uy) + Math.abs(vy), Math.abs(uz) + Math.abs(vz)) * 0.5;
      const su: number = Math.max(1, Math.round(light.samplesU ?? BOUNCE_DEFAULTS.rectSamplesU));
      const sv: number = Math.max(1, Math.round(light.samplesV ?? BOUNCE_DEFAULTS.rectSamplesV));
      for (let iv: number = 0; iv < sv; iv += 1) {
        const tv: number = (iv + 0.5) / sv - 0.5;
        for (let iu: number = 0; iu < su; iu += 1) {
          const tu: number = (iu + 0.5) / su - 0.5;
          points.push({ x: cx + ux * tu + vx * tv, y: cy + uy * tu + vy * tv, z: cz + uz * tu + vz * tv });
        }
      }
      break;
    }
  }

  return {
    x: cx,
    y: cy,
    z: cz,
    hasFacing,
    nx,
    ny,
    nz,
    frontBias,
    backCutoff,
    r,
    g,
    b,
    power: light.power / points.length,
    luma,
    reach: light.reach,
    reachSq: light.reach * light.reach,
    extent,
    bounce: false,
    points,
  };
}

function compilePatch(patch: BouncePatch): CompiledEmitter | null {
  const power: number = patch.incident * patch.area * patch.albedo;
  if (power <= 0 || patch.reach <= 0) return null;
  const [r, g, b] = patch.color;
  const luma: number = lumaOf(r, g, b);
  if (luma <= 0) return null;
  const [x, y, z] = patch.position;
  const [nx, ny, nz] = normalized(patch.normal);
  const backCutoff: number = patch.kind === 'floor' ? BOUNCE_BAKE.floorBackCutoff : BOUNCE_BAKE.wallBackCutoff;
  return {
    x,
    y,
    z,
    hasFacing: true,
    nx,
    ny,
    nz,
    frontBias: 0,
    backCutoff,
    r,
    g,
    b,
    power,
    luma,
    reach: patch.reach,
    reachSq: patch.reach * patch.reach,
    extent: 0,
    bounce: true,
    points: [{ x, y, z }],
  };
}

function buildEmitterGrid(emitters: readonly CompiledEmitter[], cellSize: number): Map<number, CompiledEmitter[]> {
  const grid: Map<number, CompiledEmitter[]> = new Map<number, CompiledEmitter[]>();
  for (const e of emitters) {
    const key: number = cellHash(Math.floor(e.x / cellSize), Math.floor(e.z / cellSize));
    const bucket: CompiledEmitter[] | undefined = grid.get(key);
    if (bucket !== undefined) bucket.push(e);
    else grid.set(key, [e]);
  }
  return grid;
}

function collectCandidatePages(emitters: readonly CompiledEmitter[], pageMetres: number, bounds: BounceBounds | null): readonly (readonly [number, number])[] {
  const seen: Set<number> = new Set<number>();
  const pages: [number, number][] = [];
  const clampMinX: number = bounds === null ? -Infinity : Math.floor(bounds.minX / pageMetres);
  const clampMaxX: number = bounds === null ? Infinity : Math.floor((bounds.maxX - BOUNCE_BAKE.boundsEpsilon) / pageMetres);
  const clampMinZ: number = bounds === null ? -Infinity : Math.floor(bounds.minZ / pageMetres);
  const clampMaxZ: number = bounds === null ? Infinity : Math.floor((bounds.maxZ - BOUNCE_BAKE.boundsEpsilon) / pageMetres);
  for (const e of emitters) {
    const r: number = e.reach + e.extent;
    const x0: number = Math.max(clampMinX, Math.floor((e.x - r) / pageMetres));
    const x1: number = Math.min(clampMaxX, Math.floor((e.x + r) / pageMetres));
    const z0: number = Math.max(clampMinZ, Math.floor((e.z - r) / pageMetres));
    const z1: number = Math.min(clampMaxZ, Math.floor((e.z + r) / pageMetres));
    for (let tz: number = z0; tz <= z1; tz += 1) {
      for (let tx: number = x0; tx <= x1; tx += 1) {
        const key: number = cellHash(tx, tz);
        if (seen.has(key)) continue;
        seen.add(key);
        pages.push([tx, tz]);
      }
    }
  }
  pages.sort((a: [number, number], b: [number, number]): number => (a[1] !== b[1] ? a[1] - b[1] : a[0] - b[0]));
  return pages;
}

export function* bakeBounceVolume(scene: BounceScene): Generator<void, BounceVolumeData, void> {
  const startMs: number = performance.now();
  const config: ResolvedConfig = resolveConfig(scene);
  const blockersGrid: Map<number, Float32Array> = buildBlockerGrid(scene.blockers);

  const emitters: CompiledEmitter[] = [];
  let lightCount: number = 0;
  for (const light of scene.lights) {
    const compiled: CompiledEmitter | null = compileLight(light);
    if (compiled !== null) {
      emitters.push(compiled);
      lightCount += 1;
    }
  }
  const autoPatches: readonly BouncePatch[] = config.includeAutoBounce
    ? generateBouncePatches(scene.lights, blockersGrid, config.ground, scene.settings?.autoBounce)
    : [];
  const allPatches: readonly BouncePatch[] = scene.patches !== undefined ? [...autoPatches, ...scene.patches] : autoPatches;
  let patchCount: number = 0;
  for (const patch of allPatches) {
    const compiled: CompiledEmitter | null = compilePatch(patch);
    if (compiled !== null) {
      emitters.push(compiled);
      patchCount += 1;
    }
  }
  if (emitters.length === 0) return createEmptyVolume(config, performance.now() - startMs, lightCount, patchCount);

  let maxQueryReach: number = 0;
  for (const e of emitters) {
    const r: number = e.reach + e.extent;
    if (r > maxQueryReach) maxQueryReach = r;
  }

  const emitterGrid: Map<number, CompiledEmitter[]> = buildEmitterGrid(emitters, config.emitterCell);
  const candidates: readonly (readonly [number, number])[] = collectCandidatePages(emitters, config.pageMetres, config.bounds);

  const pm: number = config.pageMetres;
  const inner: number = config.innerCells;
  const stride: number = inner + 1;
  const dirStep: number = Math.max(1, Math.round(inner / config.dirInnerCells));
  const dirStride: number = Math.floor(inner / dirStep) + 1;
  const step: number = pm / inner;
  const layers: readonly [number, number, number, number] = config.heights;
  const layerCount: number = layers.length;
  const multiVisR2: number = config.multiVisDist * config.multiVisDist;
  const r0Sq: number = config.softening * config.softening;
  const eCell: number = config.emitterCell;
  const litPages: BakedPage[] = [];

  for (let pIdx: number = 0; pIdx < candidates.length; pIdx += 1) {
    const candidate: readonly [number, number] | undefined = candidates[pIdx];
    if (candidate === undefined) continue;
    const [tx, tz] = candidate;
    const px0: number = tx * pm;
    const pz0: number = tz * pm;
    const px1: number = px0 + pm;
    const pz1: number = pz0 + pm;
    const gx0: number = Math.floor((px0 - maxQueryReach) / eCell);
    const gx1: number = Math.floor((px1 + maxQueryReach) / eCell);
    const gz0: number = Math.floor((pz0 - maxQueryReach) / eCell);
    const gz1: number = Math.floor((pz1 + maxQueryReach) / eCell);
    const near: CompiledEmitter[] = [];
    for (let gz: number = gz0; gz <= gz1; gz += 1) {
      for (let gx: number = gx0; gx <= gx1; gx += 1) {
        const bucket: CompiledEmitter[] | undefined = emitterGrid.get(cellHash(gx, gz));
        if (bucket === undefined) continue;
        for (let i: number = 0; i < bucket.length; i += 1) {
          const e: CompiledEmitter | undefined = bucket[i];
          if (e === undefined) continue;
          const lim: number = e.reach + e.extent;
          const dx: number = e.x < px0 ? px0 - e.x : e.x > px1 ? e.x - px1 : 0;
          const dz: number = e.z < pz0 ? pz0 - e.z : e.z > pz1 ? e.z - pz1 : 0;
          if (dx * dx + dz * dz < lim * lim) near.push(e);
        }
      }
    }
    if (near.length === 0) {
      yield;
      continue;
    }

    const irrad: Float32Array = new Float32Array(layerCount * stride * stride * 4);
    const dir: Float32Array = new Float32Array(layerCount * dirStride * dirStride * 4);
    let pageMax: number = 0;

    for (let lz: number = 0; lz < stride; lz += 1) {
      const wz: number = pz0 + lz * step;
      const storeDirZ: boolean = lz % dirStep === 0;
      const dzIdx: number = Math.floor(lz / dirStep);
      for (let lx: number = 0; lx < stride; lx += 1) {
        const wx: number = px0 + lx * step;
        const storeDir: boolean = storeDirZ && lx % dirStep === 0;
        const dxIdx: number = Math.floor(lx / dirStep);
        const groundY: number = sampleGroundHeight(config.ground, wx, wz);
        for (let ly: number = 0; ly < layerCount; ly += 1) {
          const wy: number = groundY + (layers[ly] ?? 0.5);
          if (isInsideBlocker(blockersGrid, wx, wy, wz)) continue;
          let sumR: number = 0;
          let sumG: number = 0;
          let sumB: number = 0;
          let totalLuma: number = 0;
          let bounceLuma: number = 0;
          let dirX: number = 0;
          let dirY: number = 0;
          let dirZ: number = 0;

          for (let i: number = 0; i < near.length; i += 1) {
            const e: CompiledEmitter | undefined = near[i];
            if (e === undefined) continue;
            const cdx: number = wx - e.x;
            const cdy: number = wy - e.y;
            const cdz: number = wz - e.z;
            if (e.hasFacing && cdx * e.nx + cdy * e.ny + cdz * e.nz <= e.backCutoff) continue;

            const roughR: number = e.reach + e.extent;
            const cd2: number = cdx * cdx + cdy * cdy + cdz * cdz;
            if (cd2 >= roughR * roughR) continue;
            const testEachSample: boolean = e.points.length === 1 || cd2 < multiVisR2;
            if (!testEachSample && !segmentVisible(blockersGrid, wx, wy, wz, e.x, e.y, e.z)) continue;

            const points: readonly EmitterPoint[] = e.points;
            for (let s: number = 0; s < points.length; s += 1) {
              const pt: EmitterPoint | undefined = points[s];
              if (pt === undefined) continue;
              const toEx: number = pt.x - wx;
              const toEy: number = pt.y - wy;
              const toEz: number = pt.z - wz;
              const d2: number = toEx * toEx + toEy * toEy + toEz * toEz;
              if (d2 >= e.reachSq) continue;
              const d: number = Math.sqrt(d2);
              const invD: number = d > BOUNCE_BAKE.minDistance ? 1 / d : 0;
              let emitWeight: number = 1;
              if (e.hasFacing) {
                const cosOut: number = Math.max(0, -(toEx * e.nx + toEy * e.ny + toEz * e.nz) * invD);
                emitWeight = e.frontBias + (1 - e.frontBias) * cosOut;
                if (emitWeight <= 0) continue;
              }
              if (testEachSample && !segmentVisible(blockersGrid, wx, wy, wz, pt.x, pt.y, pt.z)) continue;
              const cutoff: number = 1 - d2 / e.reachSq;
              const weight: number = (e.power * emitWeight * (cutoff * cutoff)) / (d2 + r0Sq);
              sumR += e.r * weight;
              sumG += e.g * weight;
              sumB += e.b * weight;
              const wLuma: number = e.luma * weight;
              totalLuma += wLuma;
              if (e.bounce) bounceLuma += wLuma;
              dirX += toEx * invD * wLuma;
              dirY += toEy * invD * wLuma;
              dirZ += toEz * invD * wLuma;
            }
          }

          if (totalLuma > 0) {
            const peak: number = Math.max(sumR, sumG, sumB);
            if (peak > pageMax) pageMax = peak;
            const outIdx: number = ((ly * stride + lz) * stride + lx) * 4;
            irrad[outIdx] = sumR;
            irrad[outIdx + 1] = sumG;
            irrad[outIdx + 2] = sumB;
            irrad[outIdx + 3] = Math.min(1, bounceLuma / totalLuma);
            if (storeDir) {
              const dIdx: number = ((ly * dirStride + dzIdx) * dirStride + dxIdx) * 4;
              dir[dIdx] = dirX / totalLuma;
              dir[dIdx + 1] = dirY / totalLuma;
              dir[dIdx + 2] = dirZ / totalLuma;
              dir[dIdx + 3] = 1;
            }
          }
        }
      }
    }
    if (pageMax > config.pageThreshold) litPages.push({ tx, tz, irrad, dir });
    yield;
  }

  return litPages.length === 0
    ? createEmptyVolume(config, performance.now() - startMs, lightCount, patchCount)
    : packLitPages(litPages, stride, dirStride, config, performance.now() - startMs, lightCount, patchCount);
}

export function bakeBounceLight(scene: BounceScene): BounceVolumeData {
  const generator: Generator<void, BounceVolumeData, void> = bakeBounceVolume(scene);
  let next: IteratorResult<void, BounceVolumeData> = generator.next();
  while (next.done !== true) next = generator.next();
  return next.value;
}

function nextMacrotask(): Promise<void> {
  return new Promise<void>((resolve: () => void): void => {
    setTimeout(resolve, 0);
  });
}

export async function bakeBounceLightInSlices(scene: BounceScene, shouldContinue?: () => boolean): Promise<BounceVolumeData | null> {
  const sliceMs: number = scene.settings?.sliceMs ?? BOUNCE_DEFAULTS.sliceMs;
  await nextMacrotask();
  if (shouldContinue !== undefined && !shouldContinue()) return null;
  const generator: Generator<void, BounceVolumeData, void> = bakeBounceVolume(scene);
  const step = async (current: IteratorResult<void, BounceVolumeData>): Promise<BounceVolumeData | null> => {
    if (shouldContinue !== undefined && !shouldContinue()) return null;
    if (current.done === true) return current.value;
    const end: number = performance.now() + sliceMs;
    let next: IteratorResult<void, BounceVolumeData> = current;
    do {
      next = generator.next();
    } while (next.done !== true && performance.now() < end);
    if (next.done === true) return shouldContinue !== undefined && !shouldContinue() ? null : next.value;
    await nextMacrotask();
    return step(next);
  };
  return step(generator.next());
}
