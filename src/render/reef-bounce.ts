import type * as THREE from 'three';
import {
  BOUNCE_FRAGMENT_HEADER,
  BOUNCE_SHADER,
  createBounceArrival,
  type BounceScene,
  type BounceStats,
} from '../three-kit/bounce-light/index.ts';
import {
  clearBounceVolume,
  createBounceUniforms,
  installBounceVolume,
  patchStandardMaterial,
  setBounceStrength,
  setBounceWetness,
  type BounceGpuVolume,
  type BounceUniforms,
} from '../three-kit/bounce-light/three-adapter.ts';
import {
  bakeBounceLightAsync,
  type BounceBakeAsyncOptions,
} from '../three-kit/bounce-light/worker-client.ts';

export const REEF_BOUNCE_CONFIG = {
  arrivalSeconds: 0.65,
  diffuseGain: 2.05,
  ambientFloor: 0.16,
  specularGain: 0.56,
  wetSpecularBoost: 1.0,
  wetRoadSheen: 0.0,
  clearcoatGain: 0.45,
  wetness: 0.25,
  customHorizontalOffset: 0.55,
  customVerticalOffset: 0.25,
  reciprocalPi: 0.318309886,
} as const;

export const REEF_BOUNCE_UNIFORMS: BounceUniforms = createBounceUniforms({
  diffuseGain: REEF_BOUNCE_CONFIG.diffuseGain,
  ambientFloor: REEF_BOUNCE_CONFIG.ambientFloor,
  specularGain: REEF_BOUNCE_CONFIG.specularGain,
  wetSpecularBoost: REEF_BOUNCE_CONFIG.wetSpecularBoost,
  wetRoadSheen: REEF_BOUNCE_CONFIG.wetRoadSheen,
  clearcoatGain: REEF_BOUNCE_CONFIG.clearcoatGain,
});

const CUSTOM_BOUNCE_HEADER = BOUNCE_FRAGMENT_HEADER.replace(/^varying vec3 vBounceWorld;\n/, '');

export const REEF_BOUNCE_CUSTOM_GLSL: string = [
  CUSTOM_BOUNCE_HEADER,
  'vec3 sampleReefBounce( vec3 worldPos, vec3 geoN, vec3 worldN, vec3 albedo ) {',
  `  if ( uBounceStrength <= ${BOUNCE_SHADER.minStrength.toFixed(3)} ) return vec3( 0.0 );`,
  '  vec3 gN = normalize( geoN );',
  '  vec3 wN = normalize( worldN );',
  `  vec3 sampleAt = worldPos + gN * mix( ${REEF_BOUNCE_CONFIG.customHorizontalOffset.toFixed(2)}, ${REEF_BOUNCE_CONFIG.customVerticalOffset.toFixed(2)}, abs( gN.y ) );`,
  '  vec4 irradTap;',
  '  vec4 dirTap;',
  '  float topAtten = sampleBounceVolumeGpu( sampleAt, irradTap, dirTap );',
  `  if ( topAtten <= ${BOUNCE_SHADER.minTopAtten.toFixed(4)} ) return vec3( 0.0 );`,
  '  vec3 irrad = irradTap.rgb * irradTap.rgb * uBounceParams.y * topAtten;',
  '  vec3 dirVec = clamp( ( dirTap.rgb * 255.0 - 128.0 ) / 127.0, -1.0, 1.0 );',
  '  float dirLen = min( length( dirVec ), 1.0 );',
  `  vec3 dominant = dirLen > ${BOUNCE_SHADER.minDirLen.toFixed(3)} ? dirVec / dirLen : vec3( 0.0, 1.0, 0.0 );`,
  '  float facing = max( 0.0, dot( wN, dominant ) );',
  `  float wrap = max( uBounceFadeGains.w, irradTap.a * ${BOUNCE_SHADER.bounceWrap.toFixed(2)} );`,
  '  float diffWeight = mix( wrap, 1.0, mix( 1.0 - dirLen, facing, dirLen ) );',
  `  return irrad * diffWeight * albedo * ( ${REEF_BOUNCE_CONFIG.reciprocalPi.toFixed(9)} * uBounceFadeGains.z ) * uBounceStrength;`,
  '}',
].join('\n');

export function attachReefBounceUniforms(target: Record<string, THREE.IUniform>): void {
  for (const [name, uniform] of Object.entries(REEF_BOUNCE_UNIFORMS)) {
    target[name] = uniform;
  }
}

export function patchReefBounceMaterial(material: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  return patchStandardMaterial(material, REEF_BOUNCE_UNIFORMS);
}

export interface ReefBounceController {
  readonly ready: Promise<BounceStats | null>;
  update(timeSec: number): void;
  setEnabled(on: boolean): void;
  stats(): (BounceStats & { readonly strength: number; readonly enabled: boolean }) | null;
  dispose(): void;
}

let activeOwner: symbol | null = null;
let activeGpu: BounceGpuVolume | null = null;

export function createReefBounceController(
  scene: BounceScene,
  options?: Pick<BounceBakeAsyncOptions, 'useWorker' | 'createWorker'>,
): ReefBounceController {
  const owner = Symbol('reef-bounce');
  activeOwner = owner;
  clearBounceVolume(REEF_BOUNCE_UNIFORMS, activeGpu);
  activeGpu = null;

  const abort = new AbortController();
  const arrival = createBounceArrival({ seconds: REEF_BOUNCE_CONFIG.arrivalSeconds });
  const token = arrival.begin();
  let installedStats: BounceStats | null = null;
  let disposed = false;
  let enabled = true;

  const ready: Promise<BounceStats | null> = bakeBounceLightAsync(scene, {
    signal: abort.signal,
    ...(options?.useWorker === undefined ? {} : { useWorker: options.useWorker }),
    ...(options?.createWorker === undefined ? {} : { createWorker: options.createWorker }),
  })
    .then((volume): BounceStats | null => {
      if (disposed || activeOwner !== owner || volume === null) return null;
      activeGpu = installBounceVolume(REEF_BOUNCE_UNIFORMS, volume, activeGpu);
      setBounceWetness(REEF_BOUNCE_UNIFORMS, REEF_BOUNCE_CONFIG.wetness);
      arrival.markReady(token);
      installedStats = volume.stats;
      return volume.stats;
    })
    .catch((): null => null);

  return {
    ready,
    update(timeSec: number): void {
      if (disposed || activeOwner !== owner || !arrival.isReady()) return;
      const arrived = arrival.update(1, timeSec);
      setBounceStrength(REEF_BOUNCE_UNIFORMS, enabled ? arrived : 0);
    },
    setEnabled(on: boolean): void {
      enabled = on;
      if (!enabled) {
        setBounceStrength(REEF_BOUNCE_UNIFORMS, 0);
      } else if (arrival.isReady()) {
        setBounceStrength(REEF_BOUNCE_UNIFORMS, arrival.currentStrength());
      }
    },
    stats() {
      if (installedStats === null) return null;
      return {
        ...installedStats,
        strength: REEF_BOUNCE_UNIFORMS.uBounceStrength.value,
        enabled,
      };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      abort.abort();
      arrival.reset();
      if (activeOwner !== owner) return;
      activeOwner = null;
      clearBounceVolume(REEF_BOUNCE_UNIFORMS, activeGpu);
      activeGpu = null;
      installedStats = null;
    },
  };
}
