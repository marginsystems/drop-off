import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { bakeBounceLight, sampleBounceVolume } from '../src/three-kit/bounce-light/index.ts';
import {
  buildReefBounceScene,
  REEF_BOUNCE_SCENE,
  underwaterBounceTint,
  type ReefBounceSceneInput,
} from '../src/render/reef-bounce-scene.ts';
import { createReefBounceController, REEF_BOUNCE_UNIFORMS } from '../src/render/reef-bounce.ts';
import { createOceanUniforms, patchUnderwaterMaterial } from '../src/render/ocean-optics.ts';

function createSyntheticReefInput(): ReefBounceSceneInput {
  const getHeight = (x: number, z: number): number => {
    if (z < -14) return -32.0;
    if (z < -10) return -8.0 - ((-10 - z) / 4) * 24.0;
    return -7.5 + Math.sin(x * 0.2) * 0.2;
  };
  const getStoneTop = (x: number, z: number): number => {
    if (x > 2.0 && x < 7.0 && z > -2.0 && z < 4.0) return -3.8;
    return -100;
  };
  const getProximity = (x: number, z: number): number =>
    x > 1.0 && x < 8.0 && z > -3.0 && z < 5.0 ? 0.7 : 0.05;
  const getSunVisibility = (x: number, z: number): number =>
    x >= -10 && x <= 10 && z >= -8 && z <= 8 ? 0.92 : 0.05;

  const deckGeo = new THREE.PlaneGeometry(4, 4, 2, 2);
  deckGeo.rotateX(-Math.PI / 2);
  deckGeo.translate(-6, -9.0, -7);

  return {
    getHeight,
    getStoneTop,
    getProximity,
    getSunVisibility,
    hullMeshes: [{ geometry: deckGeo, matrixWorld: new THREE.Matrix4() }],
    beacons: [
      { id: 'b1', position: [-6.0, -7.0, 2.0], axis: [0, 1, 0] },
      { id: 'b4', position: [12.0, -31.5, -24.0], axis: [0, 1, 0] },
    ],
  };
}

test('underwaterBounceTint attenuates red faster than green and blue with depth', () => {
  const shallow = underwaterBounceTint(5.0, [1, 1, 1]);
  const deep = underwaterBounceTint(20.0, [1, 1, 1]);
  assert.ok(shallow[0] > deep[0] && shallow[1] > deep[1] && shallow[2] > deep[2]);
  assert.ok(deep[2] > deep[1] && deep[1] > deep[0]);
});

test('reef bounce volume illuminates shallow undersides, lights deep beacons, and keeps distant abyss dark', () => {
  const scene = buildReefBounceScene(createSyntheticReefInput());
  assert.ok(scene.lights.length > 0);
  assert.ok(scene.blockers.length > 0);
  assert.ok(scene.settings?.ground !== undefined);

  const volume = bakeBounceLight(scene);
  assert.ok(volume.stats.pageCount > 0);
  assert.ok(volume.stats.textureBytes <= REEF_BOUNCE_SCENE.maxMemoryBytes);

  // Downward-facing belly 2 m above sunlit shallow carbonate sand receives strong turquoise-aqua uplight.
  const bellyOverSand = sampleBounceVolume(volume, -1.0, -5.5, 1.0, 0, -1, 0);
  assert.ok(bellyOverSand.diffuse[1] > 0.08, `expected aqua green bounce over sand, got ${bellyOverSand.diffuse}`);
  assert.ok(bellyOverSand.diffuse[2] > 0.08, `expected aqua blue bounce over sand, got ${bellyOverSand.diffuse}`);
  assert.ok(bellyOverSand.direction[1] < -0.2, `expected downward bounce direction toward sand, got ${bellyOverSand.direction}`);

  // Deep beacon casts warm red-dominant spill nearby.
  const nearDeepBeacon = sampleBounceVolume(volume, 12.0, -30.5, -23.0, 0, 1, 0);
  assert.ok(nearDeepBeacon.irradiance[0] > nearDeepBeacon.irradiance[1] * 2.0, `expected warm red spill near b4, got ${nearDeepBeacon.irradiance}`);
  assert.ok(nearDeepBeacon.irradiance[0] > 0.25, `expected readable beacon irradiance, got ${nearDeepBeacon.irradiance}`);

  // Beacon mounted on an elevated limestone ridge illuminates the ridge crest around it.
  const ridgeScene = buildReefBounceScene({
    getHeight: () => -12.0,
    getStoneTop: (x, z) => (Math.hypot(x + 5.8, z + 5.6) < 4.5 ? -8.5 : -100),
    getProximity: () => 0.5,
    getSunVisibility: () => 0.0,
    hullMeshes: [],
    beacons: [{ id: 'b1-ridge', position: [-5.8, -8.1, -5.6], axis: [0, 1, 0] }],
  });
  const ridgeVolume = bakeBounceLight(ridgeScene);
  const ridgeRock = sampleBounceVolume(ridgeVolume, -4.6, -8.25, -5.6, 0, 1, 0);
  assert.ok(
    ridgeRock.irradiance[0] > 0.45 && ridgeRock.irradiance[0] > ridgeRock.irradiance[2] * 2.5,
    `expected warm red spill on rock ridge around elevated beacon, got ${ridgeRock.irradiance}`,
  );

  // Distant open abyss far from sunlit shelf and beacons stays dark.
  const distantAbyss = sampleBounceVolume(volume, -24.0, -30.0, -32.0, 0, -1, 0);
  assert.ok(
    distantAbyss.irradiance[0] < 0.005 && distantAbyss.irradiance[1] < 0.005 && distantAbyss.irradiance[2] < 0.005,
    `expected dark distant abyss, got ${distantAbyss.irradiance}`,
  );
});

