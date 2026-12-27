import * as THREE from 'three';
import { breath, loading, part } from '../load-times.ts';

type Drawn = THREE.Mesh | THREE.Points;
const materials = (o: Drawn) => ([] as THREE.Material[]).concat(o.material);
const called = (o: Drawn) => o.name || o.parent?.name || materials(o)[0].name || o.type;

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
  const all: [string, Drawn[], THREE.Scene, THREE.WebGLRenderTarget][] = [];
  const queue: Parameters<typeof build>[] = [];
  for (const [name, world, to] of [...worlds, ['passes', quads, flat] as const]) {
    const drawn: Drawn[] = [];
    world.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Points) drawn.push(o); });
    all.push([name, drawn, world, to]);
    const known = new Set<THREE.Material>();
    for (const o of drawn) {
      if (materials(o).every((m) => known.has(m))) continue;
      for (const m of materials(o)) known.add(m);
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

    const known = new Set<object>(), objects = all.reduce((sum, [, drawn]) => sum + drawn.length, 0);
    let sent = 0;
    for (const [name, drawn, world, to] of all) {
      if (isCancelled?.()) return;
      loading(name + ' to the card');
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
          if (!known.has(geometry)) {
            for (const a of [geometry.index, ...Object.values(geometry.attributes)]) bytes += a ? 4 * a.count * a.itemSize : 0;
          }
          // The first use of a material is slow too.
          if (materials(o).some((m) => !known.has(m))) fresh = true;
          for (const seen of [geometry, ...materials(o)]) known.add(seen);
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
