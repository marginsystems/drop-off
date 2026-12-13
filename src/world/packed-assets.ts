import { decompress } from 'fzstd';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Arrays are stored by byte plane, delta-coded per component. The same
// vertex order connects the original triangles, light maps and collision.
type Plane = [count: number, channels: number, bytes: number, low?: number[], step?: number[]];

export function unpack(source: Uint8Array): ArrayBuffer {
  const data = decompress(source);
  let pos = 4 + new DataView(data.buffer, data.byteOffset).getUint32(0, true);
  const [size, rows]: [number, (number | Plane)[]] =
    JSON.parse(new TextDecoder().decode(data.subarray(4, pos)));
  const buffer = new ArrayBuffer(size);
  let dest = 0;
  for (const row of rows) {
    if (typeof row === 'number') {
      new Uint8Array(buffer, dest, row).set(data.subarray(pos, pos + row));
      dest += row;
      pos += row;
      continue;
    }
    const [count, channels, bytes, low, step] = row;
    const length = count * channels;
    const target = low ? new Float32Array(buffer, dest, length)
      : bytes === 4 ? new Uint32Array(buffer, dest, length)
      : bytes === 2 ? new Uint16Array(buffer, dest, length)
      : new Uint8Array(buffer, dest, length);
    for (let c = 0; c < channels; ++c) {
      let x = 0;
      const scale = step?.[c] ?? 1, base = low?.[c] ?? 0;
      const mask = bytes === 1 ? 255 : bytes === 2 ? 65535 : -1;
      for (let i = 0, k = c; i < count; ++i, k += channels) {
        let delta = data[pos+i];
        if (bytes >= 2) delta |= data[pos+count+i] << 8;
        if (bytes === 4) delta |= (data[pos+count*2+i] << 16) | (data[pos+count*3+i] << 24);
        x = (x + delta) & mask;
        target[k] = base + scale * x;
      }
      pos += bytes * count;
    }
    dest += target.byteLength;
  }
  if (pos !== data.length || dest !== size) throw Error('Incomplete dive asset');
  return buffer;
}

export async function loadModel(loader: GLTFLoader, name: string) {
  const res = await fetch('./models/' + name + '.bin');
  if (!res.ok) throw Error('Could not load ' + name);
  return loader.parseAsync(unpack(new Uint8Array(await res.arrayBuffer())), '');
}
