// Exercise the production decoders without a WebGL context or audio device.
import {readFileSync, existsSync, readdirSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {createOceanUniforms} from '../src/render/ocean-optics.ts';
import {REEF_BOUNCE_UNIFORMS} from '../src/render/reef-bounce.ts';
import {buildOceanReefWorld, reefTop} from '../src/world/seabed-and-reef.ts';
import {OceanMarineLife} from '../src/world/marine-life.ts';
import {unpack, usePhoneFiles} from '../src/world/packed-assets.ts';
import {unpackArrays} from '../src/world/packed-arrays.ts';
import {readyReef} from '../src/world/ready-reef.ts';
const root = resolve('public');


const open = path => {
  const bytes = Buffer.from(unpack(readFileSync(path)));
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  const end = 20 + bytes.readUInt32LE(12);
  return {bytes, end, glb: JSON.parse(bytes.toString('utf8',20,end))};
};

// Multiple materials can share an embedded texture. Check every declared
// image, including aliases, before the mock image loader runs.
for (const name of readdirSync(join(root,'models'))) {
  const {bytes, end, glb} = open(join(root,'models',name));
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

// The pictures of a phone stay packed. Count what they take on the graphics
// card: at most a byte per pixel, and a third for the mips.
let phoneBytes = 0;
const packed = data => {
  assert.equal(data.toString('latin1',1,7),'KTX 20');
  const [width,height] = [data.readUInt32LE(20),data.readUInt32LE(24)];
  assert(width%4===0 && height%4===0 && Math.max(width,height)<=2048);
  phoneBytes += width*height*4/3;
};
for (const name of readdirSync(join(root,'phone/models'))) {
  const full = open(join(root,'models',name)), small = open(join(root,'phone/models',name));
  const corners = ({glb}) => glb.meshes.flatMap(m=>m.primitives).reduce((sum,p)=>sum+glb.accessors[p.indices].count,0);
  assert.equal(small.glb.meshes.length,full.glb.meshes.length);
  assert(corners(small)<=corners(full),name);
  for (const {bufferView} of small.glb.images ?? []) {
    const {byteOffset=0,byteLength} = small.glb.bufferViews[bufferView];
    packed(small.bytes.subarray(small.end+8+byteOffset,small.end+8+byteOffset+byteLength));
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
const setting = v => [v.format,v.type,v.image.width,v.image.height,v.magFilter,v.minFilter,v.wrapS,v.wrapT,v.colorSpace];
async function dive(folder, build, names) {
  requested.clear();
  const ocean = createOceanUniforms();
  const light = Object.values(REEF_BOUNCE_UNIFORMS), calm = light.map(({value:v})=>v?.isTexture || !v?.clone ? v : v.clone());
  const reef = await build(ocean);
  // What the reef leaves in the values that everything in the water shares. The next dive starts without it.
  const shared = Object.entries({...ocean,...REEF_BOUNCE_UNIFORMS}).map(([name,{value:v}])=>
    ({name, now:v?.isTexture ? setting(v) : JSON.stringify(v), data:v?.isTexture ? v.image.data : null}));
  light.forEach((u,i)=>{ u.value = calm[i]; });
  const life = new OceanMarineLife(ocean,reef.manifest.beacons,reef.weathering,reef.steer);
  await life.loadPhotorealCreatures(ocean);
  assert.equal(life.beacons.length,5);
  let meshes = 0, triangles = 0;
  const buffers = new Set();
  const visited = new Set();
  for (const root of [reef.group,life.group]) root.traverse(obj=>{
    if (!obj.isMesh || visited.has(obj.geometry)) return;
    visited.add(obj.geometry);
    const geo=obj.geometry, pos=geo.attributes.position;
    triangles+=(geo.index ?? pos).count/3;
    for (const a of [geo.index,...Object.values(geo.attributes)]) if (a) buffers.add((a.data ?? a).array);
    assert(pos?.count>0,obj.name);
    if (geo.index) for(const i of geo.index.array) if(i>=pos.count) throw Error('Invalid triangle in '+obj.name);
    for (const v of pos.array) if(!Number.isFinite(v))throw Error('Non-finite vertex in '+obj.name);
    meshes++;
  });
  for (const name of names) {
    for (const f of readdirSync(join(folder,name))) {
      if (!f.endsWith('.txt')) assert(requested.has(join(folder,name,f)),'Unused file '+f);
    }
  }
  const buffersMB=Math.round([...buffers].reduce((sum,a)=>sum+a.byteLength,0)/1e6);
  const downloadMB=Math.round([...requested].reduce((sum,f)=>sum+statSync(f).size,0)/1e6);
  // Fish keep clear of the reef of the last dive, so ask for the heights now.
  const tops=places.map(([x,z])=>reefTop(x,z)), floor=places.map(([x,z])=>reef.getHeight(x,z));
  return {ocean,shared,reef,tops,floor,report:{files:requested.size,downloadMB,meshes,triangles,buffersMB}};
}
const places = Array.from({length:4000},(_,i)=>[((i*7919)%5600)/100-28,((i*104729)%4600)/100-30]);
const full = await dive(root,ocean=>buildOceanReefWorld(ocean,(_,label)=>console.log(label)),['models','textures','reef']);

globalThis.requestAnimationFrame = next => setTimeout(next);
const files = {
  pictures: {loadAsync: async url => { packed(read(url)); return new THREE.CompressedTexture([],4,4); }},
  unpacker: {asset: async data => unpack(data), arrays: unpackArrays, end() {}},
};
usePhoneFiles(files);
GLTFLoader.prototype.setKTX2Loader = function () {
  this.ktx2Loader = {load: (_,done) => done(new THREE.CompressedTexture([],4,4))};
  return this;
};
const phone = await dive(join(root,'phone'),ocean=>readyReef(ocean,files,()=>{}),readdirSync(join(root,'phone')));
assert([...requested].every(f=>f.includes('/phone/') || f.endsWith('carbonate.bin')),'A phone loaded an original');
assert(phone.report.triangles<.6*full.report.triangles && phone.report.buffersMB<100 && phone.report.downloadMB<45,JSON.stringify(phone.report));
assert(phoneBytes<60e6,'The phone pictures take '+phoneBytes/1e6+' MB');

// The finished reef is the one the game would build now. If not, run tools/phone-reef.mjs again.
phone.shared.forEach(({name,now,data},i)=>{
  const wanted = full.shared[i];
  assert.deepEqual(now,wanted.now,name+' is not what the full reef leaves in it');
  assert((wanted.data ?? []).every((v,k)=>Math.abs(v-data[k])<.002),name+' holds something else');
});
const sampling = ['wrapS','wrapT','magFilter','minFilter','anisotropy','channel','colorSpace'];
const outline = ({reef,ocean}) => {
  const common = new Set([...Object.values(ocean),...Object.values(REEF_BOUNCE_UNIFORMS)]);
  const rows = [];
  reef.group.traverse(o => {
    if (o.name==='FanBranchDetail') return;
    const shaders = [o.material ?? []].flat().map(m => {
      const told = uniforms => Object.entries(uniforms).filter(([,u])=>!common.has(u)).map(([name,{value:v}])=>
        name+' '+(v?.isTexture ? sampling.map(k=>v[k]) : JSON.stringify(v))).sort().join();
      if (m.isShaderMaterial) return m.vertexShader+m.fragmentShader+told(m.uniforms);
      const {vertexShader,fragmentShader} = THREE.ShaderLib.physical, shader = {vertexShader,fragmentShader,uniforms:{}};
      m.onBeforeCompile(shader,null);
      return shader.vertexShader+shader.fragmentShader+told(shader.uniforms);
    });
    // The weed of a phone has six sides instead of twelve.
    rows.push([o.name,o.count,...shaders.map(text=>text.replace('gl_VertexID % 49) / 12','gl_VertexID % 25) / 6'))]);
  });
  return rows;
};
const now = outline(full), then = outline(phone);
assert.equal(then.length,now.length);
now.forEach((row,i)=>assert.deepEqual(then[i],row));
assert.deepEqual(phone.reef.manifest,full.reef.manifest);
assert.equal(phone.reef.obstacles.length,full.reef.obstacles.length);
places.forEach((_,i)=>{
  assert(Math.abs(phone.floor[i]-full.floor[i])<.002,'The seabed moved at '+places[i]);
  assert(Math.abs(phone.tops[i]-full.tops[i])<.004,'The reef moved at '+places[i]);
});
// Wherever a swimmer comes to rest, 215 mm from the reef, the lighter reef is as near as the full one: half the
// time within 0.3 mm, nearly always within 6 mm and at worst within 10 mm. The places themselves can differ more:
// between two rocks a millimetre can decide which one pushes first.
const still = new THREE.Vector3();
const gap = (reef,at,most=.3) => {
  let near = 0, far = most;
  while (far-near>.0003) {
    const radius = (near+far)/2, moved = at.clone();
    reef.slide(moved,still,radius);
    if (moved.equals(at)) near = radius; else far = radius;
  }
  return far;
};
const rests = places.map(([x,z],i)=>{
  const start = new THREE.Vector3(x,full.tops[i]+.1,z);
  const [at,other] = [full,phone].map(({reef})=>{ const at=start.clone(); reef.slide(at,still); return at; });
  const touched = !at.equals(start);
  const nearer = touched || !other.equals(start)
    ? [at,other].map(p=>gap(full.reef,p)-gap(phone.reef,p)).sort((a,b)=>Math.abs(b)-Math.abs(a))[0] : 0;
  return {at,touched,apart:at.distanceTo(other),nearer};
});
const touched = rests.filter(r=>r.touched), mm = v => +(1000*v).toFixed(1);
const worst = rests.reduce((a,b)=>Math.abs(b.nearer)>Math.abs(a.nearer)?b:a);
const swimming = {
  touched:touched.length, stopsOver2cmApart:touched.filter(r=>r.apart>.02).length,
  reefNearerByMm:mm(worst.nearer), at:worst.at.toArray().map(v=>+v.toFixed(2)),
};
assert(touched.length>1000 && Math.abs(worst.nearer)<.01,JSON.stringify(swimming));
const audio = readFileSync('src/audio/ocean-audio.ts','utf8');
assert(audio.includes('private muted = true;'));
assert(audio.includes('this.master.gain.value = this.muted ? 0 :'));
for (const [,path] of audio.matchAll(/fetchBuffer\('(.*?)'\)/g)) assert(existsSync(join(root,path)));
console.log({full:full.report,phone:phone.report,phonePicturesMB:Math.round(phoneBytes/1e6),swimming});
