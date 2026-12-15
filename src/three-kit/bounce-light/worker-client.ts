import { bakeBounceLightInSlices } from './bake.ts';
import type { BounceScene, BounceVolumeData } from './types.ts';
import { isBounceWorkerResponse } from './worker-protocol.ts';
import type { BounceWorkerRequest } from './worker-protocol.ts';

export const BOUNCE_WORKER_CLIENT = {
  pollMs: 50,
} as const;

export interface BounceWorkerLike {
  postMessage(message: BounceWorkerRequest, transfer: Transferable[]): void;
  terminate(): void;
  addEventListener(type: 'message' | 'error', listener: (event: unknown) => void): void;
  removeEventListener(type: 'message' | 'error', listener: (event: unknown) => void): void;
}

export interface BounceBakeAsyncOptions {
  readonly shouldContinue?: () => boolean;
  readonly signal?: AbortSignal;
  readonly useWorker?: boolean;
  readonly createWorker?: () => BounceWorkerLike | null;
}

let nextRequestId: number = 1;

function defaultCreateWorker(): BounceWorkerLike | null {
  if (typeof Worker !== 'function') return null;
  try {
    return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

function eventData(event: unknown): unknown {
  if (typeof event !== 'object' || event === null) return undefined;
  return Reflect.get(event, 'data');
}

function isCancelled(options?: BounceBakeAsyncOptions): boolean {
  if (options?.signal?.aborted === true) return true;
  return options?.shouldContinue !== undefined && !options.shouldContinue();
}

export async function bakeBounceLightAsync(scene: BounceScene, options?: BounceBakeAsyncOptions): Promise<BounceVolumeData | null> {
  if (isCancelled(options)) return null;
  const worker: BounceWorkerLike | null =
    options?.useWorker === false
      ? null
      : options?.createWorker !== undefined
        ? options.createWorker()
        : defaultCreateWorker();
  if (worker === null) {
    return bakeBounceLightInSlices(scene, (): boolean => !isCancelled(options));
  }

  const id: number = nextRequestId;
  nextRequestId += 1;
  const ground = scene.settings?.ground ?? null;

  return new Promise<BounceVolumeData | null>((resolve: (value: BounceVolumeData | null) => void, reject: (error: unknown) => void): void => {
    let settled: boolean = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const cleanup = (): void => {
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      options?.signal?.removeEventListener('abort', onCancel);
      worker.terminate();
    };

    const finish = (value: BounceVolumeData | null): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const onCancel = (): void => {
      finish(null);
    };

    const onMessage = (event: unknown): void => {
      const payload: unknown = eventData(event);
      if (!isBounceWorkerResponse(payload) || payload.id !== id) return;
      if (isCancelled(options)) {
        finish(null);
        return;
      }
      if (!payload.ok) {
        if (settled) return;
        settled = true;
        cleanup();
        void bakeBounceLightInSlices(scene, (): boolean => !isCancelled(options)).then(resolve, reject);
        return;
      }
      finish({ ...payload.volume, ground });
    };

    const onError = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (isCancelled(options)) {
        resolve(null);
        return;
      }
      void bakeBounceLightInSlices(scene, (): boolean => !isCancelled(options)).then(resolve, reject);
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    options?.signal?.addEventListener('abort', onCancel, { once: true });
    if (options?.shouldContinue !== undefined) {
      pollTimer = setInterval((): void => {
        if (isCancelled(options)) onCancel();
      }, BOUNCE_WORKER_CLIENT.pollMs);
    }
    try {
      worker.postMessage({ id, scene }, []);
    } catch {
      onError();
    }
  });
}
