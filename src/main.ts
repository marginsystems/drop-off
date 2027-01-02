import { includeSockets } from './world/beacon-mounts.ts';
import * as THREE from 'three';
import {
  createOceanAtmosphere,
  createOceanBackdropDome,
  createOceanUniforms,
  createSnellsWindowSurface,
} from './render/ocean-optics.ts';
import { createOceanAAAPost, type OceanAAAPost } from './render/aaa-post.ts';
import { createBounceWorker } from './render/bounce-worker.ts';
import { createReefBounceController, type ReefBounceController } from './render/reef-bounce.ts';
import { beaconLamps, buildReefBounceScene } from './render/reef-bounce-scene.ts';
import { buildOceanReefWorld } from './world/seabed-and-reef.ts';
import { OceanMarineLife } from './world/marine-life.ts';
import { beaconPoints, BOARDS } from './sim/dive-score.ts';
import { FishSwimController, startPitch, startPosition } from './sim/fish-controller.ts';
import { OceanAudio } from './audio/ocean-audio.ts';
import { installTouchControls } from './ui/touch-controls.ts';
import { breath, loaded, loading, showTimes, stopLoadTimes } from './load-times.ts';
import { expectModels, expectPictures, releasePhoneFiles, usePhoneFiles, type PhoneFiles } from './world/packed-assets.ts';
import { createLifecycleController, disposeRenderer, disposeSceneResources } from './lifecycle.ts';
import { LOOK, PHONE, lensFor, pixelRatio } from './phone.ts';
import { REMIX } from './remix.config.ts';

function submitScore(value: number, options: { board: string; unit: string; checkpoint?: boolean }): void {
  const arcade = (window as Window & { OWA?: { score?: (value: number, options: object) => void } }).OWA;
  try {
    arcade?.score?.(value, options);
  } catch {
    // A host error must never interrupt the dive.
  }
}

