import type { IUniform, Object3D, WebGLProgramParametersWithUniforms, WebGLRenderer } from 'three';
import {
  ClampToEdgeWrapping,
  Data3DTexture,
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  Mesh,
  MeshStandardMaterial,
  NearestFilter,
  RedFormat,
  RGBAFormat,
  UnsignedByteType,
  Vector4,
} from 'three';
import { BOUNCE_FRAGMENT_BODY, BOUNCE_FRAGMENT_HEADER, BOUNCE_SHADER, BOUNCE_VERTEX_BODY, BOUNCE_VERTEX_DECLARATION } from './shader.ts';
import { BOUNCE_DEFAULTS } from './types.ts';
import type { BounceGroundGrid, BounceVolumeData } from './types.ts';

export const BOUNCE_THREE = {
  programKey: 'bounce-light',
  vertexCommon: '#include <common>',
  vertexProject: '#include <project_vertex>',
  fragmentCommon: '#include <common>',
  fragmentTotalDiffuse: 'vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;',
  dirNeutralByte: 128,
} as const;

export interface BounceShaderTuning {
  readonly diffuseGain?: number;
  readonly ambientFloor?: number;
  readonly specularGain?: number;
  readonly wetSpecularBoost?: number;
  readonly wetRoadSheen?: number;
  readonly clearcoatGain?: number;
}

export interface BounceUniforms {
  readonly uBounceIrradiance: IUniform<Data3DTexture>;
  readonly uBounceDirection: IUniform<Data3DTexture>;
  readonly uBouncePages: IUniform<DataTexture>;
  readonly uBounceGround: IUniform<DataTexture>;
  readonly uBouncePageGrid: IUniform<Vector4>;
  readonly uBounceAtlas: IUniform<Vector4>;
  readonly uBounceParams: IUniform<Vector4>;
  readonly uBounceHeights: IUniform<Vector4>;
  readonly uBounceFadeGains: IUniform<Vector4>;
  readonly uBounceSpecGains: IUniform<Vector4>;
  readonly uBounceGroundArea: IUniform<Vector4>;
  readonly uBounceGroundScale: IUniform<Vector4>;
  readonly uBounceGroundOn: IUniform<number>;
  readonly uBounceStrength: IUniform<number>;
  readonly uBounceWetness: IUniform<number>;
  readonly [name: string]: IUniform<unknown>;
}

export interface BounceGpuVolume {
  readonly irradiance: Data3DTexture;
  readonly direction: Data3DTexture;
  readonly pages: DataTexture;
  readonly ground: DataTexture | null;
  readonly volume: BounceVolumeData;
  dispose(): void;
}

export interface BounceShaderTarget {
  vertexShader: string;
  fragmentShader: string;
  readonly uniforms: Record<string, IUniform<unknown>>;
}

