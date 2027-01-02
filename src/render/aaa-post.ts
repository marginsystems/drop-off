import { waterLight, WATER_LIGHT_GLSL } from './water-light.ts';
import { SWELL_GLSL, WATER_SCATTER_GLSL, type OceanUniforms } from './ocean-optics.ts';
import { breath, loading } from '../load-times.ts';
import { warmUp } from './warm-up.ts';
import { LOOK } from '../phone.ts';
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

// 16-sample Halton(2, 3) low-discrepancy sub-pixel jitter sequence for true zero-shimmer TAA!
const HALTON_16: Array<[number, number]> = [
  [0.5, 0.333333], [0.25, 0.666667], [0.75, 0.111111], [0.125, 0.444444],
  [0.625, 0.777778], [0.375, 0.222222], [0.875, 0.555556], [0.0625, 0.888889],
  [0.5625, 0.037037], [0.3125, 0.37037], [0.8125, 0.703704], [0.1875, 0.148148],
  [0.6875, 0.481481], [0.4375, 0.814815], [0.9375, 0.259259], [0.03125, 0.592593],
];

/**
 * Integrate light along the visible water path before temporal filtering.
 */
function createVolumeAndAOMaterial(
  sceneTex: THREE.Texture,
  depthTex: THREE.DepthTexture,
  bioTex: THREE.Texture,
  sunDir: THREE.Vector3,
  lightField: THREE.Texture,
  width: number,
  height: number,
  near: number,
  far: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tDiffuse: { value: sceneTex },
      tDepth: { value: depthTex },
      tBio: { value: bioTex },
      uInvViewProj: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      lightField: { value: lightField },
      uResolution: { value: new THREE.Vector2(width, height) },
      uNear: { value: near },
      uFar: { value: far },
      uTime: { value: 0 },
      uCamDepth: { value: 6.0 },
      uFrameIdx: { value: 0 },
      uBioStrength: { value: 0.0 },
      uScanRadius: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      #include <packing>
      uniform sampler2D tDiffuse;
      uniform sampler2D tDepth;
      uniform sampler2D tBio;
      uniform mat4 uInvViewProj;
      uniform vec3 uCamPos;
      uniform vec3 uSunDir;
      uniform vec2 uResolution;
      uniform float uNear;
      uniform float uFar;
      uniform float uTime;
      uniform float uCamDepth;
      uniform float uFrameIdx;
      uniform float uBioStrength;
      uniform float uScanRadius;
      varying vec2 vUv;

      float linearDepth(vec2 uv) {
        float d = texture2D(tDepth, uv).x;
        return -perspectiveDepthToViewZ(d, uNear, uFar);
      }

      // Interleaved Gradient Noise (Jorge Jimenez) -> ideal for TAA temporal convergence!
      float ign(vec2 p) {
        vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
        return fract(magic.z * fract(dot(p, magic.xy)));
      }

      ${SWELL_GLSL}
      #define uOceanTime uTime
      ${WATER_SCATTER_GLSL}
      ${WATER_LIGHT_GLSL}
      float shaftDensity(vec3 wp, float t) {
        vec2 p = sunFootprint(wp,uSunDir);
        float focus = surfaceLight(p,t);
        float streak = sin(dot(p,vec2(8.7,-3.6))+sin(p.y*3.2+t*.47)*2.2+t*.73);
        float shafts = smoothstep(0.46,0.89,focus+.059*streak+.031*sin(dot(p,vec2(13.,11.7))+t*.6));
        return (0.022+shafts*shafts*1.32)*(1.0-smoothstep(-0.4,0.0,wp.y));
      }

      void main() {
        vec3 col = texture2D(tDiffuse, vUv).rgb;
        float rawDepth = texture2D(tDepth, vUv).x;
        float z0 = -perspectiveDepthToViewZ(rawDepth, uNear, uFar);

        // Pair opposite samples. A sloped face gets closer on one side
        // and recedes on the other. A crevice rises on both sides.
        if (rawDepth < .9992 && z0 < 21.) {
          float radiusPx=clamp(uResolution.y*.070/max(z0,.8),3.,36.);
          float rot=ign(gl_FragCoord.xy+vec2(uFrameIdx*17.,uFrameIdx*31.))*3.141593;
          float occ=0.;
          for(int i=0;i<4;i++) {
            float a=rot+float(i)*.785398;
            float r=.30+.70*fract(float(i)*.618034);
            vec2 d=vec2(cos(a),sin(a))*r*radiusPx/uResolution;
            vec2 dz=z0-vec2(linearDepth(vUv+d),linearDepth(vUv-d));
            vec2 weight=1.-smoothstep(.074,.59,abs(dz));
            vec2 rise=dz+min(vec2(0.),dz.yx)*weight.yx;
            occ+=dot(weight,smoothstep(.004+.008*r,.037+.023*r,rise));
          }
          // Avoid darkening the in-scattered light in front of a distant wall.
          float transmission=exp(-.079*z0-.235*max(0.,z0-7.));
          col*=1.-.083*occ*transmission*(1.-smoothstep(15.,21.,z0));
        }

        // Integrate sunlight along the water column up to the visible surface.
        vec4 ndc = vec4(vUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
        vec4 wpEnd = uInvViewProj * ndc;
        wpEnd /= max(abs(wpEnd.w), 1e-5) * sign(wpEnd.w + 1e-9);

        vec3 rayVec = wpEnd.xyz - uCamPos;
        float worldDist = length(rayVec);
        float rayLen = min(worldDist, 28.0);
        vec3 rayDir = rayVec / max(worldDist, 1e-4);

        float sunCos = clamp(dot(rayDir,uSunDir),1e-4,1.);
        float sunCos2 = sunCos * sunCos;
        float sunCos4 = sunCos2 * sunCos2;
        float sunCos5 = sunCos4 * sunCos;
        float sunCos10 = sunCos5 * sunCos5;
        float sunCos20 = sunCos10 * sunCos10;
        // Mie/Henyey-Greenstein forward scattering + keep downward close reef shadows rich & crisp!
        float phase = 0.57 + pow(sunCos, 2.5) * 1.15 + sunCos10 * 1.45;
        // Forward scattering is strongest along the refracted sunlight.
        // Keep some narrow structure even after a long descent.
        float forward = sunCos20 * sunCos20 * sunCos2;
        float upBoost = mix(0.26, 1.32, smoothstep(-0.45, 0.35, rayDir.y));

        float jitter = mix(.5,ign(gl_FragCoord.xy + vec2(uFrameIdx * 11.3, uFrameIdx * 23.7)),.62);
        const int STEPS = ${LOOK.waterLight.steps};
        float stepLen = rayLen / float(STEPS);
        vec3 scatterAcc = vec3(0.0);
        vec3 radiance = vec3(0.);
        // The surface shaders already attenuate the returning light.
        // Integrate only the missing direct component of the haze.
        float depthDensity = mix(.76,1.52,clamp((uCamDepth+max(0.,-wpEnd.y))*.5/26.,0.,1.));
        vec3 extinction = vec3(.134,.068,.049)*depthDensity;
        vec3 segment = exp(-stepLen*extinction);
        vec3 weight = 1.-segment;
        vec3 blocked = vec3(0.);

        for (int s = 0; s < STEPS; s++) {
          float distS = (float(s) + jitter) * stepLen;
          // Start volumetric light shafts past 2.2m so near-field boulders & Cycles shadows stay razor-crisp!
          float nearClear = smoothstep(1.8, 7.5, distS);
          vec3 sampleP = uCamPos + rayDir * distS;
          float light = waterSun(sampleP,uSunDir);
          blocked += weight*(1.-light);
          weight *= segment;
          float d = shaftDensity(sampleP, uTime)*light;
          float depthS = max(0.0, -sampleP.y);
          vec3 waterTint = vec3(0.23, 0.96, 1.0) * exp(-depthS * vec3(0.110, 0.030, 0.014));
          // The narrow, forward lobe persists further down the water column.
          vec2 falloff = exp(-depthS*vec2(.08,.036));
          float transToCam = exp(-distS * 0.068);
          scatterAcc += waterTint * d * falloff.x * nearClear * transToCam * stepLen;
          // Near-camera suspended matter contributes to the forward lobe,
          // even with only a short column of water above the observer.
          float forwardLight = (.021*light+.77*d*falloff.y)*transToCam;
          radiance += forwardLight*waterTint*stepLen;
        }

        if (blocked.x + blocked.y + blocked.z > 1e-5) {
          vec3 haze = computeWaterScatterColor(rayDir, uCamDepth, uSunDir, worldDist);
          col -= .72 * min(col, haze * blocked);
        }

        float abyssFade = exp(-max(0.0, uCamDepth - 4.0) * 0.045);
        col += scatterAcc * phase * upBoost * abyssFade * .066;
        col += radiance * (.074 * sunCos5 + .57 * forward);

        // 3. LORENZINI BIO-SPECTRAL / X-RAY ELECTRORECEPTION VISION (Shark Ampullae 5 nV/cm + Gecko Multifocal Night Optics!)
        if (uBioStrength > 0.005 || uScanRadius > 0.01) {
          float solidMask = step(rawDepth, 0.9992);
          // 4-tap depth-gradient X-Ray structural silhouette edge detection (reveals ship ribs, corals & drop-off in pitch dark!)
          vec2 txl = 1.0 / uResolution;
          float zL = linearDepth(clamp(vUv - vec2(txl.x, 0.0), vec2(0.002), vec2(0.998)));
          float zR = linearDepth(clamp(vUv + vec2(txl.x, 0.0), vec2(0.002), vec2(0.998)));
          float zU = linearDepth(clamp(vUv + vec2(0.0, txl.y), vec2(0.002), vec2(0.998)));
          float zD = linearDepth(clamp(vUv - vec2(0.0, txl.y), vec2(0.002), vec2(0.998)));
          float edgeRaw = (abs(zL - zR) + abs(zU - zD)) / max(z0 * 0.14, 0.18);
          float depthEdge = clamp(smoothstep(0.18, 1.35, edgeRaw), 0.0, 1.0) * solidMask;

          // 3D bathymetric topographic contour rings across every coral head, rock & sunken galleon timber!
          float topoY = smoothstep(0.955, 0.998, abs(sin(wpEnd.y * 8.0 + uTime * 0.25))) * solidMask;
          float distAtten = exp(-worldDist * 0.045);

          // Razor-crisp holographic 3D spherical EM Sonar Sweep Line across world depth!
          float scanRing = 0.0;
          if (uScanRadius > 0.01) {
            float dRing = abs(worldDist - uScanRadius);
            scanRing = exp(-dRing * dRing * 12.0) * solidMask * (1.0 - smoothstep(26.0, 38.0, uScanRadius));
          }

          // Velvety obsidian-indigo multifocal night-spectral optics (ZERO striped background banding!)
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          vec3 nightVision = mix(vec3(0.0025, 0.0085, 0.026), vec3(0.022, 0.115, 0.245), clamp(luma * 1.65, 0.0, 1.0));
          // Electric cyan-teal X-Ray structural silhouette edges + crisp bathymetric micro-contours!
          nightVision += vec3(0.06, 0.68, 1.05) * depthEdge * distAtten * 1.05;
          nightVision += vec3(0.04, 0.44, 0.76) * topoY * 0.32 * distAtten;

          // Composite real-time X-Ray Thermal Organism Signatures (Great White molten heart, Manta, Turtle, Octopus, EM Beacons!)
          vec3 bioGlow = texture2D(tBio, vUv).rgb;
          col = mix(col, nightVision, uBioStrength);
          col += bioGlow * uBioStrength * 1.25;
          col += vec3(0.14, 0.85, 1.25) * scanRing * (0.68 + depthEdge * 1.25);
        }

        // GLSL ES 1.00 portable NaN/Inf clamp before TAA & Bloom!
        if (!(col.r >= 0.0 && col.r < 64.0)) col.r = 0.0;
        if (!(col.g >= 0.0 && col.g < 64.0)) col.g = 0.0;
        if (!(col.b >= 0.0 && col.b < 64.0)) col.b = 0.0;
        col = clamp(col, vec3(0.0), vec3(24.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Pass 2: True Unreal-5-Style Temporal Anti-Aliasing (TAA) with YCoCg 3x3 Variance Clipping!
 * Obliterates edge/normal/specular shimmer AND temporally denoises the volumetric god-rays & SSAO!
 */
function createTAAMaterial(width: number, height: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tCurrent: { value: null },
      tHistory: { value: null },
      tDepth: { value: null },
      uInvViewProj: { value: new THREE.Matrix4() },
      uPrevViewProj: { value: new THREE.Matrix4() },
      uResolution: { value: new THREE.Vector2(width, height) },
      uResetHistory: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tCurrent;
      uniform sampler2D tHistory;
      uniform sampler2D tDepth;
      uniform mat4 uInvViewProj;
      uniform mat4 uPrevViewProj;
      uniform vec2 uResolution;
      uniform float uResetHistory;
      varying vec2 vUv;

      vec3 rgbToYCoCg(vec3 c) {
        return vec3(
          0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
          0.5 * c.r - 0.5 * c.b,
          -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
        );
      }

      vec3 yCoCgToRgb(vec3 y) {
        return vec3(
          y.x + y.y - y.z,
          y.x + y.z,
          y.x - y.y - y.z
        );
      }

      // Reinhard tonemap weight for HDR-safe temporal blending (Karis 2014!)
      vec3 tonemapWeight(vec3 c) {
        return c / (1.0 + max(c.r, max(c.g, c.b)));
      }
      vec3 untonemapWeight(vec3 c) {
        return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.001);
      }

      void main() {
        vec3 currRgb = texture2D(tCurrent, vUv).rgb;
        if (uResetHistory > 0.5) {
          gl_FragColor = vec4(currRgb, 1.0);
          return;
        }

        // Reproject via exact UN-JITTERED matrices
        float depth = texture2D(tDepth, vUv).x;
        vec4 ndc = vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        vec4 wp = uInvViewProj * ndc;
        wp /= max(abs(wp.w), 1e-5) * sign(wp.w + 1e-9);
        vec4 prevClip = uPrevViewProj * wp;
        vec2 prevUv = (prevClip.xy / max(abs(prevClip.w), 1e-5)) * 0.5 + 0.5;

        if (prevUv.x < 0.002 || prevUv.x > 0.998 || prevUv.y < 0.002 || prevUv.y > 0.998) {
          gl_FragColor = vec4(currRgb, 1.0);
          return;
        }

        // 3x3 Neighborhood YCoCg Variance Clipping (eliminates ghosting on moving fish & caustics!)
        vec2 texel = 1.0 / uResolution;
        vec3 currTM = tonemapWeight(currRgb);
        vec3 centerYcc = rgbToYCoCg(currTM);
        vec3 m1 = centerYcc;
        vec3 m2 = centerYcc * centerYcc;
        for (int dy = -1; dy <= 1; dy++) {
          for (int dx = -1; dx <= 1; dx++) {
            if (dx == 0 && dy == 0) continue;
            vec3 s = tonemapWeight(texture2D(tCurrent, clamp(vUv + vec2(dx, dy) * texel, vec2(0.001), vec2(0.999))).rgb);
            vec3 ycc = rgbToYCoCg(s);
            m1 += ycc;
            m2 += ycc * ycc;
          }
        }
        vec3 mean = m1 / 9.0;
        vec3 stdDev = sqrt(max(m2 / 9.0 - mean * mean, vec3(0.0)));
        float gamma = 0.86;
        vec3 boxMin = mean - stdDev * gamma;
        vec3 boxMax = mean + stdDev * gamma;

        vec3 histRgb = texture2D(tHistory, prevUv).rgb;
        vec3 old = rgbToYCoCg(tonemapWeight(histRgb));
        vec3 histYcc = clamp(old, boxMin, boxMax);
        vec3 clampedHist = yCoCgToRgb(histYcc);

        // The depth reprojection follows camera motion only. A moving
        // silhouette can reveal a very different colour at this pixel.
        // Reuse the current 3x3 footprint when history leaves that range.
        float contrast = stdDev.x/(.018+mean.x);
        float mismatch = length(old-histYcc)/(.012+stdDev.x);
        float unstable = smoothstep(.22,.64,contrast)*smoothstep(.18,1.3,mismatch);
        float velLen = length(vUv - prevUv);
        float blend = mix(.64,.14,smoothstep(.001,.015,velLen))*(1.-.87*unstable);
        currTM = mix(currTM,yCoCgToRgb(mean),.33*unstable);
        vec3 resolved = untonemapWeight(mix(currTM, clampedHist, blend));
        gl_FragColor = vec4(max(resolved, vec3(0.0)), 1.0);
      }
    `,
  });
}

/**
 * Pass 3: Dash motion blur + Real Underwater Distance Water-Scatter MTF Blur!
 */
function createShutterAndScatterMaterial(width: number, height: number, near: number, far: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null },
      uInvViewProj: { value: new THREE.Matrix4() },
      uPrevViewProj: { value: new THREE.Matrix4() },
      uResolution: { value: new THREE.Vector2(width, height) },
      uNear: { value: near },
      uFar: { value: far },
      uShutterScale: { value: 0.82 },
      uDashRush: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      #include <packing>
      uniform sampler2D tDiffuse;
      uniform sampler2D tDepth;
      uniform mat4 uInvViewProj;
      uniform mat4 uPrevViewProj;
      uniform vec2 uResolution;
      uniform float uNear;
      uniform float uFar;
      uniform float uShutterScale;
      uniform float uDashRush;
      uniform float uTime;
      varying vec2 vUv;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main() {
        float rawD = texture2D(tDepth, vUv).x;
        float linD = -perspectiveDepthToViewZ(rawD, uNear, uFar);
        vec3 baseCol = texture2D(tDiffuse, vUv).rgb;

        // 1. Subtle physical underwater water-column MTF scatter softness on distant objects (> 10m)
        float distBlur = smoothstep(3.5, 18.0, linD) * 1.18;
        if (distBlur > 0.15) {
          vec2 t = (1.0 / uResolution) * distBlur;
          vec3 blurAcc = baseCol * 0.40
            + texture2D(tDiffuse, clamp(vUv + vec2( t.x,  t.y), 0.002, 0.998)).rgb * 0.15
            + texture2D(tDiffuse, clamp(vUv + vec2(-t.x,  t.y), 0.002, 0.998)).rgb * 0.15
            + texture2D(tDiffuse, clamp(vUv + vec2( t.x, -t.y), 0.002, 0.998)).rgb * 0.15
            + texture2D(tDiffuse, clamp(vUv + vec2(-t.x, -t.y), 0.002, 0.998)).rgb * 0.15;
          baseCol = blurAcc;
        }

        // 2. Only fast bursts use camera motion blur.
        if (uDashRush < 0.03) {
          gl_FragColor = vec4(baseCol, 1.0);
          return;
        }
        vec4 ndc = vec4(vUv * 2.0 - 1.0, rawD * 2.0 - 1.0, 1.0);
        vec4 wp = uInvViewProj * ndc;
        wp /= max(abs(wp.w), 1e-5) * sign(wp.w + 1e-9);
        vec4 prevClip = uPrevViewProj * wp;
        vec2 prevUv = (prevClip.xy / max(abs(prevClip.w), 1e-5)) * 0.5 + 0.5;

        vec2 vel = (vUv - prevUv) * uShutterScale;
        vec2 fromCenter = vUv - 0.5;
        vel += fromCenter * uDashRush * 0.013 * smoothstep(0.08, 0.65, length(fromCenter));

        float speed = length(vel);
        if (speed < 0.001) {
          gl_FragColor = vec4(baseCol, 1.0);
          return;
        }
        float maxVel = 0.012;
        if (speed > maxVel) vel *= maxVel / speed;

        float jitter = hash12(gl_FragCoord.xy + fract(uTime * 19.3) * 83.0) - 0.5;
        vec3 acc = vec3(0.0);
        float totalW = 0.0;
        const int TAPS = 12;
        for (int i = 0; i < TAPS; i++) {
          float k = ((float(i) + 0.5 + jitter * 0.7) / float(TAPS)) - 0.5;
          vec2 suv = clamp(vUv + vel * k, vec2(0.002), vec2(0.998));
          float w = 1.0 - abs(k) * 1.1;
          acc += texture2D(tDiffuse, suv).rgb * w;
          totalW += w;
        }
        gl_FragColor = vec4(acc / totalW, 1.0);
      }
    `,
  });
}

// A one-pixel light meter keeps exposure history on the GPU. Sample the linear
// scene before bio-sense and bloom so neither can cause the camera to dim.
function createLightMeter(frame: THREE.Texture) {
  return new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      frameImage: { value: frame },
      lastReading: { value: null },
      seconds: { value: 0 },
      reset: { value: 1 },
    },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D frameImage, lastReading;
      uniform float seconds, reset;
      void main() {
        float sum = 0., weight = 0.;
        for (int y = 0; y < 8; y++) {
          for (int x = 0; x < 12; x++) {
            vec2 uv = (vec2(float(x), float(y)) + .5) / vec2(12., 8.);
            vec2 radius = uv - .5;
            float w = 1. / (1. + 8. * dot(radius, radius));
            vec3 rgb = texture2D(frameImage, uv).rgb;
            sum += w * log2(max(.001, dot(rgb, vec3(.22,.66,.12))));
            weight += w;
          }
        }
        float target = clamp(.55 * (log2(.056) - sum / weight), 0., 1.55);
        float old = texture2D(lastReading, vec2(.5)).r;
        float speed = old > target ? 3.4 : 1.55;
        float ev = reset > .5 ? target : mix(old, target, 1. - exp(-speed * seconds));
        gl_FragColor = vec4(ev, 0., 0., 1.);
      }
    `,
  });
}

/**
 * Pass 5: GoPro Underwater Dome-Port Fisheye Edge-Morphing + CAS Micro-Sharpening +
 * Documentary AgX Filmic Tone Mapping + Anti-Banding ISO Film Grain!
 */
function createDomePortFilmMaterial(width: number, height: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tDiffuse: { value: null },
      uResolution: { value: new THREE.Vector2(width, height) },
      uAspect: { value: width / Math.max(1, height) },
      uFisheye: { value: 0.0 },
      uExposure: { value: 1.15 },
      tMeter: { value: null },
      uTime: { value: 0.0 },
      uDanger: { value: 0.0 },
      uCamDepth: { value: 6.0 },
      uDashRush: { value: 0.0 },
      uBioStrength: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform vec2 uResolution;
      uniform float uAspect;
      uniform float uFisheye;
      uniform float uExposure;
      uniform sampler2D tMeter;
      uniform float uTime;
      uniform float uDanger;
      uniform float uCamDepth;
      uniform float uDashRush;
      uniform float uBioStrength;
      varying vec2 vUv;

      vec3 agxCurve(vec3 x) {
        vec3 x2 = x * x;
        vec3 x4 = x2 * x2;
        return + 15.5     * x4 * x2
               - 40.14    * x4 * x
               + 31.96    * x4
               - 6.868    * x2 * x
               + 0.4298   * x2
               + 0.1191   * x
               - 0.00232;
      }

      vec3 agxToneMap(vec3 color) {
        const mat3 m = mat3(
          0.842479062253094, 0.0423282422610123, 0.0423756549057051,
          0.0784335999999992, 0.878468636469772, 0.0784336,
          0.0792237451477643, 0.0791661274605434, 0.879142973793104
        );
        const mat3 mInv = mat3(
          1.19687900512017, -0.0528968517574562, -0.0529716355144438,
          -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
          -0.0990297440797205, -0.0989611768448433, 1.15107367264116
        );
        vec3 v = max(color, vec3(1e-6));
        v = m * v;
        v = clamp(log2(v), -12.47393, 4.026069);
        v = (v + 12.47393) / (4.026069 + 12.47393);
        v = agxCurve(v);
        v = mInv * v;
        float luma = dot(v, vec3(0.2126, 0.7152, 0.0722));
        v = pow(max(v, vec3(1e-4)), vec3(1.06));
        v = mix(vec3(luma), v, 1.16);
        v = (v - 0.33) * 1.08 + 0.33;
        return clamp(v, 0.0, 1.0);
      }

      vec2 domePortUv(vec2 uv, float k, float aspect) {
        vec2 p = uv * 2.0 - 1.0;
        vec2 pa = vec2(p.x * aspect * 0.62, p.y * 0.78);
        float r2 = dot(pa, pa);
        float barrel = 1.0 + k * (0.42 * r2 + 0.14 * r2 * r2);
        vec2 cPa = vec2(aspect * 0.62, 0.78);
        float cR2 = dot(cPa, cPa);
        float cBarrel = 1.0 + k * (0.42 * cR2 + 0.14 * cR2 * cR2);
        float zoomFit = 1.0 / (cBarrel * (1.0 + k * 0.09));
        vec2 warped = p * barrel * zoomFit;
        warped.x = mix(warped.x, warped.x * (0.94 + 0.16 * p.x * p.x), k * 0.52);
        return warped * 0.5 + 0.5;
      }

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main() {
        float dynK = uFisheye * (1.0 + uDashRush * 0.22);
        vec2 uv = domePortUv(vUv, dynK, uAspect);
        vec2 texel = 1.0 / uResolution;

        // Subtle Contrast-Adaptive Micro-Sharpening (restores razor-crisp rock detail after TAA!)
        vec3 c0 = texture2D(tDiffuse, uv).rgb;
        vec3 cN = texture2D(tDiffuse, clamp(uv + vec2(0.0, texel.y), 0.002, 0.998)).rgb;
        vec3 cS = texture2D(tDiffuse, clamp(uv - vec2(0.0, texel.y), 0.002, 0.998)).rgb;
        vec3 cE = texture2D(tDiffuse, clamp(uv + vec2(texel.x, 0.0), 0.002, 0.998)).rgb;
        vec3 cW = texture2D(tDiffuse, clamp(uv - vec2(texel.x, 0.0), 0.002, 0.998)).rgb;
        // Optical falloff at hard silhouettes. Retain fine surface detail
        // without a dark sharpening fringe against bright open water.
        vec3 localMean = .25*(cN+cS+cE+cW);
        // Contrast in dark water is relative. Include the centre so that
        // a bright stripe one pixel wide is never treated as flat colour.
        vec3 luma = vec3(.225,.67,.105);
        vec3 span = abs(cN-cS)+abs(cE-cW);
        float contrast=dot(span,luma);
        float isolated=abs(dot(c0-localMean,luma))/(.024+dot(c0+localMean,luma));
        float edge=max(smoothstep(.21,.96,contrast),smoothstep(.49,.89,isolated));
        vec3 sharp=max(vec3(0.),mix(c0,localMean,mix(-.17,.38,edge)));

        // Restrained dome-port optical chromatic dispersion + Gecko Multifocal Concentric Ring optics in Bio-Sense!
        vec2 p = vUv * 2.0 - 1.0;
        float r2 = dot(p, p);
        float rLen = sqrt(max(r2, 1e-5));
        float edgeMask = smoothstep(0.42, 1.55, r2);
        // Gecko Multifocal Concentric Ring optics strictly around far outer periphery (velvety clean deep-water center!)
        float multifocalRing = uBioStrength * (0.5 + 0.5 * sin(rLen * 22.0 - uTime * 2.2)) * smoothstep(0.72, 1.42, rLen);
        float ca = (0.00045 * uFisheye) * edgeMask + multifocalRing * 0.0042;
        float caWeight = max(edgeMask, multifocalRing);
        float rC = c0.r;
        float bC = c0.b;
        if (caWeight > 0.0 && (ca > 0.0 || uv.x < 0.001 || uv.x > 0.999 || uv.y < 0.001 || uv.y > 0.999)) {
          vec2 dir = normalize(p + vec2(1e-5));
          rC = texture2D(tDiffuse, clamp(uv + dir * ca, 0.001, 0.999)).r;
          bC = texture2D(tDiffuse, clamp(uv - dir * ca, 0.001, 0.999)).b;
        }
        float exposure = uExposure * exp2(texture2D(tMeter, vec2(.5)).r);
        vec3 hdr = vec3(mix(sharp.r, rC, caWeight), sharp.g, mix(sharp.b, bC, caWeight)) * exposure;

        vec3 col = agxToneMap(hdr);

        // Subtle Gecko Multifocal Iris Reticle Glow at outer peripheral zones during Bio-Sense
        col += vec3(0.025, 0.22, 0.34) * multifocalRing * 0.09;

        // Optical dome-port housing vignette + subtle thalassophobia heartbeat tension
        float depthVig = mix(0.087, 0.21, clamp(uCamDepth / 30.0, 0.0, 1.0));
        float pulse = uDanger * (0.5 + 0.5 * sin(uTime * 5.8));
        float vig = 1.0 - r2 * (depthVig + pulse * 0.16) * 0.72;
        col *= clamp(vig, 0.28, 1.0);
        col.r += pulse * edgeMask * 0.055;

        // Fine photographic ISO grain (zero deep-blue gradient banding!)
        float grain = (hash12(gl_FragCoord.xy + fract(uTime * 23.17) * 91.0) - 0.5) * (0.012 + clamp(uCamDepth / 30.0, 0.0, 1.0) * 0.005);
        col = clamp(col + grain, 0.0, 1.0);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export interface OceanAAAPost {
  render: (
    time: number,
    dt: number,
    camera: THREE.PerspectiveCamera,
    camDepth: number,
    dashRush: number,
    danger: number,
    targetExposure: number,
    bioStrength?: number,
    scanRadius?: number,
  ) => void;
  setSize: (w: number, h: number, pr: number) => void;
  cycleFisheye: () => number;
  resetHistory: (camera: THREE.PerspectiveCamera) => void;
  /** Prepares the first picture without holding up the page. */
  warmUp: (camera: THREE.PerspectiveCamera, progress: (share: number) => void) => Promise<void>;
  dispose: () => void;
}

export function createOceanAAAPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  bioScene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  ocean: OceanUniforms,
): OceanAAAPost {
  const light = waterLight(ocean);
  const sunDir = ocean.uSunDir.value;
  let pr = renderer.getPixelRatio();
  const initialSize = typeof window !== 'undefined'
    ? { width: window.innerWidth, height: window.innerHeight }
    : renderer.getSize(new THREE.Vector2());
  let w = Math.max(2, Math.floor(initialSize.width * pr));
  let h = Math.max(2, Math.floor(initialSize.height * pr));

  const depthTexture = new THREE.DepthTexture(w, h);
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.format = THREE.DepthFormat;

  const makeRT = (withDepth = false) => {
    const opts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: withDepth,
    };
    if (withDepth) opts.depthTexture = depthTexture;
    return new THREE.WebGLRenderTarget(w, h, opts);
  };

  const sceneRT = makeRT(true);
  const bioRT = makeRT(false);
  const volRT = makeRT(false);
  let histReadRT = makeRT(false);
  let histWriteRT = makeRT(false);
  const emptyBioTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  emptyBioTex.needsUpdate = true;

  const volMat = createVolumeAndAOMaterial(sceneRT.texture, depthTexture, emptyBioTex, sunDir, light.texture, w, h, camera.near, camera.far);
  const taaMat = createTAAMaterial(w, h);
  const blurMat = createShutterAndScatterMaterial(w, h, camera.near, camera.far);
  const filmMat = createDomePortFilmMaterial(w, h);
  const meterMat = createLightMeter(sceneRT.texture);
  const meterQuad = new FullScreenQuad(meterMat);
  let meterRead = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  let meterWrite = meterRead.clone();

  const volQuad = new FullScreenQuad(volMat);
  const taaQuad = new FullScreenQuad(taaMat);
  const blurQuad = new FullScreenQuad(blurMat);
  const filmQuad = new FullScreenQuad(filmMat);

  // Restrained HDR specular bloom pass
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.09, 0.36, 1.48);

  const unjitteredProj = new THREE.Matrix4();
  const currVP = new THREE.Matrix4();
  const invVP = new THREE.Matrix4();
  const prevVP = new THREE.Matrix4();
  const savedClearColor = new THREE.Color();
  let hasHistory = false;
  let frameIdx = 0;
  let smoothExp = 1.16;

  const fisheyePresets = [0.0, 0.19, 0.53];
  let fisheyeIdx = 0;
  let disposed = false;

  return {
    resetHistory(cam) {
      if (disposed) return;
      cam.updateMatrixWorld(true);
      prevVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      hasHistory = false;
      light.reset();
    },

    async warmUp(cam, progress) {
      if (disposed) return;
      await warmUp(renderer, cam, [['dive', scene, sceneRT], ['sense', bioScene, volRT]], [
        meterMat, volMat, taaMat, blurMat, bloomPass.materialHighPassFilter,
        ...bloomPass.separableBlurMaterials, bloomPass.compositeMaterial, bloomPass.blendMaterial,
      ], volRT, filmMat, progress, () => disposed);
      if (disposed) return;
      loading('targets');
      light.update(renderer);
      for (const rt of [volRT, histReadRT, histWriteRT]) renderer.initRenderTarget(rt);
      renderer.setRenderTarget(null);
      await breath();
    },

    cycleFisheye() {
      fisheyeIdx = (fisheyeIdx + 1) % fisheyePresets.length;
      const val = fisheyePresets[fisheyeIdx];
      filmMat.uniforms.uFisheye.value = val;
      return val;
    },

    render(time, dt, cam, camDepth, dashRush, danger, targetExposure, bioStrength = 0, scanRadius = 0) {
      if (disposed) return;
      // Save exact un-jittered projection for motion vectors & TAA reprojection
      unjitteredProj.copy(cam.projectionMatrix);
      currVP.multiplyMatrices(unjitteredProj, cam.matrixWorldInverse);
      invVP.copy(currVP).invert();
      if (!hasHistory) {
        prevVP.copy(currVP);
      }

      // 1. Apply Halton(2, 3) sub-pixel projection jitter for TAA!
      const [hx, hy] = HALTON_16[frameIdx % HALTON_16.length];
      const jitterX = ((hx - 0.5) * 2.0) / w;
      const jitterY = ((hy - 0.5) * 2.0) / h;
      cam.projectionMatrix.elements[8] += jitterX;
      cam.projectionMatrix.elements[9] += jitterY;

      // Render main linear HDR scene + hardware depth buffer
      renderer.setRenderTarget(sceneRT);
      renderer.clear();
      renderer.render(scene, cam);

      meterMat.uniforms.lastReading.value = meterRead.texture;
      meterMat.uniforms.seconds.value = dt;
      meterMat.uniforms.reset.value = hasHistory ? 0 : 1;
      renderer.setRenderTarget(meterWrite);
      meterQuad.render(renderer);
      const previous = meterRead;
      meterRead = meterWrite;
      meterWrite = previous;
      filmMat.uniforms.tMeter.value = meterRead.texture;

      // Only render X-Ray Bio-Electric organism pass when Lorenzini Bio-Sense is active (ZERO cost otherwise!)
      const bioActive = bioStrength > 0.005;
      if (bioActive) {
        renderer.getClearColor(savedClearColor);
        const oldAlpha = renderer.getClearAlpha();
        renderer.setRenderTarget(bioRT);
        renderer.setClearColor(0x000000, 0);
        renderer.clear();
        renderer.render(bioScene, cam);
        renderer.setClearColor(savedClearColor, oldAlpha);
      }

      // Immediately restore un-jittered projection matrix!
      cam.projectionMatrix.copy(unjitteredProj);

      // 2. Pass 1: Micro-SSAO + Volumetric God-Rays + Lorenzini Bio-Spectral X-Ray Composite!
      volMat.uniforms.tDiffuse.value = sceneRT.texture;
      volMat.uniforms.tBio.value = bioActive ? bioRT.texture : emptyBioTex;
      light.update(renderer);
      volMat.uniforms.uInvViewProj.value.copy(invVP);
      volMat.uniforms.uCamPos.value.copy(cam.position);
      volMat.uniforms.uTime.value = time;
      volMat.uniforms.uCamDepth.value = camDepth;
      volMat.uniforms.uFrameIdx.value = frameIdx % 64;
      volMat.uniforms.uNear.value = cam.near;
      volMat.uniforms.uFar.value = cam.far;
      volMat.uniforms.uBioStrength.value = bioStrength;
      volMat.uniforms.uScanRadius.value = scanRadius;
      renderer.setRenderTarget(volRT);
      volQuad.render(renderer);

      // 3. Temporal resolve with YCoCg neighbourhood clipping.
      taaMat.uniforms.tCurrent.value = volRT.texture;
      taaMat.uniforms.tHistory.value = histReadRT.texture;
      taaMat.uniforms.tDepth.value = depthTexture;
      taaMat.uniforms.uInvViewProj.value.copy(invVP);
      taaMat.uniforms.uPrevViewProj.value.copy(prevVP);
      taaMat.uniforms.uResetHistory.value = hasHistory ? 0.0 : 1.0;
      renderer.setRenderTarget(histWriteRT);
      taaQuad.render(renderer);

      // Swap TAA history buffers
      const tmp = histReadRT;
      histReadRT = histWriteRT;
      histWriteRT = tmp;
      hasHistory = true;

      // 4. Pass 3: Dash motion blur + Distance Water-Scatter MTF Softness (reuses dead volRT!)
      const fpsScale = THREE.MathUtils.clamp((1 / 60) / Math.max(dt, 0.004), 0.45, 1.85);
      blurMat.uniforms.tDiffuse.value = histReadRT.texture;
      blurMat.uniforms.tDepth.value = depthTexture;
      blurMat.uniforms.uInvViewProj.value.copy(invVP);
      blurMat.uniforms.uPrevViewProj.value.copy(prevVP);
      blurMat.uniforms.uShutterScale.value = (dashRush * 0.26) * fpsScale;
      blurMat.uniforms.uDashRush.value = dashRush;
      blurMat.uniforms.uTime.value = time;
      blurMat.uniforms.uNear.value = cam.near;
      blurMat.uniforms.uFar.value = cam.far;
      renderer.setRenderTarget(volRT);
      blurQuad.render(renderer);

      // Reserve the blur pyramid for bright bio-sense signatures (blends in-place onto volRT).
      bloomPass.strength = 0.09 + bioStrength * 0.18;
      bloomPass.threshold = 1.48 - bioStrength * 0.38;
      if (bioActive) bloomPass.render(renderer, volRT, volRT, dt, false);

      // 6. Pass 5: GoPro Dome-Port Fisheye Edge Morph + Gecko Multifocal Bio-Rim + CAS Micro-Sharpen + AgX -> Screen!
      smoothExp += (targetExposure - smoothExp) * (1 - Math.exp(-dt * 2.5));
      filmMat.uniforms.tDiffuse.value = volRT.texture;
      filmMat.uniforms.uExposure.value = smoothExp;
      filmMat.uniforms.uTime.value = time;
      filmMat.uniforms.uCamDepth.value = camDepth;
      filmMat.uniforms.uDanger.value = danger;
      filmMat.uniforms.uDashRush.value = dashRush;
      filmMat.uniforms.uBioStrength.value = bioStrength;
      renderer.setRenderTarget(null);
      filmQuad.render(renderer);

      prevVP.copy(currVP);
      frameIdx++;
    },

    setSize(width, height, pixelRatio) {
      if (disposed) return;
      pr = pixelRatio;
      w = Math.max(2, Math.floor(width * pr));
      h = Math.max(2, Math.floor(height * pr));
      for (const rt of [sceneRT, bioRT, volRT, histReadRT, histWriteRT]) {
        rt.setSize(w, h);
      }
      volMat.uniforms.uResolution.value.set(w, h);
      taaMat.uniforms.uResolution.value.set(w, h);
      blurMat.uniforms.uResolution.value.set(w, h);
      filmMat.uniforms.uResolution.value.set(w, h);
      filmMat.uniforms.uAspect.value = width / Math.max(1, height);
      bloomPass.setSize(w, h);
      hasHistory = false;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      light.dispose();
      for (const rt of [sceneRT, bioRT, volRT, histReadRT, histWriteRT, meterRead, meterWrite]) {
        rt.dispose();
      }
      emptyBioTex.dispose();
      depthTexture.dispose();
      for (const mat of [volMat, taaMat, blurMat, filmMat, meterMat]) {
        mat.dispose();
      }
      for (const quad of [meterQuad, volQuad, taaQuad, blurQuad, filmQuad]) {
        quad.dispose();
      }
      bloomPass.materialHighPassFilter.dispose();
      bloomPass.dispose();
    },
  };
}
