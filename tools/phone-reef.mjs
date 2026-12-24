// Makes the finished reef a phone gets, in public/phone: planted, lit, lighter and packed, so that the phone
// only unpacks it. Building it there would hold up the page for over a minute.
// Run after a change to the reef, or to tools/phone-pictures.mjs: node --experimental-strip-types tools/phone-reef.mjs
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {constants, zstdCompressSync} from 'node:zlib';
import {MeshoptEncoder} from 'meshoptimizer/encoder';
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {beaconLamps, buildReefBounceScene} from '../src/render/reef-bounce-scene.ts';
import {createOceanUniforms} from '../src/render/ocean-optics.ts';
import {REEF_BOUNCE_UNIFORMS} from '../src/render/reef-bounce.ts';
import {OceanMarineLife} from '../src/world/marine-life.ts';
import {unpack} from '../src/world/unpack.ts';
import {indexTriangles} from '../src/world/reef-collision.ts';
import {patchReef} from '../src/world/reef-visibility.ts';
import {buildOceanReefWorld} from '../src/world/seabed-and-reef.ts';
import {farther, packAttributes, thinMeshes, tidy} from './lighter-meshes.ts';

const root = resolve('public'), out = resolve(root, 'phone/world');
const level = {params: {[constants.ZSTD_c_compressionLevel]: 19}};
await MeshoptEncoder.ready;

// ---- The files of the game, without a browser. A picture only needs to say which file it is.
const pictures = new Map();
const nativeFetch = globalThis.fetch;
globalThis.fetch = (url, ...args) => typeof url === 'string' && url.startsWith('./')
  ? Promise.resolve(new Response(readFileSync(resolve(root, url)))) : nativeFetch(url, ...args);
globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({width: 1, height: 1, close() {}});
THREE.TextureLoader.prototype.loadAsync = async url => {
  const picture = new THREE.Texture();
  pictures.set(picture, url.replace(/^\.\/(.*)\.\w+$/, './phone/$1.ktx2'));
  return picture;
};
const models = [];
const parse = GLTFLoader.prototype.parseAsync;
GLTFLoader.prototype.parseAsync = async function (data, path) {
  const model = await parse.call(this, data, path);
  models.push(model);
  for (const [made, {textures}] of model.parser.associations) if (made.isTexture) {
    const {source, extensions} = model.parser.json.textures[textures];
    pictures.set(made, extensions?.EXT_texture_webp?.source ?? source);
  }
  return model;
};

// ---- The whole reef and its animals, as a computer builds them.
const ocean = createOceanUniforms();
// Everything in the water shares these. What building the reef puts into them, a phone has to find in its files.
const shared = [
  ...Object.entries(ocean).map(([name, u]) => [{ocean: name}, u]),
  ...Object.entries(REEF_BOUNCE_UNIFORMS).map(([name, u]) => [{bounce: name}, u]),
];
const state = () => shared.map(([, {value: v}]) => v?.isTexture ? v.uuid : JSON.stringify(v));
const empty = state();
const reef = await buildOceanReefWorld(ocean, (_, label) => console.log(label), true);
const filled = state(), given = shared.filter((_, i) => filled[i] !== empty[i]);
console.log('Shared by the reef:', given.map(([place]) => Object.values(place)[0]).join(', '));
const {bed, gardens, solid, sand, dive} = reef.parts;
models.length = 0; // That was the reef's own.
for (const [made, source] of pictures) if (typeof source === 'number') pictures.set(made, `./phone/reef_world/${source}.ktx2`);
const life = new OceanMarineLife(ocean, reef.manifest.beacons, reef.weathering, reef.steer);
await life.loadPhotorealCreatures(ocean);
const bounceScene = buildReefBounceScene({...reef.bounceWorld, beacons: beaconLamps(life.beacons)});
sand.uniforms.smallShade.value = null; // The octopus casts it when it is seated.

