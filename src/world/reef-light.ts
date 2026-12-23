import { unpack } from './packed-assets.ts';
import * as THREE from 'three';

// Visibility to the open water around a surface. This is distinct from sun
// visibility and remains valid under caustics and moving animal shadows.
export async function lightSamples(name: string) {
  const response = await fetch('./reef/' + name + '-light.bin');
  if (!response.ok) throw Error('Missing skylight samples for ' + name);
  return unpack(new Uint8Array(await response.arrayBuffer()));
}

export function setAccess(g: THREE.BufferGeometry, data: ArrayBuffer, offset = 0) {
  const channel = new Uint8Array(data, offset);
  if (channel.length !== g.getAttribute('position').count) throw Error('Rebuild reef_light.py for this mesh');
  g.setAttribute('access', new THREE.BufferAttribute(channel, 1, true));
}

// The shell beds and panel coordinates are baked against the full hulls.
async function growthData(name: string) {
  const res = await fetch('./reef/' + name + '.bin');
  if (!res.ok) throw Error('Missing shipwreck data for ' + name);
  return unpack(new Uint8Array(await res.arrayBuffer()));
}

// Coordinates use 1/2048 m units around (0, -12, -12). Expand the
// identical topology of the tufts once, then cull them with the reef.
function timberGarden(data: ArrayBufferLike, offset: number, count: number) {
  const layout: number[] = [];
  for (let j = 0; j < 12; j++) {
    const next = (j + 1) % 12;
    for (let start = 0; start < 36; start += 12) {
      const a = start + j, b = start + next;
      layout.push(a,b,a+12, b,b+12,a+12);
    }
    layout.push(36+j,36+next,48);
  }
  const xyz = new Int16Array(data, offset, 147 * count);
  const position = new Float32Array(xyz.length);
  const index = new Uint32Array(layout.length * count);
  for (let j = 0; j < xyz.length; j++)
    position[j] = xyz[j] / 2048 - (j % 3 === 0 ? 0 : 12);
  for (let i = 0; i < count; i++)
    for (let j = 0; j < layout.length; j++) index[i * layout.length + j] = 49 * i + layout[j];
  const color = new Uint8Array(data, offset + xyz.byteLength, xyz.length);
  const turf = new THREE.BufferGeometry();
  turf.setAttribute('position', new THREE.BufferAttribute(position, 3));
  turf.setAttribute('color', new THREE.BufferAttribute(color, 3, true));
  turf.setIndex(new THREE.BufferAttribute(index, 1));
  turf.computeVertexNormals();
  return turf;
}

// Every other corner of each ring. A phone cannot tell a tuft with six sides from one with twelve.
export function simplerTufts(turf: THREE.BufferGeometry): THREE.BufferGeometry {
  const tufts = turf.getAttribute('position').count / 49;
  const simpler = new THREE.BufferGeometry();
  const corners = [...Array.from({ length: 24 }, (_, k) => 2 * k), 48];
  for (const [name, a] of Object.entries(turf.attributes) as [string, THREE.BufferAttribute][]) {
    const from = a.array, to = new (from.constructor as Float32ArrayConstructor)(75 * tufts);
    for (let i = 0; i < tufts; i++)
      corners.forEach((corner, k) => {
        for (let j = 0; j < 3; j++) to[3 * (25 * i + k) + j] = from[3 * (49 * i + corner) + j];
      });
    simpler.setAttribute(name, new THREE.BufferAttribute(to, 3, a.normalized));
  }
  const index = new Uint32Array(126 * tufts);
  let end = 0;
  for (let i = 0; i < tufts; i++)
    for (let j = 0; j < 6; j++) {
      const next = (j + 1) % 6;
      for (let start = 25 * i; start < 25 * i + 18; start += 6) {
        const a = start + j, b = start + next;
        for (const v of [a, b, a + 6, b, b + 6, a + 6]) index[end++] = v;
      }
      for (const v of [18 + j, 18 + next, 24]) index[end++] = 25 * i + v;
    }
  simpler.setIndex(new THREE.BufferAttribute(index, 1));
  simpler.userData.tufts = true;
  turf.dispose();
  return simpler;
}

export async function loadStaticLight() {
  const hulls = ['hull0', 'hull1'];
  const [growth, timber, ...samples] = await Promise.all([
    growthData('wreck-growth'), growthData('timber'),
    ...[...hulls, ...Array.from({ length: 7 }, (_, k) => 'stone' + k)].map(lightSamples),
  ]);
  const [points, tris, n0, n1] = new Uint32Array(growth, 0, 4);
  const [left, right, shoots] = new Uint32Array(timber, 0, 3);
  const garden = 12 + 8 * (left + right);
  if (left !== n0 || right !== n1 || garden + 441 * shoots !== timber.byteLength)
    throw Error('Rebuild reef_timber.py for these hulls');
  const turf = timberGarden(timber, garden, shoots);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(growth, 16, 3 * points), 3));
  const index = new Uint32Array(growth, 16 + 12 * points, 3 * tris);
  for (let k = 1; k < index.length; k++) index[k] += index[k - 1];
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  const colours = 16 + 12 * (points + tris);
  geo.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(growth, colours, 3 * points), 3, true));
  geo.computeVertexNormals();
  const profile = colours + 3 * points;
  geo.setAttribute('profile', new THREE.BufferAttribute(new Int8Array(growth, profile, 3 * points), 3, true));
  const panel = profile + 3 * points;
  const cover = panel + 2 * (n0 + n1);
  if (cover + n0 + n1 !== growth.byteLength) throw Error('Invalid wreck growth data');
  return (scene: THREE.Object3D) => {
    const rocks = scene.getObjectByName('Reef_Rocks')!;
    rocks.children.forEach((m, i) => setAccess((m as THREE.Mesh).geometry, samples[2 + i]));
    const wreck = scene.getObjectByName('Reef_Wreck')!;
    hulls.forEach((_, i) => {
      const mesh = wreck.children[i] as THREE.Mesh;
      if (!/dutch_ship|pinnace/.test((mesh.material as THREE.Material).name))
        throw Error('Wreck mesh order changed');
      const data = samples[i];
      const [n, f] = new Uint32Array(data, 0, 2);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data, 8, 3 * n), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(data, 8 + 12 * n, 3 * n), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(data, 8 + 24 * n, 2 * n), 2));
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(data, 8 + 32 * n, 3 * f), 1));
      setAccess(geo, data, 8 + 32 * n + 12 * f);
      if (n !== (i ? n1 : n0)) throw Error('Rebuild wreck_growth.py for this hull');
      const piece = new Uint16Array(timber, 12 + (i ? 8 * n0 : 0), 4 * n);
      geo.setAttribute('timberFit', new THREE.BufferAttribute(piece, 4, true));
      const panelUV = new Uint8Array(growth, panel + (i ? 2 * n0 : 0), 2 * n);
      geo.setAttribute('panel', new THREE.BufferAttribute(panelUV, 2, true));
      geo.setAttribute(
        'cover',
        new THREE.BufferAttribute(new Uint8Array(growth, cover + (i ? n0 : 0), n), 1, true),
      );
      mesh.geometry.dispose();
      mesh.geometry = geo;
    });
    return { fouling: geo, turf };
  };
}
