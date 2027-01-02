import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  createLifecycleController,
  disposeRenderer,
  disposeSceneResources,
  trackMaterialTextures,
  type LifecycleCanvas,
  type LifecycleDocument,
  type LifecycleWindow,
} from '../src/lifecycle.ts';
import { createOceanUniforms } from '../src/render/ocean-optics.ts';
import { createOceanAAAPost } from '../src/render/aaa-post.ts';
import { waterLight } from '../src/render/water-light.ts';
import { OceanAudio } from '../src/audio/ocean-audio.ts';

class FakeEventBus {
  private readonly listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(event: Event): void {
    const snapshot = [...(this.listeners.get(event.type) ?? [])];
    for (const listener of snapshot) {
      if (typeof listener === 'function') listener(event);
      else listener.handleEvent(event);
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

function createFakeHost(initialHidden = false) {
  const winBus = new FakeEventBus();
  const docBus = new FakeEventBus();
  const canvasBus = new FakeEventBus();

  let nextId = 1;
  const pending = new Map<number, (now: number) => void>();
  let requestCount = 0;
  const cancelledIds: number[] = [];

  const win: LifecycleWindow = {
    addEventListener: (t, l) => winBus.addEventListener(t, l),
    removeEventListener: (t, l) => winBus.removeEventListener(t, l),
    requestAnimationFrame(cb) {
      requestCount++;
      const id = nextId++;
      pending.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      cancelledIds.push(id);
      pending.delete(id);
    },
  };

  let hidden = initialHidden;
  const doc: LifecycleDocument = {
    get hidden() {
      return hidden;
    },
    addEventListener: (t, l) => docBus.addEventListener(t, l),
    removeEventListener: (t, l) => docBus.removeEventListener(t, l),
  };

  const canvas: LifecycleCanvas = {
    addEventListener: (t, l) => canvasBus.addEventListener(t, l),
    removeEventListener: (t, l) => canvasBus.removeEventListener(t, l),
  };

  return {
    win,
    doc,
    canvas,
    winBus,
    docBus,
    canvasBus,
    pending,
    cancelledIds,
    get requestCount() {
      return requestCount;
    },
    setHidden(next: boolean) {
      hidden = next;
      docBus.dispatch(new Event('visibilitychange'));
    },
    runNextFrame(now: number) {
      assert.equal(pending.size, 1, `expected exactly 1 pending RAF, found ${pending.size}`);
      const [[id, cb]] = pending.entries();
      pending.delete(id);
      cb(now);
    },
  };
}

function makePageTransitionEvent(type: 'pagehide' | 'pageshow', persisted: boolean): Event {
  const event = new Event(type);
  Object.defineProperty(event, 'persisted', { value: persisted });
  return event;
}

test('single RAF pauses when hidden, avoids duplicate chains, and resets dt on resume', () => {
  const host = createFakeHost(false);
  const dts: number[] = [];
  let pauses = 0;
  let resumes = 0;

  const ctrl = createLifecycleController({
    win: host.win,
    doc: host.doc,
    canvas: host.canvas,
    onTick: (_now, dt) => dts.push(dt),
    onPause: () => { pauses++; },
    onResume: () => { resumes++; },
    onDispose: () => {},
  });

  assert.equal(host.pending.size, 0);
  ctrl.start();
  assert.equal(host.pending.size, 1);
  assert.equal(ctrl.hasPendingFrame(), true);

  host.runNextFrame(1000);
  host.runNextFrame(1016);
  host.runNextFrame(1032);
  assert.deepEqual(dts, [0.001, 0.016, 0.016]);
  assert.equal(host.pending.size, 1);

  // Redundant visible event while already running must not queue a second RAF or trigger onResume.
  const requestsBefore = host.requestCount;
  host.setHidden(false);
  assert.equal(host.pending.size, 1);
  assert.equal(host.requestCount, requestsBefore);
  assert.equal(resumes, 0);

  // Hiding cancels the single pending RAF handle.
  const [activeId] = host.pending.keys();
  host.setHidden(true);
  assert.equal(host.pending.size, 0);
  assert.equal(ctrl.hasPendingFrame(), false);
  assert.deepEqual(host.cancelledIds, [activeId]);
  assert.equal(pauses, 1);
  assert.equal(resumes, 0);

  // Resuming after 60s schedules a single RAF, fires onResume once, and resets the frame clock (no dt spike).
  host.setHidden(false);
  assert.equal(host.pending.size, 1);
  assert.equal(resumes, 1);
  const requestsOnResume = host.requestCount;
  host.setHidden(false);
  assert.equal(host.pending.size, 1);
  assert.equal(host.requestCount, requestsOnResume);
  assert.equal(resumes, 1);

  host.runNextFrame(61032);
  host.runNextFrame(61048);
  assert.deepEqual(dts, [0.001, 0.016, 0.016, 0.001, 0.016]);

  ctrl.dispose();
});

test('starting while document is hidden defers scheduling until visible', () => {
  const host = createFakeHost(true);
  const ticks: number[] = [];

  const ctrl = createLifecycleController({
    win: host.win,
    doc: host.doc,
    canvas: host.canvas,
    onTick: (now) => ticks.push(now),
    onDispose: () => {},
  });

  ctrl.start();
  assert.equal(host.pending.size, 0);
  assert.equal(ctrl.hasPendingFrame(), false);

  host.setHidden(false);
  assert.equal(host.pending.size, 1);
  host.runNextFrame(500);
  assert.deepEqual(ticks, [500]);

  ctrl.dispose();
});

test('webglcontextlost prevents default, cancels RAF, and webglcontextrestored resumes cleanly', () => {
  const host = createFakeHost(false);
  const dts: number[] = [];
  let lostCount = 0;
  let restoredCount = 0;

  const ctrl = createLifecycleController({
    win: host.win,
    doc: host.doc,
    canvas: host.canvas,
    onTick: (_now, dt) => dts.push(dt),
    onContextLost: () => { lostCount++; },
    onContextRestored: () => { restoredCount++; },
    onDispose: () => {},
  });

  ctrl.start();
  host.runNextFrame(1000);
  host.runNextFrame(1016);
  assert.equal(host.pending.size, 1);

  const lostEvent = new Event('webglcontextlost', { cancelable: true });
  host.canvasBus.dispatch(lostEvent);
  assert.equal(lostEvent.defaultPrevented, true);
  assert.equal(ctrl.isContextLost(), true);
  assert.equal(host.pending.size, 0);
  assert.equal(lostCount, 1);

  // Visibility flip while context is lost must NOT schedule frames.
  host.setHidden(false);
  assert.equal(host.pending.size, 0);

  // Context restore while visible restores and schedules a single RAF with reset dt.
  host.canvasBus.dispatch(new Event('webglcontextrestored'));
  assert.equal(ctrl.isContextLost(), false);
  assert.equal(restoredCount, 1);
  assert.equal(host.pending.size, 1);

  host.runNextFrame(5000);
  assert.deepEqual(dts, [0.001, 0.016, 0.001]);

  // Context restore while hidden defers onContextRestored and RAF until visible again.
  const lostAgain = new Event('webglcontextlost', { cancelable: true });
  host.canvasBus.dispatch(lostAgain);
  assert.equal(lostAgain.defaultPrevented, true);
  host.setHidden(true);
  host.canvasBus.dispatch(new Event('webglcontextrestored'));
  assert.equal(ctrl.isContextLost(), false);
  assert.equal(restoredCount, 1);
  assert.equal(host.pending.size, 0);

  host.setHidden(false);
  assert.equal(restoredCount, 2);
  assert.equal(host.pending.size, 1);

  ctrl.dispose();
});

test('persisted pagehide pauses for BFCache without disposing; non-persisted pagehide and beforeunload dispose once', () => {
  const host = createFakeHost(false);
  let disposeCalls = 0;
  let pauseCalls = 0;
  let resumeCalls = 0;

  const ctrl = createLifecycleController({
    win: host.win,
    doc: host.doc,
    canvas: host.canvas,
    onTick: () => {},
    onPause: () => { pauseCalls++; },
    onResume: () => { resumeCalls++; },
    onDispose: () => { disposeCalls++; },
  });

  ctrl.start();
  assert.equal(host.pending.size, 1);

  // BFCache freeze (persisted: true) must pause without calling onDispose.
  host.winBus.dispatch(makePageTransitionEvent('pagehide', true));
  assert.equal(disposeCalls, 0);
  assert.equal(ctrl.isDisposed(), false);
  assert.equal(host.pending.size, 0);
  assert.equal(pauseCalls, 1);
  assert.equal(resumeCalls, 0);

  // Returning from BFCache resumes single RAF and invokes onResume.
  host.winBus.dispatch(makePageTransitionEvent('pageshow', true));
  assert.equal(host.pending.size, 1);
  assert.equal(resumeCalls, 1);

  // Non-persisted pagehide triggers teardown exactly once, detaches listeners, and cancels RAF.
  host.winBus.dispatch(makePageTransitionEvent('pagehide', false));
  assert.equal(disposeCalls, 1);
  assert.equal(ctrl.isDisposed(), true);
  assert.equal(host.pending.size, 0);
  assert.equal(host.docBus.listenerCount('visibilitychange'), 0);
  assert.equal(host.canvasBus.listenerCount('webglcontextlost'), 0);
  assert.equal(host.canvasBus.listenerCount('webglcontextrestored'), 0);
  assert.equal(host.winBus.listenerCount('pagehide'), 0);
  assert.equal(host.winBus.listenerCount('pageshow'), 0);
  assert.equal(host.winBus.listenerCount('beforeunload'), 0);

  // Subsequent beforeunload, pagehide, dispose(), visibilitychange, or restore remain strict no-ops.
  host.winBus.dispatch(new Event('beforeunload'));
  host.winBus.dispatch(makePageTransitionEvent('pagehide', false));
  ctrl.dispose();
  host.setHidden(false);
  host.canvasBus.dispatch(new Event('webglcontextrestored'));
  assert.equal(disposeCalls, 1);
  assert.equal(host.pending.size, 0);
});

test('beforeunload followed by pagehide still disposes exactly once', () => {
  const host = createFakeHost(false);
  let disposeCalls = 0;

  const ctrl = createLifecycleController({
    win: host.win,
    doc: host.doc,
    canvas: host.canvas,
    onTick: () => {},
    onDispose: () => { disposeCalls++; },
  });

  ctrl.start();
  host.winBus.dispatch(new Event('beforeunload'));
  host.winBus.dispatch(makePageTransitionEvent('pagehide', false));
  ctrl.dispose();
  assert.equal(disposeCalls, 1);
  assert.equal(host.pending.size, 0);
});

test('disposeSceneResources deduplicates shared geometries, materials, textures, InstancedMeshes, and bioScene', () => {
  const disposed = new Map<object, number>();
  const track = <T extends THREE.EventDispatcher<{ dispose: object }>>(obj: T): T => {
    disposed.set(obj, 0);
    obj.addEventListener('dispose', () => {
      disposed.set(obj, (disposed.get(obj) ?? 0) + 1);
    });
    return obj;
  };

  const scene = new THREE.Scene();
  const bioScene = new THREE.Scene();

  const envTex = track(new THREE.Texture());
  scene.environment = envTex;

  const sharedGeo = track(new THREE.BoxGeometry(1, 1, 1));
  const instGeo = track(new THREE.SphereGeometry(0.5, 8, 6));
  const mapTex = track(new THREE.Texture());
  const closureTex = track(new THREE.Texture());
  const uniformTex = track(new THREE.Texture());
  const uniformArrayTex = track(new THREE.Texture());
  const extraTex = track(new THREE.Texture());

  const stdMat = track(new THREE.MeshStandardMaterial({ map: mapTex }));
  trackMaterialTextures(stdMat, [closureTex, mapTex]);

  const shaderMat = track(new THREE.ShaderMaterial({
    uniforms: {
      tMain: { value: uniformTex },
      tList: { value: [uniformArrayTex, mapTex] },
    },
  }));

  const bioMat = track(new THREE.ShaderMaterial({
    uniforms: { tShared: { value: closureTex } },
  }));

  const meshA = new THREE.Mesh(sharedGeo, stdMat);
  const meshB = new THREE.Mesh(sharedGeo, [stdMat, shaderMat]);
  const instMesh = track(new THREE.InstancedMesh(instGeo, stdMat, 4));
  const bioMesh = new THREE.Mesh(sharedGeo, bioMat);

  scene.add(meshA, meshB, instMesh);
  bioScene.add(bioMesh);

  const stats = disposeSceneResources([scene, bioScene], [extraTex, mapTex]);

  assert.equal(scene.environment, null);
  assert.deepEqual(stats, {
    geometries: 2,
    materials: 3,
    textures: 6,
    instancedMeshes: 1,
  });

  for (const [resource, count] of disposed.entries()) {
    assert.equal(count, 1, `expected resource ${(resource as { type?: string }).type ?? 'object'} to be disposed once, got ${count}`);
  }
});

test('disposeRenderer disposes renderer and invokes WEBGL_lose_context safely', () => {
  let rendererDisposed = 0;
  let loseContextCalls = 0;
  disposeRenderer({
    dispose() { rendererDisposed++; },
    getContext() {
      return {
        isContextLost: () => false,
        getExtension(name: string) {
          assert.equal(name, 'WEBGL_lose_context');
          return { loseContext: () => { loseContextCalls++; } };
        },
      };
    },
  });
  assert.equal(rendererDisposed, 1);
  assert.equal(loseContextCalls, 1);

  // Already-lost context skips loseContext cleanly.
  let skippedLose = 0;
  disposeRenderer({
    dispose() {},
    getContext: () => ({
      isContextLost: () => true,
      getExtension: () => ({ loseContext: () => { skippedLose++; } }),
    }),
  });
  assert.equal(skippedLose, 0);

  // Throwing extension or null context never throws out of disposeRenderer.
  assert.doesNotThrow(() => {
    disposeRenderer({
      dispose() {},
      getContext: () => ({
        getExtension() {
          throw new Error('extension unavailable');
        },
      }),
    });
    disposeRenderer({
      dispose() {},
      getContext: () => null,
    });
  });
});

test('createOceanAAAPost.dispose() and waterLight.dispose() release all render targets, depth texture, shaders, and quads idempotently', () => {
  const disposedRTs = new Set<THREE.WebGLRenderTarget>();
  const disposedDepth = new Set<THREE.DepthTexture>();
  const disposedDataTex = new Set<THREE.DataTexture>();
  const disposedShaderMats = new Set<THREE.ShaderMaterial>();
  const disposedBasicMats = new Set<THREE.MeshBasicMaterial>();
  let rtCalls = 0;
  let depthCalls = 0;
  let dataTexCalls = 0;
  let shaderMatCalls = 0;
  let basicMatCalls = 0;
  let geoCalls = 0;

  const origRT = THREE.WebGLRenderTarget.prototype.dispose;
  const origDepth = THREE.DepthTexture.prototype.dispose;
  const origDataTex = THREE.DataTexture.prototype.dispose;
  const origShaderMat = THREE.ShaderMaterial.prototype.dispose;
  const origBasicMat = THREE.MeshBasicMaterial.prototype.dispose;
  const origGeo = THREE.BufferGeometry.prototype.dispose;

  THREE.WebGLRenderTarget.prototype.dispose = function () {
    rtCalls++;
    disposedRTs.add(this);
    return origRT.call(this);
  };
  THREE.DepthTexture.prototype.dispose = function () {
    depthCalls++;
    disposedDepth.add(this);
    return origDepth.call(this);
  };
  THREE.DataTexture.prototype.dispose = function () {
    dataTexCalls++;
    disposedDataTex.add(this);
    return origDataTex.call(this);
  };
  THREE.ShaderMaterial.prototype.dispose = function () {
    shaderMatCalls++;
    disposedShaderMats.add(this);
    return origShaderMat.call(this);
  };
  THREE.MeshBasicMaterial.prototype.dispose = function () {
    basicMatCalls++;
    disposedBasicMats.add(this);
    return origBasicMat.call(this);
  };
  THREE.BufferGeometry.prototype.dispose = function () {
    geoCalls++;
    return origGeo.call(this);
  };

  try {
    const ocean = createOceanUniforms();
    const standaloneLight = waterLight(ocean);
    standaloneLight.dispose();
    standaloneLight.dispose();
    assert.equal(rtCalls, 1);
    assert.equal(shaderMatCalls, 1);
    assert.equal(geoCalls, 1);

    rtCalls = depthCalls = dataTexCalls = shaderMatCalls = basicMatCalls = geoCalls = 0;
    disposedRTs.clear();
    disposedDepth.clear();
    disposedDataTex.clear();
    disposedShaderMats.clear();
    disposedBasicMats.clear();

    const mockRenderer = {
      getPixelRatio: () => 1,
      getSize: (target: THREE.Vector2) => target.set(640, 360),
      setRenderTarget() {},
      clear() {},
      render() {
        throw new Error('render must not execute after post.dispose()');
      },
    } as unknown as THREE.WebGLRenderer;

    const scene = new THREE.Scene();
    const bioScene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.055, 220);

    const post = createOceanAAAPost(mockRenderer, scene, bioScene, camera, ocean);
    post.dispose();

    // 1 waterLight + 5 full-res RTs (sceneRT, bioRT, volRT, histRead, histWrite) + 2 meter RTs + 11 UnrealBloomPass RTs = 19 render targets.
    assert.equal(disposedRTs.size, 19);
    assert.equal(disposedDepth.size, 1);
    assert.equal(disposedDataTex.size, 1);
    // 1 waterLight + 5 post passes + 1 bloom high-pass + 5 bloom blur + 1 composite + 1 blend = 14 ShaderMaterials.
    assert.equal(disposedShaderMats.size, 14);
    assert.equal(disposedBasicMats.size, 1);
    assert.ok(geoCalls >= 1);

    // Calling dispose() a second time is a strict no-op.
    const countsAfterFirst = { rtCalls, depthCalls, dataTexCalls, shaderMatCalls, basicMatCalls, geoCalls };
    post.dispose();
    assert.deepEqual({ rtCalls, depthCalls, dataTexCalls, shaderMatCalls, basicMatCalls, geoCalls }, countsAfterFirst);

    // Post-dispose render/setSize/resetHistory calls are no-ops.
    assert.doesNotThrow(() => {
      post.setSize(800, 600, 1);
      post.resetHistory(camera);
      post.render(1, 0.016, camera, 6, 0, 0, 1.15);
    });
  } finally {
    THREE.WebGLRenderTarget.prototype.dispose = origRT;
    THREE.DepthTexture.prototype.dispose = origDepth;
    THREE.DataTexture.prototype.dispose = origDataTex;
    THREE.ShaderMaterial.prototype.dispose = origShaderMat;
    THREE.MeshBasicMaterial.prototype.dispose = origBasicMat;
    THREE.BufferGeometry.prototype.dispose = origGeo;
  }
});

test('OceanAudio.suspend() and resumeFromPause() pause active audio on hide and only resume when unmuted', () => {
  const audio = new OceanAudio();
  let suspendCalls = 0;
  let resumeCalls = 0;
  const fakeCtx = {
    state: 'running',
    suspend() {
      suspendCalls++;
      fakeCtx.state = 'suspended';
      return Promise.resolve();
    },
    resume() {
      resumeCalls++;
      fakeCtx.state = 'running';
      return Promise.resolve();
    },
    close() {
      fakeCtx.state = 'closed';
      return Promise.resolve();
    },
  };
  (audio as unknown as { ctx: typeof fakeCtx }).ctx = fakeCtx;

  // Unmute first so audio should resume after a lifecycle pause.
  assert.equal(audio.toggleMute(), false);
  audio.suspend();
  assert.equal(suspendCalls, 1);
  assert.equal(fakeCtx.state, 'suspended');

  audio.resumeFromPause();
  assert.equal(resumeCalls, 1);
  assert.equal(fakeCtx.state, 'running');

  // Redundant resumeFromPause without a preceding suspend is a no-op.
  audio.resumeFromPause();
  assert.equal(resumeCalls, 1);

  // If muted before resuming, resumeFromPause keeps AudioContext suspended.
  audio.suspend();
  assert.equal(suspendCalls, 2);
  assert.equal(audio.toggleMute(), true);
  audio.resumeFromPause();
  assert.equal(resumeCalls, 1);
  assert.equal(fakeCtx.state, 'suspended');

  audio.dispose();
});

test('OceanAudio.dispose() is idempotent when uninitialized or closing an active context', () => {
  const audio = new OceanAudio();
  assert.doesNotThrow(() => {
    audio.dispose();
    audio.dispose();
  });

  let closed = 0;
  (audio as unknown as { ctx: { state: string; close: () => Promise<void> } }).ctx = {
    state: 'running',
    close() {
      closed++;
      return Promise.resolve();
    },
  };
  audio.dispose();
  audio.dispose();
  assert.equal(closed, 1);
});
