import * as THREE from 'three';
import { collectMaterialTextures } from '../lifecycle.ts';
import { breath, loading, part } from '../load-times.ts';

type Drawn = THREE.Mesh | THREE.Points;
const materials = (o: Drawn) => ([] as THREE.Material[]).concat(o.material);
const called = (o: Drawn) => o.name || o.parent?.name || materials(o)[0].name || o.type;

const defaultCacheKeyFn = THREE.Material.prototype.customProgramCacheKey;
const defaultOnBeforeCompile = THREE.Material.prototype.onBeforeCompile;

function definesKey(defs: Record<string, unknown> | undefined): string {
  if (!defs) return '';
  const keys = Object.keys(defs);
  if (!keys.length) return '';
  keys.sort();
  let out = '';
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    out += (i ? ',' : '') + k + '=' + String(defs[k]);
  }
  return out;
}

function programSignature(o: Drawn, m: THREE.Material, shaderIds: Map<string, number>): string {
  const idOf = (src: string): number => {
    let id = shaderIds.get(src);
    if (id === undefined) {
      id = shaderIds.size;
      shaderIds.set(src, id);
    }
    return id;
  };
  const geo = o.geometry;
  const colorAttr = geo.getAttribute('color');
  const geomFlags =
    (o instanceof THREE.InstancedMesh ? (o.instanceColor ? 'IC' : 'I') : o.type) +
    (o instanceof THREE.SkinnedMesh ? 'S' : '') +
    '|' + (colorAttr ? colorAttr.itemSize : 0) +
    '|' + (geo.getAttribute('uv') ? 1 : 0) +
    (geo.getAttribute('uv1') ? 1 : 0) +
    (geo.getAttribute('normal') ? 1 : 0) +
    (geo.getAttribute('tangent') ? 1 : 0) +
    (geo.morphAttributes && Object.keys(geo.morphAttributes).length ? 1 : 0);

  const customKey = m.customProgramCacheKey !== defaultCacheKeyFn
    ? m.customProgramCacheKey()
    : m.onBeforeCompile !== defaultOnBeforeCompile
      ? 'obc:' + idOf(m.onBeforeCompile.toString())
      : '';
  const defs = definesKey((m as THREE.ShaderMaterial).defines);
  const common =
    m.type + '|' + customKey + '|' + defs + '|' +
    (m.vertexColors ? 1 : 0) + (m.transparent ? 1 : 0) + (m.alphaTest > 0 ? 1 : 0) +
    (m.premultipliedAlpha ? 1 : 0) + (m.toneMapped ? 1 : 0) + (m.dithering ? 1 : 0) +
    '|' + m.side + '|' + m.blending;

  if (m instanceof THREE.ShaderMaterial) {
    return (
      geomFlags + '||' + common + '|' +
      idOf(m.vertexShader) + ':' + idOf(m.fragmentShader) + ':' +
      (m.glslVersion ?? '') + ':' + (m.lights ? 1 : 0) + (m.fog ? 1 : 0) + (m.clipping ? 1 : 0)
    );
  }

  const std = m as THREE.MeshPhysicalMaterial;
  const mapFlags =
    (std.map ? 1 : 0) |
    (std.normalMap ? 2 : 0) |
    (std.roughnessMap ? 4 : 0) |
    (std.metalnessMap ? 8 : 0) |
    (std.aoMap ? 16 : 0) |
    (std.emissiveMap ? 32 : 0) |
    (std.bumpMap ? 64 : 0) |
    (std.alphaMap ? 128 : 0) |
    (std.envMap ? 256 : 0) |
    (std.lightMap ? 512 : 0) |
    (std.displacementMap ? 1024 : 0) |
    (std.flatShading ? 2048 : 0) |
    (std.wireframe ? 4096 : 0) |
    (std.fog ? 8192 : 0) |
    (std.clearcoat > 0 ? 16384 : 0) |
    (std.clearcoatMap ? 32768 : 0) |
    (std.clearcoatRoughnessMap ? 65536 : 0) |
    (std.clearcoatNormalMap ? 131072 : 0) |
    (std.sheen > 0 ? 262144 : 0) |
    (std.transmission > 0 ? 524288 : 0) |
    (std.iridescence > 0 ? 1048576 : 0);
  return geomFlags + '||' + common + '|' + mapFlags;
}

/**
 * Gets the graphics card ready while the page keeps drawing: first the shaders, built in the background, then the
 * meshes and pictures, a few at a time. Otherwise the first picture, and the first use of the sense, ask for all at once.
 */
