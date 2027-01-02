import { foundationShade } from '../world/beacon-mounts.ts';
import { FLOW_GLSL, type swimmerFlow } from '../world/swimmer-flow.ts';
import { wreckSurface, wreckCoating, cargoCoating, shellSurface } from './wreck-surface.ts';
import { swimmerSkin } from './swimmer-skin.ts';
import { patchReefBounceMaterial } from './reef-bounce.ts';
import { BED_PROFILE, COATING, SUN_PLANE_DEPTH } from '../world/reef-coating.ts';
import { trackMaterialTextures } from '../lifecycle.ts';
import * as THREE from 'three';

export interface OceanUniforms {
  uOctopus: { value: THREE.Vector3 };
  sunDepth: { value: THREE.Texture | null };
  visitors: { value: THREE.Vector4[] };
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uCamDepth: { value: number };
}

export function createOceanUniforms(): OceanUniforms {
  return {
    uOctopus: {value: new THREE.Vector3()},
    sunDepth: {value: null},
    visitors: {value: Array.from({length:21},()=>new THREE.Vector4(0,-120,0,0))},
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.32, 0.87, 0.37).normalize() },
    uCamDepth: { value: 6.0 },
  };
}

// Project points back to the surface along the same sun vector used by the bake.
// The surface, light shafts and focused sunlight share these moving wave fronts.
export const SWELL_GLSL = /* glsl */ `
  vec2 sunFootprint(vec3 p, vec3 sun) {
    return p.xz - (p.y / sun.y) * sun.xz;
  }
  vec3 swellPhase(vec2 p, float t) {
    return vec3(dot(p,vec2(0.28,0.19)),dot(p,vec2(-0.44,0.38)),dot(p,vec2(0.88,-0.64))) +
           t * vec3(1.25,1.65,2.15);
  }
  float swell(vec2 p, float t) {
    return dot(sin(swellPhase(p,t)),vec3(0.26,0.14,0.06));
  }
  float surfaceLight(vec2 p, float t) {
    vec3 bands=sin(swellPhase(p+sin(p.yx*1.26+t*.3)*.39,t*.48));
    float caustic=sin(p.x*2.75+p.y*1.92+bands.z*1.8+t*.51);
    return clamp(.45+dot(bands,vec3(.14,.14,.16))+.12*caustic,0.,1.);
  }
`;

// Body shadows project along the same light vector as the terrain bake.
// In scattered light the penumbra widens quickly with the water gap.
export const SWIMMER_SHADOW_GLSL = `
  uniform vec4 animals[21];
  float projectedShade(vec3 p,vec4 body,vec2 axes) {
    float h=body.y-p.y;
    if(h<=0. || h>10.)return 0.;
    vec2 d=body.xz-p.xz-h*uOceanSunDir.xz/uOceanSunDir.y;
    if(dot(d,d)>16.)return 0.;
    vec2 f=vec2(sin(body.w),cos(body.w));
    vec2 plane=vec2(dot(d,vec2(f.y,-f.x)),dot(d,f));
    float blur=.08+h*.105;
    float r=length(plane/(axes+blur));
    return (1.-smoothstep(.24,1.1,r))*(1.-smoothstep(0.,9.75,h));
  }
  // Project tapered sections of the swimming body onto the plane normal
  // to the sun. The water gap widens the penumbra and reduces contrast.
  float whaleSection(vec3 p, vec4 a, vec4 b) {
    vec3 axis=b.xyz-a.xyz;
    vec3 projected=cross(axis,uOceanSunDir);
    float t=clamp(dot(cross(p-a.xyz,uOceanSunDir),projected)/max(.0001,dot(projected,projected)),0.,1.);
    vec4 body=mix(a,b,t);
    vec3 v=body.xyz-p;
    float h=dot(v,uOceanSunDir);
    float blur=.055+.061*max(0.,h);
    float dist=length(v-uOceanSunDir*h);
    float cover=1.-smoothstep(max(0.,body.w-blur),body.w+blur,dist);
    return cover*smoothstep(0.,.64,h)*(1.-smoothstep(5.,32.,h))*body.w/(body.w+.43*blur);
  }
  float whaleShade(vec3 p) {
    vec3 center=animals[5].xyz-p;
    if(center.y < -5.) return 0.;
    vec3 offset=cross(center,uOceanSunDir);
    if(dot(offset,offset)>225.) return 0.;
    float trunk=0.;
    for(int i=3;i<7;i++) trunk=max(trunk,whaleSection(p,animals[i],animals[i+1]));
    vec4 stock=vec4(animals[7].xyz,.51);
    vec4 shoulder=vec4(animals[4].xyz,.49);
    float flukes=max(whaleSection(p,stock,animals[8]),whaleSection(p,stock,animals[9]));
    float fins=max(whaleSection(p,shoulder,animals[10]),whaleSection(p,shoulder,animals[11]));
    return max(trunk,max(flukes,fins));
  }
  // Moving density samples approximate the wide penumbra cast
  // through a shoal. Blur and dilute the shadow as it travels deeper.
  float shoalShade(vec3 p) {
    if (p.y > -5. || p.y < -48. || p.z > -14.) return 1.;
    float opacity=0.;
    for(int i=12;i<21;i++) {
      vec3 d=animals[i].xyz-p;
      float h=d.y;
      vec2 r=d.xz-h*uOceanSunDir.xz/uOceanSunDir.y;
      float blur=1.08+.105*max(0.,h);
      float falloff=1.-smoothstep(0.,2.45,dot(r,r)/(blur*blur));
      opacity+=animals[i].w*falloff*smoothstep(-1.55,1.6,h)*(1.-smoothstep(1.,18.,h))/(blur*blur);
    }
    return 1.-min(.62,2.1*opacity);
  }
  float visitorShade(vec3 p) {
    float ray = projectedShade(p,animals[0],vec2(1.95,.79));
    float turtle = projectedShade(p,animals[1],vec2(.51,.7));
    float shark = projectedShade(p,animals[2],vec2(.6,2.56));
    return .81*max(max(ray,turtle),shark);
  }
  float movingShade(vec3 p) {
    return (1.-max(visitorShade(p),.98*whaleShade(p)))*shoalShade(p);
  }
`;
// Compare depths before bilinear filtering. Interpolating the depth itself
// leaks sunlight between neighbouring objects on opposite sides of a gap.
export const REEF_SHADOW_GLSL = `
  uniform sampler2D sunDepth;
  float reefSun(vec3 p, vec3 n) {
    vec2 offset = (p.y + ${SUN_PLANE_DEPTH})*uOceanSunDir.xz/uOceanSunDir.y;
    vec2 uv = (p.xz - offset + vec2(48.,56.))/96.;
    if (any(lessThan(uv,vec2(.002))) || any(greaterThan(uv,vec2(.998)))) return 1.;
    vec2 texel = uv * vec2(textureSize(sunDepth,0)) - .5;
    ivec2 q=ivec2(floor(texel));
    vec2 f=fract(texel);
    vec4 cover = vec4(texelFetch(sunDepth,q,0).r, texelFetch(sunDepth,q+ivec2(1,0),0).r,
        texelFetch(sunDepth,q+ivec2(0,1),0).r, texelFetch(sunDepth,q+ivec2(1,1),0).r);
    float bias=.025+.067*(1.-abs(dot(n,uOceanSunDir)));
    vec4 visibility=1.-smoothstep(vec4(p.y+bias),vec4(p.y+bias+.055),cover);
    vec2 row=mix(visibility.xz,visibility.yw,f.x);
    return .08+.92*mix(row.x,row.y,f.y);
  }
`;

