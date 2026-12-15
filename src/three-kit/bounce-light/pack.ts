import type { BounceGroundGrid, BounceVolumeData } from './types.ts';

export const BOUNCE_PACK = {
  minInnerCells: 4,
  minDirInnerCells: 2,
  innerStepDown: 2,
  pagePresentByte: 255,
  dirNeutralByte: 128,
  dirByteScale: 127,
  groundTexelBytes: 2,
  maxPageTableDim: 1024,
  maxAtlasDim: 255,
} as const;

export interface BakedPage {
  readonly tx: number;
  readonly tz: number;
  readonly irrad: Float32Array;
  readonly dir: Float32Array;
}

export interface PackConfig {
  readonly ground: BounceGroundGrid | null;
  readonly pageMetres: number;
  readonly innerCells: number;
  readonly dirInnerCells: number;
  readonly heights: readonly [number, number, number, number];
  readonly topFade: readonly [number, number];
  readonly maxMemoryBytes: number;
  readonly maxIrradiance: number;
}

function encodeIrrad(value: number, maxIrradiance: number): number {
  if (maxIrradiance <= 0) return 0;
  return Math.round(Math.sqrt(Math.max(0, Math.min(1, value / maxIrradiance))) * 255);
}

function encodeDir(value: number): number {
  return Math.round(Math.max(-1, Math.min(1, value)) * BOUNCE_PACK.dirByteScale + BOUNCE_PACK.dirNeutralByte);
}

function chooseAtlasResolution(
  pageCount: number,
  pageTableBytes: number,
  groundBytes: number,
  config: PackConfig,
): { readonly innerCells: number; readonly dirInnerCells: number } {
  let inner: number = config.innerCells;
  let dirInner: number = config.dirInnerCells;
  const layers: number = config.heights.length;
  const cols: number = Math.max(1, Math.ceil(Math.sqrt(pageCount)));
  const rows: number = Math.max(1, Math.ceil(pageCount / cols));
  const bytes = (ic: number, dc: number): number =>
    pageTableBytes + groundBytes + (cols * (ic + 1) * rows * (ic + 1) + cols * (dc + 1) * rows * (dc + 1)) * layers * 4;
  while (inner > BOUNCE_PACK.minInnerCells && bytes(inner, dirInner) > config.maxMemoryBytes) {
    inner = Math.max(BOUNCE_PACK.minInnerCells, inner - BOUNCE_PACK.innerStepDown);
    dirInner = Math.max(BOUNCE_PACK.minDirInnerCells, Math.floor(inner / 2));
  }
  return { innerCells: inner, dirInnerCells: dirInner };
}

function samplePageFloat(src: Float32Array, stride: number, layer: number, u: number, v: number, out: [number, number, number, number]): void {
  const x: number = u * (stride - 1);
  const z: number = v * (stride - 1);
  const x0: number = Math.floor(x);
  const z0: number = Math.floor(z);
  const x1: number = Math.min(stride - 1, x0 + 1);
  const z1: number = Math.min(stride - 1, z0 + 1);
  const fx: number = x - x0;
  const fz: number = z - z0;
  const base: number = layer * stride * stride;
  const i00: number = (base + z0 * stride + x0) * 4;
  const i10: number = (base + z0 * stride + x1) * 4;
  const i01: number = (base + z1 * stride + x0) * 4;
  const i11: number = (base + z1 * stride + x1) * 4;
  const w00: number = (1 - fx) * (1 - fz);
  const w10: number = fx * (1 - fz);
  const w01: number = (1 - fx) * fz;
  const w11: number = fx * fz;
  for (let c: number = 0; c < 4; c += 1) {
    out[c] = (src[i00 + c] ?? 0) * w00 + (src[i10 + c] ?? 0) * w10 + (src[i01 + c] ?? 0) * w01 + (src[i11 + c] ?? 0) * w11;
  }
}

function packLayerVolume(
  pages: readonly BakedPage[],
  pick: (page: BakedPage) => Float32Array,
  srcStride: number,
  outInner: number,
  atlasCols: number,
  atlasRows: number,
  layerCount: number,
  encodeRgb: (v: number) => number,
  fillDefault: number,
): Uint8Array {
  const outStride: number = outInner + 1;
  const w: number = atlasCols * outStride;
  const h: number = atlasRows * outStride;
  const data: Uint8Array = new Uint8Array(w * h * layerCount * 4);
  if (fillDefault !== 0) {
    for (let i: number = 0; i < data.length; i += 4) {
      data[i] = fillDefault;
      data[i + 1] = fillDefault;
      data[i + 2] = fillDefault;
    }
  }
  const tmp: [number, number, number, number] = [0, 0, 0, 0];
  for (let slot: number = 0; slot < pages.length; slot += 1) {
    const page: BakedPage | undefined = pages[slot];
    if (page === undefined) continue;
    const src: Float32Array = pick(page);
    const col: number = slot % atlasCols;
    const row: number = Math.floor(slot / atlasCols);
    for (let ly: number = 0; ly < layerCount; ly += 1) {
      const layerBase: number = ly * w * h;
      for (let z: number = 0; z < outStride; z += 1) {
        const dstY: number = row * outStride + z;
        const v: number = z / outInner;
        for (let x: number = 0; x < outStride; x += 1) {
          const dstX: number = col * outStride + x;
          const u: number = x / outInner;
          if (outStride === srcStride) {
            const s: number = ((ly * srcStride + z) * srcStride + x) * 4;
            tmp[0] = src[s] ?? 0;
            tmp[1] = src[s + 1] ?? 0;
            tmp[2] = src[s + 2] ?? 0;
            tmp[3] = src[s + 3] ?? 0;
          } else {
            samplePageFloat(src, srcStride, ly, u, v, tmp);
          }
          const d: number = (layerBase + dstY * w + dstX) * 4;
          data[d] = encodeRgb(tmp[0]);
          data[d + 1] = encodeRgb(tmp[1]);
          data[d + 2] = encodeRgb(tmp[2]);
          data[d + 3] = Math.round(Math.max(0, Math.min(1, tmp[3])) * 255);
        }
      }
    }
  }
  return data;
}

