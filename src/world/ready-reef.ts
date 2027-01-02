import * as THREE from 'three';
import type { BounceScene } from '../three-kit/bounce-light/index.ts';
import type { OceanUniforms } from '../render/ocean-optics.ts';
import { REEF_BOUNCE_UNIFORMS } from '../render/reef-bounce.ts';
import { breath, loading } from '../load-times.ts';
import { trackMaterialTextures } from '../lifecycle.ts';
import { diveAlong } from '../sim/auto-dive.ts';
import { carbonateMap } from './carbonate.ts';
import type { Numbers } from './packed-arrays.ts';
import { bringShape, expectModels, expectPictures, loadBytes, type PhoneFiles } from './packed-assets.ts';
import { collide } from './reef-collision.ts';
import { floorHeight, fromAbove } from './reef-contact.ts';
import { visibleDetails } from './reef-detail.ts';
import { drawGardens } from './reef-gardens.ts';
import { behindSeabed, drawPatches, type Patches } from './reef-visibility.ts';
import { baseHeight, restOn, type OceanReefWorld, type ReefManifest } from './seabed-and-reef.ts';

// The reef as tools/phone-reef.mjs saved it. An entry that is a number points into a list, mostly into the arrays.
type Value =
  | number | string | boolean | null
  | { texture: number }
  | { list: Value[] }
  | { plain: Record<string, unknown> }
  | { type: 'Vector2' | 'Vector3' | 'Vector4' | 'Color' | 'Matrix3' | 'Matrix4'; values: number[] };
type Shared = { ocean: keyof OceanUniforms } | { bounce: keyof typeof REEF_BOUNCE_UNIFORMS };
type Uniform = Shared | { value: Value };
interface SavedGeometry {
  attributes: Record<string, [array: number, size: number, normalized: boolean]>;
  index: number | null;
  sphere: [number, number, number, number];
  groups?: [number, number, number][];
  patches?: { bounds: number; ends: number; far: { from: number; index: number; ends: number }[] };
}
interface Notes {
  files: number;
  nodes: {
    name?: string;
    parent: number;
    matrix?: number[];
    geometry?: number;
    material?: number | number[];
    room?: number;
    places?: number;
    colours?: number;
  }[];
  geometries: SavedGeometry[];
  materials: {
    type: 'ShaderMaterial' | 'MeshStandardMaterial';
    set: Record<string, Value>;
    shader?: [number, number];
    uniforms?: Record<string, number>;
  }[];
  shaders: string[];
  uniforms: Uniform[];
  /** What building the reef leaves for everything in the water, such as the map of the sun's shadows. */
  shared: { place: Shared; value: Value }[];
  textures: {
    picture?: string;
    carbonate?: boolean;
    array?: number;
    width?: number;
    height?: number;
    format?: THREE.PixelFormat;
    type?: THREE.TextureDataType;
    set: Partial<THREE.Texture>;
  }[];
  shapes: Record<string, number>;
  collision: {
    layers: number[]; overhang: boolean[]; keys: number; ends: number; triangles: number; columns: number; tops: number;
  };
  ground: { upper: number; cover: number; levels: number; dive: number };
  gardens: { batches: number[][]; stock: number; counts: number[]; sites: number };
  sand: number;
  weathering: number;
  manifest: ReefManifest;
  obstacles: number;
  shelters: number;
  shelterLabels: string[];
  bounceScene: object;
}

export type ReadyReef = Omit<OceanReefWorld, 'bounceWorld' | 'parts'> & { bounceScene: BounceScene };

