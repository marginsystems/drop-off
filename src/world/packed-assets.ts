import * as THREE from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import type { Unpacker } from './phone-files.ts';
import { unpack } from './unpack.ts';

export { unpack };

export interface PhoneFiles {
  /** Its pictures stay packed on the graphics card. */
  pictures: Pick<KTX2Loader, 'loadAsync'> & { dispose?: () => void };
  unpacker: Unpacker;
}
let phone: PhoneFiles | undefined;
/** From here on, load the files made for phones. */
export function usePhoneFiles(files: PhoneFiles): void {
  phone = files;
}

/** Drop cached references to phone loader handles and prefetched assets once boot or teardown finishes. */
export function releasePhoneFiles(): void {
  phone = undefined;
  early.clear();
  earlyPictures.clear();
  finished.clear();
}

const earlyPictures = new Map<string, Promise<THREE.Texture>>();
const fetchPicture = async (url: string): Promise<THREE.Texture> => {
  if (!phone) return new THREE.TextureLoader().loadAsync(url);
  const map = await phone.pictures.loadAsync(url.replace(/^\.\/(.*)\.\w+$/, './phone/$1.ktx2'));
  // The caller names the colour space, as it does for a plain picture.
  map.colorSpace = THREE.NoColorSpace;
  return map;
};

/** Starts downloading pictures needed later in boot. */
export function expectPictures(urls: string[]): void {
  for (const url of urls) {
    if (earlyPictures.has(url)) continue;
    const pending = fetchPicture(url);
    pending.catch(() => {});
    earlyPictures.set(url, pending);
  }
}

export async function loadPicture(url: string): Promise<THREE.Texture> {
  const pending = earlyPictures.get(url);
  if (pending) {
    earlyPictures.delete(url);
    return pending;
  }
  return fetchPicture(url);
}

export async function loadBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw Error('Could not load ' + url);
  return new Uint8Array(await res.arrayBuffer());
}

const early = new Map<string, Promise<ArrayBuffer>>();
const model = (name: string) =>
  phone ? loadBytes('./phone/models/' + name + '.bin').then(phone.unpacker.asset)
    : loadBytes('./models/' + name + '.bin').then(unpack);
/** Starts on models that are needed later. */
export function expectModels(names: string[]): void {
  for (const name of names) {
    if (early.has(name)) continue;
    const pending = model(name);
    // Avoid unhandled rejection noise if pagehide terminates the unpacker before loadModel awaits it.
    pending.catch(() => {});
    early.set(name, pending);
  }
}

export async function loadModel(loader: GLTFLoader, name: string) {
  if (phone) loader.setKTX2Loader(phone.pictures as KTX2Loader);
  const data = await (early.get(name) ?? model(name));
  early.delete(name);
  return loader.parseAsync(data, '');
}

// Shapes a phone gets finished, instead of growing them.
const finished = new Map<string, THREE.BufferGeometry>();
export function bringShape(name: string, shape: THREE.BufferGeometry): void {
  finished.set(name, shape);
}
/** Each call gives a shape of its own, with the same numbers behind it. */
export function shape(name: string, grow: () => THREE.BufferGeometry): THREE.BufferGeometry {
  const ready = finished.get(name);
  if (!ready) return grow();
  const own = new THREE.BufferGeometry().setIndex(ready.index);
  for (const [key, a] of Object.entries(ready.attributes)) own.setAttribute(key, a);
  for (const g of ready.groups) own.addGroup(g.start, g.count, g.materialIndex);
  own.boundingSphere = ready.boundingSphere!.clone();
  return own;
}
