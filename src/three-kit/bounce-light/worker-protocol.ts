import type { BounceScene, BounceVolumeData } from './types.ts';

export const BOUNCE_WORKER_PROTOCOL = {
  version: 1,
} as const;

export interface BounceWorkerRequest {
  readonly id: number;
  readonly scene: BounceScene;
}

export interface BounceWorkerSuccess {
  readonly id: number;
  readonly ok: true;
  readonly volume: BounceVolumeData;
}

export interface BounceWorkerFailure {
  readonly id: number;
  readonly ok: false;
  readonly error: string;
}

export type BounceWorkerResponse = BounceWorkerSuccess | BounceWorkerFailure;

export function collectVolumeTransfers(volume: BounceVolumeData): ArrayBuffer[] {
  const seen: Set<ArrayBuffer> = new Set<ArrayBuffer>();
  const buffers: ArrayBuffer[] = [];
  for (const view of [volume.irradianceData, volume.directionData, volume.pageData]) {
    if (view.buffer instanceof ArrayBuffer && !seen.has(view.buffer)) {
      seen.add(view.buffer);
      buffers.push(view.buffer);
    }
  }
  return buffers;
}

export function isBounceWorkerRequest(value: unknown): value is BounceWorkerRequest {
  if (typeof value !== 'object' || value === null) return false;
  const id: unknown = Reflect.get(value, 'id');
  const scene: unknown = Reflect.get(value, 'scene');
  return typeof id === 'number' && typeof scene === 'object' && scene !== null;
}

export function isBounceWorkerResponse(value: unknown): value is BounceWorkerResponse {
  if (typeof value !== 'object' || value === null) return false;
  const id: unknown = Reflect.get(value, 'id');
  const ok: unknown = Reflect.get(value, 'ok');
  return typeof id === 'number' && typeof ok === 'boolean';
}