/** The same world as buildOceanReefWorld(), already built. Building it takes a phone over a minute. */
export async function readyReef(
  ocean: OceanUniforms,
  { pictures, unpacker }: PhoneFiles,
  onProgress: (pct: number, label: string) => void,
): Promise<ReadyReef> {
  loading('download');
  onProgress(8, 'Loading the reef…');
  const open = async (i: number) => unpacker.arrays(await loadBytes(`./phone/world/${i}.bin`));
  const firstPromise = open(0);
  const carbonatePromise = loadBytes('./reef/carbonate.bin').then((bytes) => unpacker.asset(bytes));
  carbonatePromise.catch(() => {});
  expectModels(['great_white_shark', 'giant_manta_ray', 'sea_turtle', 'reef_octopus', 'blue_crab', 'seahorse']);
  expectPictures(['./reef/anthias.jpg', './reef/chromis.jpg']);
  const first = await firstPromise;
  const saved = first.notes as Notes;
  const files = Array.from({ length: saved.files }, (_, i) => (i ? open(i) : Promise.resolve(first)));
  const loose = saved.textures.map(async ({ picture, carbonate, array, width, height, format, type, set }) => {
    const map = picture ? await pictures.loadAsync(picture)
      : carbonate ? carbonateMap(new Uint8Array(await carbonatePromise))
      : new THREE.DataTexture();
    if (picture) map.colorSpace = THREE.NoColorSpace;
    if (array !== undefined) Object.assign(map, { format, type, image: { data: null, width, height } });
    return Object.assign(map, set);
  });
  let come = 0;
  const all = [...files, ...loose];
  for (const one of all) one.then(() => onProgress(8 + (62 * ++come) / all.length, 'Loading the reef…'), () => {});
  const arrays = (await Promise.all(files)).flatMap((file) => file.arrays);
  const textures = await Promise.all(loose);
  const floats = (at: number) => arrays[at] as Float32Array;

  loading('materials');
  saved.textures.forEach(({ array }, i) => {
    if (array === undefined) return;
    (textures[i] as THREE.DataTexture).image.data = arrays[array];
    textures[i].needsUpdate = true;
  });
  const value = (v: Value): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if ('texture' in v) return textures[v.texture];
    if ('list' in v) return v.list.map(value);
    if ('plain' in v) return v.plain;
    return new THREE[v.type]().fromArray(v.values);
  };
  const live = (at: Shared): THREE.IUniform => ('ocean' in at ? ocean[at.ocean] : REEF_BOUNCE_UNIFORMS[at.bounce]);
  for (const { place, value: v } of saved.shared) live(place).value = value(v);
  const uniforms = saved.uniforms.map((u): THREE.IUniform => ('value' in u ? { value: value(u.value) } : live(u)));
  const materials = saved.materials.map(({ type, set, shader, uniforms: names }) => {
    const material = new THREE[type]();
    for (const [name, v] of Object.entries(set)) Object.assign(material, { [name]: value(v) });
    if (!shader || !names) return material;
    const [vertexShader, fragmentShader] = shader.map((at) => saved.shaders[at]);
    const own = Object.fromEntries(Object.entries(names).map(([name, at]) => [name, uniforms[at]]));
    if (material instanceof THREE.ShaderMaterial) Object.assign(material, { vertexShader, fragmentShader, uniforms: own });
    else {
      const ownTextures: THREE.Texture[] = [];
      for (const at of Object.values(names)) {
        if (!('value' in saved.uniforms[at])) continue;
        const val = uniforms[at]?.value;
        if (val instanceof THREE.Texture) ownTextures.push(val);
        else if (Array.isArray(val)) {
          for (const item of val) {
            if (item instanceof THREE.Texture) ownTextures.push(item);
          }
        }
      }
      trackMaterialTextures(material, ownTextures);
      material.onBeforeCompile = (program) => {
        Object.assign(program.uniforms, own);
        Object.assign(program, { vertexShader, fragmentShader });
      };
      material.customProgramCacheKey = () => 'ready ' + shader;
    }
    return material;
  });
  await breath();

  loading('meshes');
  onProgress(72, 'Placing the reef…');
  const geometries = saved.geometries.map(({ attributes, index, sphere, groups }) => {
    const geometry = new THREE.BufferGeometry();
    const known = new Map<number, THREE.BufferAttribute>();
    for (const [name, [at, size, normalized]] of Object.entries(attributes)) {
      if (!known.has(at)) known.set(at, new THREE.BufferAttribute(arrays[at], size, normalized));
      geometry.setAttribute(name, known.get(at)!);
    }
    if (index !== null) geometry.setIndex(new THREE.BufferAttribute(arrays[index], 1));
    for (const [start, count, material] of groups ?? []) geometry.addGroup(start, count, material);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(sphere), sphere[3]);
    return geometry;
  });
  for (const [name, at] of Object.entries(saved.shapes)) bringShape(name, geometries[at]);
  const objects: THREE.Object3D[] = [];
  for (const { name, parent, matrix, geometry, material, room, places, colours } of saved.nodes) {
    let object: THREE.Object3D;
    if (geometry === undefined) object = new THREE.Group();
    else {
      const cover = Array.isArray(material) ? material.map((at) => materials[at]) : materials[material!];
      if (room === undefined) object = new THREE.Mesh(geometries[geometry], cover);
      else {
        const many = new THREE.InstancedMesh(geometries[geometry], cover, places === undefined ? room : 0);
        if (places === undefined) many.count = 0;
        else {
          many.instanceMatrix = new THREE.InstancedBufferAttribute(floats(places), 16);
          many.count = room;
        }
        if (colours !== undefined) many.instanceColor = new THREE.InstancedBufferAttribute(floats(colours), 3);
        object = many;
      }
    }
    if (name) object.name = name;
    if (matrix) new THREE.Matrix4().fromArray(matrix).decompose(object.position, object.quaternion, object.scale);
    objects[parent]?.add(object);
    objects.push(object);
  }
  const group = objects[0] as THREE.Group;
  group.updateMatrixWorld(true);
  await breath();

  loading('patches');
  const { ground, collision, gardens } = saved;
  const hidden = behindSeabed(floats(ground.cover));
  const patches: Patches[] = [];
  for (const [i, { patches: saving }] of saved.geometries.entries()) {
    if (!saving) continue;
    const mesh = objects[saved.nodes.findIndex((node) => node.geometry === i)] as THREE.Mesh;
    const bounds = floats(saving.bounds), ends = arrays[saving.ends];
    patches.push({
      mesh,
      source: mesh.geometry.index!.array.slice() as Patches['source'],
      far: saving.far.map(({ from, index, ends: last }) => ({ from, source: arrays[index] as Uint32Array, ends: arrays[last] })),
      cells: Array.from(ends, (end, k) => {
        const box = new THREE.Box3(
          new THREE.Vector3().fromArray(bounds, 6 * k),
          new THREE.Vector3().fromArray(bounds, 6 * k + 3),
        );
        return { bounds: box, sphere: box.getBoundingSphere(new THREE.Sphere()), visible: false, start: k ? ends[k - 1] : 0, end };
      }),
    });
  }
  const drawStatic = drawPatches(patches, hidden);
  await breath();

  loading('gardens');
  // Its sites are drawn by drawGardens(), not as details.
  const beds = objects[saved.nodes[gardens.batches[0][0]].parent];
  group.remove(beds);
  const drawDetails = visibleDetails(group, { hidden });
  group.add(beds);
  const batches = gardens.batches.map((levels) => levels.map((at) => {
    const mesh = objects[at] as THREE.InstancedMesh;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, new THREE.Color());
    mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    return mesh;
  }));
  const numbers = floats(gardens.sites);
  let at = 0;
  const sites = gardens.counts.map((count) => Array.from({ length: count }, () => {
    const site = {
      pose: new THREE.Matrix4().fromArray(numbers, at),
      hue: new THREE.Color().fromArray(numbers, at + 16),
      center: new THREE.Vector3().fromArray(numbers, at + 19),
      size: numbers[at + 22],
    };
    at += 23;
    return site;
  }));
  const drawBeds = drawGardens(batches, sites, gardens.stock, hidden);
  await breath();

  loading('collision');
  const levels = floats(ground.levels);
  const height = floorHeight((k) => levels[k], baseHeight);
  restOn({ height, stoneTop: fromAbove(floats(ground.upper)) }, (objects[saved.sand] as THREE.Mesh).material as THREE.ShaderMaterial);
  // Drawing changes the index of a mesh in patches, so take the one it came with.
  const whole = new Map(patches.map(({ mesh, source }) => [mesh.geometry, source]));
  const solid = collision.layers.map((i) => (objects[i] as THREE.Mesh).geometry);
  const { slide, steer } = collide(touching(collision, solid, solid.map((shape) => whole.get(shape) ?? shape.index!.array), arrays));
  const spheres = (from: Float32Array) => Array.from({ length: from.length / 4 }, (_, i) => (
    { center: new THREE.Vector3().fromArray(from, 4 * i), radius: from[4 * i + 3] }));
  const reefFrustum = new THREE.Frustum(), reefVp = new THREE.Matrix4();
  return {
    group,
    manifest: saved.manifest,
    obstacles: spheres(floats(saved.obstacles)),
    shelters: spheres(floats(saved.shelters)).map((zone, i) => ({ ...zone, label: saved.shelterLabels[i] })),
    weathering: textures[saved.weathering],
    slide,
    steer,
    autoDive: diveAlong(floats(ground.dive)),
    getHeight: height,
    bounceScene: JSON.parse(JSON.stringify(saved.bounceScene), (_, v) => (typeof v?.array === 'number' ? arrays[v.array] : v)),
    update(_time, camera, sharedFrustum) {
      let frustum = sharedFrustum;
      if (!frustum) {
        camera.updateMatrixWorld(true);
        reefFrustum.setFromProjectionMatrix(reefVp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        frustum = reefFrustum;
      }
      drawDetails(camera, frustum);
      drawStatic(camera, frustum);
      drawBeds(camera, frustum);
    },
  };
}