// ---- Lighter meshes.
const count = o => {
  let triangles = 0;
  const seen = new Set();
  o.traverse(m => {
    if (m.isMesh && !seen.has(m.geometry)) triangles += (m.geometry.index ?? m.geometry.attributes.position).count / 3;
    seen.add(m.geometry);
  });
  return Math.round(triangles / 1000) + 'k triangles';
};
const before = count(reef.group);
await thinMeshes(reef.group);
packAttributes(reef.group);
console.log('Reef', before, 'to', count(reef.group));

// ---- One list of arrays, cut into files of a few megabytes.
const kinds = new Map([
  [Int8Array, 'i8'], [Uint8Array, 'u8'], [Int16Array, 'i16'], [Uint16Array, 'u16'],
  [Int32Array, 'i32'], [Uint32Array, 'u32'], [Float32Array, 'f32'],
]);
const rows = [], blobs = [], sizes = new Map(), kindsOf = new Map();
let subject = '', part = '';
const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
function store(row, blob) {
  sizes.set(subject, (sizes.get(subject) ?? 0) + blob.length);
  const k = `${part} ${row.kind}x${row.width}`; kindsOf.set(k, (kindsOf.get(k) ?? 0) + blob.length);
  blobs.push(blob);
  return rows.push({...row, bytes: blob.length}) - 1;
}
/** Keeps every bit. */
function keep(array, width = 1) {
  const kind = kinds.get(array.constructor), unit = array.BYTES_PER_ELEMENT;
  if (!kind || array.length % width) throw Error('Cannot store this array');
  const size = width * unit, stride = Math.ceil(size / 4) * 4, n = array.length / width;
  let from = bytes(array);
  if (stride !== size) {
    const padded = new Uint8Array(n * stride);
    for (let i = 0; i < n; i++) padded.set(from.subarray(i * size, (i + 1) * size), i * stride);
    from = padded;
  }
  return store({kind, count: n, width}, MeshoptEncoder.encodeVertexBufferLevel(from, n, stride, 3, 1));
}
/** Rounds to steps, or to an 8192nd of the range when that is finer. Whole numbers stay whole. */
function round(array, width, coarsest) {
  const low = Array(width).fill(Infinity), high = Array(width).fill(-Infinity), whole = Array(width).fill(true);
  array.forEach((v, i) => {
    const k = i % width;
    low[k] = Math.min(low[k], v);
    high[k] = Math.max(high[k], v);
    if (!Number.isInteger(v)) whole[k] = false;
  });
  const step = low.map((v, k) => whole[k] ? 1 : Math.min(coarsest, (high[k] - v) / 8192) || 1);
  const steps = Math.max(...low.map((v, k) => Math.round((high[k] - v) / step[k])));
  const stored = new (steps > 65535 ? Uint32Array : Uint16Array)(array.length);
  array.forEach((v, i) => { stored[i] = Math.round((v - low[i % width]) / step[i % width]); });
  const at = keep(stored, width);
  Object.assign(rows[at], {low, step});
  return at;
}
const triangles = index => store({kind: kinds.get(index.constructor), count: index.length, width: 1, triangles: true},
  MeshoptEncoder.encodeIndexBuffer(bytes(index), index.length, index.BYTES_PER_ELEMENT));