export function createEmptyVolume(config: PackConfig, bakeMs: number, lightCount: number, patchCount: number): BounceVolumeData {
  const irradianceData: Uint8Array = new Uint8Array(4);
  const directionData: Uint8Array = new Uint8Array([BOUNCE_PACK.dirNeutralByte, BOUNCE_PACK.dirNeutralByte, BOUNCE_PACK.dirNeutralByte, 0]);
  const pageData: Uint8Array = new Uint8Array(4);
  return {
    pageCols: 0,
    pageRows: 0,
    minPageX: 0,
    minPageZ: 0,
    atlasCols: 1,
    atlasRows: 1,
    innerCells: config.innerCells,
    dirInnerCells: config.dirInnerCells,
    layerCount: config.heights.length,
    pageMetres: config.pageMetres,
    maxIrradiance: config.maxIrradiance,
    heights: config.heights,
    topFade: config.topFade,
    irradianceData,
    directionData,
    pageData,
    ground: null,
    stats: {
      pageCount: 0,
      textureBytes: irradianceData.byteLength + directionData.byteLength + pageData.byteLength,
      bakeMs,
      innerCells: config.innerCells,
      dirInnerCells: config.dirInnerCells,
      lightCount,
      patchCount,
    },
  };
}

function minAtlasBytesFor(pageCount: number, layers: number): number {
  if (pageCount <= 0) return 0;
  const cols: number = Math.max(1, Math.ceil(Math.sqrt(pageCount)));
  const rows: number = Math.max(1, Math.ceil(pageCount / cols));
  const minStride: number = BOUNCE_PACK.minInnerCells + 1;
  const minDirStride: number = BOUNCE_PACK.minDirInnerCells + 1;
  return (cols * minStride * rows * minStride + cols * minDirStride * rows * minDirStride) * layers * 4;
}

function pagePeakIrradiance(page: BakedPage): number {
  let peak: number = 0;
  for (let i: number = 0; i < page.irrad.length; i += 4) {
    const r: number = page.irrad[i] ?? 0;
    const g: number = page.irrad[i + 1] ?? 0;
    const b: number = page.irrad[i + 2] ?? 0;
    const m: number = Math.max(r, g, b);
    if (m > peak) peak = m;
  }
  return peak;
}

function pageSpan(pages: readonly BakedPage[]): {
  readonly minPageX: number;
  readonly maxPageX: number;
  readonly minPageZ: number;
  readonly maxPageZ: number;
} {
  let minPageX: number = Infinity;
  let maxPageX: number = -Infinity;
  let minPageZ: number = Infinity;
  let maxPageZ: number = -Infinity;
  for (const p of pages) {
    if (p.tx < minPageX) minPageX = p.tx;
    if (p.tx > maxPageX) maxPageX = p.tx;
    if (p.tz < minPageZ) minPageZ = p.tz;
    if (p.tz > maxPageZ) maxPageZ = p.tz;
  }
  return { minPageX, maxPageX, minPageZ, maxPageZ };
}

const MAX_ATLAS_PAGES: number = BOUNCE_PACK.maxAtlasDim * BOUNCE_PACK.maxAtlasDim;