export const WATER_SCATTER_GLSL = /* glsl */ `
  // Smooth C2-continuous pelagic water scattering (ZERO artificial horizontal seam!)
  vec3 computeWaterScatterColor(vec3 viewDir, float camDepth, vec3 sunDir, float waterPath) {
    float dNorm = clamp(camDepth / 30.0, 0.0, 1.0);

    // Authentic crystal Bahamas / Red Sea sunlit shallow reef -> chilling cobalt-indigo abyssal drop-off!
    vec3 shallowUp   = vec3(0.009, 0.65, 1.32);
    vec3 shallowMid  = vec3(0.0008, 0.088, 0.235);
    vec3 shallowDown = vec3(0.0008, 0.016, 0.068);

    vec3 deepUp      = vec3(0.008, 0.068, 0.148);
    vec3 deepMid     = vec3(0.0022, 0.020, 0.052);
    vec3 deepDown    = vec3(0.0005, 0.0032, 0.011);

    vec3 upCol   = mix(shallowUp, deepUp, pow(max(dNorm, 1e-4), 0.72));
    vec3 midCol  = mix(shallowMid, deepMid, pow(max(dNorm, 1e-4), 0.68));
    vec3 downCol = mix(shallowDown, deepDown, pow(max(dNorm, 1e-4), 0.62));

    float vy = clamp(viewDir.y, -1.0, 1.0);
    // Smooth overlapping hermite ramps -> infinitely smooth across vy = 0 (ZERO horizon band!)
    float wUp = smoothstep(-.11,.73,vy);
    float wDown = 1.0 - smoothstep(-0.72, 0.22, vy);
    vec3 baseCol = mix(midCol, upCol, wUp);
    baseCol = mix(baseCol, downCol, wDown);

    // Henyey-Greenstein forward solar scatter through suspended water column
    float sunCos = max(dot(viewDir, sunDir), 0.0);
    float hg = pow(sunCos, 5.0) * 0.38 + pow(sunCos, 24.0) * 0.75;
    vec3 sunGlow = vec3(0.18, 0.62, 0.78) * exp(-camDepth * vec3(0.13, 0.044, 0.020));
    baseCol += sunGlow * hg * (1.0 - dNorm * 0.65);

    // Broken skylight seen through the crest of the swell.
    vec3 opening = normalize(vec3(-.23,.58,-1.));
    float sky = clamp(dot(viewDir,opening),0.,1.);
    float pool = pow(sky,14.)*.57 + pow(sky,53.)*2.36+pow(sky,205.)*7.4;
    // Wave shadows disperse in the column. Evaluate the light field at two
    // distances for a soft, shifting penumbra on the backscatter alone.
    vec2 skyUV = (viewDir.xz-opening.xz)*12.;
    float flicker = surfaceLight(skyUV,uOceanTime) + surfaceLight(skyUV*1.75,-uOceanTime*.6);
    pool *= .89 + .11*flicker;
    // A sight line ending on a solid does not sample the bright layer of
    // water above it. Weight the skylight by the actual path to that layer.
    float ascent = max(viewDir.y,0.)*waterPath;
    float headroom = max(0.,camDepth-ascent);
    // A long horizontal path approaches the same diffuse radiance as
    // open water. This also keeps the horizon continuous at a grazing angle.
    float opticalPath = waterPath/(5.+.64*camDepth);
    pool *= mix(1.,exp(-1.32*headroom),exp(-opticalPath*opticalPath));
    baseCol += vec3(.16,1.31,1.54)*pool*exp(-camDepth*.103)*(1.-smoothstep(9.,24.,camDepth));
    // A submerged silhouette cuts off the sunlit upper water. Only
    // light scattered in front of it can veil it. Preserve the full
    // radiance of a long path and the window at the surface.
    float submerged = 1.-exp(-.24*headroom);
    float shortPath = 1.-smoothstep(8.,25.,waterPath);
    return baseCol * (1.-.72*submerged*shortPath*wUp);
  }

`;

export const OCEAN_OPTICS_GLSL = /* glsl */ `
  uniform float uOceanTime;
  uniform vec3 uOceanSunDir;
  uniform float uOceanCamDepth;
  ${SWELL_GLSL}

  // Intersecting ripples concentrate light into narrow, broken filaments.
  float causticLayer(vec2 p, float t) {
    vec2 q = p + 0.34*sin(p.yx*1.6+vec2(t,-t)*0.56+cos(p*1.31))
               + 0.078*cos(p*4.1+sin(p.yx*3.6+t)*1.6-t*0.9);
    float a = sin(dot(q,vec2(4.8,1.9))+t*1.45);
    float b = cos(dot(q,vec2(-2.4,5.2))-t*1.27);
    float c = sin(dot(q,vec2(2.6,3.5))+t*0.88);
    float d = abs(a+b*0.82+c*0.57);
    return (0.3+0.7*abs(a-b)) * exp(-d*8.5) + 0.24*exp(-d*2.0);
  }

  vec3 computeOpticalCaustics(vec3 worldPos, vec3 worldNormal, vec3 sunDir, float t, float sunShadowMask) {
    float depth = max(0.0,-worldPos.y);
    vec2 p = sunFootprint(worldPos,sunDir);
    float sky = surfaceLight(p,t);
    float lines = causticLayer(p*.87,t);
    float secondary=causticLayer(mat2(.92,-.38,.38,.92)*p*1.36+7.4,-t*.83);
    lines=lines*(.7+secondary*.77)+secondary*.38;
    float facing = max(dot(worldNormal,sunDir),0.0);
    float fade = exp(-depth*0.093)*smoothstep(0.0,0.9,depth);
    float light = (0.20 + 1.29*sky) * (1.25*lines + 0.14*sky);
    return vec3(0.93,1.03,0.96)*light*facing*fade*sunShadowMask;
  }

  ${WATER_SCATTER_GLSL}

  vec3 applyBeerLambertWater(vec3 litColor, vec3 worldPos, vec3 worldNormal, float sunShadowMask) {
    vec3 toFrag = worldPos - cameraPosition;
    float dist = length(toFrag);
    vec3 viewDir = toFrag / max(dist, 0.0001);
    float fragDepth = max(0.0, -worldPos.y);

    // Preserve authentic living coral pigments in shallow sunlit 4-9m water while plunging into eerie cobalt abyss >12m!
    vec3 depthTint = exp(-max(0.0, fragDepth - 2.2) * vec3(0.057, 0.024, 0.013));
    vec3 col = litColor * depthTint;

    col *= 1.0 + 2.3 * computeOpticalCaustics(worldPos, worldNormal, uOceanSunDir, uOceanTime, sunShadowMask);

    float depthDensity = mix(0.76, 1.52, clamp((uOceanCamDepth + fragDepth) * 0.5 / 26.0, 0.0, 1.0));
    vec3 sigma = vec3(0.134, 0.068, 0.049) * depthDensity;
    // Forward scatter broadens gradually on longer paths. Avoid a
    // sudden loss of contrast halfway along a large moving animal.
    float farPath = max(dist-7.,0.);
    vec3 transmittance = exp(-dist*sigma - .20*farPath*smoothstep(0.,12.,farPath));

    vec3 scatter = computeWaterScatterColor(viewDir, uOceanCamDepth, uOceanSunDir, dist);
    return col * transmittance + scatter * (1.0 - transmittance);
  }
`;

/**
 * Patches any MeshStandardMaterial with:
 * - Optional Blender Cycles Baked Data Map (UV1: R = Soft Sun Shadow, G = Contact AO, B = Overhead Sky GI!)
 * - Optical Wave-Refraction Caustics strictly masked by Cycles Sun Shadow
 * - Unified Beer-Lambert underwater depth absorption & seamless oceanic scatter
 */