// ---- Materials, with the shaders as the game has patched them.
const live = new Map(shared.map(([place, u]) => [u, place]));
const table = () => {
  const list = [], known = new Map();
  return {list, add(item, make) {
    if (!known.has(item)) {
      known.set(item, list.length);
      list.push(null);
      list[known.get(item)] = make(item);
    }
    return known.get(item);
  }};
};
const textures = table(), uniforms = table(), shaders = table(), materials = table(), geometries = table();
const sampling = ['colorSpace', 'wrapS', 'wrapT', 'magFilter', 'minFilter', 'anisotropy', 'channel'];
const plain = new THREE.Texture();
const texture = map => textures.add(map, () => {
  const set = Object.fromEntries(sampling.filter(k => map[k] !== plain[k]).map(k => [k, map[k]]));
  if (map.repeat.x !== 1 || map.repeat.y !== 1 || map.offset.length() || map.rotation) throw Error('Turned picture');
  if (pictures.has(map)) {
    if (!existsSync(resolve(root, pictures.get(map)))) throw Error('Missing ' + pictures.get(map));
    return {picture: pictures.get(map), set};
  }
  if (map.isData3DTexture) return {carbonate: true, set};
  const {data, width, height} = map.image;
  if (!map.isDataTexture || !data) throw Error('Unknown picture');
  subject = 'maps';
  // Heights keep a millimetre or two. The list of holdfasts holds places in itself, so that stays exact.
  const array = map.format === THREE.RedFormat ? round(data, 2, .002) : keep(data, 4);
  return {array, width, height, format: map.format, type: map.type, set: {...set, magFilter: map.magFilter, minFilter: map.minFilter}};
});
const value = v => {
  if (v === null || typeof v !== 'object') return v;
  if (v.isTexture) return {texture: texture(v)};
  if (Array.isArray(v)) return {list: v.map(value)};
  for (const type of ['Vector2', 'Vector3', 'Vector4', 'Color', 'Matrix3', 'Matrix4']) if (v['is' + type]) return {type, values: v.toArray()};
  throw Error('Unknown value ' + v.constructor.name);
};
const uniform = u => uniforms.add(u, () => live.get(u) ?? {value: value(u.value)});
const material = m => materials.add(m, () => {
  const {type} = m, usual = new THREE[type](), set = {}, made = {type, set};
  for (const k of Object.keys(m)) {
    if (/^(uuid|version|uniforms|vertexShader|fragmentShader|onBeforeCompile|customProgramCacheKey|_listeners)$/.test(k)) continue;
    const now = JSON.stringify(m[k]?.isTexture ? 'map' : m[k]);
    if (now === JSON.stringify(usual[k])) continue;
    set[k] = k === 'defines' ? {plain: m[k]} : value(m[k]);
  }
  let shader = m;
  if (type !== 'ShaderMaterial') {
    if (!Object.hasOwn(m, 'onBeforeCompile')) return made;
    const {vertexShader, fragmentShader, uniforms} = THREE.ShaderLib.physical;
    shader = {vertexShader, fragmentShader, uniforms: {...uniforms}};
    m.onBeforeCompile(shader, null);
    for (const [name, u] of Object.entries(uniforms)) if (shader.uniforms[name] === u) delete shader.uniforms[name];
  }
  made.shader = [shader.vertexShader, shader.fragmentShader].map(text => shaders.add(text, () => text));
  made.uniforms = Object.fromEntries(Object.entries(shader.uniforms).map(([name, u]) => [name, uniform(u)]));
  return made;
});