function make3DTexture(data: Uint8Array, w: number, h: number, d: number, name: string): Data3DTexture {
  const tex: Data3DTexture = new Data3DTexture(data, w, h, d);
  tex.name = name;
  tex.format = RGBAFormat;
  tex.type = UnsignedByteType;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.wrapR = ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

function makePageTexture(data: Uint8Array, w: number, h: number, name: string): DataTexture {
  const tex: DataTexture = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  tex.name = name;
  tex.minFilter = NearestFilter;
  tex.magFilter = NearestFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

function makeGroundTexture(ground: BounceGroundGrid): DataTexture {
  const half: Uint16Array = Uint16Array.from(ground.heights, (value: number): number => DataUtils.toHalfFloat(value));
  const tex: DataTexture = new DataTexture(half, ground.cols, ground.rows, RedFormat, HalfFloatType);
  tex.name = 'bounce-light ground height';
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const DUMMY_IRRADIANCE: Data3DTexture = make3DTexture(new Uint8Array(4), 1, 1, 1, 'bounce-light placeholder irradiance');
const DUMMY_DIRECTION: Data3DTexture = make3DTexture(
  new Uint8Array([BOUNCE_THREE.dirNeutralByte, BOUNCE_THREE.dirNeutralByte, BOUNCE_THREE.dirNeutralByte, 0]),
  1,
  1,
  1,
  'bounce-light placeholder direction',
);
const DUMMY_PAGES: DataTexture = makePageTexture(new Uint8Array(4), 1, 1, 'bounce-light placeholder pages');
const DUMMY_GROUND: DataTexture = makePageTexture(new Uint8Array(4), 1, 1, 'bounce-light placeholder ground');

export function createBounceUniforms(tuning?: BounceShaderTuning): BounceUniforms {
  const [h0, h1, h2, h3] = BOUNCE_DEFAULTS.heights;
  const [fadeStart, fadeEnd] = BOUNCE_DEFAULTS.topFade;
  return {
    uBounceIrradiance: { value: DUMMY_IRRADIANCE },
    uBounceDirection: { value: DUMMY_DIRECTION },
    uBouncePages: { value: DUMMY_PAGES },
    uBounceGround: { value: DUMMY_GROUND },
    uBouncePageGrid: { value: new Vector4(0, 0, 0, 0) },
    uBounceAtlas: { value: new Vector4(1, 1, 1, 1) },
    uBounceParams: { value: new Vector4(BOUNCE_DEFAULTS.pageMetres, BOUNCE_DEFAULTS.maxIrradiance, 1, 1) },
    uBounceHeights: { value: new Vector4(h0, h1, h2, h3) },
    uBounceFadeGains: { value: new Vector4(fadeStart, fadeEnd, tuning?.diffuseGain ?? BOUNCE_SHADER.diffuseGain, tuning?.ambientFloor ?? BOUNCE_SHADER.ambientFloor) },
    uBounceSpecGains: {
      value: new Vector4(
        tuning?.specularGain ?? BOUNCE_SHADER.specularGain,
        tuning?.wetSpecularBoost ?? BOUNCE_SHADER.wetSpecularBoost,
        tuning?.wetRoadSheen ?? BOUNCE_SHADER.wetRoadSheen,
        tuning?.clearcoatGain ?? BOUNCE_SHADER.clearcoatGain,
      ),
    },
    uBounceGroundArea: { value: new Vector4(0, 0, 1, 1) },
    uBounceGroundScale: { value: new Vector4(0, 0, 0.5, 0.5) },
    uBounceGroundOn: { value: 0 },
    uBounceStrength: { value: 0 },
    uBounceWetness: { value: 0 },
  };
}

export function createBounceGpuVolume(volume: BounceVolumeData): BounceGpuVolume {
  const empty: boolean = volume.pageCols <= 0 || volume.pageRows <= 0;
  const iStride: number = empty ? 1 : volume.innerCells + 1;
  const dStride: number = empty ? 1 : volume.dirInnerCells + 1;
  const iWidth: number = empty ? 1 : volume.atlasCols * iStride;
  const iHeight: number = empty ? 1 : volume.atlasRows * iStride;
  const dWidth: number = empty ? 1 : volume.atlasCols * dStride;
  const dHeight: number = empty ? 1 : volume.atlasRows * dStride;
  const depth: number = empty ? 1 : volume.layerCount;
  const irradiance: Data3DTexture = make3DTexture(volume.irradianceData, iWidth, iHeight, depth, 'bounce-light irradiance');
  const direction: Data3DTexture = make3DTexture(volume.directionData, dWidth, dHeight, depth, 'bounce-light direction');
  const pages: DataTexture = makePageTexture(volume.pageData, Math.max(1, volume.pageCols), Math.max(1, volume.pageRows), 'bounce-light pages');
  const ground: DataTexture | null = volume.ground !== null && volume.ground.cols > 0 && volume.ground.rows > 0 ? makeGroundTexture(volume.ground) : null;
  return {
    irradiance,
    direction,
    pages,
    ground,
    volume,
    dispose(): void {
      irradiance.dispose();
      direction.dispose();
      pages.dispose();
      ground?.dispose();
    },
  };
}

export function installBounceVolume(uniforms: BounceUniforms, volume: BounceVolumeData, previous: BounceGpuVolume | null = null): BounceGpuVolume {
  previous?.dispose();
  const gpu: BounceGpuVolume = createBounceGpuVolume(volume);
  const empty: boolean = volume.pageCols <= 0 || volume.pageRows <= 0;
  const iStride: number = empty ? 1 : volume.innerCells + 1;
  const dStride: number = empty ? 1 : volume.dirInnerCells + 1;
  uniforms.uBounceStrength.value = 0;
  uniforms.uBounceIrradiance.value = gpu.irradiance;
  uniforms.uBounceDirection.value = gpu.direction;
  uniforms.uBouncePages.value = gpu.pages;
  uniforms.uBouncePageGrid.value.set(volume.minPageX, volume.minPageZ, volume.pageCols, volume.pageRows);
  uniforms.uBounceAtlas.value.set(volume.atlasCols, volume.atlasRows, iStride, dStride);
  uniforms.uBounceParams.value.set(volume.pageMetres, volume.maxIrradiance, empty ? 1 : volume.innerCells, empty ? 1 : volume.dirInnerCells);
  uniforms.uBounceHeights.value.set(volume.heights[0], volume.heights[1], volume.heights[2], volume.heights[3]);
  uniforms.uBounceFadeGains.value.x = volume.topFade[0];
  uniforms.uBounceFadeGains.value.y = volume.topFade[1];
  if (gpu.ground !== null && volume.ground !== null && volume.ground.spanX > 0 && volume.ground.spanZ > 0) {
    const cols: number = volume.ground.cols;
    const rows: number = volume.ground.rows;
    uniforms.uBounceGround.value = gpu.ground;
    uniforms.uBounceGroundArea.value.set(volume.ground.minX, volume.ground.minZ, 1 / volume.ground.spanX, 1 / volume.ground.spanZ);
    uniforms.uBounceGroundScale.value.set((cols - 1) / cols, (rows - 1) / rows, 0.5 / cols, 0.5 / rows);
    uniforms.uBounceGroundOn.value = 1;
  } else {
    uniforms.uBounceGround.value = DUMMY_GROUND;
    uniforms.uBounceGroundArea.value.set(0, 0, 1, 1);
    uniforms.uBounceGroundScale.value.set(0, 0, 0.5, 0.5);
    uniforms.uBounceGroundOn.value = 0;
  }
  return gpu;
}

export function clearBounceVolume(uniforms: BounceUniforms, previous: BounceGpuVolume | null = null): void {
  previous?.dispose();
  uniforms.uBounceIrradiance.value = DUMMY_IRRADIANCE;
  uniforms.uBounceDirection.value = DUMMY_DIRECTION;
  uniforms.uBouncePages.value = DUMMY_PAGES;
  uniforms.uBounceGround.value = DUMMY_GROUND;
  uniforms.uBouncePageGrid.value.set(0, 0, 0, 0);
  uniforms.uBounceAtlas.value.set(1, 1, 1, 1);
  uniforms.uBounceParams.value.set(BOUNCE_DEFAULTS.pageMetres, BOUNCE_DEFAULTS.maxIrradiance, 1, 1);
  uniforms.uBounceGroundArea.value.set(0, 0, 1, 1);
  uniforms.uBounceGroundScale.value.set(0, 0, 0.5, 0.5);
  uniforms.uBounceGroundOn.value = 0;
  uniforms.uBounceStrength.value = 0;
}

export function setBounceStrength(uniforms: BounceUniforms, strength: number): void {
  uniforms.uBounceStrength.value = Math.min(1, Math.max(0, strength));
}

export function setBounceWetness(uniforms: BounceUniforms, wetness: number): void {
  uniforms.uBounceWetness.value = Math.min(1, Math.max(0, wetness));
}

export function setBounceTuning(uniforms: BounceUniforms, tuning: BounceShaderTuning): void {
  if (tuning.diffuseGain !== undefined) uniforms.uBounceFadeGains.value.z = tuning.diffuseGain;
  if (tuning.ambientFloor !== undefined) uniforms.uBounceFadeGains.value.w = tuning.ambientFloor;
  if (tuning.specularGain !== undefined) uniforms.uBounceSpecGains.value.x = tuning.specularGain;
  if (tuning.wetSpecularBoost !== undefined) uniforms.uBounceSpecGains.value.y = tuning.wetSpecularBoost;
  if (tuning.wetRoadSheen !== undefined) uniforms.uBounceSpecGains.value.z = tuning.wetRoadSheen;
  if (tuning.clearcoatGain !== undefined) uniforms.uBounceSpecGains.value.w = tuning.clearcoatGain;
}

export function patchBounceShader(shader: BounceShaderTarget, uniforms: BounceUniforms): void {
  for (const [name, uniform] of Object.entries(uniforms)) shader.uniforms[name] = uniform;
  if (shader.fragmentShader.includes('sampleBounceVolumeGpu(')) return;
  if (!shader.vertexShader.includes(BOUNCE_THREE.vertexCommon) || !shader.vertexShader.includes(BOUNCE_THREE.vertexProject)) {
    throw new Error('The standard vertex shader lacks the bounce-light anchors');
  }
  if (!shader.fragmentShader.includes(BOUNCE_THREE.fragmentCommon) || !shader.fragmentShader.includes(BOUNCE_THREE.fragmentTotalDiffuse)) {
    throw new Error('The standard fragment shader lacks the bounce-light anchors');
  }
  shader.vertexShader = shader.vertexShader
    .replace(BOUNCE_THREE.vertexCommon, `${BOUNCE_THREE.vertexCommon}\n${BOUNCE_VERTEX_DECLARATION}`)
    .replace(BOUNCE_THREE.vertexProject, `${BOUNCE_THREE.vertexProject}\n${BOUNCE_VERTEX_BODY}`);
  shader.fragmentShader = shader.fragmentShader
    .replace(BOUNCE_THREE.fragmentCommon, `${BOUNCE_THREE.fragmentCommon}\n${BOUNCE_FRAGMENT_HEADER}`)
    .replace(BOUNCE_THREE.fragmentTotalDiffuse, `${BOUNCE_FRAGMENT_BODY}\n${BOUNCE_THREE.fragmentTotalDiffuse}`);
}

interface PatchedMaterialBinding {
  uniforms: BounceUniforms;
}

const patchedMaterials: WeakMap<MeshStandardMaterial, PatchedMaterialBinding> = new WeakMap<MeshStandardMaterial, PatchedMaterialBinding>();

export function patchStandardMaterial(material: MeshStandardMaterial, uniforms: BounceUniforms): MeshStandardMaterial {
  const existing: PatchedMaterialBinding | undefined = patchedMaterials.get(material);
  if (existing !== undefined) {
    if (existing.uniforms !== uniforms) {
      existing.uniforms = uniforms;
      material.needsUpdate = true;
    }
    return material;
  }
  const binding: PatchedMaterialBinding = { uniforms };
  patchedMaterials.set(material, binding);
  const previous: MeshStandardMaterial['onBeforeCompile'] = material.onBeforeCompile.bind(material);
  const baseKey: string = material.customProgramCacheKey();
  const nextKey: string = baseKey === '' ? BOUNCE_THREE.programKey : `${baseKey}|${BOUNCE_THREE.programKey}`;
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer: WebGLRenderer): void => {
    previous(shader, renderer);
    patchBounceShader(shader, binding.uniforms);
  };
  material.customProgramCacheKey = (): string => nextKey;
  return material;
}

export function applyBounceLight(root: Object3D, uniforms: BounceUniforms): void {
  root.traverse((object: Object3D): void => {
    if (!(object instanceof Mesh)) return;
    const held: unknown = object.material;
    const list: readonly unknown[] = Array.isArray(held) ? held : [held];
    for (const material of list) {
      if (material instanceof MeshStandardMaterial) patchStandardMaterial(material, uniforms);
    }
  });
}
