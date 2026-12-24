import * as THREE from 'three';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

// The reef has over five million triangles, more than a phone has pixels. On a phone the ones too small to
// see are left out once everything is planted and lit, so all of it stays where it is. A swimmer there touches
// the same lighter rocks that are drawn.
// How far a surface may move, in metres, as the simplifier reckons it. A few corners move up to five times as far.
// Thin things and small animals keep more of their shape.
const SLACK = 0.003;
const FINE: Record<string, number> = {
  AcroporaBranches: 0.0015,
  // Close to the lens a fan is drawn as FanBranchDetail.
  GorgonianSeaFans: 0.002,
  FanBranchDetail: 0.0012,
  ReefSeaUrchins: 0.001,
  'Pacific sardines': 0.0015,
  'Reef chromis': 0.002,
  'Reef anthias': 0.002,
  OceanMarineLife: 0.0008,
};
// Repeated corals are modelled a metre wide and planted at about a third of that.
const REPEATED = 0.004;
// Their second and third shape are drawn from a few metres away, where a pixel of a phone covers more.
const PLANTED_AWAY: Record<string, number> = { _1: 0.006, _2: 0.012 };

const UNUSED = 0xffffffff;

type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
type Numbers = Float32Array | Uint8Array | Int8Array | Uint16Array | Int16Array;

function values(a: Attribute): { array: Numbers; stride: number; offset: number } {
  return a instanceof THREE.InterleavedBufferAttribute
    ? { array: a.data.array as Numbers, stride: a.data.stride, offset: a.offset }
    : { array: a.array as Numbers, stride: a.itemSize, offset: 0 };
}

function floats(a: Attribute): Float32Array {
  const out = new Float32Array(3 * a.count);
  for (let i = 0; i < a.count; i++) {
    out[3 * i] = a.getX(i);
    out[3 * i + 1] = a.getY(i);
    out[3 * i + 2] = a.getZ(i);
  }
  return out;
}

interface Shape {
  index: Uint32Array;
  position: Float32Array;
  normal: Float32Array;
  /** How far the surface may move, in the mesh's own units. */
  slack: number;
}

/** Drops the triangles that change nothing beyond the slack. */
async function thin({ index, position, normal, slack }: Shape): Promise<Uint32Array> {
  await MeshoptSimplifier.ready;
  // A turned surface catches other light, so that counts as movement too.
  const turn = (1.5 * slack) / MeshoptSimplifier.getScale(position, 3);
  return MeshoptSimplifier.simplifyWithAttributes(
    index, position, 3, normal, 3, [turn, turn, turn], null, 0, slack, ['ErrorAbsolute'],
  )[0];
}

export async function thinMeshes(root: THREE.Object3D, usual = SLACK): Promise<void> {
  root.updateMatrixWorld(true);
  const slacks = new Map<THREE.BufferGeometry, number>();
  root.traverse((m) => {
    if (!(m instanceof THREE.Mesh)) return;
    const geo: THREE.BufferGeometry = m.geometry;
    if (!geo.index || !geo.getAttribute('normal') || geo.userData.tufts) return;
    const repeated = m instanceof THREE.InstancedMesh;
    const fine = FINE[m.name || m.parent?.name || ''] ?? (repeated ? PLANTED_AWAY[m.name.slice(-2)] : undefined);
    if (geo.index.count < (repeated ? (fine ? 900 : 6000) : 30000)) return;
    slacks.set(geo, (fine ?? (repeated ? REPEATED : usual)) / m.matrixWorld.getMaxScaleOnAxis());
  });
  for (const [geo, slack] of slacks) {
    const all = Uint32Array.from(geo.index!.array);
    const position = floats(geo.getAttribute('position')), normal = floats(geo.getAttribute('normal'));
    // Each material has its own part of the mesh.
    const parts = geo.groups.length ? geo.groups.slice() : [{ start: 0, count: all.length, materialIndex: 0 }];
    const kept: Uint32Array[] = [];
    const grouped = geo.groups.length > 0;
    geo.clearGroups();
    let end = 0;
    for (const { start, count, materialIndex } of parts) {
      const part = await thin({ index: all.slice(start, start + count), position, normal, slack });
      kept.push(part);
      if (grouped) geo.addGroup(end, part.length, materialIndex);
      end += part.length;
    }
    const index = new Uint32Array(end);
    end = 0;
    for (const part of kept) {
      index.set(part, end);
      end += part.length;
    }
    geo.setIndex(new THREE.BufferAttribute(index, 1));
  }
}

/**
 * The same surface seen from a distance, in the same spans and with the same corners. The edge of a span stays as it
 * is, so that it meets its neighbour at any detail.
 */
