import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  BOUNCE_THREE,
  createBounceUniforms,
  patchBounceShader,
  patchStandardMaterial,
} from '../src/three-kit/bounce-light/three-adapter.ts';
import { REEF_BOUNCE_CUSTOM_GLSL } from '../src/render/reef-bounce.ts';

test('Three.js standard shader contains all bounce-light anchors and patches cleanly', () => {
  const uniforms = createBounceUniforms();
  const shader = {
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    uniforms: {} as Record<string, THREE.IUniform<unknown>>,
  };

  assert.ok(shader.vertexShader.includes(BOUNCE_THREE.vertexCommon));
  assert.ok(shader.vertexShader.includes(BOUNCE_THREE.vertexProject));
  assert.ok(shader.fragmentShader.includes(BOUNCE_THREE.fragmentCommon));
  assert.ok(shader.fragmentShader.includes(BOUNCE_THREE.fragmentTotalDiffuse));

  patchBounceShader(shader, uniforms);
  assert.ok(shader.vertexShader.includes('varying vec3 vBounceWorld;'));
  assert.ok(shader.vertexShader.includes('vBounceWorld = ( modelMatrix * bounceWorldPoint ).xyz;'));
  assert.ok(shader.fragmentShader.includes('sampleBounceVolumeGpu('));
  assert.equal(shader.uniforms.uBounceStrength, uniforms.uBounceStrength);
  assert.equal(shader.uniforms.uBounceIrradiance, uniforms.uBounceIrradiance);

  const patchedOnce = shader.fragmentShader;
  patchBounceShader(shader, uniforms);
  assert.equal(shader.fragmentShader, patchedOnce, 'patchBounceShader must be idempotent');
});

test('patchStandardMaterial preserves custom cache key and appends bounce-light suffix once', () => {
  const uniforms = createBounceUniforms();
  const mat = new THREE.MeshStandardMaterial();
  mat.customProgramCacheKey = () => 'uw_reef_ship';

  patchStandardMaterial(mat, uniforms);
  assert.equal(mat.customProgramCacheKey(), 'uw_reef_ship|bounce-light');

  patchStandardMaterial(mat, uniforms);
  assert.equal(mat.customProgramCacheKey(), 'uw_reef_ship|bounce-light');
});

test('REEF_BOUNCE_CUSTOM_GLSL omits vertex varying and defines sampleReefBounce', () => {
  assert.equal(REEF_BOUNCE_CUSTOM_GLSL.includes('varying vec3 vBounceWorld;'), false);
  assert.ok(REEF_BOUNCE_CUSTOM_GLSL.includes('float sampleBounceVolumeGpu('));
  assert.ok(REEF_BOUNCE_CUSTOM_GLSL.includes('vec3 sampleReefBounce('));
});