export function patchUnderwaterMaterial(
  mat: THREE.MeshStandardMaterial,
  uniforms: OceanUniforms,
  options?: {
    cyclesDataMap?: THREE.Texture | null;
    worldTerrainLM?: THREE.Texture | null;
    microDetailNormalMap?: THREE.Texture | null;
    microDetailScale?: number;
    microDetailStrength?: number;
    causticBoost?: number;
    cacheTag?: string;
    surface?: 'shoal' | 'stone' | 'coral' | 'wood' | 'lens' | 'instrument' | 'verdigris' | 'growth' | 'mantle' | 'octopus' | 'star' | keyof typeof swimmerSkin;
    patina?: THREE.Texture;
    encrust?: THREE.Texture;
    cargoItem?: boolean;
    timber?: { boards: THREE.Texture; sand: THREE.Texture; sockets: THREE.DataTexture };
    sediment?: { bed: THREE.Texture; sand: THREE.Texture };
  },
): void {
  const surface = options?.surface;
  const encrust=options?.encrust;
  const shellBed = surface === 'growth';
  const copper = surface === 'verdigris';
  const housing = surface === 'instrument' || copper;
  const receivesShadows = surface==='whale' || surface==='shoal' || surface==='wood' || surface==='coral' || shellBed || housing;
  const access=options?.timber;
  const cargoItem = options?.cargoItem;
  const sediment = options?.sediment;
  const boost = options?.causticBoost ?? 1.0;
  const lm = options?.cyclesDataMap ?? null;
  const worldLM = options?.worldTerrainLM ?? null;
  const microMap = options?.microDetailNormalMap ?? null;
  const microScale = options?.microDetailScale ?? 2.1;
  const microStr = options?.microDetailStrength ?? 0.42;
  const tag = options?.cacheTag ?? (lm ? 'uw_cycles_v4' : 'uw_dyn_v4');

  for (const tex of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap]) {
    if (tex) tex.anisotropy = 16;
  }

  // glTF metallic-roughness maps bind the same texture to roughnessMap and
  // metalnessMap. Reuse texelRoughness.b so each material saves a fragment
  // texture unit and stays within WebGL2 MAX_TEXTURE_IMAGE_UNITS (16).
  const packedMR = Boolean(mat.roughnessMap && mat.metalnessMap && mat.roughnessMap === mat.metalnessMap);
  if (packedMR) {
    mat.metalnessMap = null;
  }
  const hasCyclesLM = Boolean(lm || worldLM);
  const hasMicro = Boolean(microMap);
  const hasPatina = Boolean(options?.patina);

  trackMaterialTextures(mat, [
    lm,
    worldLM,
    microMap,
    options?.patina,
    encrust,
    access?.boards,
    access?.sand,
    access?.sockets,
    sediment?.bed,
    sediment?.sand,
  ]);

  const prev = mat.onBeforeCompile;
  mat.customProgramCacheKey = () =>
    `${tag}_${access ? "baked" : cargoItem ? "cargo" : "default"}_${surface ?? 'plain'}_${lm ? 'lm' : worldLM ? 'wlm' : 'nolm'}_${hasMicro ? 'md' : 'nomd'}_${
      boost.toFixed(2)
    }_${encrust ? "covered":"plain"}${sediment ? "_sediment" : ""}${hasPatina ? "_pat" : ""}${packedMR ? "_pmr" : ""}`;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);

    if(receivesShadows){
      shader.uniforms.sunDepth = uniforms.sunDepth;
      shader.uniforms.animals = uniforms.visitors;
    }
    shader.uniforms.uOceanTime = uniforms.uTime;
    shader.uniforms.uOceanSunDir = uniforms.uSunDir;
    shader.uniforms.uOceanCamDepth = uniforms.uCamDepth;
    shader.uniforms.uCausticBoost = { value: boost };
    if (hasCyclesLM) {
      shader.uniforms.uHasCyclesLM = { value: lm ? 1.0 : 2.0 };
      shader.uniforms.tCyclesLM = { value: lm || worldLM };
    }
    if (hasMicro) {
      shader.uniforms.tMicroDetail = { value: microMap };
      shader.uniforms.uMicroScale = { value: microScale };
      shader.uniforms.uMicroStr = { value: microStr };
    }
    if(encrust) shader.uniforms.turf={value:encrust};
    if (sediment) {
      shader.uniforms.cargoBed = { value: sediment.bed };
      shader.uniforms.cargoSand = { value: sediment.sand };
    }
    if (hasPatina) shader.uniforms.tPatina = { value: options!.patina };
    if (access) {
      shader.uniforms.timber = { value: access.boards };
      shader.uniforms.driftSand = { value: access.sand };
      shader.uniforms.sockets = { value: access.sockets };
      // Model axes after the two authored Blender rotations (Y-up export).
      const main=mat.name.includes('dutch_ship');
      shader.uniforms.planks={value:main ? new THREE.Matrix3().set(
        .7144,.2756,.6432,.5997,.2326,-.7657,-.3606,.9327,.0008) : new THREE.Matrix3().set(
        -.6749,-.221,-.704,.7199,-.4067,-.5624,.1621,.8864,-.4336)};
    }

    const swimmer = surface === 'whale' || surface === 'turtle' || surface === 'ray' || surface === 'shark' || surface === 'sharkEye';
    const animal = swimmer || surface==='octopus' || surface==='mantle' || surface==='star';
    // Chromatophores are anchored in the resting skin. Breathing moves
    // the pattern with the body, with finer pigment between larger patches.
    const skinShader=animal ? `
        varying vec3 skinPoint;
        ${surface==='octopus'?'uniform vec3 uOctopus;':''}
        ${surface==='whale'?'varying vec2 whaleUv; varying vec3 headSide, headUp;':''}
        ${surface==='shark'?'varying float finUp;':''}
        float speck(vec3 p){
          p = fract(p*vec3(.1099,.1173,.1031));
          p += dot(p,p.yzx+31.32);
          return fract((p.x+p.y)*p.z);
        }
        vec4 skinSample(vec3 p) {
          vec3 i=floor(p), f=fract(p);
          vec3 slope=6.*f*(1.-f);
          f=f*f*(3.-2.*f);
          vec3 k=vec3(1.,0.,0.);
          vec4 a=vec4(speck(i),speck(i+k.yxy),speck(i+k.yyx),speck(i+k.yxx));
          vec4 b=vec4(speck(i+k),speck(i+k.xxy),speck(i+k.xyx),speck(i+1.));
          vec4 ab=mix(a,b,f.x);
          vec2 yz=mix(ab.xz,ab.yw,f.y);
          vec4 dx=b-a;
          vec3 grad=vec3(
            mix(mix(dx.x,dx.y,f.y),mix(dx.z,dx.w,f.y),f.z),
            mix(ab.y-ab.x,ab.w-ab.z,f.z),
            yz.y-yz.x);
          return vec4(slope*grad,mix(yz.x,yz.y,f.z));
        }
        float skinField(vec3 p) {return skinSample(p).w;}
        // Compute a distinct slope at every point on the skin. A direct
        // derivative of sub-centimetre relief repeats in 2x2 pixel blocks.
        float skinGrain(vec3 p, float height, inout vec2 grad) {
          vec3 dx=dFdx(p),dy=dFdy(p);
          float footprint=max(length(dx),length(dy));
          float resolved=1.-smoothstep(.38,1.47,footprint);
          vec4 field=skinSample(p);
          grad+=resolved*height*vec2(dot(dx,field.xyz),dot(dy,field.xyz));
          return mix(.5,field.w,resolved);
        }
    ` : '';
    const uv1Decl = lm
      ? `#ifndef USE_UV1
          attribute vec2 uv1;
        #endif`
      : '';
    const uv1Assign = lm ? 'vCyclesUv1 = uv1;' : 'vCyclesUv1 = vec2(0.0);';

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${uv1Decl}
        ${access?'attribute vec4 timberFit; varying vec4 vPiece; attribute vec2 panel; varying vec2 vPanel; attribute float access, cover; varying float vSky, vCover;':''}
        ${animal?'varying vec3 skinPoint;':''}
        ${shellBed?'attribute vec3 profile; varying vec3 vProfile;':''}
        ${surface==='whale'?'varying vec2 whaleUv; varying vec3 headSide, headUp;':''}
        ${surface==='shark'?'varying float finUp;':''}
        varying vec3 vUwWorldPos;
        ${surface==='instrument'?'varying vec3 casing;':''}
        varying vec3 vUwWorldNormal;
        varying vec2 vCyclesUv1;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        ${uv1Assign}
        ${access?'vPiece=timberFit;vPanel=panel;vSky=access;vCover=cover;':''}
        ${animal?'skinPoint=position;':''}
        ${shellBed?'vProfile=profile;':''}
        ${surface==='whale'?'whaleUv=uv; headSide=modelViewMatrix[0].xyz; headUp=modelViewMatrix[1].xyz;':''}
        ${surface==='shark'?'finUp=normal.y;':''}`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 uwWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          uwWp = instanceMatrix * uwWp;
        #endif
        uwWp = modelMatrix * uwWp;
        vUwWorldPos = uwWp.xyz;
        ${surface==='instrument'?'casing=position;':''}
        vec3 uwN = objectNormal;
        #ifdef USE_INSTANCING
          uwN = mat3( instanceMatrix ) * uwN;
        #endif
        vUwWorldNormal = normalize( mat3( modelMatrix ) * uwN );`,
      );

    // Differentiate weathered wood, marine rock and living tissue, retaining
    // each scan's own colour and normal maps. Work in linear colour space.
    const patina = options?.patina
      ? `
      vec3 wn = normalize(vUwWorldNormal);
      vec3 axes=pow(abs(wn),vec3(4.));
      axes/=max(.0001,dot(axes,vec3(1.)));
      vec3 coarse=vUwWorldPos*${housing?'3.21':'.49'};
      vec3 fleck=coarse*${shellBed?'52.7':'6.7'}+.217;
      vec3 crust = texture2D(tPatina,coarse.zy).rgb*axes.x + texture2D(tPatina,coarse.xz).rgb*axes.y + texture2D(tPatina,coarse.xy).rgb*axes.z;
      vec3 grit = texture2D(tPatina,fleck.zy).rgb*axes.x + texture2D(tPatina,fleck.xz).rgb*axes.y + texture2D(tPatina,fleck.xy).rgb*axes.z;
      float coverage = smoothstep(.06,.28,crust.g*.84+grit.g*.53+wn.y*.032);
      ${surface==='instrument'?`
        // Sea growth collects at the joints. Leave the exposed portions
        // of the brass and the washed-out enamel distinguishable.
        float h=casing.y, r=length(casing.xz);
        float noiseFine=grit.g-.34;
        float wear=crust.g+.52*noiseFine;
        float pits=1.-smoothstep(.207,.388,grit.g);
        float scale=smoothstep(.346,.526,wear+.026*wn.y);
        float flake=smoothstep(.44,.61,grit.g+.29*(crust.g-.33));
        float shell=step(.5,metalness);
        float barrel=step(.121,h)*step(h,.28)*step(r,.156);
        float belt=1.-smoothstep(.017,.019,abs(h-.209));
        float chip=smoothstep(.22,.34,wear+.074*(grit.r-.53));
        vec3 enamel=mix(vec3(.65,.177,.019),vec3(.63,.577,.413),belt);
        diffuseColor.rgb=mix(diffuseColor.rgb,enamel,barrel*chip*.94);
        float seam=1.-smoothstep(.004,.030,min(abs(h-.124),abs(h-.273)));
        float edge=1.-smoothstep(.0,.081,abs(h-.02));
        vec3 verdigris=mix(vec3(.011,.048,.04),vec3(.112,.053,.018),smoothstep(.25,.47,grit.g));
        diffuseColor.rgb=mix(diffuseColor.rgb,verdigris,scale*(.23+.51*shell));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.31,.27,.19),flake*(.31+.49*edge));
        diffuseColor.rgb*=clamp(.93+2.6*noiseFine+.75*(crust.r-.52),.21,1.85);
        diffuseColor.rgb*=(1.-.52*barrel*seam)*(.28+.72*smoothstep(-.052,.046,h));
        float relief=.00134*wear+.00076*flake+.00027*barrel*chip+.00053*noiseFine;
      `:housing ? `
        // Salt pits and patchy oxide in a common coordinate frame across the
        // castings. Keep the darker seal and the glass free of metallic glints.
        float pits = smoothstep(.118,.27,grit.r*.71+.44*crust.g);
        float scale = smoothstep(.173,.292,.48*grit.g+.59*crust.r);
        vec3 oxide = mix(vec3(.034,.054,.038),vec3(.131,.061,.035),smoothstep(.103,.25,grit.g));
        diffuseColor.rgb = mix(diffuseColor.rgb*(.41+2.4*grit.g+.93*crust.g),oxide*grit.r*2.9,
                              scale*mix(.096,.61,metalness));
        float relief = .00055*pits+.00077*grit.g;
      ` : shellBed ? shellSurface : access ? wreckCoating : cargoItem ? cargoCoating : surface==='wood' ? `
        // Retain the planks and joints. Weathering follows the local timber
        // grain and the same patches wrap around the corners in world space.
        float grainL = dot(diffuseColor.rgb,vec3(.26,.63,.11));
        float frost = smoothstep(.17,.43,grainL);
        vec3 boards=mix(diffuseColor.rgb,vec3(grainL),.48)*vec3(1.04,1.34,1.26);
        boards*=1.72/(1.+grainL*3.7);
        boards*=.49+1.86*grit.g+.64*crust.g;
        float litFace=clamp(.12+.88*wn.y,0.,1.);
        vec3 mineral=mix(vec3(.122,.066,.052),vec3(.31,.34,.275),litFace);
        diffuseColor.rgb=mix(boards,mineral*(.37+grit.g*2.),.08+.27*coverage+.29*frost);
      ` : `
        vec3 deposits=mix(vec3(.10,.066,.044),vec3(.36,.19,.16),coverage);
        diffuseColor.rgb*=clamp(.54+1.2*grit.g+.36*crust.g,.44,1.13);
        diffuseColor.rgb=mix(diffuseColor.rgb,deposits*(.22+grit.g*2.3),coverage*.43);
        diffuseColor.rgb+=vec3(.061,.048,.033)*smoothstep(.65,1.,wn.y)*smoothstep(.16,.42,grit.g);
      `}
    `
      : '';
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        ${patina}
        ${swimmer ? swimmerSkin[surface] : ''}
        ${surface==='star'? `
          vec3 t=skinPoint;
          float marbling=skinField(t*68.)*.74+skinField(t*206.)*.26;
          diffuseColor.rgb*=mix(vec3(.33,.24,.24),vec3(1.38,1.39,1.24),smoothstep(.28,.68,marbling));
          diffuseColor.rgb+=vec3(.41,.285,.173)*smoothstep(.66,.79,marbling);
          vec2 skin=t.xz*182.+.23*sin(t.zx*69.)+t.y*47.;
          float rayRim=length(fract(skin)-.5);
          float spots=sin(91.*t.z+cos(52.*t.x))*sin(127.*t.x+31.*t.y);
          diffuseColor.rgb*=.57+.18*spots+.39*smoothstep(.08,.34,rayRim);
          diffuseColor.rgb+=vec3(.28,.174,.09)*smoothstep(.65,.89,spots)*(1.-smoothstep(.11,.41,rayRim));
        `:''}
        ${surface === 'octopus' ? `
          vec3 skin = skinPoint*21.+.40*sin(skinPoint.zxy*55.);
          float cell = skinField(skin);
          float spot = skinField(skin*3.8+cell*.92);
          float grain = skinField(skinPoint*369.);
          float fleck = skinField(skinPoint*148.+grain*.63);
          float mottles = cell*.48+spot*.27+.18*fleck+.07*grain;
          float pale = smoothstep(.544,.67,mottles+.061*(fleck-.5));
          vec3 ochre = mix(vec3(.032,.009,.006),vec3(.28,.102,.038),smoothstep(.22,.62,mottles));
          vec3 pigment = mix(ochre,vec3(.53,.377,.208),pale);
          pigment *= .64+.76*grain;
          pigment += vec3(.23,.158,.11)*smoothstep(.69,.84,grain*.57+fleck*.43);
          // Patch boundaries spread across the actual skin, delayed at
          // the tips. A brief blanch gives way to stronger dark markings.
          float radius = length(skinPoint.xz);
          float spread = smoothstep(.0,.76,uOctopus.x*1.36-.95*radius+.4*(spot-.5));
          float flash = smoothstep(.04,.86,uOctopus.y*1.27-.7*radius+.3*(cell-.5));
          vec3 sand = vec3(.278,.249,.166)*(.51+.73*mottles+.34*(grain-.5));
          vec3 quiet = mix(sand,pigment,.23+.32*smoothstep(.57,.79,spot));
          vec3 rust = pigment*vec3(1.03,.77,.61);
          vec3 marking = mix(rust,vec3(.032,.012,.009),.80*smoothstep(.47,.74,cell-.36*(spot-.5)));
          pigment = mix(quiet,marking,spread);
          pigment = mix(pigment,vec3(.54,.456,.31)*(.51+.93*fleck),flash*(.14+.75*smoothstep(.31,.57,mottles)));
          pigment *= 1.-.5*smoothstep(.71,.86,spot*.41+.59*fleck);
          float rim = smoothstep(.31,.65,dot(normalize(vUwWorldNormal),vec3(0.,-1.,0.)));
          diffuseColor.rgb *= mix(pigment,vec3(.40,.22,.145)*(.7+.6*grain),rim*.70);
          float relief = (.00077*fleck+.00036*grain+.0014*spot)*(.8+.25*cell);
        ` : ''}
        ${encrust && !access && !cargoItem && !copper ? `
          vec3 shell=oceanCrust(vUwWorldPos, normalize(vUwWorldNormal));
          float light=dot(shell, vec3(.26,.63,.11));
          ${surface === 'wood' ? `
            float accretion=smoothstep(.172,.38,crust.g*.48+grit.r*.50+.045*wn.y+.077*light);
            accretion *= .47+.53*smoothstep(.04,.21,grit.g);
            vec3 weed=mix(vec3(.071,.096,.048),vec3(.26,.113,.073),smoothstep(.079,.24,shell.r));
            diffuseColor.rgb=mix(diffuseColor.rgb,weed*(.20+1.64*grit.g+1.04*light),.028+.64*accretion);
          ` : `
            diffuseColor.rgb=diffuseColor.rgb*vec3(.61,.79,.83)*(.48+1.33*light)+.11*shell;
          `}
        ` : ''}
        ${
          surface === 'coral' || surface === 'mantle'
            ? `
          vec3 qp=${surface==='mantle'?'skinPoint':'vUwWorldPos'}*vec3(1.04,1.,.98);
          vec3 tissue=qp*116.+sin(qp.yzx*34.)*.85+sin(qp.zxy*57.)*.42;
          float pores=length(fract(tissue)-.5);
          float lightEdge=smoothstep(.28,.43,pores)*(1.-smoothstep(.43,.56,pores));
          float angle=sin(dot(qp,vec3(7.,18.,10.))+sin(qp.y*23.));
          float opaque=1.-smoothstep(1.6,5.,distance(vUwWorldPos,cameraPosition));
          float cups=mix(1.,.66+.43*smoothstep(.15,.40,pores)+lightEdge*.21,opaque);
          float mottling=sin(qp.x*27.+sin(qp.z*44.))*sin(qp.z*35.+qp.y*18.);
          diffuseColor.rgb*=cups*(.82+.09*angle+.116*mottling);
          ${
              surface === 'mantle'
                ? `
            vec3 skin=skinPoint*18.+.41*sin(skinPoint.zxy*49.);
            float cell=skinField(skin);
            float spot=skinField(skin*3.17+.84*cell);
            float speckles=skinField(skinPoint*186.);
            float patches=.53*cell+.32*spot+.15*speckles;
            vec3 copper=mix(vec3(.043,.014,.010),vec3(.32,.118,.045),smoothstep(.23,.70,patches));
            vec3 cream=vec3(.51,.36,.22);
            copper=mix(copper,cream,smoothstep(.56,.72,patches+.065*mottling));
            diffuseColor.rgb=mix(copper,diffuseColor.rgb,.15)*(.67+.76*speckles)*cups;
            diffuseColor.rgb+=.37*cream*smoothstep(.71,.92,spot*.39+speckles*.61);
          `
                : ''
            }
        `
            : ''
        }`,
      )
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vUwWorldPos;
        ${surface==='instrument'?'varying vec3 casing;':''}
        varying vec3 vUwWorldNormal;
        varying vec2 vCyclesUv1;
        ${skinShader}
        ${surface==='wood' ? foundationShade('b3') : ''}
        ${sediment ? BED_PROFILE + 'uniform highp sampler2D cargoBed; uniform sampler2D cargoSand;' : ''}
        ${access ? wreckSurface : ''}
        ${shellBed?'varying vec3 vProfile;':''}
        uniform float uCausticBoost;
        ${hasCyclesLM ? 'uniform float uHasCyclesLM;\n        uniform sampler2D tCyclesLM;' : ''}
        ${hasMicro ? 'uniform sampler2D tMicroDetail;\n        uniform float uMicroScale;\n        uniform float uMicroStr;' : ''}
        ${hasPatina ? 'uniform sampler2D tPatina;' : ''}
        ${encrust ? COATING : ""}
        ${OCEAN_OPTICS_GLSL}
        ${receivesShadows ? REEF_SHADOW_GLSL + SWIMMER_SHADOW_GLSL : ''}`,
      )
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${sediment ? `
          // Use the actual floor slope, so the buried edge follows the
          // sand even on a tilted bucket or a fork in the driftwood.
          vec2 pBed = vUwWorldPos.xz;
          vec3 bedSlope = bedProfile(cargoBed,(pBed+vec2(48.,56.))/96.);
          vec3 bedNormal = normalize(vec3(bedSlope.x,96./float(textureSize(cargoBed,0).x),bedSlope.z));
          float gap = (vUwWorldPos.y + bedSlope.y) * bedNormal.y;
          vec2 sandUV = mat2(.8,-.6,.6,.8)*pBed*6.13;
          float specks = texture2D(cargoSand,sandUV).g;
          // Loose grains settle in pockets and slide off steep ledges.
          // A narrow, broken line of darker silt remains in the seam.
          float shelf = smoothstep(.68,.96,bedNormal.y);
          float bank = (.009+.024*shelf)*(.26+1.9*grit.g+.91*specks);
          float dust = (1.-smoothstep(-.004,bank,gap))*(.25+.56*shelf);
          vec3 grains = mix(texture2D(cargoSand,pBed*.69).rgb,texture2D(cargoSand,pBed.yx*.185+.37).rgb,.28);
          grains = mix(grit*vec3(.54,.72,.55),grains*(.73+.64*specks),shelf);
          diffuseColor.rgb = mix(diffuseColor.rgb,grains,dust);
          diffuseColor.rgb *= .31+.69*smoothstep(-.006,.071+bank,gap);
        ` : ''}
        ${copper ? `
          vec3 coat=oceanCrust(vUwWorldPos*5.21,wn);
          float salts=dot(coat,vec3(.33,.51,.16));
          float bloom=smoothstep(.11,.247,crust.g*.5+grit.g*.32+salts*.51);
          vec3 metal=mix(vec3(.039,.018,.011),vec3(.045,.117,.088),bloom);
          float chip=smoothstep(.139,.23,salts*.43+.68*crust.r+.25*grit.r+.044*wn.y);
          float light=dot(vColor.rgb,vec3(.32,.58,.1));
          float film=smoothstep(.019,.085,light)*(1.-.93*smoothstep(.19,.27,light));
          diffuseColor.rgb=mix(diffuseColor.rgb,metal*(.34+grit.g*2.66),.64*film);
          diffuseColor.rgb*=.16+1.9*grit.r+2.36*salts;
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.216,.15,.099)*(.17+2.42*salts),chip*.74);
          relief+=.0015*chip+.001*salts;
        ` : ''}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        ${packedMR ? '#ifdef USE_ROUGHNESSMAP\n          metalnessFactor *= texelRoughness.b;\n        #endif' : ''}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        ${cargoItem ? 'material.roughness = clamp(material.roughness + .12 + .17*scale, .6, .98);' : ''}
        ${housing ? 'material.roughness = clamp(material.roughness + .17*scale + .21*(pits-.5),.295,.98);' : ''}
        ${surface==='whale'?'material.roughness=clamp(material.roughness+.135*(freckles-.5)-.093*silver,.39,.78);':''}
        ${surface==='whale'||surface==='ray'||surface==='sharkEye'? 'material.roughness = mix(material.roughness,.14,eye);':''}
        ${swimmer || surface === 'octopus' ? `
          // Keratin and skin have much lower reflectance in water than air.
          material.specularColorBlended *= ${surface === 'ray' ? '.23' : '.42'};
          material.specularColor *= ${surface === 'ray' ? '.23' : '.42'};
          material.specularF90 *= .52;
        ` : ''}`)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        ${access || cargoItem || shellBed || housing || surface === 'whale' || surface === 'shark' || surface === 'ray' || surface === 'octopus' ? `
          vec3 s = dFdx(-vViewPosition);
          vec3 t = dFdy(-vViewPosition);
          vec3 u = cross(t,normal);
          vec3 v = cross(normal,s);
          float det = dot(s,u);
          vec3 delta = dFdx(relief)*u+dFdy(relief)*v;
          ${surface==='whale'?'delta+=(1.-eye)*(microSlope.x*u+microSlope.y*v);':surface==='shark'?'delta+=microSlope.x*u+microSlope.y*v;':''}
          ${surface==='whale'?'delta += pleatSlope*(dFdx(whaleUv.x)*u+dFdy(whaleUv.x)*v);':''}
          normal = normalize(normal-sign(det)*delta/max(abs(det),1e-11));
        ` : ''}
        ${hasMicro ? `
          float camD = length( vUwWorldPos - cameraPosition );
          float microFade = (1.0 - smoothstep( 2.4, 10.5, camD )) * uMicroStr;
          if ( microFade > 0.01 ) {
            vec3 n = normalize(vUwWorldNormal);
            vec3 an = abs(n);
            vec3 axis = an.y>=max(an.x,an.z) ? vec3(0.,0.,1.) : vec3(0.,1.,0.);
            vec3 T = normalize(cross(axis,n));
            vec3 B = cross(n,T);
            vec2 mUv = an.y>=max(an.x,an.z) ? vUwWorldPos.xz :
              (an.x>=an.z ? vUwWorldPos.zy : vUwWorldPos.xy);
            vec2 delta = texture2D(tMicroDetail,mUv*uMicroScale).rg*2.0-1.0;
            // A flat detail normal should leave the base normal unchanged.
            normal = normalize(normal + mat3(viewMatrix)*(T*delta.x+B*delta.y)*microFade);
          }
        ` : ''}
        ${surface==='whale'? `
          // Resolve the curve of the exposed cornea independently of the
          // lids. The head is rigid, so its axes follow yaw and bank.
          if(eye>.001){
            vec2 cap=lid*vec2(.77,.78);
            vec3 dome=sign(q.x)*headSide*sqrt(max(.04,1.-dot(cap,cap)))
                      +headUp*cap.y+cross(headSide,headUp)*cap.x;
            normal=normalize(mix(normal,normalize(dome),eye));
          }` : ''}
        ${sediment ? 'normal = normalize(mix(normal, mat3(viewMatrix)*bedNormal, .87*dust));' : ''}`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float cyclesSunSh = 1.0;
        ${receivesShadows ? `
          vec3 exposedNormal=normalize(vUwWorldNormal);
          // Exclude the whale's own body from its incoming light.
          float exposure=reefSun(vUwWorldPos,exposedNormal)*
            ${surface==='whale' ? '(1.-visitorShade(vUwWorldPos))*shoalShade(vUwWorldPos)' : 'movingShade(vUwWorldPos)'};
          reflectedLight.directDiffuse *= exposure;
          reflectedLight.directSpecular *= exposure;
        `:''}
        ${access ? `
          float hullSky = .09 + .91 * pow( clamp( vSky, 0., 1. ), 2.18 );
          reflectedLight.directDiffuse *= hullSky;
          reflectedLight.directSpecular *= hullSky;
          reflectedLight.indirectDiffuse *= hullSky;
          reflectedLight.indirectSpecular *= hullSky;
        ` : ''}
        ${hasCyclesLM ? `
          bool isInstWorld = ( uHasCyclesLM > 1.5 );
          vec2 lmSampleUv = isInstWorld
            ? vec2(
                clamp( 0.02 + 0.96 * ( ( vUwWorldPos.x + 44.0 ) / 88.0 ), 0.01, 0.99 ),
                clamp( 1.0 - ( 0.02 + 0.96 * ( ( vUwWorldPos.z + 52.0 ) / 78.0 ) ), 0.01, 0.99 )
              )
            : vCyclesUv1;
          vec3 cData = texture2D( tCyclesLM, lmSampleUv ).rgb;
          float rawSh = smoothstep( 0.06, 0.72, cData.r );
          cyclesSunSh = isInstWorld ? mix( 0.22, 1.0, rawSh ) : rawSh;
          float aoFloor = isInstWorld ? 0.36 : .22;
          float skyFloor = isInstWorld ? 0.40 : 0.16;
          float cyclesAO = mix( aoFloor, 1.0, pow( clamp( cData.g, 1e-4, 1.0 ), 1.35 ) );
          float cyclesSky = mix( skyFloor, 1.0, clamp( cData.b * 1.15, 0.0, 1.0 ) );

          // Apply ray-traced Cycles soft shadow to direct sunlight & specular!
          reflectedLight.directDiffuse *= cyclesSunSh;
          reflectedLight.directSpecular *= cyclesSunSh * cyclesAO;
          // Apply ray-traced Cycles contact AO & overhead ocean-sky GI visibility to indirect bounce!
          reflectedLight.indirectDiffuse *= cyclesAO * cyclesSky;
          reflectedLight.indirectSpecular *= cyclesAO * cyclesSky;
        ` : ''}`,
      )
      .replace(
        '#include <dithering_fragment>',
        `
        vec3 uwNormal = normalize( vUwWorldNormal );
        float uwSunMask = 1.0;
        ${hasCyclesLM ? `
          vec2 lmSampleUv2 = uHasCyclesLM > 1.5
            ? vec2(
                clamp( 0.02 + 0.96 * ( ( vUwWorldPos.x + 44.0 ) / 88.0 ), 0.01, 0.99 ),
                clamp( 1.0 - ( 0.02 + 0.96 * ( ( vUwWorldPos.z + 52.0 ) / 78.0 ) ), 0.01, 0.99 )
              )
            : vCyclesUv1;
          vec3 cD2 = texture2D( tCyclesLM, lmSampleUv2 ).rgb;
          uwSunMask = smoothstep( 0.06, 0.72, cD2.r ) * mix( 0.3, 1.0, cD2.g );
        ` : ''}
        ${receivesShadows ? 'uwSunMask *= exposure;' : ''}
        vec3 lit = gl_FragColor.rgb;
        ${surface==='instrument'?`
          lit+=diffuseColor.rgb*mix(vec3(.067,.11,.127),vec3(.219,.17,.121),barrel)*(.56+.28*uwNormal.y+.25*exposure);
          lit*=.75+.3*scale+.21*noiseFine;
        `:''}
        ${surface==='lens'?`
          vec3 reflected=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
          float horizon=smoothstep(.54,.82,reflected.y);
          float rim=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
          float spark=pow(max(dot(reflected,uOceanSunDir),0.),68.);
          lit=lit*.52+vec3(.22,.035,.008)*(.26+.67*rim)+vec3(.26,.47,.51)*(.31*horizon+1.9*spark+.33*rim);
          gl_FragColor.a=clamp(.34+.49*rim+.15*horizon,.34,.96);
        `:''}
        ${swimmer ? `
          ${surface==='shark'?'lit /= 1. + .61*lit;':''}
          float bellyLight = smoothstep(.06,.94,-uwNormal.y);
          ${surface==='whale'? `
          // The broad underside receives dim blue fill from open water.
          lit *= 1.-.46*bellyLight;
          lit += diffuseColor.rgb*vec3(.009,.034,.059)*bellyLight;`
          : 'lit += diffuseColor.rgb*vec3(.024,.055,.064)*bellyLight;'}
          ${surface==='whale'||surface==='ray'||surface==='sharkEye'?`
          // The cornea picks up a reflection of the light above the animal.
          vec3 reflection = inverseTransformDirection(reflect(-normalize(vViewPosition), normal),viewMatrix);
          float glint = pow(max(.0,dot(reflection,uOceanSunDir)),36.);
          ${surface==='whale'?`
          float sky=smoothstep(.52,.9,reflection.y);
          float openLid=1.-smoothstep(.72,1.02,lid.y);
          lit+=eye*openLid*vec3(.21,.4,.48)*(.124*sky+.72*glint*glint*exposure);`:
          'lit += eye*vec3(.23,.41,.48)*(.58*glint+.12*smoothstep(.64,.96,reflection.y));'}`:''}
        ` : ''}
        ${surface==='wood'||shellBed? `
          float upLight=max(0.,uwNormal.y);
          vec3 fill=vec3(.11,.19,.23)*(.49+.40*upLight+.11*exposure);
          lit+=diffuseColor.rgb*fill${access ? '*hullSky' : ''};
          ${access?`
            lit *= (.66+.25*upLight+.4*grit.g);
          `:''}
          ${cargoItem ? 'lit *= (.48+.28*arm.r+.16*upLight)*(.39+.61*smoothstep(0.,.052,gap));' : ''}
          lit=lit/(1.+lit*1.35);
        `:''}
        ${
          surface === 'coral'
            ? `
          // Sand bounce through thin tips and a little warm tissue scattering.
          lit += diffuseColor.rgb * vec3(0.15,0.094,0.070) * (0.48 + 0.52*uwSunMask);
        `
            : ''
        }
        ${surface==='wood' ? 'lit *= seatShade(vUwWorldPos);' : ''}
        gl_FragColor.rgb = applyBeerLambertWater(lit, vUwWorldPos, uwNormal, uwSunMask*uCausticBoost);
        #include <dithering_fragment>`,
      );
  };
  patchReefBounceMaterial(mat);
  mat.needsUpdate = true;
}