export async function farther(
  geo: THREE.BufferGeometry, spans: { start: number; count: number }[], slack: number,
): Promise<{ index: Uint32Array; ends: Uint32Array }> {
  await MeshoptSimplifier.ready;
  const all = geo.index!.array, position = floats(geo.getAttribute('position'));
  // The seabed reads its slope from a map instead.
  const normal = geo.hasAttribute('normal') ? floats(geo.getAttribute('normal')) : new Float32Array(position.length);
  const kept: number[] = [], ends = new Uint32Array(spans.length);
  for (const [i, { start, count }] of spans.entries()) {
    const span = Uint32Array.from(all.slice(start, start + count));
    const corners = [...new Set(span)], own = new Map(corners.map((corner, k) => [corner, k]));
    const pick = (from: Float32Array) => Float32Array.from(corners.flatMap((c) => [from[3 * c], from[3 * c + 1], from[3 * c + 2]]));
    const at = pick(position), turn = (1.5 * slack) / MeshoptSimplifier.getScale(at, 3);
    const [part] = MeshoptSimplifier.simplifyWithAttributes(
      span.map((corner) => own.get(corner)!), at, 3, pick(normal), 3, [turn, turn, turn], null, 0, slack,
      ['ErrorAbsolute', 'LockBorder'],
    );
    for (const k of part) kept.push(corners[k]);
    ends[i] = kept.length;
  }
  return { index: Uint32Array.from(kept), ends };
}

/** Orders triangles and corners so that they pack small and draw fast. A triangle stays in its span. */
export async function tidy(geo: THREE.BufferGeometry, spans: { start: number; count: number }[]): Promise<void> {
  await MeshoptEncoder.ready;
  const index = Uint32Array.from(geo.index!.array);
  for (const { start, count } of spans) {
    const corners = [...new Set(index.subarray(start, start + count))];
    const own = new Map(corners.map((corner, i) => [corner, i]));
    const part = index.slice(start, start + count).map((corner) => own.get(corner)!);
    const [numbers] = MeshoptEncoder.reorderMesh(part, true, true);
    const before = new Uint32Array(corners.length);
    corners.forEach((corner, i) => (before[numbers[i]] = corner));
    for (let i = 0; i < count; i++) index[start + i] = before[part[i]];
  }
  // Number the corners still in use from zero, in the order the triangles need them.
  const remap = new Uint32Array(geo.getAttribute('position').count).fill(UNUSED);
  let count = 0;
  for (let i = 0; i < index.length; i++) {
    if (remap[index[i]] === UNUSED) remap[index[i]] = count++;
    index[i] = remap[index[i]];
  }
  const moved = new Map<Attribute, THREE.BufferAttribute>();
  for (const [name, a] of Object.entries(geo.attributes) as [string, Attribute][]) {
    if (!moved.has(a)) {
      const { array, stride, offset } = values(a), n = a.itemSize;
      const kept = new (array.constructor as Float32ArrayConstructor)(count * n);
      for (let i = 0; i < a.count; i++) {
        if (remap[i] !== UNUSED) for (let k = 0; k < n; k++) kept[remap[i] * n + k] = array[i * stride + offset + k];
      }
      moved.set(a, new THREE.BufferAttribute(kept, n, a.normalized));
    }
    geo.setAttribute(name, moved.get(a)!);
  }
  geo.setIndex(new THREE.BufferAttribute(count > 65535 ? index : Uint16Array.from(index), 1));
}

/** A byte is enough for a direction, and two for a place on a picture. */
export function packAttributes(root: THREE.Object3D): void {
  const packed = new Map<Attribute, Attribute>();
  root.traverse((m) => {
    if (!(m instanceof THREE.Mesh)) return;
    const geo: THREE.BufferGeometry = m.geometry;
    for (const name of ['normal', 'uv', 'uv1', 'uv2']) {
      const a = geo.attributes[name] as Attribute | undefined;
      if (!(a instanceof THREE.BufferAttribute) || !(a.array instanceof Float32Array)) continue;
      if (!packed.has(a)) packed.set(a, name === 'normal' ? directions(a.array) : places(a));
      geo.setAttribute(name, packed.get(a)!);
    }
  });
}

function directions(from: Float32Array): THREE.BufferAttribute {
  const to = new Int8Array((from.length / 3) * 4);
  for (let i = 0; i < from.length; i++) to[Math.floor(i / 3) * 4 + (i % 3)] = Math.round(127 * from[i]);
  return new THREE.BufferAttribute(to, 4, true);
}

function places(a: THREE.BufferAttribute): THREE.BufferAttribute {
  if (a.array.some((v) => !(v >= 0 && v <= 1))) return a;
  return new THREE.BufferAttribute(Uint16Array.from(a.array, (v) => Math.round(65535 * v)), a.itemSize, true);
}
