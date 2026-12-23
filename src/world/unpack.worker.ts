import { unpackArrays } from './packed-arrays.ts';
import { unpack } from './unpack.ts';

export interface Parcel {
  id: number;
  bytes: Uint8Array;
  arrays: boolean;
}

self.onmessage = async ({ data: { id, bytes, arrays } }: MessageEvent<Parcel>) => {
  try {
    if (arrays) {
      const result = await unpackArrays(bytes);
      self.postMessage({ id, result }, { transfer: result.arrays.map((a) => a.buffer as ArrayBuffer) });
    } else {
      const result = unpack(bytes);
      self.postMessage({ id, result }, { transfer: [result] });
    }
  } catch (error) {
    self.postMessage({ id, error: String(error) });
  }
};