test('solid reef wall blocker prevents light bleed across the barrier', () => {
  const scene = buildReefBounceScene({
    getHeight: () => -12.0,
    getStoneTop: (x, z) => (x >= -1.0 && x <= 1.0 && z >= -8.0 && z <= 8.0 ? -5.0 : -100),
    getProximity: () => 0.1,
    getSunVisibility: () => 0.0,
    hullMeshes: [],
    beacons: [{ id: 'b-test', position: [-3.0, -11.0, 0.0], axis: [1, 0.2, 0] }],
  });

  const volume = bakeBounceLight(scene);
  const litSide = sampleBounceVolume(volume, -2.2, -10.8, 0.0, -1, 0, 0);
  const blockedSide = sampleBounceVolume(volume, 2.5, -10.8, 0.0, -1, 0, 0);
  assert.ok(litSide.irradiance[0] > 0.3, `expected lit side irradiance > 0.3, got ${litSide.irradiance}`);
  assert.ok(blockedSide.irradiance[0] < 0.005, `expected zero bleed behind solid rock barrier, got ${blockedSide.irradiance}`);
});

test('reef bounce controller runs sliced fallback, eases arrival smoothly, and cleans up on dispose', async () => {
  const scene = buildReefBounceScene(createSyntheticReefInput());
  const controller = createReefBounceController(scene, { useWorker: false });
  const stats = await controller.ready;
  assert.ok(stats !== null);
  assert.ok(stats.pageCount > 0);

  controller.update(1.0);
  assert.equal(REEF_BOUNCE_UNIFORMS.uBounceStrength.value, 0);

  controller.update(1.325);
  assert.ok(REEF_BOUNCE_UNIFORMS.uBounceStrength.value > 0.2 && REEF_BOUNCE_UNIFORMS.uBounceStrength.value < 0.9);

  controller.update(2.0);
  assert.equal(REEF_BOUNCE_UNIFORMS.uBounceStrength.value, 1);

  controller.setEnabled(false);
  controller.update(2.1);
  assert.equal(REEF_BOUNCE_UNIFORMS.uBounceStrength.value, 0);

  controller.setEnabled(true);
  controller.update(2.116);
  assert.equal(REEF_BOUNCE_UNIFORMS.uBounceStrength.value, 1);

  controller.dispose();
  assert.equal(REEF_BOUNCE_UNIFORMS.uBounceStrength.value, 0);
  assert.equal(controller.stats(), null);
});

test('patched underwater wreck and cargo materials stay within 16 WebGL2 fragment texture units', () => {
  const uniforms = createOceanUniforms();
  const tex = () => new THREE.Texture();
  const dataTex = () => new THREE.DataTexture(new Uint8Array(4), 1, 1);

  const extractSamplers = (fragSrc: string): string[] => {
    const matches = fragSrc.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?sampler\w+\s+([A-Za-z0-9_,\s]+);/g);
    const names: string[] = [];
    for (const match of matches) {
      for (const name of match[1].split(',')) {
        const trimmed = name.trim();
        if (trimmed) names.push(trimmed);
      }
    }
    return names;
  };
  const basePhysicalSamplers = new Set(extractSamplers(THREE.ShaderLib.physical.fragmentShader));
  const countCustomSamplers = (fragSrc: string): string[] =>
    extractSamplers(fragSrc).filter((name) => !basePhysicalSamplers.has(name));

  const countStandardBuiltins = (mat: THREE.MeshStandardMaterial): number => {
    // Three.js physical fragment shader always binds dfgLUT + envMap when scene.environment is active.
    let count = 2;
    for (const slot of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap, mat.emissiveMap]) {
      if (slot) count++;
    }
    return count;
  };

  const makeHullMat = () => {
    const mr = tex();
    const mat = new THREE.MeshStandardMaterial({
      name: 'dutch_ship_large_01_hull',
      map: tex(),
      normalMap: tex(),
      roughnessMap: mr,
      metalnessMap: mr,
    });
    patchUnderwaterMaterial(mat, uniforms, {
      timber: { boards: tex(), sand: tex(), sockets: dataTex() },
      encrust: tex(),
      patina: tex(),
      microDetailNormalMap: tex(),
      surface: 'wood',
      cacheTag: 'uw_reef_ship',
    });
    return mat;
  };

  const makeCargoMat = () => {
    const mr = tex();
    const mat = new THREE.MeshStandardMaterial({
      name: 'wooden_bucket_01',
      map: tex(),
      normalMap: tex(),
      roughnessMap: mr,
      metalnessMap: mr,
    });
    patchUnderwaterMaterial(mat, uniforms, {
      cargoItem: true,
      sediment: { bed: tex(), sand: tex() },
      encrust: tex(),
      patina: tex(),
      microDetailNormalMap: tex(),
      surface: 'wood',
      cacheTag: 'uw_reef_ship',
    });
    return mat;
  };

  for (const mat of [makeHullMat(), makeCargoMat()]) {
    assert.equal(mat.metalnessMap, null, `${mat.name} should deduplicate packed roughness/metalness texture`);
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    mat.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    assert.ok(shader.fragmentShader.includes('metalnessFactor *= texelRoughness.b;'));
    const customSamplers = countCustomSamplers(shader.fragmentShader);
    const totalSamplers = countStandardBuiltins(mat) + customSamplers.length;
    assert.ok(
      totalSamplers <= 16,
      `${mat.name} exceeded 16 fragment texture units (${totalSamplers}): ${customSamplers.join(', ')}`,
    );
  }
});