// ---- Meshes. A large one is drawn in patches, so its triangles lie patch by patch.
const patches = new Map(patchReef(reef.group).map(p => [p.mesh.geometry, p]));
const places = a => {
  const flat = new Float32Array(3 * a.count);
  for (let i = 0; i < a.count; i++) flat.set([a.getX(i), a.getY(i), a.getZ(i)], 3 * i);
  return flat;
};
// Beyond so many metres a patch may be off by so much: about a pixel of a phone's picture.
const DISTANT = [{from: 4.5, slack: .006}, {from: 10, slack: .014}];
const distant = new Map(), drawn = [0, 0, 0];
async function order(geo) {
  const patch = patches.get(geo);
  if (patch) geo.setIndex(new THREE.BufferAttribute(patch.source, 1));
  // The weed bends by the number of each corner.
  if (geo.index && !geo.userData.tufts) await tidy(geo, patch ? patch.cells.map(({start, end}) => ({start, count: end - start}))
    : geo.groups.length ? geo.groups : [{start: 0, count: geo.index.count}]);
  if (!patch) return;
  const spans = patch.cells.map(({start, end}) => ({start, count: end - start})), levels = [];
  let last = geo.index.count;
  drawn[0] += last / 3;
  for (const [i, {from, slack}] of DISTANT.entries()) {
    const level = await farther(geo, spans, slack);
    // It has to save enough to be worth its download.
    if (level.index.length < .7 * last) {
      levels.push({from, ...level});
      last = level.index.length;
    }
    drawn[i + 1] += last / 3;
  }
  distant.set(geo, levels);
}
const geometry = geo => geometries.add(geo, () => {
  const attributes = {}, stored = new Map();
  for (const [name, a] of Object.entries(geo.attributes)) {
    part = name;
    if (a.isInstancedBufferAttribute) continue;
    if (!stored.has(a)) {
      let array = a.array;
      if (a.isInterleavedBufferAttribute) {
        array = new a.data.array.constructor(a.count * a.itemSize);
        for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++)
          array[i * a.itemSize + k] = a.data.array[i * a.data.stride + a.offset + k];
      }
      // A tenth of what thinning may move, or an eighth of a pixel on a picture.
      stored.set(a, !(array instanceof Float32Array) ? keep(array, a.itemSize)
        : round(array, a.itemSize, name === 'position' ? .0002 : 1 / 8192));
    }
    attributes[name] = [stored.get(a), a.itemSize, a.normalized];
  }
  geo.computeBoundingSphere(); part = 'index';
  const {center, radius} = geo.boundingSphere, patch = patches.get(geo);
  return {
    attributes, index: geo.index ? triangles(geo.index.array) : null, sphere: [...center.toArray(), radius],
    groups: geo.groups.length ? geo.groups.map(g => [g.start, g.count, g.materialIndex]) : undefined,
    patches: patch && {
      bounds: keep(Float32Array.from(patch.cells.flatMap(c => [...c.bounds.min.toArray(), ...c.bounds.max.toArray()])), 6),
      ends: keep(Uint32Array.from(patch.cells, c => c.end)),
      far: distant.get(geo).map(({from, index, ends}) => {
        part = 'far index';
        return {from, index: triangles(index), ends: keep(ends)};
      }),
    },
  };
});

const nodes = [], numbers = new Map(), ordered = new Set();
async function add(o, parent) {
  if (o.name === 'FanBranchDetail') return;
  o.updateMatrix();
  const node = {name: o.name || undefined, parent};
  if (!o.matrix.equals(new THREE.Matrix4())) node.matrix = o.matrix.toArray();
  if (o.renderOrder || o.castShadow || o.children.some(c => c.isLight)) throw Error('Unexpected setting on ' + o.name);
  if (o.isMesh) {
    subject = o.name || o.parent.name || 'unnamed';
    if (!ordered.has(o.geometry)) await order(o.geometry);
    ordered.add(o.geometry);
    node.geometry = geometry(o.geometry);
    node.material = Array.isArray(o.material) ? o.material.map(material) : material(o.material);
  } else if (!(o.isGroup || o.type === 'Object3D')) throw Error('Unexpected ' + o.type);
  if (o.isInstancedMesh) {
    const garden = o.parent === gardens.group;
    node.room = garden ? o.instanceMatrix.count : o.count;
    if (!garden) {
      subject = 'places';
      node.places = keep(o.instanceMatrix.array.slice(0, 16 * o.count), 16);
      if (o.instanceColor) node.colours = keep(o.instanceColor.array.slice(0, 3 * o.count), 3);
    }
  }
  const at = nodes.push(node) - 1;
  numbers.set(o, at);
  for (const child of o.children) await add(child, at);
}
await add(reef.group, -1);
console.log('Patches close by and at', DISTANT.map(({from}) => from).join(' and '), 'metres:', drawn.map(n => Math.round(n / 1000) + 'k').join(', '), 'triangles');