export function createOceanBackdropDome(uniforms: OceanUniforms): THREE.Mesh {
  const geo = new THREE.SphereGeometry(180, 48, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uOceanTime: uniforms.uTime,
      uOceanSunDir: uniforms.uSunDir,
      uOceanCamDepth: uniforms.uCamDepth,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDir = normalize(wp.xyz - cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      ${OCEAN_OPTICS_GLSL}
      void main() {
        vec3 dir = normalize(vDir);
        vec3 col = computeWaterScatterColor(dir, uOceanCamDepth, uOceanSunDir, 220.);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

export function createSnellsWindowSurface(uniforms: OceanUniforms): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(260, 260, 202, 202);
  geo.rotateX(Math.PI * 0.5);

  const mat = new THREE.ShaderMaterial({
    side: THREE.FrontSide,
    transparent: false,
    uniforms: {
      uOceanTime: uniforms.uTime,
      uOceanSunDir: uniforms.uSunDir,
      uOceanCamDepth: uniforms.uCamDepth,
    },
    vertexShader: /* glsl */ `
      uniform float uOceanTime;
      varying vec3 vWorldPos;
      ${SWELL_GLSL}
      void main() {
        vec3 pos = position;
        pos.y += swell(pos.xz, uOceanTime);
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorldPos;
      ${OCEAN_OPTICS_GLSL}

      // Four travelling waves per band. The magnitude of each wave vector
      // sets its angular frequency under gravity and surface tension.
      vec2 chop(vec2 p, vec2 footprint, float t, vec4 kx, vec4 kz, vec4 phase, vec4 steepness) {
        vec4 k = sqrt(kx*kx+kz*kz);
        vec4 omega = sqrt(k*(9.81+.000073*k*k));
        vec4 a = p.x*kx + p.y*kz + phase;
        // Integrate out waves finer than a pixel in their own direction.
        vec4 coverage = 1.-smoothstep(vec4(1.04),vec4(3.79),abs(kx)*footprint.x+abs(kz)*footprint.y);
        // Average the slope during a short exposure. Include the
        // orbital motion carrying the short waves across the crests.
        vec4 span = .010 * (omega + .24*k);
        // Concentrate the wave energy in the swell. A sheltered reef has
        // much less short chop than the exposed ocean.
        steepness *= inversesqrt(1.+.046*k);
        vec4 g = coverage*steepness*(sin(span)/span)*cos(a+omega*t)/k;
        return vec2(dot(g,kx),dot(g,kz));
      }

      vec3 surfaceNormal(vec2 p, float t, float dist) {
        // Match the long-wave gradient to the displaced mesh in world space.
        vec3 phase = swellPhase(p,t);
        vec3 longSlope = cos(phase)*vec3(.26,.14,.06);
        vec2 grad = vec2(dot(longSlope,vec3(.28,-.44,.88)),dot(longSlope,vec3(.19,.38,-.64)));
        // Shorter waves ride on the horizontal motion of the swell.
        vec2 q = p - .39*vec2(dot(longSlope,vec3(.83,-.76,.81)),dot(longSlope,vec3(.56,.65,-.59)));
        // The wave trains meet a shear current. Bend the individual
        // fronts so their intersections do not form a regular lattice.
        q += .125*sin(mat2(2.45,1.98,-1.7,2.71)*q + vec2(-.69,.93)*t + sin(q.yx*1.67+.41*t));
        // Currents bend the metre-scale waves over several crests. Nearby
        // wave trains also spread out in direction and interfere in groups.
        vec2 drift = q + vec2(.10,-.06)*t;
        q += .29*sin(mat2(.78,-.41,.33,.92)*drift+1.15*sin(mat2(-.55,.62,.74,.37)*drift));
        // Forward scattering widens the light bundle along the water path.
        // Filter the unresolved slopes together with the pixel footprint.
        vec2 pixel = fwidth(q);
        float spread = .00018*dist*dist;
        vec2 footprint = sqrt(pixel*pixel + spread*spread);
        vec2 wind = chop(q,footprint,t,vec4(2.7,-3.1,5.2,8.9),vec4(1.15,3.2,4.6,-1.7),
                        vec4(2.2,.4,3.2,1.04),vec4(.098,.075,.072,.065));
        wind += chop(q,footprint,t,vec4(.96,8.0,15.2,-7.37),vec4(6.13,-6.84,1.42,16.83),
                     vec4(3.09,5.71,1.85,.02),vec4(.061,.059,.069,.051));
        wind += chop(q,footprint,t,vec4(1.87,2.77,-3.19,5.86),vec4(1.19,-1.23,1.95,2.84),
                     vec4(.83,2.4,5.31,4.94),vec4(.058,.065,.054,.046));
        // A broad directional spectrum keeps long crests from becoming
        // parallel stripes once scattering filters the short waves. Transfer
        // energy between packets as they cross in the moving swell.
        vec2 pack = drift + .61*sin(phase.xy+.58*sin(phase.yz));
        vec2 back = chop(pack,footprint,t,vec4(1.32,-1.74,2.86,-.58),vec4(-1.67,-.39,.13,2.38),
                         vec4(1.21,4.35,1.68,3.02),vec4(.077,.061,.068,.054));
        back += chop(pack,footprint,t,vec4(-2.46,.69,1.53,-1.81),vec4(1.37,1.35,-2.72,-2.09),
                     vec4(5.32,.72,4.93,2.54),vec4(.058,.042,.048,.053));
        float crossing = .42+.21*sin(phase.z+.48*phase.y)+.11*cos(phase.x-.31*phase.z);
        vec2 slope = sqrt(1.-crossing)*wind + sqrt(crossing)*back;
        float blur = smoothstep(.055,.65,spread);
        grad += (1.57-.76*blur)*slope;
        q -= .085 * wind + .031*sin(q.yx*8.4+t*1.46+1.04*sin(q*4.2-t*.62));
        vec2 creases = chop(q,footprint,t,vec4(21.5,11.2,32.5,-34.61),vec4(7.1,21.9,-10.9,24.19),
                          vec4(.37,1.4,3.96,2.57),vec4(.06,.038,.052,.038));
        creases += chop(q,footprint,t,vec4(47.8,-17.73,57.9,34.6),vec4(11.3,46.4,-29.3,61.2),
                        vec4(2.51,1.48,.41,4.09),vec4(.049,.031,.042,.029));
        grad += 1.17*creases;
        q -= .021 * creases;
        grad += 1.02*chop(q,footprint,t,vec4(88.6,85.7,-85.1,126.5),vec4(-17.7,68.2,104.9,-63.3),
                    vec4(.8,2.81,4.55,5.24),vec4(.034,.032,.033,.032));
        grad += 1.02*chop(q,footprint,t,vec4(125.5,-24.9,201.9,276.1),vec4(112.7,202.4,-115.3,139.2),
                    vec4(4.08,.95,2.18,1.47),vec4(.026,.025,.021,.018));
        return normalize(vec3(grad.x,-1.,grad.y));
      }

      void main() {
        vec3 toSurf = vWorldPos - cameraPosition;
        float dist = length(toSurf);
        vec3 V = toSurf / max(dist, 0.0001);
        vec3 N = surfaceNormal(vWorldPos.xz,uOceanTime,dist);
        float cosTheta = clamp(dot(-V, N), 0.0, 1.0);
        float sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));

        // At the water-air boundary the transmitted ray vanishes at
        // sin(theta) = 1 / 1.333. Account for roughness within a pixel.
        float edge = mix(.047,.079,smoothstep(.006,.088,length(fwidth(vWorldPos.xz))))
                   + .096*smoothstep(16.,53.,dist);
        float snellTrans = 1. - smoothstep(.75-1.07*edge,.75+.86*edge,sinTheta);
        float cosAir = sqrt(max(.037,1.-1.333*1.333*sinTheta*sinTheta));
        float rs = (1.333*cosTheta-cosAir)/max(.001,1.333*cosTheta+cosAir);
        float rp = (cosTheta-1.333*cosAir)/max(.001,cosTheta+1.333*cosAir);
        float fresnel = .5*(rs*rs+rp*rp);

        vec3 skyDir = refract(V,N,1.333);
        if(dot(skyDir,skyDir)<.1)skyDir=normalize(V+N*cosTheta);
        // uOceanSunDir already describes the light below the interface.
        // Recover the incident direction in air for the refracted sky.
        vec2 air = 1.333*uOceanSunDir.xz;
        vec3 airSun = vec3(air.x,sqrt(max(.0,1.-dot(air,air))),air.y);
        float sunDot = clamp(dot(skyDir,airSun),0.,1.);
        vec3 skyCol = mix(vec3(0.32, 0.84, 0.98), vec3(0.14, 0.52, 0.86), clamp(skyDir.y, 0.0, 1.0)) * 1.4;
        // A soft broken cloud field is refracted by the moving surface.
        vec2 sky = skyDir.xz/(.27+max(0.,skyDir.y)) + vec2(.003,-.001)*uOceanTime;
        float cloud = surfaceLight(sky*11.,0.)*.66+.34*surfaceLight(sky*29.,0.);
        skyCol = mix(skyCol,vec3(1.15,1.44,1.57),.54*smoothstep(.48,.79,cloud));
        skyCol += vec3(1.0, 0.96, 0.86) * pow(sunDot, 8.0) * 1.85;
        skyCol += vec3(1.0, 0.99, 0.92) * pow(sunDot, 85.0) * 5.8;
        // Resolve the bright solar image through the moving wave facets.
        // As more facets fit in a pixel the highlight widens and softens.
        float spread = smoothstep(0.,.16,length(fwidth(vWorldPos.xz)));
        // Unresolved slopes scatter the incident solar disc into a wider
        // lobe. Conserve its integrated energy as the footprint grows.
        float cutoff = mix(770.,230.,spread) / (1.+6.*smoothstep(18.,57.,dist));
        skyCol += vec3(1.,1.,.96)*(.061*cutoff)*exp(cutoff*(sunDot-1.));

        vec3 reflDir = reflect(V, N);
        vec3 tirCol = computeWaterScatterColor(reflDir, uOceanCamDepth, uOceanSunDir, 220.) * 1.25;
        vec3 H = normalize(-V - uOceanSunDir);
        float specRipple = pow(max(dot(N, H), 0.0), 34.0);
        tirCol += vec3(0.36, 0.85, 0.98) * specRipple * 0.6;
        float snellRim = exp(-pow(abs(sinTheta - 0.72) * 10.0, 2.0));
        tirCol += vec3(0.24, 0.74, 0.90) * snellRim * 0.45;

        // Break up skylight on facets facing the bright part of the sky.
        vec3 skyOpening = normalize(vec3(-.23,.58,-1.));
        float opening = max(0.,dot(V,skyOpening));
        float light = pow(opening,32.);
        float shard = pow(max(0.,dot(skyDir,skyOpening)),14.);
        float glint = pow(max(0.,dot(reflDir,normalize(vec3(-.23,-.48,-1.)))),28.);
        tirCol += vec3(.26,.78,.91)*glint*pow(opening,9.);
        light *= .89+1.24*shard;
        skyCol += light*vec3(7.0,9.4,12.8);
        vec3 surfCol = mix(tirCol*(.49+light), skyCol, snellTrans * (1.0 - fresnel));

        float depthDensity = mix(0.92, 1.42, clamp(uOceanCamDepth / 30.0, 0.0, 1.0));
        vec3 trans = exp(-dist * vec3(0.085, 0.066, 0.058) * depthDensity);
        vec3 scat = computeWaterScatterColor(V, uOceanCamDepth, uOceanSunDir, dist);
        gl_FragColor = vec4(surfCol * trans + scat * (1.0 - trans), 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0;
  mesh.frustumCulled = false;
  return mesh;
}

export interface OceanAtmosphere {
  group: THREE.Group;
  spawnDashBubbles: (origin: THREE.Vector3, forward: THREE.Vector3, count?: number) => void;
  update: (time: number, dt: number, camPos: THREE.Vector3) => void;
}

/**
 * 3-Layer Real Underwater Particulate Depth System:
 * 1. Close-up macro bokeh silt/plankton (0.3m .. 5m from lens)
 * 2. Mid-water suspended organic marine snow (4m .. 20m)
 * 3. Refractive rising micro-bubbles from shipwreck vents & fast tail-beats
 * (Note: Volumetric god-rays are now true raymarched light shafts in aaa-post.ts -> ZERO flat billboard planes!)
 */
export function createOceanAtmosphere(uniforms: OceanUniforms, flow: ReturnType<typeof swimmerFlow>): OceanAtmosphere {
  const group = new THREE.Group();
  group.name = 'OceanAtmosphere';

  let seed = 429183;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const makeParticleLayer = (
    count: number,
    boxSize: number,
    sizeScale: number,
    opacityScale: number,
    warmTint: THREE.Color,
  ) => {
    const pos = new Float32Array(count * 3);
    const sd = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      pos[i * 3 + 0] = (rnd() - 0.5) * boxSize;
      pos[i * 3 + 1] = (rnd() - 0.5) * boxSize;
      pos[i * 3 + 2] = (rnd() - 0.5) * boxSize;
      sd[i * 4 + 0] = rnd() * Math.PI * 2;
      sd[i * 4 + 1] = 0.4 + rnd() * 1.1;
      sd[i * 4 + 2] = 0.45 + rnd() * 1.4;
      sd[i * 4 + 3] = rnd();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(sd, 4));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        ...flow.uniforms,
        uTime: uniforms.uTime,
        uCamPos: { value: new THREE.Vector3() },
        uBoxSize: { value: boxSize },
        uSizeScale: { value: sizeScale },
        animals: uniforms.visitors,
        sunDepth: uniforms.sunDepth,
        uOceanSunDir: uniforms.uSunDir,
        uOpacity: { value: opacityScale },
        uColor: { value: warmTint },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;

        uniform vec3 uCamPos;
        uniform float uBoxSize;
        uniform float uSizeScale;
        uniform vec3 uOceanSunDir;
        ${REEF_SHADOW_GLSL}
        ${SWIMMER_SHADOW_GLSL}
        ${FLOW_GLSL}
        ${SWELL_GLSL}
        uniform float uOpacity;
        uniform float uPixelRatio;
        varying float vAlpha;
        varying float vBokeh;
        varying vec2 vAxis;

        void main() {
          vec3 p = position;
          p.x += sin(uTime * 0.24 * aSeed.y + aSeed.x) * 0.42;
          p.y += cos(uTime * 0.17 * aSeed.y + aSeed.x * 1.9) * 0.30 - uTime * 0.032 * aSeed.y;
          p.z += sin(uTime * 0.21 * aSeed.y + aSeed.x * 2.5) * 0.42;

          vec3 rel = mod(p - uCamPos + uBoxSize * 0.5, uBoxSize) - uBoxSize * 0.5;
          // Evaluate the tiling envelope before displacement. Recycled
          // particles must still be invisible when their cell changes.
          float envelope = 1.-smoothstep(uBoxSize*.30,uBoxSize*.48,length(rel));
          vec3 water = displaceWater(uCamPos+rel);
          rel += water;
          vec3 worldP = uCamPos + rel;

          float belowSurf = 1.0 - smoothstep(-0.45, 0.0, worldP.y);
          float dist = length(rel);
          float edgeFade = envelope * smoothstep(.76, 1.91, dist);
          float depthFade = exp(-max(0.0, -worldP.y) * 0.034);
          float stir = smoothstep(.008,.51,length(water));
          float spin = uTime*(.76+1.06*aSeed.y)+aSeed.x+3.9*stir;
          float glint = .31 + .68*abs(sin(spin)*cos(.67*spin+aSeed.w*12.));
          float sunward = max(0.,dot(rel/max(.01,dist),uOceanSunDir));
          glint *= 1.+1.86*pow(sunward,10.);
          float visibility = movingShade(worldP) * reefSun(worldP,uOceanSunDir);
          float focus = surfaceLight(sunFootprint(worldP,uOceanSunDir),uTime);
          // Scattered light still reaches the shaded side of a large animal.
          float light = .25 + visibility*(.37+1.03*focus);
          float flake = mix(.66,2.34,smoothstep(.39,1.,aSeed.w));
          vAlpha = belowSurf * edgeFade * depthFade * glint * uOpacity * light * flake;

          vec4 mv = viewMatrix * vec4(worldP, 1.0);
          float z = max(0.75, -mv.z);
          vBokeh = 1.0 - smoothstep(0.9, 2.6, z);
          vAxis = vec2(cos(spin),sin(spin)) * (.25+.64*aSeed.y) * (1.-vBokeh);
          float bokehExpand = mix(1.0, 1.75, vBokeh);
          // Spread the projected energy over the lens footprint. Unresolved
          // particles otherwise blink between single bright pixels as we swim.
          float size = min(11.,uSizeScale*aSeed.z*bokehExpand*uPixelRatio/z);
          float area = size*size;
          gl_PointSize = sqrt(area + 6.25);
          vAlpha *= area/(area+6.25);
          vAlpha /= 1.+1.18*vAlpha;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vAlpha;
        varying float vBokeh;
        varying vec2 vAxis;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r = length(vec3(c,dot(c,vAxis))) * 2.0;
          if (r > 1.0) discard;
          // Soft translucent optical bokeh ring when near lens, fine crisp backlit marine-snow fleck at distance
          float nearDisc = (1.0 - smoothstep(0.58, 1.0, r)) * (0.32 + 0.14 * smoothstep(0.25, 0.82, r));
          float farSpeck = exp(-r * r * 3.4);
          float shape = mix(farSpeck, nearDisc, vBokeh);
          float a = shape * vAlpha;
          gl_FragColor = vec4(uColor, a);
        }
      `,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    group.add(pts);
    return mat;
  };

  // Layer 1: Close macro bokeh plankton/silt (drifts right past GoPro dome port!)
  const closeMat = makeParticleLayer(5140, 11.5, 3.4, 0.33, new THREE.Color(0.78, 0.96, 0.99));
  // Layer 2: Wide mid-water suspended marine snow catching sunlight down into the abyss
  const midMat = makeParticleLayer(13200, 28.0, 5.6, 0.31, new THREE.Color(0.62, 0.92, 1.0));

  // Layer 3: Dynamic rising silver micro-bubbles
  const maxBubbles = 320;
  const bPos = new Float32Array(maxBubbles * 3);
  const bVel = new Float32Array(maxBubbles * 3);
  const bSize = new Float32Array(maxBubbles);
  const bLife = new Float32Array(maxBubbles);
  for (let i = 0; i < maxBubbles; i++) {
    bLife[i] = 0;
    bPos[i * 3 + 1] = 100;
  }
  let bubbleCursor = 0;

  const bubbleGeo = new THREE.BufferGeometry();
  const bubblePosAttr = new THREE.BufferAttribute(bPos, 3).setUsage(THREE.DynamicDrawUsage);
  const bubbleSizeAttr = new THREE.BufferAttribute(bSize, 1).setUsage(THREE.DynamicDrawUsage);
  bubbleGeo.setAttribute('position', bubblePosAttr);
  bubbleGeo.setAttribute('aSize', bubbleSizeAttr);
  const bubbleMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      ...flow.uniforms,
      uTime: uniforms.uTime,
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      animals: uniforms.visitors,
      sunDepth: uniforms.sunDepth,
      uOceanSunDir: uniforms.uSunDir,
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      uniform float uPixelRatio;
      uniform vec3 uOceanSunDir;
      ${REEF_SHADOW_GLSL}
      ${SWIMMER_SHADOW_GLSL}
      ${FLOW_GLSL}
      varying vec2 vHighlight;
      varying vec3 vBubble;
      void main() {
        if (aSize<=0.) {
          gl_Position=vec4(2.,2.,2.,1.);
          gl_PointSize=1.;
          return;
        }
        vec3 p=position+displaceWater(position);
        vec4 mv=modelViewMatrix*vec4(p,1.);
        float dist=length(mv.xyz);
        float diameter=13.*aSize*uPixelRatio/max(.2,-mv.z);
        // Preserve projected area below a pixel. A hard one-pixel
        // highlight flickers and grows a halo after sharpening.
        gl_PointSize=clamp(diameter,3.,24.);
        float coverage=min(1.,diameter/gl_PointSize);
        float visibility=reefSun(p,uOceanSunDir)*movingShade(p);
        vec3 sun=mat3(viewMatrix)*uOceanSunDir;
        vec3 halfDir=sun-mv.xyz/max(dist,.001);
        vHighlight=halfDir.xy/max(.01,length(halfDir));
        float fade=exp(-dist*.083)*smoothstep(.09,.32,dist)*(1.-smoothstep(-.38,0.,p.y));
        vBubble=vec3(coverage*coverage*fade,visibility*exp(.044*p.y),smoothstep(2.,6.,diameter));
        gl_Position=projectionMatrix*mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vHighlight;
      varying vec3 vBubble;
      void main() {
        vec2 c=vec2(2.,-2.)*(gl_PointCoord-.5);
        float r=length(c);
        if(r>=1.)discard;
        float rim=smoothstep(.45,.88,r)*(1.-smoothstep(.88,1.,r));
        vec2 spot=c-vHighlight;
        float spec=exp(-dot(spot,spot)*12.)*vBubble.y;
        float glimmer=exp(-3.8*r*r)*(.32+.68*vBubble.y);
        float alpha=mix(glimmer,.03+.52*rim+.81*spec,vBubble.z);
        vec3 col=vec3(.24,.66,.84)*(.27+.86*vBubble.y)+vec3(1.,1.,.97)*spec;
        gl_FragColor=vec4(col,alpha*vBubble.x);
      }
    `,
  });
  const bubbles = new THREE.Points(bubbleGeo, bubbleMat);
  bubbles.frustumCulled = false;
  group.add(bubbles);

  let posDirty = false;
  let sizeDirty = false;
  const spawnBubble = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    life: number,
  ) => {
    const idx = bubbleCursor % maxBubbles;
    bubbleCursor++;
    bPos[idx * 3 + 0] = x;
    bPos[idx * 3 + 1] = y;
    bPos[idx * 3 + 2] = z;
    bVel[idx * 3 + 0] = vx;
    bVel[idx * 3 + 1] = vy;
    bVel[idx * 3 + 2] = vz;
    bSize[idx] = size;
    bLife[idx] = life;
    posDirty = true;
    sizeDirty = true;
  };

  let ventAccum = 0;

  return {
    group,
    spawnDashBubbles(origin, forward, count = 16) {
      for (let i = 0; i < count; i++) {
        spawnBubble(
          origin.x - forward.x * 0.25 + (Math.random() - 0.5) * 0.35,
          origin.y - forward.y * 0.25 + (Math.random() - 0.5) * 0.25,
          origin.z - forward.z * 0.25 + (Math.random() - 0.5) * 0.35,
          (Math.random() - 0.5) * 0.65 - forward.x * 0.4,
          0.65 + Math.random() * 1.1,
          (Math.random() - 0.5) * 0.65 - forward.z * 0.4,
          0.22 + Math.random() * 0.62,
          2.2 + Math.random() * 2.5,
        );
      }
    },
    update(time, dt, camPos) {
      closeMat.uniforms.uCamPos.value.copy(camPos);
      midMat.uniforms.uCamPos.value.copy(camPos);

      ventAccum += dt;
      if (ventAccum > 0.14) {
        ventAccum = 0;
        const ventA = Math.random() < 0.55;
        const vx = ventA ? 5.8 + (Math.random() - 0.5) * 2.2 : -5.6 + (Math.random() - 0.5) * 2.2;
        const vz = ventA ? -11.4 + (Math.random() - 0.5) * 2.0 : -5.0 + (Math.random() - 0.5) * 2.0;
        const vy = ventA ? -12.8 : -8.5;
        spawnBubble(
          vx,
          vy,
          vz,
          (Math.random() - 0.5) * 0.12,
          0.85 + Math.random() * 0.55,
          (Math.random() - 0.5) * 0.12,
          0.28 + Math.random() * 0.48,
          6.8,
        );
      }

      const velDrag = Math.exp(-dt * 2.5);
      for (let i = 0; i < maxBubbles; i++) {
        if (bLife[i] <= 0) continue;
        bLife[i] -= dt;
        const i3 = i * 3;
        bPos[i3 + 0] += (bVel[i3 + 0] + Math.sin(time * 4.5 + i) * 0.14) * dt;
        bPos[i3 + 1] += bVel[i3 + 1] * dt;
        bPos[i3 + 2] += (bVel[i3 + 2] + Math.cos(time * 3.8 + i * 1.3) * 0.14) * dt;
        bVel[i3 + 0] *= velDrag;
        bVel[i3 + 2] *= velDrag;
        posDirty = true;
        if (bPos[i3 + 1] >= -0.05 || bLife[i] <= 0) {
          bLife[i] = 0;
          bPos[i3 + 1] = 100;
          bSize[i] = 0;
          sizeDirty = true;
        }
      }
      if (posDirty) {
        bubblePosAttr.needsUpdate = true;
        posDirty = false;
      }
      if (sizeDirty) {
        bubbleSizeAttr.needsUpdate = true;
        sizeDirty = false;
      }
    },
  };
}