function fitPagesToBudget(litPages: readonly BakedPage[], groundBytes: number, config: PackConfig): readonly BakedPage[] {
  const layers: number = config.heights.length;
  const initial = pageSpan(litPages);
  const initCols: number = initial.maxPageX - initial.minPageX + 1;
  const initRows: number = initial.maxPageZ - initial.minPageZ + 1;
  if (
    litPages.length <= MAX_ATLAS_PAGES &&
    initCols <= BOUNCE_PACK.maxPageTableDim &&
    initRows <= BOUNCE_PACK.maxPageTableDim &&
    initCols * initRows * 4 + groundBytes + minAtlasBytesFor(litPages.length, layers) <= config.maxMemoryBytes
  ) {
    return litPages;
  }
  const ranked: readonly { readonly page: BakedPage; readonly peak: number }[] = litPages
    .map((page: BakedPage): { readonly page: BakedPage; readonly peak: number } => ({ page, peak: pagePeakIrradiance(page) }))
    .toSorted((a, b): number => {
      if (b.peak !== a.peak) return b.peak - a.peak;
      if (a.page.tz !== b.page.tz) return a.page.tz - b.page.tz;
      return a.page.tx - b.page.tx;
    });
  const kept: BakedPage[] = [];
  let minX: number = Infinity;
  let maxX: number = -Infinity;
  let minZ: number = Infinity;
  let maxZ: number = -Infinity;
  for (const entry of ranked) {
    if (kept.length >= MAX_ATLAS_PAGES) break;
    const p: BakedPage = entry.page;
    const nextMinX: number = Math.min(minX, p.tx);
    const nextMaxX: number = Math.max(maxX, p.tx);
    const nextMinZ: number = Math.min(minZ, p.tz);
    const nextMaxZ: number = Math.max(maxZ, p.tz);
    const cols: number = nextMaxX - nextMinX + 1;
    const rows: number = nextMaxZ - nextMinZ + 1;
    if (cols > BOUNCE_PACK.maxPageTableDim || rows > BOUNCE_PACK.maxPageTableDim) continue;
    const needed: number = cols * rows * 4 + groundBytes + minAtlasBytesFor(kept.length + 1, layers);
    if (needed > config.maxMemoryBytes) continue;
    kept.push(p);
    minX = nextMinX;
    maxX = nextMaxX;
    minZ = nextMinZ;
    maxZ = nextMaxZ;
  }
  return kept.toSorted((a: BakedPage, b: BakedPage): number => (a.tz !== b.tz ? a.tz - b.tz : a.tx - b.tx));
}

export function packLitPages(
  litPages: readonly BakedPage[],
  stride: number,
  dirStride: number,
  config: PackConfig,
  bakeMs: number,
  lightCount: number,
  patchCount: number,
): BounceVolumeData {
  const groundBytes: number = config.ground === null ? 0 : config.ground.cols * config.ground.rows * BOUNCE_PACK.groundTexelBytes;
  const activePages: readonly BakedPage[] = fitPagesToBudget(litPages, groundBytes, config);
  if (activePages.length === 0) return createEmptyVolume(config, bakeMs, lightCount, patchCount);
  const { minPageX, maxPageX, minPageZ, maxPageZ } = pageSpan(activePages);
  const pageCols: number = maxPageX - minPageX + 1;
  const pageRows: number = maxPageZ - minPageZ + 1;
  const pageTableBytes: number = pageCols * pageRows * 4;
  const { innerCells: outInner, dirInnerCells: outDirInner } = chooseAtlasResolution(activePages.length, pageTableBytes, groundBytes, config);
  const atlasCols: number = Math.max(1, Math.ceil(Math.sqrt(activePages.length)));
  const atlasRows: number = Math.max(1, Math.ceil(activePages.length / atlasCols));
  const pageData: Uint8Array = new Uint8Array(pageTableBytes);
  for (let slot: number = 0; slot < activePages.length; slot += 1) {
    const p: BakedPage | undefined = activePages[slot];
    if (p === undefined) continue;
    const off: number = ((p.tz - minPageZ) * pageCols + (p.tx - minPageX)) * 4;
    pageData[off] = slot % atlasCols;
    pageData[off + 1] = Math.floor(slot / atlasCols);
    pageData[off + 2] = BOUNCE_PACK.pagePresentByte;
    pageData[off + 3] = BOUNCE_PACK.pagePresentByte;
  }
  const layerCount: number = config.heights.length;
  const irradianceData: Uint8Array = packLayerVolume(
    activePages,
    (p: BakedPage): Float32Array => p.irrad,
    stride,
    outInner,
    atlasCols,
    atlasRows,
    layerCount,
    (v: number): number => encodeIrrad(v, config.maxIrradiance),
    0,
  );
  const directionData: Uint8Array = packLayerVolume(
    activePages,
    (p: BakedPage): Float32Array => p.dir,
    dirStride,
    outDirInner,
    atlasCols,
    atlasRows,
    layerCount,
    encodeDir,
    BOUNCE_PACK.dirNeutralByte,
  );
  const textureBytes: number = pageData.byteLength + irradianceData.byteLength + directionData.byteLength + groundBytes;
  return {
    pageCols,
    pageRows,
    minPageX,
    minPageZ,
    atlasCols,
    atlasRows,
    innerCells: outInner,
    dirInnerCells: outDirInner,
    layerCount,
    pageMetres: config.pageMetres,
    maxIrradiance: config.maxIrradiance,
    heights: config.heights,
    topFade: config.topFade,
    irradianceData,
    directionData,
    pageData,
    ground: config.ground,
    stats: {
      pageCount: activePages.length,
      textureBytes,
      bakeMs,
      innerCells: outInner,
      dirInnerCells: outDirInner,
      lightCount,
      patchCount,
    },
  };
}