// ---- What swimming, the animals and the camera ask of the reef.
subject = 'collision';
const layers = solid.map(mesh => mesh.geometry);
// Number the corners in the order of the triangles, so that each entry names its triangle.
const twins = solid.map(mesh => {
  const p = mesh.geometry.attributes.position, idx = mesh.geometry.index.array;
  const corner = {getX: i => p.getX(idx[i]), getY: i => p.getY(idx[i]), getZ: i => p.getZ(idx[i])};
  return Object.assign(new THREE.Mesh(), {
    name: mesh.name, parent: mesh.parent,
    geometry: {index: {array: Uint32Array.from(idx, (_, i) => i)}, getAttribute: () => corner},
  });
});
const {cells, wreck: tops, overhang} = indexTriangles({traverse: visit => twins.forEach(visit)});
const first = [];
layers.reduce((sum, geo) => (first.push(sum), sum + geo.index.count / 3), 0);
const keys = [...cells.keys()].sort((a, b) => a - b), ends = [], found = [];
for (const key of keys) {
  const cell = cells.get(key);
  for (let i = 0; i < cell.length; i += 4) found.push(first[cell[i]] + cell[i + 1] / 3);
  ends.push(found.length);
}
const collision = {
  layers: solid.map(mesh => numbers.get(mesh)), overhang,
  keys: keep(Int32Array.from(keys)), ends: keep(Uint32Array.from(ends)), triangles: keep(Uint32Array.from(found)),
  columns: keep(Int32Array.from(tops.keys())), tops: keep(Float32Array.from(tops.values())),
};
subject = 'heights';
const {upper, cover, levels} = bed.fields;
const spheres = list => keep(Float32Array.from(list.flatMap(({center, radius}) => [...center.toArray(), radius])), 4);
const ground = {
  upper: round(upper, 2, .002), cover: round(cover, 2, .002),
  levels: round(Float32Array.from({length: levels.count}, (_, i) => levels.getY(i)), 1, .0005),
  dive: keep(dive),
};
subject = 'gardens';
const batches = gardens.sites.map((_, i) => gardens.group.children.slice(3 * i, 3 * i + 3).map(m => numbers.get(m)));
const sites = {
  batches, stock: gardens.stock, counts: gardens.sites.map(patch => patch.length),
  sites: keep(Float32Array.from(gardens.sites.flat().flatMap(s =>
    [...s.pose.elements, ...s.hue.toArray(), ...s.center.toArray(), s.size])), 23),
};

// ---- The bodies of the animals that are drawn from code, and the fans close to the lens.
await thinMeshes(life.group);
const shapes = {};
for (const [name, mesh] of [
  ['close fan', reef.group.getObjectByName('FanBranchDetail')],
  ['whale', life.group.getObjectByName('AbyssalBlueWhale')],
  ['sardine', life.group.getObjectByName('Pacific sardines')],
  ['chromis', life.group.getObjectByName('Reef chromis')],
  ['anthias', life.group.getObjectByName('Reef anthias')],
]) {
  subject = name;
  await order(mesh.geometry);
  shapes[name] = geometry(mesh.geometry);
}

subject = 'rest';
const notes = {
  shapes, nodes, geometries: geometries.list, materials: materials.list, shaders: shaders.list,
  uniforms: uniforms.list, shared: given.map(([place, u]) => ({place, value: value(u.value)})),
  textures: textures.list, collision, ground, gardens: sites,
  sand: numbers.get(reef.group.getObjectByName('SeabedTerrain')), weathering: texture(reef.weathering),
  manifest: reef.manifest, obstacles: spheres(reef.obstacles), shelters: spheres(reef.shelters),
  shelterLabels: reef.shelters.map(s => s.label),
  bounceScene: JSON.parse(JSON.stringify(bounceScene, (_, v) => v instanceof Float32Array ? {array: keep(v)} : v)),
};