/** Looks up the triangles in a cell. The lists the computer keeps for this would fill a phone's memory. */
function touching(
  saved: Notes['collision'],
  solid: THREE.BufferGeometry[],
  corners: ArrayLike<number>[],
  arrays: Numbers[],
) {
  const first = corners.map(() => 0);
  for (let i = 1; i < first.length; i++) first[i] = first[i - 1] + corners[i - 1].length / 3;
  const ends = arrays[saved.ends], triangles = arrays[saved.triangles];
  const cells = new Map(Array.from(arrays[saved.keys], (key, i) => [key, i]));
  const near = new Map<number, Uint32Array>();
  return {
    cells: {
      has: (id: number) => cells.has(id),
      get(id: number) {
        const at = cells.get(id);
        if (at === undefined) return undefined;
        let list = near.get(id);
        if (list) return list;
        const start = at ? ends[at - 1] : 0;
        list = new Uint32Array(4 * (ends[at] - start));
        for (let i = start, k = 0, layer = 0; i < ends[at]; i++, k += 4) {
          while (triangles[i] >= (first[layer + 1] ?? Infinity)) layer++;
          const corner = 3 * (triangles[i] - first[layer]);
          list[k] = layer;
          for (let j = 0; j < 3; j++) list[k + 1 + j] = corners[layer][corner + j];
        }
        if (near.size > 4000) near.clear();
        near.set(id, list);
        return list;
      },
    },
    vertices: solid.map((shape) => shape.getAttribute('position')),
    overhang: saved.overhang,
    wreck: new Map(Array.from(arrays[saved.columns], (column, i) => [column, arrays[saved.tops][i]])),
    crests: new Map<number, number>(),
  };
}
