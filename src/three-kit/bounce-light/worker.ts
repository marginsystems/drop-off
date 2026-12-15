import { bakeBounceLight } from './bake.ts';
import type { BounceVolumeData } from './types.ts';
import { collectVolumeTransfers, isBounceWorkerRequest } from './worker-protocol.ts';
import type { BounceWorkerResponse } from './worker-protocol.ts';

export const BOUNCE_WORKER = {
  messageEvent: 'message',
} as const;

export interface BounceWorkerReply {
  readonly response: BounceWorkerResponse;
  readonly transfers: ArrayBuffer[];
}

interface WorkerScope {
  postMessage(message: BounceWorkerResponse, transfer: Transferable[]): void;
  addEventListener(type: string, listener: (event: MessageEvent<unknown>) => void): void;
}

function isWorkerScope(value: unknown): value is WorkerScope {
  if (typeof value !== 'object' || value === null) return false;
  return typeof Reflect.get(value, 'postMessage') === 'function' && typeof Reflect.get(value, 'addEventListener') === 'function' && Reflect.get(value, 'document') === undefined;
}

export function handleBounceWorkerMessage(payload: unknown): BounceWorkerReply | null {
  if (!isBounceWorkerRequest(payload)) return null;
  try {
    const baked: BounceVolumeData = bakeBounceLight(payload.scene);
    const volume: BounceVolumeData = { ...baked, ground: null };
    return { response: { id: payload.id, ok: true, volume }, transfers: collectVolumeTransfers(volume) };
  } catch (error: unknown) {
    const message: string = error instanceof Error ? error.message : String(error);
    return { response: { id: payload.id, ok: false, error: message }, transfers: [] };
  }
}

export function attachBounceWorker(scope: unknown = globalThis): boolean {
  if (!isWorkerScope(scope)) return false;
  scope.addEventListener(BOUNCE_WORKER.messageEvent, (event: MessageEvent<unknown>): void => {
    const reply: BounceWorkerReply | null = handleBounceWorkerMessage(event.data);
    if (reply === null) return;
    scope.postMessage(reply.response, reply.transfers);
  });
  return true;
}

attachBounceWorker();
