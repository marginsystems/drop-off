import { sampleGroundHeight } from './bounce-patches.ts';
import { BOUNCE_DEFAULTS } from './types.ts';
import type { BounceSample, BounceVolumeData } from './types.ts';

export const BOUNCE_SAMPLE = {
  pagePresentCutoff: 128,
  dirNeutralByte: 128,
  dirByteScale: 127,
  minDistance: 1e-5,
  minDirLen: 0.001,
  minLayerSpan: 1e-4,
} as const;

function smoothstep(edge0: number, edge1: number, value: number): number {
  const span: number = edge1 - edge0;
  if (span <= 0) return value >= edge1 ? 1 : 0;
  const t: number = Math.min(1, Math.max(0, (value - edge0) / span));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function layerCoord(y: number, heights: readonly [number, number, number, number]): number {
  const [h0, h1, h2, h3] = heights;
  if (y <= h0) return 0;
  if (y <= h1) return (y - h0) / Math.max(BOUNCE_SAMPLE.minLayerSpan, h1 - h0);
  if (y <= h2) return 1 + (y - h1) / Math.max(BOUNCE_SAMPLE.minLayerSpan, h2 - h1);
  if (y <= h3) return 2 + (y - h2) / Math.max(BOUNCE_SAMPLE.minLayerSpan, h3 - h2);
  return 3;
}

function trilinearSample(data: Uint8Array, w: number, h: number, d: number, px: number, py: number, pz: number): [number, number, number, number] {
  const x0: number = Math.max(0, Math.min(w - 1, Math.floor(px)));
  const y0: number = Math.max(0, Math.min(h - 1, Math.floor(py)));
  const z0: number = Math.max(0, Math.min(d - 1, Math.floor(pz)));
  const x1: number = Math.min(w - 1, x0 + 1);
  const y1: number = Math.min(h - 1, y0 + 1);
  const z1: number = Math.min(d - 1, z0 + 1);
  const fx: number = Math.max(0, Math.min(1, px - x0));
  const fy: number = Math.max(0, Math.min(1, py - y0));
  const fz: number = Math.max(0, Math.min(1, pz - z0));
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let c: number = 0; c < 4; c += 1) {
    const at = (x: number, y: number, z: number): number => (data[((z * h + y) * w + x) * 4 + c] ?? 0) / 255;
    const c0: number = (at(x0, y0, z0) * (1 - fx) + at(x1, y0, z0) * fx) * (1 - fy) + (at(x0, y1, z0) * (1 - fx) + at(x1, y1, z0) * fx) * fy;
    const c1: number = (at(x0, y0, z1) * (1 - fx) + at(x1, y0, z1) * fx) * (1 - fy) + (at(x0, y1, z1) * (1 - fx) + at(x1, y1, z1) * fx) * fy;
    out[c] = c0 * (1 - fz) + c1 * fz;
  }
  return out;
}

export function sampleBounceVolume(
  volume: BounceVolumeData,
  x: number,
  y: number,
  z: number,
  nx: number = 0,
  ny: number = 1,
  nz: number = 0,
): BounceSample {
  const zero: BounceSample = { irradiance: [0, 0, 0], bounceShare: 0, direction: [0, 0, 0], diffuse: [0, 0, 0] };
  if (volume.pageCols <= 0 || volume.pageRows <= 0) return zero;
  const pm: number = volume.pageMetres;
  const tx: number = Math.floor(x / pm);
  const tz: number = Math.floor(z / pm);
  const px: number = tx - volume.minPageX;
  const pz: number = tz - volume.minPageZ;
  if (px < 0 || pz < 0 || px >= volume.pageCols || pz >= volume.pageRows) return zero;
  const pIdx: number = (pz * volume.pageCols + px) * 4;
  if ((volume.pageData[pIdx + 2] ?? 0) < BOUNCE_SAMPLE.pagePresentCutoff) return zero;
  const slotCol: number = volume.pageData[pIdx] ?? 0;
  const slotRow: number = volume.pageData[pIdx + 1] ?? 0;
  const fx: number = (x - tx * pm) / pm;
  const fz: number = (z - tz * pm) / pm;
  const relY: number = y - sampleGroundHeight(volume.ground, x, z);
  const topAtten: number = 1 - smoothstep(volume.topFade[0], volume.topFade[1], relY);
  if (topAtten <= 0) return zero;
  const layer: number = layerCoord(relY, volume.heights);

  const iStride: number = volume.innerCells + 1;
  const dStride: number = volume.dirInnerCells + 1;
  const irradTap: [number, number, number, number] = trilinearSample(
    volume.irradianceData,
    volume.atlasCols * iStride,
    volume.atlasRows * iStride,
    volume.layerCount,
    slotCol * iStride + fx * volume.innerCells,
    slotRow * iStride + fz * volume.innerCells,
    layer,
  );
  const dirTap: [number, number, number, number] = trilinearSample(
    volume.directionData,
    volume.atlasCols * dStride,
    volume.atlasRows * dStride,
    volume.layerCount,
    slotCol * dStride + fx * volume.dirInnerCells,
    slotRow * dStride + fz * volume.dirInnerCells,
    layer,
  );
  const scale: number = volume.maxIrradiance * topAtten;
  const ir: [number, number, number] = [irradTap[0] * irradTap[0] * scale, irradTap[1] * irradTap[1] * scale, irradTap[2] * irradTap[2] * scale];
  const dx: number = Math.max(-1, Math.min(1, (dirTap[0] * 255 - BOUNCE_SAMPLE.dirNeutralByte) / BOUNCE_SAMPLE.dirByteScale));
  const dy: number = Math.max(-1, Math.min(1, (dirTap[1] * 255 - BOUNCE_SAMPLE.dirNeutralByte) / BOUNCE_SAMPLE.dirByteScale));
  const dz: number = Math.max(-1, Math.min(1, (dirTap[2] * 255 - BOUNCE_SAMPLE.dirNeutralByte) / BOUNCE_SAMPLE.dirByteScale));
  const dirLen: number = Math.min(1, Math.hypot(dx, dy, dz));
  const domX: number = dirLen > BOUNCE_SAMPLE.minDirLen ? dx / dirLen : 0;
  const domY: number = dirLen > BOUNCE_SAMPLE.minDirLen ? dy / dirLen : 1;
  const domZ: number = dirLen > BOUNCE_SAMPLE.minDirLen ? dz / dirLen : 0;
  const nLen: number = Math.hypot(nx, ny, nz);
  const ux: number = nLen > BOUNCE_SAMPLE.minDistance ? nx / nLen : 0;
  const uy: number = nLen > BOUNCE_SAMPLE.minDistance ? ny / nLen : 1;
  const uz: number = nLen > BOUNCE_SAMPLE.minDistance ? nz / nLen : 0;
  const facing: number = Math.max(0, ux * domX + uy * domY + uz * domZ);
  const wrap: number = Math.max(BOUNCE_DEFAULTS.ambientFloor, irradTap[3] * BOUNCE_DEFAULTS.bounceWrap);
  const weight: number = lerp(wrap, 1, lerp(1 - dirLen, facing, dirLen));
  return { irradiance: ir, bounceShare: irradTap[3], direction: [dx, dy, dz], diffuse: [ir[0] * weight, ir[1] * weight, ir[2] * weight] };
}
