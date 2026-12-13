// Exercise the production decoders without a WebGL context or audio device.
import {readFileSync, existsSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createOceanUniforms} from '../src/render/ocean-optics.ts';
import {buildOceanReefWorld} from '../src/world/seabed-and-reef.ts';
import {OceanMarineLife} from '../src/world/marine-life.ts';
import {unpack} from '../src/world/packed-assets.ts';
const root = resolve('public');


// Multiple materials can share an embedded texture. Check every declared
// image, including aliases, before the mock image loader runs.
for (const name of readdirSync(join(root,'models'))) {
  const bytes = Buffer.from(unpack(readFileSync(join(root,'models',name))));
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  const end = 20 + bytes.readUInt32LE(12);
  const glb = JSON.parse(bytes.toString('utf8',20,end));
  for (const image of glb.images ?? []) {
    const view = glb.bufferViews[image.bufferView];
    const start = end + 8 + (view.byteOffset || 0);
    const data = bytes.subarray(start,start + view.byteLength);
    assert.equal(data.length,view.byteLength);
    const mime = data.toString('ascii',8,12)==='WEBP' ? 'image/webp'
      : data.toString('ascii',1,4)==='PNG' ? 'image/png'
      : data.readUInt16BE()===0xffd8 ? 'image/jpeg' : null;
    assert.equal(mime,image.mimeType,name+' texture '+image.bufferView);
  }
}

const requested = new Set();
const read = path => {
  assert.match(path,/^\.\//);
  const abs = resolve(root, path);
  assert(abs.startsWith(root+'/'));
  requested.add(abs);
  return readFileSync(abs);
};
const nativeFetch = globalThis.fetch;
globalThis.fetch = (url,...args) => typeof url==='string' && url.startsWith('./')
  ? Promise.resolve(new Response(read(url))) : nativeFetch(url,...args);
globalThis.self = globalThis;
globalThis.createImageBitmap = async blob => {
  assert(blob.size>0);
  return {width:1,height:1,close(){}};
};
THREE.TextureLoader.prototype.loadAsync = async url => {
  assert(read(url).length>0);
  return new THREE.Texture();
};
const ocean = createOceanUniforms();
const reef = await buildOceanReefWorld(ocean, (_,label)=>console.log(label));
const life = new OceanMarineLife(ocean,reef.manifest.beacons,reef.weathering,reef.steer);
await life.loadPhotorealCreatures(ocean);
assert.equal(life.beacons.length,5);
let meshes = 0;
const visited = new Set();
for (const root of [reef.group,life.group]) root.traverse(obj=>{
  if (!obj.isMesh || visited.has(obj.geometry)) return;
  visited.add(obj.geometry);
  const geo=obj.geometry, pos=geo.attributes.position;
  assert(pos?.count>0,obj.name);
  if (geo.index) for(const i of geo.index.array) if(i>=pos.count) throw Error('Invalid triangle in '+obj.name);
  for (const v of pos.array) if(!Number.isFinite(v))throw Error('Non-finite vertex in '+obj.name);
  meshes++;
});
for (const name of ['models','textures','reef']) {
  for (const f of readdirSync(join(root,name))) {
    if (!f.endsWith('.txt')) assert(requested.has(join(root,name,f)),'Unused file '+f);
  }
}
const audio = readFileSync('src/audio/ocean-audio.ts','utf8');
assert(audio.includes('private muted = true;'));
assert(audio.includes('this.master.gain.value = this.muted ? 0 :'));
for (const [,path] of audio.matchAll(/fetchBuffer\('(.*?)'\)/g)) assert(existsSync(join(root,path)));
console.log({files:requested.size,meshes,beacons:life.beacons.length});
