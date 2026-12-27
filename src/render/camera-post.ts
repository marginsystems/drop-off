import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

class SceneDepthPass extends Pass {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly target: THREE.WebGLRenderTarget;

  constructor(scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.target = target;
    this.needsSwap = false;
  }

  override render(renderer: THREE.WebGLRenderer): void {
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
  }
}

/**
 * True Per-Pixel 3D Camera-Velocity 180-Degree Shutter Motion Blur Pass.
 * Reconstructs world position from depth, reprojects into the previous frame's clip space,
 * and integrates 12 dithered linear-HDR shutter samples along the real optical-flow vector.
 */
class ShutterMotionBlurPass extends Pass {
  private readonly fsQuad: FullScreenQuad;
  private readonly sceneRT: THREE.WebGLRenderTarget;
  readonly material: THREE.ShaderMaterial;

  constructor(sceneRT: THREE.WebGLRenderTarget, depthTexture: THREE.DepthTexture) {
    super();
    this.sceneRT = sceneRT;
    this.needsSwap = true;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: sceneRT.texture },
        tDepth: { value: depthTexture },
        uInvViewProj: { value: new THREE.Matrix4() },
        uPrevViewProj: { value: new THREE.Matrix4() },
        uShutterScale: { value: 0.78 }, // 180-deg cinema shutter feel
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
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform mat4 uInvViewProj;
        uniform mat4 uPrevViewProj;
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
          vec4 baseCol = texture2D(tDiffuse, vUv);
          float depth = texture2D(tDepth, vUv).x;

          // Reconstruct 3D world position from clip-space depth
          vec4 ndc = vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
          vec4 worldPos = uInvViewProj * ndc;
          worldPos /= max(abs(worldPos.w), 1e-5) * sign(worldPos.w + 1e-9);

          // Reproject into previous frame
          vec4 prevClip = uPrevViewProj * worldPos;
          vec2 prevUv = (prevClip.xy / max(abs(prevClip.w), 1e-5)) * 0.5 + 0.5;

          // Exact optical-flow screen velocity
          vec2 vel = (vUv - prevUv) * uShutterScale;

          // Add subtle radial forward-rush streaks during fast tail-burst dashes
          vec2 fromCenter = vUv - 0.5;
          vel += fromCenter * uDashRush * 0.032 * smoothstep(0.08, 0.65, length(fromCenter));

          float speed = length(vel);
          if (speed < 0.0008) {
            gl_FragColor = baseCol;
            return;
          }

          // Clamp max shutter smear cleanly so whip turns feel silky, never torn
          float maxVel = 0.052;
          if (speed > maxVel) {
            vel *= maxVel / speed;
          }

          float jitter = hash12(gl_FragCoord.xy + fract(uTime * 13.7) * 77.0) - 0.5;
          vec3 acc = vec3(0.0);
          float totalW = 0.0;

          const int TAPS = 12;
          for (int i = 0; i < TAPS; i++) {
            float t = ((float(i) + 0.5 + jitter * 0.75) / float(TAPS)) - 0.5;
            vec2 suv = clamp(vUv + vel * t, vec2(0.002), vec2(0.998));
            // Bell-shaped shutter opening curve (smooth photographic exposure ramp!)
            float w = 1.0 - abs(t) * 1.15;
            acc += texture2D(tDiffuse, suv).rgb * w;
            totalW += w;
          }

