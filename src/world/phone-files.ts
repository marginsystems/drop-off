/// <reference types="vite/client" />
import type { unpackArrays } from './packed-arrays.ts';
import type { unpack } from './unpack.ts';
import type { Parcel } from './unpack.worker.ts';
import UnpackWorker from './unpack.worker.ts?worker&inline';

export interface Unpacker {
  asset(bytes: Uint8Array): Promise<ReturnType<typeof unpack>>;
  arrays(bytes: Uint8Array): ReturnType<typeof unpackArrays>;
  /** Ends the worker, which gives back all the memory the work took. */
  end(): void;
}

/** Takes files apart beside the page, so that loading does not hold it up. */
export function unpackBeside(): Unpacker {
  const waiting = new Map<number, { done(result: unknown): void; failed(error: Error): void }>();
  const worker = new UnpackWorker();
  let last = 0, broken: Error | undefined;
  let ended = false;
  worker.onmessage = ({ data: { id, result, error } }) => {
    const entry = waiting.get(id);
    if (!entry) return;
    waiting.delete(id);
    if (error) entry.failed(Error(error));
    else entry.done(result);
  };
  worker.onerror = () => {
    // It can fail before anything was sent to it.
    broken = Error('Could not unpack beside the page');
    for (const { failed } of waiting.values()) failed(broken);
    waiting.clear();
  };
  const send = (bytes: Uint8Array, arrays: boolean) =>
    new Promise<any>((done, failed) => {
      if (ended || broken) return failed(broken ?? Error('Unpacker ended'));
      const parcel: Parcel = { id: ++last, bytes, arrays };
      waiting.set(parcel.id, { done, failed });
      worker.postMessage(parcel, [bytes.buffer as ArrayBuffer]);
    });
  const end = () => {
    if (ended) return;
    ended = true;
    broken ??= Error('Unpacker ended');
    for (const { failed } of waiting.values()) failed(broken);
    waiting.clear();
    worker.terminate();
  };
  return {
    asset: (bytes) => send(bytes, false),
    arrays: (bytes) => send(bytes, true),
    end,
  };
}
