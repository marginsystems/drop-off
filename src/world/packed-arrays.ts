import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { decompress } from 'fzstd';

const kinds = {
  i8: Int8Array, u8: Uint8Array, i16: Int16Array, u16: Uint16Array,
  i32: Int32Array, u32: Uint32Array, f32: Float32Array,
};
export type Numbers = InstanceType<(typeof kinds)[keyof typeof kinds]>;

export interface Row {
  kind: keyof typeof kinds;
  count: number;
  width: number;
  /** Length in the file. */
  bytes: number;
  triangles?: boolean;
  /** Stored as whole steps above a lowest value, one of each per component. */
  low?: number[];
  step?: number[];
}

/** The arrays and the notes that tools/phone-reef.mjs wrote into one file. */
export async function unpackArrays(source: Uint8Array): Promise<{ notes: unknown; arrays: Numbers[] }> {
  await MeshoptDecoder.ready;
  const data = decompress(source);
  let at = 4 + new DataView(data.buffer, data.byteOffset).getUint32(0, true);
  const { notes, rows }: { notes: unknown; rows: Row[] } = JSON.parse(new TextDecoder().decode(data.subarray(4, at)));
  const arrays = rows.map((row) => {
    const { count, width, low, step } = row;
    const packed = data.subarray(at, (at += row.bytes));
    const Kind = kinds[row.kind];
    const stored = new Kind(count * width);
    const size = width * Kind.BYTES_PER_ELEMENT, stride = Math.ceil(size / 4) * 4;
    if (row.triangles) MeshoptDecoder.decodeIndexBuffer(bytes(stored), count, size, packed);
    else if (stride === size) MeshoptDecoder.decodeVertexBuffer(bytes(stored), count, size, packed);
    else {
      const padded = new Uint8Array(count * stride), to = bytes(stored);
      MeshoptDecoder.decodeVertexBuffer(padded, count, stride, packed);
      for (let i = 0; i < count; i++)
        for (let k = 0; k < size; k++) to[i * size + k] = padded[i * stride + k];
    }
    if (!low || !step) return stored;
    const values = new Float32Array(stored.length);
    for (let k = 0; k < width; k++)
      for (let i = k; i < values.length; i += width) values[i] = low[k] + step[k] * stored[i];
    return values;
  });
  if (at !== data.length) throw Error('Incomplete reef file');
  return { notes, arrays };
}

const bytes = (a: Numbers) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