          gl_FragColor = vec4(acc / totalW, 1.0);
        }
      `,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    _readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.material.uniforms.tDiffuse.value = this.sceneRT.texture;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
    }
    this.fsQuad.render(renderer);
  }

  override dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

/**
 * GoPro Underwater Dome-Port Fisheye Edge-Morphing + Water-Glass Lateral CA +
 * Documentary AgX Filmic Tone Mapping + Anti-Banding Sensor Grain + Abyssal Pulse Vignette.
 */
class DomePortFisheyePass extends Pass {
  private readonly fsQuad: FullScreenQuad;
  readonly material: THREE.ShaderMaterial;

  constructor() {
    super();
    this.needsSwap = false;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uAspect: { value: window.innerWidth / Math.max(1, window.innerHeight) },
        uFisheye: { value: 0.78 }, // Distinct organic fisheye edge morphing!
        uExposure: { value: 1.12 },
        uTime: { value: 0.0 },
        uDanger: { value: 0.0 },
        uCamDepth: { value: 6.0 },
        uDashRush: { value: 0.0 },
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
        uniform float uAspect;
        uniform float uFisheye;
        uniform float uExposure;
        uniform float uTime;
        uniform float uDanger;
        uniform float uCamDepth;
        uniform float uDashRush;
        varying vec2 vUv;

        // Troy Sobotka / Blender AgX Filmic approximation (natural documentary ocean tones)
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
          // Crisp natural documentary contrast (rich abyss blacks, luminous cyan highlights)
          float luma = dot(v, vec3(0.2126, 0.7152, 0.0722));
          v = pow(max(v, vec3(0.0)), vec3(1.05));
          v = mix(vec3(luma), v, 1.07);
          return clamp(v, 0.0, 1.0);
        }

        // GoPro / Underwater Dome-Port non-linear panoramic fisheye morph!
        // Objects approaching the sides stretch, curve, and sweep organically around the curved port.
        vec2 domePortUv(vec2 uv, float k, float aspect) {
          vec2 p = uv * 2.0 - 1.0;
          // Normalize radial coords gently for 16:9 widescreen so sides curve strongly like a real GoPro SuperView!
          vec2 pa = vec2(p.x * aspect * 0.62, p.y * 0.78);
          float r2 = dot(pa, pa);
          float r4 = r2 * r2;

          // Barrel curvature + SuperView edge-morph term
          float barrel = 1.0 + k * (0.42 * r2 + 0.14 * r4);
          // Scale back cleanly so corner (1,1) stays strictly inside [0..1] with zero corner clamping!
          vec2 cornerPa = vec2(aspect * 0.62, 0.78);
          float cR2 = dot(cornerPa, cornerPa);
          float cBarrel = 1.0 + k * (0.42 * cR2 + 0.14 * cR2 * cR2);
          float zoomFit = 1.0 / (cBarrel * (1.0 + k * 0.09));

          vec2 warped = p * barrel * zoomFit;
          // Extra panoramic side-morph stretch on outer X edges
          warped.x = mix(warped.x, warped.x * (0.94 + 0.16 * p.x * p.x), k * 0.52);
          return warped * 0.5 + 0.5;
        }

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        void main() {
          float dynK = uFisheye * (1.0 + uDashRush * 0.24);
          vec2 uv = domePortUv(vUv, dynK, uAspect);

          // Real underwater water-glass dome-port radial dispersion (stronger near curved outer edges!)
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          vec2 dir = normalize(p + vec2(1e-5));
          float edgeMask = smoothstep(0.18, 1.35, r2);
          float caAmt = (0.0022 + 0.0048 * uFisheye + 0.003 * uDashRush) * edgeMask;

          vec2 uvR = clamp(uv + dir * caAmt * 1.15, vec2(0.001), vec2(0.999));
          vec2 uvG = clamp(uv, vec2(0.001), vec2(0.999));
          vec2 uvB = clamp(uv - dir * caAmt * 0.95, vec2(0.001), vec2(0.999));

          // Subtle curved dome-port optical edge softness at the very outer rim (2-tap tangential micro-soft)
          vec2 tang = vec2(-dir.y, dir.x) * (0.0016 * edgeMask * uFisheye);
          float r = 0.65 * texture2D(tDiffuse, uvR).r + 0.175 * texture2D(tDiffuse, clamp(uvR + tang, 0.001, 0.999)).r + 0.175 * texture2D(tDiffuse, clamp(uvR - tang, 0.001, 0.999)).r;
          float g = 0.65 * texture2D(tDiffuse, uvG).g + 0.175 * texture2D(tDiffuse, clamp(uvG + tang, 0.001, 0.999)).g + 0.175 * texture2D(tDiffuse, clamp(uvG - tang, 0.001, 0.999)).g;
          float b = 0.65 * texture2D(tDiffuse, uvB).b + 0.175 * texture2D(tDiffuse, clamp(uvB + tang, 0.001, 0.999)).b + 0.175 * texture2D(tDiffuse, clamp(uvB - tang, 0.001, 0.999)).b;

          vec3 hdr = vec3(r, g, b) * uExposure;
          vec3 col = agxToneMap(hdr);

          // Subtle real dome-port housing corner vignette + deepening thalassophobia vignette at depth
          float depthVig = mix(0.24, 0.42, clamp(uCamDepth / 30.0, 0.0, 1.0));
          float pulse = uDanger * (0.5 + 0.5 * sin(uTime * 5.8));
          float vig = 1.0 - r2 * (depthVig + pulse * 0.16) * 0.72;
          col *= clamp(vig, 0.32, 1.0);

          // Whisper of dark red tension on outer edge only when shark is dangerously close
          col.r += pulse * edgeMask * 0.065;

          // Fine GoPro ISO sensor grain (crucial to kill 8-bit dark ocean blue banding!)
          float grain = (hash12(gl_FragCoord.xy + fract(uTime * 23.17) * 91.0) - 0.5) * (0.022 + clamp(uCamDepth / 30.0, 0.0, 1.0) * 0.012);
          col = clamp(col + grain, 0.0, 1.0);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(null);
    this.fsQuad.render(renderer);
  }

  override dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

export interface OceanCameraPost {
  render: (
    time: number,
    dt: number,
    camera: THREE.PerspectiveCamera,
    camDepth: number,
    dashRush: number,
    danger: number,
    targetExposure: number,
  ) => void;
  setSize: (w: number, h: number, pr: number) => void;
  cycleFisheye: () => number;
  resetMotionHistory: (camera: THREE.PerspectiveCamera) => void;
  dispose: () => void;
}

export function createOceanCameraPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
): OceanCameraPost {
  const pr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(2, Math.floor(window.innerWidth * pr));
  const h = Math.max(2, Math.floor(window.innerHeight * pr));

  const depthTexture = new THREE.DepthTexture(w, h);
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.format = THREE.DepthFormat;

  const sceneRT = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    depthTexture,
  });

  const composerRT = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });

  const composer = new EffectComposer(renderer, composerRT);
  composer.setPixelRatio(pr);
  composer.setSize(window.innerWidth, window.innerHeight);

  const scenePass = new SceneDepthPass(scene, camera, sceneRT);
  const blurPass = new ShutterMotionBlurPass(sceneRT, depthTexture);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.19, 0.45, 1.28);
  const fisheyePass = new DomePortFisheyePass();

  composer.addPass(scenePass);
  composer.addPass(blurPass);
  composer.addPass(bloomPass);
  composer.addPass(fisheyePass);

  const currVP = new THREE.Matrix4();
  const invVP = new THREE.Matrix4();
  const prevVP = new THREE.Matrix4();
  let hasPrev = false;
  let smoothExp = 1.15;

  const fisheyePresets = [0.82, 1.05, 0.45];
  let fisheyeIdx = 0;
  let disposed = false;

  return {
    resetMotionHistory(cam) {
      if (disposed) return;
      cam.updateMatrixWorld(true);
      prevVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      hasPrev = true;
    },

    cycleFisheye() {
      fisheyeIdx = (fisheyeIdx + 1) % fisheyePresets.length;
      const val = fisheyePresets[fisheyeIdx];
      fisheyePass.material.uniforms.uFisheye.value = val;
      return val;
    },

    render(time, dt, cam, camDepth, dashRush, danger, targetExposure) {
      if (disposed) return;
      cam.updateMatrixWorld(true);
      currVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      invVP.copy(currVP).invert();
      if (!hasPrev) {
        prevVP.copy(currVP);
        hasPrev = true;
      }

      // Normalize shutter strength cleanly to 60Hz reference so 30/60/120Hz displays get identical 180-deg shutter!
      const fpsScale = THREE.MathUtils.clamp((1 / 60) / Math.max(dt, 0.004), 0.45, 1.85);
      blurPass.material.uniforms.uInvViewProj.value.copy(invVP);
      blurPass.material.uniforms.uPrevViewProj.value.copy(prevVP);
      blurPass.material.uniforms.uShutterScale.value = (0.85 + dashRush * 0.55) * fpsScale;
      blurPass.material.uniforms.uDashRush.value = dashRush;
      blurPass.material.uniforms.uTime.value = time;

      smoothExp += (targetExposure - smoothExp) * (1 - Math.exp(-dt * 2.5));
      fisheyePass.material.uniforms.uExposure.value = smoothExp;
      fisheyePass.material.uniforms.uTime.value = time;
      fisheyePass.material.uniforms.uCamDepth.value = camDepth;
      fisheyePass.material.uniforms.uDanger.value = danger;
      fisheyePass.material.uniforms.uDashRush.value = dashRush;

      composer.render();

      prevVP.copy(currVP);
    },

    setSize(width, height, pixelRatio) {
      if (disposed) return;
      const rw = Math.max(2, Math.floor(width * pixelRatio));
      const rh = Math.max(2, Math.floor(height * pixelRatio));
      sceneRT.setSize(rw, rh);
      composer.setPixelRatio(pixelRatio);
      composer.setSize(width, height);
      bloomPass.setSize(rw, rh);
      fisheyePass.material.uniforms.uAspect.value = width / Math.max(1, height);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      scenePass.dispose();
      blurPass.dispose();
      bloomPass.materialHighPassFilter.dispose();
      bloomPass.dispose();
      fisheyePass.dispose();
      composer.dispose();
      sceneRT.dispose();
      depthTexture.dispose();
    },
  };
}