mkdirSync(out, {recursive: true});
let total = 0;
const files = [];
for (let from = 0; from < rows.length;) {
  let to = from, size = 0;
  while (to < rows.length && (to === from || size + rows[to].bytes < 4e6)) size += rows[to++].bytes;
  files.push([from, to]);
  from = to;
}
files.forEach(([from, to], i) => {
  const head = Buffer.from(JSON.stringify({notes: i ? undefined : {...notes, files: files.length}, rows: rows.slice(from, to)}));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(head.length);
  const packed = zstdCompressSync(Buffer.concat([length, head, ...blobs.slice(from, to)]), level);
  writeFileSync(resolve(out, i + '.bin'), packed);
  total += packed.length;
});
for (const name of readdirSync(out)) if (parseInt(name) >= files.length) console.log('Left over from an earlier reef, delete it:', name);
console.log('Finished reef:', nodes.length, 'objects,', rows.length, 'arrays,', files.length, 'files,', (total / 1e6).toFixed(1), 'MB');
for (const [name, size] of [...sizes].sort((a, b) => b[1] - a[1]).slice(0, 24)) console.log(' ', (size / 1e6).toFixed(2), 'MB', name);

console.log([...kindsOf].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([k, v]) => `${k} ${(v / 1e6).toFixed(2)}`).join(', '));