function formatTime(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

/** Generate a tiny procedural sunlit underwater PMREM environment so silver fish & wet shark skin gleam naturally. */
function createUnderwaterEnvMap(renderer: THREE.WebGLRenderer, sunDir: THREE.Vector3): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(20, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { uSunDir: { value: sunDir.clone() } },
    vertexShader:
      `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uSunDir;
      varying vec3 vD;
      void main() {
        vec3 d = normalize(vD);
        vec3 col = mix(vec3(0.02, 0.08, 0.14), vec3(0.18, 0.62, 0.78), smoothstep(-0.3, 0.85, d.y));
        float sun = pow(max(dot(d, uSunDir), 0.0), 16.0);
        col += vec3(0.8, 1.0, 1.0) * sun * 2.8;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(geo, mat));
  const rt = pmrem.fromScene(envScene, 0.04);
  geo.dispose();
  mat.dispose();
  pmrem.dispose();
  return rt;
}

interface PresetCam {
  pos: [number, number, number];
  lookAt: [number, number, number];
  sharkPos?: [number, number, number];
  sharkLookAt?: [number, number, number];
  panSpeed?: number;
}

const PRESETS: PresetCam[] = [
  // 0: Hero sunlit photogrammetry reef shelf, mossy rocks, swaying seagrass, sunken shipwreck hull & anchor chain over the drop-off!
  {
    pos: [-2.6, -5.0, 1.4],
    lookAt: [3.2, -8.6, -10.4],
    sharkPos: [-3.5, -14.0, -23.0],
    sharkLookAt: [5.5, -13.5, -21.0],
  },
  // 1: Looking diagonally UP from the reef ledge into Snell's Window, piercing volumetric god-rays, silver baitball & shipwreck prow!
  {
    pos: [-0.8, -8.2, -4.2],
    lookAt: [3.6, -2.4, -10.2],
    sharkPos: [-4.0, -13.0, -22.0],
    sharkLookAt: [6.0, -12.5, -22.0],
  },
  // 2: THALASSOPHOBIA MONEY SHOT — 5.8m CC0 Great White Shark gliding past the sunken Dutch Galleon out of abyssal god-rays!
  {
    pos: [-2.8, -13.2, -13.0],
    lookAt: [0.6, -13.9, -20.2],
    sharkPos: [0.8, -13.9, -19.8],
    sharkLookAt: [-5.2, -13.5, -14.8],
  },
  // 3: High-speed GoPro fish dart over sunlit reef boulders & shipwreck debris (burst blur)
  {
    pos: [-3.8, -5.6, -1.6],
    lookAt: [4.0, -8.4, -10.6],
    sharkPos: [1.5, -14.8, -22.0],
    sharkLookAt: [-4.0, -14.5, -20.0],
    panSpeed: 1.75,
  },
  // 4: Reference wide view for checking reef layout.
  {
    pos: [-1.85, -5.45, -0.55],
    lookAt: [0.45, -6.75, -3.55],
    sharkPos: [-3.5, -14.0, -23.0],
    sharkLookAt: [5.5, -13.5, -21.0],
  },
  // Dive-level inspection views. These use the same camera and materials as play.
  { pos: [-0.67, -7.25, 2.72], lookAt: [-0.61, -7.65, 2.28] },
  { pos: [-1.12, -7.60, -0.76], lookAt: [-0.94, -8.32, -2.03] },
  { pos: [1.2, -7.1, -9.2], lookAt: [4.0, -11.05, -10.0] },
  { pos: [-4.79, -8.04, 1.88], lookAt: [-5.54, -9.14, 0.81] },
  { pos: [-3.8, -5.9, 2.31], lookAt: [-6.75, -8.9, -5.95] },
  { pos: [-5.49, -8.64, 1.31], lookAt: [-5.41, -9.02, 0.48] },
  { pos: startPosition, lookAt: [startPosition[0], startPosition[1] + Math.tan(startPitch), startPosition[2] - 1] },
];

function freezeStaticTree(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    obj.matrixAutoUpdate = false;
    obj.matrixWorldAutoUpdate = false;
  });
}

let pageDisposed = false;

async function boot(): Promise<void> {
  loading('start');
  const canvas = document.getElementById('viewport') as HTMLCanvasElement;
  const introOverlay = document.getElementById('intro-overlay')!;
  const playBtn = document.getElementById('play-btn') as HTMLButtonElement;
  const loadBar = document.getElementById('load-bar') as HTMLDivElement;
  const hud = document.getElementById('hud')!;
  const depthEl = document.getElementById('depth-readout')!;
  const zoneEl = document.getElementById('zone-readout')!;
  const pearlEl = document.getElementById('pearl-readout')!;
  const timerEl = document.getElementById('timer-readout')!;
  const dangerBar = document.getElementById('danger-bar')!;
  const toastEl = document.getElementById('toast')!;
  const winBanner = document.getElementById('win-banner')!;
  const winTimeEl = document.getElementById('win-time')!;
  const winPointsEl = document.getElementById('win-points')!;
  zoneEl.textContent = REMIX.zones.shelf;

  const params = new URLSearchParams(window.location.search);
  const presetParam = params.get('preset');
  const cleanMode = params.get('clean') === '1';
  if (params.get('times') === '1') showTimes();

  const fill = (pct: number) => { loadBar.style.width = `${Math.min(100, Math.max(5, pct))}%`; };
  // The shaders take a phone the longest, so there the steps before them share the first half of the bar.
  const setProgress = (pct: number, label?: string) => {
    fill(PHONE && pct < 100 ? pct * 0.55 : pct);
    if (label) playBtn.textContent = label;
  };

  // 1. Renderer (WebGL2 linear HDR -> Shutter Motion Blur + Bloom + GoPro Dome-Port Fisheye + AgX!)
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    depth: false,
    stencil: false,
  });
  // Bound full-screen HDR buffer costs on high-density displays.
  const density = () => pixelRatio(LOOK, window.devicePixelRatio || 1, window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(density());
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping; // Handled in DomePortFisheyePass (AgX)

  const scene = new THREE.Scene();
  const oceanUniforms = createOceanUniforms();
  let envTarget: THREE.WebGLRenderTarget | null = createUnderwaterEnvMap(renderer, oceanUniforms.uSunDir.value);
  scene.environment = envTarget.texture;

  // Frame the reef optically. Keep the default lens close to 1:1 in the centre.
  const baseLens = () => lensFor(PHONE, window.innerWidth / window.innerHeight);
  const camera = new THREE.PerspectiveCamera(baseLens(), window.innerWidth / window.innerHeight, 0.055, 220);
  scene.environmentIntensity = 0.63;
  scene.add(camera);

  let phoneFiles: PhoneFiles | undefined;
  let phoneFilesDisposed = false;
  let reefWeathering: THREE.Texture | null = null;
  let marineGroup: THREE.Group | null = null;
  let marineBioScene: THREE.Scene | null = null;
  let bounceRef: ReefBounceController | null = null;
  let postRef: OceanAAAPost | null = null;
  let audioRef: OceanAudio | null = null;
  let fishRef: FishSwimController | null = null;
  let toastTimer: number | null = null;
  let tickHandler: ((now: number, dt: number) => void) | null = null;
  const uiAbort = new AbortController();

  const disposePhoneFiles = () => {
    if (phoneFilesDisposed || !phoneFiles) return;
    phoneFilesDisposed = true;
    phoneFiles.unpacker.end();
    phoneFiles.pictures.dispose?.();
    releasePhoneFiles();
  };

  const disposeAll = () => {
    pageDisposed = true;
    stopLoadTimes();
    uiAbort.abort();
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    disposePhoneFiles();
    bounceRef?.dispose();
    bounceRef = null;
    postRef?.dispose();
    postRef = null;
    audioRef?.dispose();
    audioRef = null;
    if (envTarget) {
      envTarget.dispose();
      envTarget = null;
      scene.environment = null;
    }
    disposeSceneResources(
      [scene, marineGroup, marineBioScene],
      [oceanUniforms.sunDepth.value, reefWeathering],
    );
    oceanUniforms.sunDepth.value = null;
    reefWeathering = null;
    marineGroup = null;
    marineBioScene = null;
    disposeRenderer(renderer);
  };

  const lifecycle = createLifecycleController({
    win: window,
    doc: document,
    canvas: renderer.domElement,
    onTick: (now, dt) => tickHandler?.(now, dt),
    onPause: () => {
      fishRef?.clearInputs();
      audioRef?.suspend();
    },
    onResume: () => {
      audioRef?.resumeFromPause();
    },
    onContextLost: () => fishRef?.clearInputs(),
    onContextRestored: () => {
      // Desktop and phone assets keep CPU-side geometry and texture buffers, so Three.js re-uploads them on render.
      // Regenerate GPU-only PMREM environment and reset temporal/light-field render targets after context restore.
      if (renderer.getContext()?.isContextLost?.()) return;
      const pr = density();
      renderer.setPixelRatio(pr);
      renderer.setSize(window.innerWidth, window.innerHeight);
      try {
        const prevEnv = envTarget;
        envTarget = null;
        scene.environment = null;
        prevEnv?.dispose();
        envTarget = createUnderwaterEnvMap(renderer, oceanUniforms.uSunDir.value);
        scene.environment = envTarget.texture;
      } catch {
        // Keep rendering cleanly even if PMREM regeneration fails on a constrained GPU.
      }
      postRef?.setSize(window.innerWidth, window.innerHeight, pr);
      postRef?.resetHistory(camera);
    },
    onDispose: disposeAll,
  });

  let readyReefFn: typeof import('./world/ready-reef.ts').readyReef | undefined;
  if (PHONE) {
    const [{ KTX2Loader }, { unpackBeside }, { readyReef }] = await Promise.all([
      import('three/examples/jsm/loaders/KTX2Loader.js'),
      import('./world/phone-files.ts'),
      import('./world/ready-reef.ts'),
    ]);
    if (lifecycle.isDisposed()) return;
    readyReefFn = readyReef;
    phoneFiles = { pictures: new KTX2Loader().setWorkerLimit(2).detectSupport(renderer), unpacker: unpackBeside() };
    usePhoneFiles(phoneFiles);
  }

  // Calibrated underwater sun + deep marine ambient bounce
  const sunLight = new THREE.DirectionalLight(new THREE.Color(REMIX.light.sunColor), REMIX.light.sunStrength);
  sunLight.position.copy(oceanUniforms.uSunDir.value).multiplyScalar(45);
  scene.add(sunLight);

  const oceanHemi = new THREE.HemisphereLight(REMIX.light.skyColor, REMIX.light.floorColor, REMIX.light.skyStrength);
  scene.add(oceanHemi);

  // 2. Infinite Beer-Lambert Ocean Backdrop + Physical Snell's Window Surface + God-Rays/Marine Snow
  const backdropDome = createOceanBackdropDome(oceanUniforms);
  const snellsSurface = createSnellsWindowSurface(oceanUniforms);
  scene.add(backdropDome);
  scene.add(snellsSurface);

  // 3. Build Poly Haven Photogrammetry Seabed, Drop-Off Cliffs, Boulders, Shipwreck & Swaying Kelp
  if (!phoneFiles) {
    expectModels(['great_white_shark', 'giant_manta_ray', 'sea_turtle', 'reef_octopus', 'blue_crab', 'seahorse']);
    expectPictures(['./reef/anthias.jpg', './reef/chromis.jpg']);
  }
  let reef: Awaited<ReturnType<typeof buildOceanReefWorld>> | Awaited<ReturnType<typeof import('./world/ready-reef.ts').readyReef>> | null =
    phoneFiles && readyReefFn
      ? await readyReefFn(oceanUniforms, phoneFiles, setProgress)
      : await buildOceanReefWorld(oceanUniforms, (pct, lbl) => setProgress(pct, lbl));
  if (lifecycle.isDisposed()) {
    disposeSceneResources([reef.group], [oceanUniforms.sunDepth.value, reef.weathering]);
    return;
  }
  reefWeathering = reef.weathering;
  scene.add(reef.group);
  if ('bounceScene' in reef) {
    bounceRef = createReefBounceController(reef.bounceScene, { createWorker: createBounceWorker });
  }

  // Marine life and five sonar beacons
  setProgress(88, 'Loading marine life…');
  loading('animals');
  if (PHONE) await breath();
  if (lifecycle.isDisposed()) return;
  const marine = new OceanMarineLife(oceanUniforms, reef.manifest.beacons, reef.weathering, reef.steer);
  marineGroup = marine.group;
  marineBioScene = marine.bioScene;
  pearlEl.textContent = `0 / ${marine.beacons.length} ${REMIX.beacons.counterText}`;
  loading('animal models');
  await marine.loadPhotorealCreatures(oceanUniforms);
  disposePhoneFiles();
  if (lifecycle.isDisposed()) {
    disposeSceneResources([marine.group, marine.bioScene]);
    return;
  }
  loading('water and light');
  if (PHONE) await breath();
  if (lifecycle.isDisposed()) return;
  scene.add(marine.group);
  const atmosphere = createOceanAtmosphere(oceanUniforms, marine.contacts.flow);
  scene.add(atmosphere.group);
  reef.obstacles.push(...marine.contacts.samples);
  const swimContact=includeSockets(reef.slide,marine.beacons);
  const bounce = bounceRef ?? (bounceRef = createReefBounceController(
    'bounceScene' in reef
      ? reef.bounceScene
      : buildReefBounceScene({ ...reef.bounceWorld, beacons: beaconLamps(marine.beacons) }),
    { createWorker: createBounceWorker },
  ));

  // Freeze static scene subtrees after initial world-matrix sync so 60Hz scene traversal skips them.
  scene.updateMatrixWorld(true);
  marine.bioScene.updateMatrixWorld(true);
  freezeStaticTree(reef.group);
  freezeStaticTree(atmosphere.group);
  freezeStaticTree(backdropDome);
  freezeStaticTree(snellsSurface);
  freezeStaticTree(sunLight);
  freezeStaticTree(oceanHemi);
  marine.freezeStatic();

  // Keep only runtime fields needed by tick() so boot-only reef.parts / bounceScene can be GC'd.
  const {
    getHeight: reefGetHeight,
    obstacles: reefObstacles,
    shelters: reefShelters,
    autoDive: reefAutoDive,
    update: reefUpdate,
  } = reef;
  reef = null;

  // 5. Silky Hydrodynamic Fish Controller + AAA Post Pipeline (SSAO + Volumetric God-Rays + Lorenzini Bio-Sense X-Ray + TAA + Dash Blur + Dome-Port Fisheye + AgX!)
  const fish = new FishSwimController();
  fishRef = fish;
  const post = createOceanAAAPost(renderer, scene, marine.bioScene, camera, oceanUniforms);
  postRef = post;
  const audio = new OceanAudio();
  audioRef = audio;
  // Include the scene in the test counters, not just the last screen quad.
  renderer.info.autoReset = false;

  // State
  let playing = false;
  let showcaseMode = false;
  let showcaseTime = 0;
  const showcaseLook = new THREE.Vector3();
  let cameraCut = false;
  let lensFov = baseLens();
  let fisheye = 0;
  let rawCam = cleanMode;
  let diveTime = 0;
  let divePoints = 0;
  let lastFoundAt = 0;
  let won = false;
  let timedRun = presetParam === null;
  let bioToggle = false;
  let bioRightHold = false;
  let bioOverride: number | null = null;
  let bioSmooth = 0;
  let scanRadius = 0;
  let scanActive = false;
  let fixedPreset: number | null = presetParam !== null && !Number.isNaN(Number(presetParam))
    ? Number(presetParam)
    : null;
  let presetElapsed = 0;

  const triggerScanPulse = () => {
    scanRadius = 0.2;
    scanActive = true;
  };

  const showToast = (msg: string, ms = 1900) => {
    if (lifecycle.isDisposed()) return;
    toastEl.textContent = msg;
    toastEl.classList.add('visible');
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove('visible'), ms);
  };

  (window as unknown as Record<string, unknown>).__DROPOFF__ = {
    setPreset: (idx: number | null) => {
      if (idx !== null) timedRun = false;
      fixedPreset = idx;
      presetElapsed = 0;
      if (idx !== null) {
        introOverlay.classList.add('hidden');
        hud.classList.remove('hidden');
        hud.classList.toggle('raw-cam', rawCam);
        const p = PRESETS[idx];
        if (p) {
          camera.position.set(...p.pos);
          camera.lookAt(...p.lookAt);
          if (p.sharkPos && p.sharkLookAt) {
            marine.setSharkShowcasePose(new THREE.Vector3(...p.sharkPos), new THREE.Vector3(...p.sharkLookAt));
          }
          post.resetHistory(camera);
        }
      }
    },
    setBioSense: (val: number | null, pulseRadius?: number) => {
      bioOverride = val;
      if (val !== null) bioSmooth = val;
      if (pulseRadius !== undefined) {
        scanRadius = pulseRadius;
        scanActive = false;
      }
    },
    setRaw: (on: boolean) => {
      rawCam = on;
      hud.classList.toggle('raw-cam', on);
    },
    getStats: () => ({
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      programs: renderer.info.programs?.length ?? 0,
    }),
    getPose: () => ({ at: camera.position.toArray(), looks: camera.getWorldDirection(new THREE.Vector3()).toArray() }),
    getBounceStats: () => bounce.stats(),
    setBounceEnabled: (on: boolean) => bounce.setEnabled(on),
  };

  if (fixedPreset !== null && PRESETS[fixedPreset]) {
    introOverlay.classList.add('hidden');
    hud.classList.remove('hidden');
    hud.classList.toggle('raw-cam', rawCam);
    const p = PRESETS[fixedPreset];
    camera.position.set(...p.pos);
    camera.lookAt(...p.lookAt);
    if (p.sharkPos && p.sharkLookAt) {
      marine.setSharkShowcasePose(new THREE.Vector3(...p.sharkPos), new THREE.Vector3(...p.sharkLookAt));
    }
    post.resetHistory(camera);
  }

  let ready = false;

  // Phones and tablets get thumb controls. A laptop with a touch screen gets them at its first touch.
  let touch = false;
  const useTouch = () => {
    if (touch) return;
    touch = true;
    document.body.classList.add('touch');
    document.getElementById('touch-controls')!.inert = !playing;
  };
  const listenerOpts = { signal: uiAbort.signal };
  if (window.matchMedia('(pointer: coarse)').matches) useTouch();
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') useTouch(); }, {
    capture: true,
    signal: uiAbort.signal,
  });

  const toggleBioSense = () => {
    bioToggle = !bioToggle;
    if (bioToggle) triggerScanPulse();
    audio.playBioSenseToggle(bioToggle);
    senseBtn.setAttribute('aria-pressed', String(bioToggle));
    showToast(bioToggle ? 'LORENZINI BIO-SENSE · X-RAY THERMAL ON' : 'OPTICAL GOPRO FEED', 1500);
  };
  const toggleSound = () => {
    const m = audio.toggleMute();
    // Unpack the hydrophone recordings on first unmute instead of eagerly while muted.
    if (!m) {
      audio.init();
      audio.resume();
    }
    soundBtn.setAttribute('aria-pressed', String(!m));
    showToast(m ? 'HYDROPHONE MUTED' : 'HYDROPHONE ON', 1200);
  };
  const resetDive = () => {
    fish.resetSpawn();
    post.resetHistory(camera);
    marine.resetBeacons();
    diveTime = divePoints = lastFoundAt = 0;
    won = false;
    timedRun = !showcaseMode && fixedPreset === null;
    pearlEl.textContent = `0 / ${marine.beacons.length} ${REMIX.beacons.counterText}`;
    winBanner.classList.add('hidden');
    showToast('DIVE RESET', 1200);
  };

  const senseBtn = document.getElementById('touch-sense')!;
  const soundBtn = document.getElementById('touch-sound')!;
  installTouchControls({
    swim: (strafe, forward) => fish.setStick(strafe, forward),
    // A thumb has less room than a mouse, so each pixel turns the fish further.
    look: (dx, dy) => {
      if (!playing || showcaseMode || fixedPreset !== null) return;
      fish.onMouseMove(dx * 2.4, dy * 2.4, true);
    },
    dash: (held) => (held ? fish.onKeyDown('Space') : fish.onKeyUp('Space')),
    wake: () => audio.resume(),
  }, uiAbort.signal);
  senseBtn.addEventListener('click', toggleBioSense, listenerOpts);
  soundBtn.addEventListener('click', toggleSound, listenerOpts);
  document.getElementById('again-btn')!.addEventListener('click', resetDive, listenerOpts);

  const controlsBtn = document.getElementById('controls-btn')!;
  const controlsGrid = document.getElementById('controls-grid')!;
  const showControls = (open: boolean) => {
    controlsBtn.setAttribute('aria-expanded', String(open));
    controlsGrid.inert = !open;
  };
  controlsBtn.addEventListener('click', () => showControls(controlsGrid.inert), listenerOpts);
  introOverlay.addEventListener('pointerdown', (e) => {
    if (e.target instanceof HTMLElement && !e.target.closest('.controls')) showControls(false);
  }, listenerOpts);

  const enterDive = () => {
    if (!playing && fixedPreset === null && !showcaseMode) fish.takePosition(camera.position);
    audio.resume();
    fixedPreset = null;
    showcaseMode = false;
    playing = true;
    post.resetHistory(camera);
    introOverlay.classList.add('hidden');
    introOverlay.inert = true;
    hud.classList.add('entering');
    window.setTimeout(() => hud.classList.remove('entering'), 1800);
    hud.classList.remove('hidden');
    hud.classList.toggle('raw-cam', rawCam);
    window.setTimeout(() => hud.classList.add('swimming'), 9000);
    document.body.classList.add('diving');
    if (touch) {
      document.getElementById('touch-controls')!.inert = false;
      window.setTimeout(() => showToast('LEFT THUMB SWIMS · RIGHT THUMB LOOKS', 4200), 1500);
    } else {
      canvas.requestPointerLock?.();
    }
  };

  playBtn.addEventListener('click', enterDive, listenerOpts);

  // The arcade's frame blocks new tabs, so its own script (window.OWA) opens the maker's page there.
  const maker = document.querySelector<HTMLAnchorElement>('#maker');
  maker?.addEventListener('click', (e) => {
    const arcade = (window as Window & { OWA?: { open?: (url: string) => void } }).OWA;
    if (typeof arcade?.open !== 'function') return;
    e.preventDefault();
    arcade.open(maker.href);
  }, listenerOpts);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault(), listenerOpts);
  canvas.addEventListener('mousedown', (e) => {
    if (!playing) return;
    audio.resume();
    if (e.button === 2) {
      bioRightHold = true;
      triggerScanPulse();
      audio.playBioSenseToggle(true);
      showToast('LORENZINI BIO-SENSE · 5 nV/cm ELECTRORECEPTION', 1600);
      return;
    }
    fish.setDragging(true);
    if (!touch && document.pointerLockElement !== canvas) {
      canvas.requestPointerLock?.();
    }
  }, listenerOpts);
  window.addEventListener('mouseup', (e) => {
    if (e.button === 2 && bioRightHold) {
      bioRightHold = false;
      if (!bioToggle) audio.playBioSenseToggle(false);
    }
    fish.setDragging(false);
  }, listenerOpts);

  window.addEventListener('mousemove', (e) => {
    if (!playing || showcaseMode || fixedPreset !== null) return;
    fish.onMouseMove(e.movementX, e.movementY, document.pointerLockElement === canvas);
  }, listenerOpts);

  window.addEventListener('keydown', (e) => {
    if (
      !playing &&
      (e.target instanceof HTMLAnchorElement || (e.target instanceof HTMLElement && e.target.closest('.controls')))
    ) return;
    if (!playing && e.code === 'Enter' && !playBtn.disabled) {
      e.preventDefault();
      enterDive();
      return;
    }
    if (e.code === 'KeyV') {
      toggleBioSense();
      return;
    }
    if (e.code === 'KeyH') {
      rawCam = !rawCam;
      hud.classList.toggle('raw-cam', rawCam);
      showToast(rawCam ? 'RAW GOPRO FEED' : 'DIVE HUD ON', 1200);
      return;
    }
    if (e.code === 'KeyF') {
      const k = (fisheye = post.cycleFisheye());
      lensFov = baseLens() + k * 56;
      camera.fov = lensFov;
      camera.updateProjectionMatrix();
      post.resetHistory(camera);
      showToast(`LENS · ${k >= 0.5 ? 'FISHEYE' : k >= 0.14 ? 'WIDE' : 'NATURAL'}`, 1300);
      return;
    }
    if (e.code === 'KeyC' && playing) {
      if (e.repeat) return;
      timedRun = false;
      showcaseMode = !showcaseMode;
      cameraCut = true;
      if (showcaseMode) {
        document.exitPointerLock?.();
        showToast('CINEMATIC AUTO-DIVE (PASSIVE)', 1600);
      } else {
        showToast('MANUAL SWIM', 1200);
      }
      return;
    }
    if (e.code === 'KeyM') {
      toggleSound();
      return;
    }
    if (e.code === 'KeyR' && playing) {
      resetDive();
      return;
    }
    if (playing) hud.classList.remove('entering');
    fish.onKeyDown(e.code);
  }, listenerOpts);

  window.addEventListener('keyup', (e) => fish.onKeyUp(e.code), listenerOpts);

  window.addEventListener('resize', () => {
    if (lifecycle.isDisposed()) return;
    const pr = density();
    if (PHONE) camera.fov = lensFov = baseLens() + fisheye * 56;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    post.setSize(window.innerWidth, window.innerHeight, pr);
  }, listenerOpts);

  if (PHONE) {
    loading('shaders');
    setProgress(94, 'Lighting the reef…');
    await breath();
    if (lifecycle.isDisposed()) return;
    await post.warmUp(camera, (share) => fill(52 + 47 * share));
    if (lifecycle.isDisposed()) return;
    loading('first picture');
  }

  // Main render loop (driven by LifecycleController with single stored RAF handle)
  let elapsed = 0;
  let lastDepthText = '';
  let lastZoneText = REMIX.zones.shelf;
  let lastTimerText = '';
  let lastDangerShadow = '';
  const playerPos = new THREE.Vector3();
  const presetLook = new THREE.Vector3();
  const presetSharkPos = new THREE.Vector3();
  const presetSharkLook = new THREE.Vector3();
  const beaconAxis = new THREE.Vector3();
  const biteUp = new THREE.Vector3(0, 1, 0);
  const lookDir = new THREE.Vector3();
  const tickFrustum = new THREE.Frustum();
  const tickVp = new THREE.Matrix4();

  const tick = (_now: number, dt: number) => {
    elapsed += dt;
    oceanUniforms.uTime.value = elapsed;

    let camDepth = 5.5;
    let dashRush = 0;
    let speed = 1.0;
    let danger = 0;
    let passive = true;

    if (fixedPreset !== null && PRESETS[fixedPreset]) {
      const p = PRESETS[fixedPreset];
      presetElapsed += dt;
      camera.position.set(...p.pos);
      presetLook.set(...p.lookAt);
      if (p.panSpeed) {
        // Intentional dynamic camera sweep to showcase real 180-deg shutter motion blur + edge morphing!
        const sweep = Math.sin(presetElapsed * p.panSpeed);
        camera.position.x += sweep * 1.4;
        camera.position.z -= presetElapsed * 0.85;
        presetLook.x += Math.cos(presetElapsed * p.panSpeed) * 2.4;
        dashRush = 0.65;
      }
      camera.lookAt(presetLook);
      if (p.sharkPos && p.sharkLookAt) {
        marine.setSharkShowcasePose(presetSharkPos.set(...p.sharkPos), presetSharkLook.set(...p.sharkLookAt));
      }
      playerPos.copy(camera.position);
      camDepth = Math.max(0.5, -camera.position.y);
      danger = fixedPreset === 2 ? 0.55 : 0;
    } else if (!playing && !showcaseMode) {
      const t = elapsed * .17;
      camera.position.set(...startPosition);
      camera.position.x += .047 * Math.sin(t);
      camera.position.y += .029 * Math.sin(t * 1.76);
      camera.position.z -= .043 * Math.sin(t * 1.29);
      camera.rotation.set(startPitch, 0, 0, 'YXZ');
      playerPos.copy(camera.position);
      camDepth = -camera.position.y;
    } else if (showcaseMode) {
      showcaseTime += dt;
      reefAutoDive(showcaseTime, camera.position, showcaseLook);
      camera.lookAt(showcaseLook);
      playerPos.copy(camera.position);
      camDepth = -camera.position.y;
      const nextDepth = camDepth.toFixed(1).padStart(4, '0') + ' M';
      if (nextDepth !== lastDepthText) depthEl.textContent = lastDepthText = nextDepth;
      if (lastZoneText !== 'AUTO-DIVE') zoneEl.textContent = lastZoneText = 'AUTO-DIVE';
      speed = 2.6;
    } else {
      passive = false;
      const st = fish.update(dt, true, reefGetHeight, reefObstacles, swimContact);
      camera.position.copy(st.pos);
      camera.quaternion.copy(st.quat);
      playerPos.copy(st.pos);
      camDepth = st.depth;
      dashRush = st.dashRush;
      speed = st.speed;

      // Dynamic underwater GoPro FOV rush on tail-burst dash!
      const targetFov = lensFov + st.dashRush * 7;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-dt * 9));
        camera.updateProjectionMatrix();
      }

      if (st.justDashed) {
        atmosphere.spawnDashBubbles(st.pos, st.forward, 16);
        audio.playTailBurst();
      }

      if (!won) {
        diveTime += dt;
        const nextTimer = formatTime(diveTime);
        if (nextTimer !== lastTimerText) timerEl.textContent = lastTimerText = nextTimer;
      }
    }

    if (cameraCut) {
      post.resetHistory(camera);
      cameraCut = false;
    }
    oceanUniforms.uCamDepth.value = camDepth;

    // Update marine life (skip overriding shark pose during deterministic preset 2!)
    const ml = marine.update(
      elapsed,
      dt,
      playerPos,
      dashRush,
      reefShelters,
      passive || fixedPreset !== null,
    );
    if (fixedPreset !== null && PRESETS[fixedPreset]?.sharkPos && PRESETS[fixedPreset]?.sharkLookAt) {
      const p = PRESETS[fixedPreset];
      marine.setSharkShowcasePose(presetSharkPos.set(...p.sharkPos!), presetSharkLook.set(...p.sharkLookAt!));
    }

    if (!passive) {
      danger = ml.danger;
      const nextDepth = `${camDepth < 10 ? '0' : ''}${camDepth.toFixed(1)} M`;
      if (nextDepth !== lastDepthText) depthEl.textContent = lastDepthText = nextDepth;
      const nextZone = ml.inShelter
        ? `HIDDEN · ${ml.inShelter}`
        : camDepth > REMIX.zones.abyssDepth || playerPos.z < -16
          ? (ml.danger > 0.45 ? REMIX.zones.abyssDanger : REMIX.zones.abyss)
          : camDepth > REMIX.zones.ledgeDepth || playerPos.z < -9
            ? REMIX.zones.ledge
            : REMIX.zones.shelf;
      if (nextZone !== lastZoneText) zoneEl.textContent = lastZoneText = nextZone;

      const nextDangerShadow = `inset 0 0 ${Math.round(80 + danger * 90)}px rgba(175, 18, 28, ${
        (danger * 0.42).toFixed(3)
      })`;
      if (nextDangerShadow !== lastDangerShadow) dangerBar.style.boxShadow = lastDangerShadow = nextDangerShadow;

      if (ml.collectedBeacon) {
        const receiver = ml.collectedBeacon;
        beaconAxis.set(0, 1, 0).applyQuaternion(receiver.group.quaternion);
        atmosphere.spawnDashBubbles(receiver.pos, beaconAxis, 9);
        audio.playPearlCollect(ml.collectedCount);
        pearlEl.textContent = `${ml.collectedCount} / ${ml.totalBeacons} ${REMIX.beacons.counterText}`;
        const allFound = ml.collectedCount >= ml.totalBeacons;
        const gained = timedRun && !won ? beaconPoints(diveTime - lastFoundAt) : 0;
        divePoints += gained;
        lastFoundAt = diveTime;
        if (gained > 0) {
          // Every beacon counts, so a dive that ends early still has a score.
          submitScore(divePoints, { board: BOARDS.points, unit: 'pts', checkpoint: !allFound });
          if (allFound) submitScore(Math.round(diveTime * 1000), { board: BOARDS.time, unit: 'ms' });
        }
        if (allFound && !won) {
          won = true;
          winTimeEl.textContent = formatTime(diveTime);
          winPointsEl.textContent = gained > 0 ? `${divePoints.toLocaleString('en-US')} points. ` : '';
          toastEl.classList.remove('visible');
          winBanner.classList.remove('hidden');
        } else {
          const worth = gained > 0 ? ` · +${gained.toLocaleString('en-US')}` : '';
          showToast(`${REMIX.beacons.foundText} · ${ml.collectedBeacon.label} (${ml.collectedBeacon.depthLabel})${worth}`, 2200);
        }
      }

      if (ml.sharkCaughtPlayer) {
        audio.playSharkHit();
        fish.triggerHitShake();
        atmosphere.spawnDashBubbles(playerPos, biteUp, 34);
        showToast(REMIX.shark.biteText, 2500);
        fish.resetSpawn();
        post.resetHistory(camera);
      }

      audio.update(dt, camDepth, speed, danger, playerPos.z, bioSmooth);
    }

    // Smooth Lorenzini Bio-Spectral / X-Ray Vision interpolation + expanding 3D sonar pulse wave!
    const bioTarget = bioOverride !== null ? bioOverride : bioToggle || bioRightHold ? 1.0 : 0.0;
    bioSmooth += (bioTarget - bioSmooth) * (1 - Math.exp(-dt * 6.5));
    if (scanActive) {
      scanRadius += dt * 24.0;
      if (scanRadius > 40.0) {
        scanActive = false;
        scanRadius = 0;
      }
    }

    camera.updateMatrixWorld();
    tickFrustum.setFromProjectionMatrix(tickVp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

    atmosphere.update(elapsed, dt, camera.position);
    reefUpdate(elapsed, camera, tickFrustum);
    bounce.update(elapsed);

    // Subtle iris auto-exposure: brighter lift deep in the abyss, natural control looking into blazing Snell's window!
    const lookUp = Math.max(0, lookDir.set(0, 0, -1).applyQuaternion(camera.quaternion).y);
    const depthBoost = THREE.MathUtils.clamp((camDepth - 6) / 26, 0, 1) * REMIX.light.deepExposure;
    const targetExp = THREE.MathUtils.lerp(REMIX.light.exposure + depthBoost, 0.88, Math.pow(lookUp, 1.8));

    renderer.info.reset();
    post.render(elapsed, dt, camera, camDepth, dashRush, danger, targetExp, bioSmooth, scanRadius);
    if (!ready) {
      ready = true;
      loaded();
      setProgress(100, 'Start dive');
      playBtn.disabled = false;
      introOverlay.classList.add('ready');
      introOverlay.addEventListener('animationend', () => introOverlay.classList.add('revealed'), { once: true, signal: uiAbort.signal });
      introOverlay.addEventListener('focusin', () => introOverlay.classList.add('revealed'), { once: true, signal: uiAbort.signal });
    }
  };

  tickHandler = tick;
  lifecycle.start();
}

boot().catch((err) => {
  if (pageDisposed) return;
  console.error('Boot error:', err);
  const btn = document.getElementById('play-btn');
  if (btn) btn.textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
});