export async function warmUp(
  renderer: THREE.WebGLRenderer,
  camera: THREE.Camera,
  /** Each world with its name and the target it is drawn to, or one like it. */
  worlds: [string, THREE.Scene, THREE.WebGLRenderTarget][],
  /** The materials of the passes after them, their kind of target, and the material that draws to the screen. */
  passes: THREE.Material[],
  flat: THREE.WebGLRenderTarget,
  screen: THREE.Material,
  /** Told how much of the work is done, from 0 to 1. */
  progress: (share: number) => void,
  /** Stops remaining GPU work if the pipeline is disposed mid-warmup. */
  isCancelled?: () => boolean,
): Promise<void> {
  let rested = performance.now();
  const rest = async () => {
    if (performance.now() - rested < 30) return;
    await breath();
    rested = performance.now();
  };
  const quads = new THREE.Scene(), plane = new THREE.PlaneGeometry(2, 2);
  for (const m of passes) quads.add(new THREE.Mesh(plane, m));

  let far = 0;
  const reach = (share: number) => { if (share > far) progress(far = share); };
  const built: Promise<unknown>[] = [];
  const build = async (o: Drawn, world: THREE.Scene, to: THREE.WebGLRenderTarget | null) => {
    part(called(o));
    renderer.setRenderTarget(to);
    built.push(renderer.compileAsync(o, camera, world));
    renderer.setRenderTarget(null);
    await rest();
  };
  const shaderIds = new Map<string, number>();
  const all: [string, Drawn[], THREE.Scene, THREE.WebGLRenderTarget][] = [];
  const queue: Parameters<typeof build>[] = [];
  for (const [name, world, to] of [...worlds, ['passes', quads, flat] as const]) {
    const drawn: Drawn[] = [];
    world.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Points) drawn.push(o); });
    all.push([name, drawn, world, to]);
    const knownPrograms = new Set<string>();
    for (const o of drawn) {
      let unseen = false;
      for (const m of materials(o)) {
        const sig = programSignature(o, m, shaderIds);
        if (!knownPrograms.has(sig)) {
          knownPrograms.add(sig);
          unseen = true;
        }
      }
      if (!unseen) continue;
      queue.push([o, world, to]);
    }
  }
  queue.push([new THREE.Mesh(plane, screen), quads, null]);
  try {
    let ready = 0;
    for (const next of queue) {
      if (isCancelled?.()) return;
      await build(...next);
      built[built.length - 1].then(() => reach((0.6 * ++ready) / queue.length), () => {});
    }
    if (isCancelled?.()) return;
    await Promise.race([Promise.all(built), new Promise((late) => setTimeout(late, 20_000))]);
    if (isCancelled?.()) return;

    const knownGeos = new Set<THREE.BufferGeometry>();
    const knownTex = new Set<THREE.Texture>();
    const matTex = new Set<THREE.Texture>();
    const objects = all.reduce((sum, [, drawn]) => sum + drawn.length, 0);
    let sent = 0;
    for (const [name, drawn, world, to] of all) {
      if (isCancelled?.()) return;
      loading(name + ' to the card');
      const knownPrograms = new Set<string>();
      // What is out of view or not in use yet comes along. One pixel is enough.
      const before = drawn.map((o) => [o.layers.mask, o.visible, o.frustumCulled] as const);
      for (const o of drawn) o.layers.mask = 0;
      let bytes = 0, fresh = false, group: Drawn[] = [];
      const draw = async () => {
        if (isCancelled?.()) return;
        part(group.map(called).join(', '));
        to.viewport.set(0, 0, 1, 1);
        to.scissor.set(0, 0, 1, 1);
        to.scissorTest = true;
        renderer.setRenderTarget(to);
        renderer.render(world, camera);
        renderer.setRenderTarget(null);
        to.viewport.set(0, 0, to.width, to.height);
        to.scissor.set(0, 0, to.width, to.height);
        to.scissorTest = false;
        for (const o of group) o.layers.mask = 0;
        reach(0.6 + (0.4 * (sent += group.length)) / objects);
        group = [];
        bytes = 0;
        fresh = false;
        await rest();
      };
      try {
        for (const o of drawn) {
          if (isCancelled?.()) return;
          o.layers.mask = 1;
          o.visible = true;
          o.frustumCulled = false;
          group.push(o);
          const geometry: THREE.BufferGeometry = o.geometry;
          if (!knownGeos.has(geometry)) {
            knownGeos.add(geometry);
            for (const a of [geometry.index, ...Object.values(geometry.attributes)]) bytes += a ? 4 * a.count * a.itemSize : 0;
          }
          // Flush on first use of a compiled shader program or an unseen texture; batch materials sharing both.
          for (const m of materials(o)) {
            const sig = programSignature(o, m, shaderIds);
            if (!knownPrograms.has(sig)) {
              knownPrograms.add(sig);
              fresh = true;
            }
            matTex.clear();
            collectMaterialTextures(m, matTex);
            for (const tex of matTex) {
              if (!knownTex.has(tex)) {
                knownTex.add(tex);
                fresh = true;
              }
            }
          }
          if (bytes > 4e6 || fresh || group.length > 20) await draw();
        }
        if (group.length) await draw();
      } finally {
        drawn.forEach((o, i) => { [o.layers.mask, o.visible, o.frustumCulled] = before[i]; });
      }
    }
  } finally {
    plane.dispose();
  }
}