// ---- The animals that come as models: lighter, with the pictures tools/phone-pictures.mjs made for them.
const open = path => {
  const file = Buffer.from(unpack(readFileSync(path))), end = 20 + file.readUInt32LE(12);
  const json = JSON.parse(file.toString('utf8', 20, end));
  return {json, view: i => file.subarray(end + 8 + (json.bufferViews[i].byteOffset ?? 0)).subarray(0, json.bufferViews[i].byteLength)};
};
const names = readdirSync(resolve(root, 'models')).filter(name => name !== 'reef_world.bin');
for (const file of names) {
  const full = open(resolve(root, 'models', file)), small = open(resolve(root, 'phone/models', file));
  const model = models.find(m => JSON.stringify(m.parser.json.meshes) === JSON.stringify(full.json.meshes));
  if (!model) throw Error('Nobody loads ' + file);
  const fresh = await new GLTFLoader().parseAsync(unpack(readFileSync(resolve(root, 'models', file))), '');
  // The shapes as they are in the file, at the size at which the game shows them.
  const shown = new Map();
  model.scene.traverse(m => m.isMesh && shown.set(JSON.stringify(model.parser.associations.get(m)), m.matrixWorld));
  const scene = new THREE.Group(), parts = new Map();
  fresh.scene.traverse(m => {
    if (!m.isMesh) return;
    const at = fresh.parser.associations.get(m), twin = new THREE.Mesh(m.geometry);
    twin.name = m.name;
    twin.matrixAutoUpdate = false;
    twin.matrix.copy(shown.get(JSON.stringify(at)));
    scene.add(twin);
    parts.set(m.geometry, at);
  });
  const was = count(scene);
  await thinMeshes(scene, file === 'reef_octopus.bin' ? .0006 : .0015);
  const {json} = small, views = [], blocks = [];
  const put = (data, extra = {}) => {
    const pad = Buffer.alloc((4 - data.length % 4) % 4);
    const byteOffset = blocks.reduce((sum, b) => sum + b.length, 0);
    blocks.push(Buffer.from(data), pad);
    return views.push({buffer: 0, byteOffset, byteLength: data.length, ...extra}) - 1;
  };
  const accessors = [];
  const type = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4'};
  const code = new Map([[Int8Array, 5120], [Uint8Array, 5121], [Int16Array, 5122], [Uint16Array, 5123], [Uint32Array, 5125], [Float32Array, 5126]]);
  json.meshes = full.json.meshes;
  for (const [geo, {meshes, primitives = 0}] of parts) {
    await tidy(geo, [{start: 0, count: geo.index.count}]);
    const primitive = json.meshes[meshes].primitives[primitives];
    if (primitive.targets || primitive.extensions) throw Error('Unexpected model');
    const names = {POSITION: 'position', NORMAL: 'normal', TANGENT: 'tangent', TEXCOORD_0: 'uv', TEXCOORD_1: 'uv1', COLOR_0: 'color'};
    for (const name of Object.keys(primitive.attributes)) {
      const a = geo.attributes[names[name] ?? name.toLowerCase()];
      const accessor = {bufferView: put(bytes(a.array)), componentType: code.get(a.array.constructor), count: a.count, type: type[a.itemSize], normalized: a.normalized || undefined};
      if (name === 'POSITION') {
        geo.computeBoundingBox();
        accessor.min = geo.boundingBox.min.toArray();
        accessor.max = geo.boundingBox.max.toArray();
      }
      primitive.attributes[name] = accessors.push(accessor) - 1;
    }
    primitive.indices = accessors.push({bufferView: put(bytes(geo.index.array)), componentType: code.get(geo.index.array.constructor), count: geo.index.count, type: 'SCALAR'}) - 1;
  }
  for (const image of json.images ?? []) image.bufferView = put(small.view(image.bufferView));
  Object.assign(json, {accessors, bufferViews: views});
  json.buffers = [{byteLength: blocks.reduce((sum, b) => sum + b.length, 0)}];
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 32)]);
  const size = 28 + text.length + json.buffers[0].byteLength;
  const head = Buffer.alloc(20), chunk = Buffer.alloc(8);
  head.write('glTF');
  [2, size, text.length].forEach((v, k) => head.writeUInt32LE(v, 4 + 4 * k));
  head.write('JSON', 16);
  chunk.writeUInt32LE(json.buffers[0].byteLength);
  chunk.write('BIN\0', 4);
  // Numbers of the same weight next to each other pack better, so a mesh goes in byte by byte.
  const plan = [28 + text.length], body = [head, text, chunk];
  for (const [i, view] of views.entries()) {
    const a = accessors.find(({bufferView}) => bufferView === i), data = blocks[2 * i], pad = blocks[2 * i + 1];
    if (a) {
      const channels = +Object.keys(type).find(k => type[k] === a.type), unit = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}[a.componentType];
      plan.push([a.count, channels, unit]);
      body.push(planes(data, a.count, channels, unit));
    } else {
      plan.push(data.length);
      body.push(data);
    }
    if (pad.length) plan.push(pad.length), body.push(pad);
  }
  const notes = Buffer.from(JSON.stringify([size, plan])), length = Buffer.alloc(4);
  length.writeUInt32LE(notes.length);
  const packed = zstdCompressSync(Buffer.concat([length, notes, ...body]), level);
  if (!Buffer.from(unpack(packed)).equals(Buffer.concat([head, text, chunk, ...blocks]))) throw Error(file + ' does not unpack to itself');
  writeFileSync(resolve(root, 'phone/models', file), packed);
  console.log(file, was, 'to', count(scene) + ',', Math.round(packed.length / 1000), 'KB');
}

/** The way unpack() reads it: per component, the difference to the one before, lowest byte first. */
function planes(data, count, channels, unit) {
  const from = new (unit === 4 ? Uint32Array : unit === 2 ? Uint16Array : Uint8Array)(Uint8Array.from(data).buffer);
  const to = Buffer.alloc(data.length);
  let at = 0;
  for (let c = 0; c < channels; c++) {
    let last = 0;
    for (let i = 0; i < count; i++) {
      const v = from[i * channels + c], step = v - last;
      last = v;
      for (let b = 0; b < unit; b++) to[at + b * count + i] = (step >> (8 * b)) & 255;
    }
    at += unit * count;
  }
  return to;
}
process.exit(0);
