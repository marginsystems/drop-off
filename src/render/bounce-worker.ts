/// <reference types="vite/client" />
import BounceWorker from '../three-kit/bounce-light/worker.ts?worker&inline';
import type { BounceWorkerLike } from '../three-kit/bounce-light/worker-client.ts';

export function createBounceWorker(): BounceWorkerLike | null {
  if (typeof Worker !== 'function') return null;
  try {
    return new BounceWorker();
  } catch {
    return null;
  }
}
