import * as THREE from 'three';

export interface LifecycleWindow {
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  requestAnimationFrame(cb: (now: number) => void): number;
  cancelAnimationFrame(id: number): void;
}

export interface LifecycleDocument {
  readonly hidden: boolean;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface LifecycleCanvas {
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface LifecycleOptions {
  win?: LifecycleWindow;
  doc?: LifecycleDocument;
  canvas: LifecycleCanvas;
  onTick: (now: number, dt: number) => void;
  onPause?: () => void;
  onResume?: () => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  onDispose: () => void;
  minDt?: number;
  maxDt?: number;
}

export interface LifecycleController {
  start(): void;
  dispose(): void;
  isDisposed(): boolean;
  isContextLost(): boolean;
  hasPendingFrame(): boolean;
}

/**
 * Coordinates a single requestAnimationFrame handle with visibility pauses,
 * WebGL context loss/restore, BFCache pagehide/pageshow, and idempotent unload teardown.
 */
export function createLifecycleController(options: LifecycleOptions): LifecycleController {
  const win = options.win ?? window;
  const doc = options.doc ?? document;
  const { canvas } = options;
  const minDt = options.minDt ?? 0.001;
  const maxDt = options.maxDt ?? 0.045;

  let rafId: number | null = null;
  let lastTime: number | null = null;
  let started = false;
  let paused = false;
  let contextLost = false;
  let pendingRestore = false;
  let disposed = false;

  const cancelFrame = (): void => {
    if (rafId !== null) {
      win.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const flushPendingRestore = (): void => {
    if (!pendingRestore || disposed || contextLost || doc.hidden) return;
    pendingRestore = false;
    options.onContextRestored?.();
  };

  const schedule = (): void => {
    if (disposed || contextLost || doc.hidden || !started || rafId !== null) return;
    rafId = win.requestAnimationFrame(onFrame);
  };

  const onFrame = (now: number): void => {
    rafId = null;
    if (disposed || contextLost || doc.hidden || !started) return;
    const dt = lastTime === null
      ? minDt
      : Math.min(maxDt, Math.max(minDt, (now - lastTime) / 1000));
    lastTime = now;
    options.onTick(now, dt);
    schedule();
  };

  const onVisibilityChange = (): void => {
    if (disposed) return;
    if (doc.hidden) {
      cancelFrame();
      lastTime = null;
      paused = true;
      options.onPause?.();
      return;
    }
    flushPendingRestore();
    if (paused) {
      paused = false;
      options.onResume?.();
    }
    if (rafId === null) {
      lastTime = null;
      schedule();
    }
  };

  const onWebglContextLost = (event: Event): void => {
    event.preventDefault();
    if (disposed) return;
    contextLost = true;
    pendingRestore = false;
    cancelFrame();
    lastTime = null;
    options.onContextLost?.();
  };

  const onWebglContextRestored = (): void => {
    if (disposed) return;
    contextLost = false;
    lastTime = null;
    pendingRestore = true;
    if (!doc.hidden) {
      flushPendingRestore();
      schedule();
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    cancelFrame();
    lastTime = null;
    pendingRestore = false;
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    canvas.removeEventListener('webglcontextlost', onWebglContextLost);
    canvas.removeEventListener('webglcontextrestored', onWebglContextRestored);
    win.removeEventListener('pagehide', onPageHide);
    win.removeEventListener('pageshow', onPageShow);
    win.removeEventListener('beforeunload', onBeforeUnload);
    options.onDispose();
  };

  const onPageHide = (event: Event): void => {
    if ((event as PageTransitionEvent).persisted) {
      cancelFrame();
      lastTime = null;
      paused = true;
      options.onPause?.();
      return;
    }
    dispose();
  };

  const onPageShow = (event: Event): void => {
    if (disposed || !(event as PageTransitionEvent).persisted) return;
    if (!doc.hidden) {
      flushPendingRestore();
      if (paused) {
        paused = false;
        options.onResume?.();
      }
      if (rafId === null) {
        lastTime = null;
        schedule();
      }
    }
  };

  const onBeforeUnload = (): void => {
    dispose();
  };

  doc.addEventListener('visibilitychange', onVisibilityChange);
  canvas.addEventListener('webglcontextlost', onWebglContextLost);
  canvas.addEventListener('webglcontextrestored', onWebglContextRestored);
  win.addEventListener('pagehide', onPageHide);
  win.addEventListener('pageshow', onPageShow);
  win.addEventListener('beforeunload', onBeforeUnload);

  return {
    start(): void {
      if (disposed || started) return;
      started = true;
      lastTime = null;
      flushPendingRestore();
      schedule();
    },
    dispose,
    isDisposed: () => disposed,
    isContextLost: () => contextLost,
    hasPendingFrame: () => rafId !== null,
  };
}

const materialExtraTextures = new WeakMap<THREE.Material, Set<THREE.Texture>>();

/** Associate shader-closure textures (such as onBeforeCompile uniforms) with a material for disposal. */
export function trackMaterialTextures(
  material: THREE.Material,
  textures: Iterable<THREE.Texture | null | undefined>,
): void {
  let tracked = materialExtraTextures.get(material);
  for (const tex of textures) {
    if (!tex) continue;
    if (!tracked) {
      tracked = new Set();
      materialExtraTextures.set(material, tracked);
    }
    tracked.add(tex);
  }
}

function isTexture(value: unknown): value is THREE.Texture {
  return value !== null && typeof value === 'object' && (value as { isTexture?: unknown }).isTexture === true;
}

export function collectMaterialTextures(material: THREE.Material, out: Set<THREE.Texture>): void {
  for (const value of Object.values(material as unknown as Record<string, unknown>)) {
    if (isTexture(value)) out.add(value);
  }
  const uniforms = (material as { uniforms?: Record<string, { value?: unknown }> }).uniforms;
  if (uniforms && typeof uniforms === 'object') {
    for (const uniform of Object.values(uniforms)) {
      const value = uniform?.value;
      if (isTexture(value)) {
        out.add(value);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (isTexture(item)) out.add(item);
        }
      }
    }
  }
  const tracked = materialExtraTextures.get(material);
  if (tracked) {
    for (const tex of tracked) out.add(tex);
  }
}

export interface DisposeSceneStats {
  geometries: number;
  materials: number;
  textures: number;
  instancedMeshes: number;
}

/**
 * Deduplicate and dispose geometries, materials, textures, InstancedMeshes,
 * and scene environment/background textures across one or more scenes or groups.
 */
export function disposeSceneResources(
  roots: Iterable<THREE.Object3D | null | undefined>,
  extraTextures?: Iterable<THREE.Texture | null | undefined>,
): DisposeSceneStats {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const instancedMeshes = new Set<THREE.InstancedMesh>();

  for (const root of roots) {
    if (!root) continue;
    if (root instanceof THREE.Scene) {
      if (isTexture(root.environment)) {
        textures.add(root.environment);
        root.environment = null;
      }
      if (isTexture(root.background)) {
        textures.add(root.background);
        root.background = null;
      }
    }
    root.traverse((obj) => {
      const meshLike = obj as THREE.Object3D & {
        geometry?: THREE.BufferGeometry;
        material?: THREE.Material | THREE.Material[];
        isInstancedMesh?: boolean;
      };
      if (meshLike.geometry && typeof meshLike.geometry.dispose === 'function') {
        geometries.add(meshLike.geometry);
      }
      if (meshLike.isInstancedMesh && typeof (obj as THREE.InstancedMesh).dispose === 'function') {
        instancedMeshes.add(obj as THREE.InstancedMesh);
      }
      if (meshLike.material) {
        if (Array.isArray(meshLike.material)) {
          for (const mat of meshLike.material) {
            if (mat) materials.add(mat);
          }
        } else {
          materials.add(meshLike.material);
        }
      }
    });
  }

  for (const material of materials) {
    collectMaterialTextures(material, textures);
  }
  if (extraTextures) {
    for (const tex of extraTextures) {
      if (tex && isTexture(tex)) textures.add(tex);
    }
  }

  for (const mesh of instancedMeshes) mesh.dispose();
  for (const geometry of geometries) geometry.dispose();
  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();

  return {
    geometries: geometries.size,
    materials: materials.size,
    textures: textures.size,
    instancedMeshes: instancedMeshes.size,
  };
}

export interface DisposableRenderer {
  dispose(): void;
  getContext?: () => {
    isContextLost?: () => boolean;
    getExtension?: (name: string) => unknown;
  } | null;
}

/** Dispose a Three.js WebGLRenderer and release its underlying WebGL context if still live. */
export function disposeRenderer(renderer: DisposableRenderer): void {
  try {
    renderer.dispose();
  } catch {
    // Ignore renderer disposal failures during page teardown.
  }
  try {
    const gl = renderer.getContext?.();
    if (gl && !gl.isContextLost?.()) {
      (gl.getExtension?.('WEBGL_lose_context') as { loseContext?: () => void } | null)?.loseContext?.();
    }
  } catch {
    // Ignore context-loss failures if the context was already dropped.
  }
}
