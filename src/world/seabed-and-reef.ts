import { unpack, loadModel, loadPicture } from './packed-assets.ts';
import { shadeTimbers } from '../render/wreck-surface.ts';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { wallLedges } from './wall-ledges.ts';
import { loadCrest } from './living-crust.ts';
import { CARBONATE } from './carbonate.ts';
import { REEF_WATER } from './reef-coating.ts';
import { sternLanterns } from './stern-lanterns.ts';
import { diveAlong, planHeights } from '../sim/auto-dive.ts';
import { plantCorals, coralBases } from './coral-bases.ts';
import { seaFan, fanNursery } from './sea-fan.ts';
import { specimenMaterial, loadSpecimens } from './reef-specimens.ts';
import { loadStaticLight, simplerTufts } from './reef-light.ts';
import { collide, indexTriangles, type Collision } from './reef-collision.ts';
import { drawPatches, patchReef } from './reef-visibility.ts';
import { gardenLibrary, reefGardens } from './reef-gardens.ts';
import { livingReef } from './living-reef.ts';
import { reefColonies } from './reef-colonies.ts';
import { buildReefContact, type ReefContact } from './reef-contact.ts';
import { reefSurface } from './reef-surface.ts';
import { createSeaUrchins, shellGravel, visibleDetails } from './reef-detail.ts';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { REEF_SHADOW_GLSL, SWIMMER_SHADOW_GLSL, OCEAN_OPTICS_GLSL, type OceanUniforms, patchUnderwaterMaterial } from '../render/ocean-optics.ts';
import { REEF_BOUNCE_CUSTOM_GLSL, REEF_BOUNCE_UNIFORMS } from '../render/reef-bounce.ts';
import type { ReefBounceHullMesh } from '../render/reef-bounce-scene.ts';

export interface ObstacleSphere {
  center: THREE.Vector3;
  radius: number;
}

export interface ShelterZone {
  center: THREE.Vector3;
  radius: number;
  label: string;
}

export interface BeaconDef {
  id: string;
  label: string;
  pos: [number, number, number];
  depthLabel: string;
  mountNormal?: [number, number, number];
}

export interface ReefManifest {
  sunDirection: [number, number, number];
  terrainLightmap: string;
  propsLightmap: string;
  obstacles: Array<{ center: [number, number, number]; radius: number }>;
  shelters: Array<{ center: [number, number, number]; radius: number; label: string }>;
  beacons: BeaconDef[];
}

export interface OceanReefWorld {
  group: THREE.Group;
  manifest: ReefManifest;
  obstacles: ObstacleSphere[];
  shelters: ShelterZone[];
  weathering: THREE.Texture;
  slide: Collision['slide'];
  steer: Collision['steer'];
  autoDive: ReturnType<typeof diveAlong>;
  getHeight: (x: number, z: number) => number;
  bounceWorld: {
    readonly getHeight: (x: number, z: number) => number;
    readonly getStoneTop: (x: number, z: number) => number;
    readonly getProximity: (x: number, z: number) => number;
    readonly getSunVisibility: (x: number, z: number) => number;
    readonly hullMeshes: readonly ReefBounceHullMesh[];
  };
  update: (time: number, camera: THREE.Camera, sharedFrustum?: THREE.Frustum) => void;
  /** What tools/phone-reef.mjs saves next to the finished meshes. */
  parts: {
    readonly bed: ReefContact;
    readonly gardens: ReturnType<typeof reefGardens>;
    readonly solid: readonly THREE.Mesh[];
    readonly sand: THREE.ShaderMaterial;
    readonly dive: Float32Array;
  };
}

let activeBed: ReefContact | undefined;

export const octopusSite = [.05, -1.35] as const;

// One metre of sand around the resting animal needs finer sampling than
// the 96 m reef map. Store ambient contact and sun visibility separately.
let sandMaterial: THREE.ShaderMaterial | undefined;
/** The seabed that animals rest on and keep clear of. A phone brings its own, already measured. */
export function restOn(bed: Pick<ReefContact, 'height' | 'stoneTop'>, sand: THREE.ShaderMaterial) {
  activeBed = bed as ReefContact;
  sandMaterial = sand;
}
export function seatOctopus(points: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, pose: THREE.Matrix4) {
  if (!activeBed || !sandMaterial) return;
  const sample = new THREE.Vector3();
  const sun: THREE.Vector3 = sandMaterial.uniforms.uOceanSunDir.value;
  const size = 256;
  const data = new Uint8Array(size * size * 2);
  function cover(x: number, z: number, channel: number, r: number, opacity: number) {
    const u = (x - octopusSite[0] + .5) * size - .5, v = (z - octopusSite[1] + .5) * size - .5;
    for (let j = Math.max(0, Math.ceil(v-r)); j <= Math.min(size-1,v+r); j++) {
      for (let i = Math.max(0, Math.ceil(u-r)); i <= Math.min(size-1,u+r); i++) {
        const d = ((i-u)**2+(j-v)**2)/(r*r);
        if (d > 1) continue;
        const ix = (i + j*size)*2 + channel;
        data[ix] = Math.max(data[ix], Math.round(255 * opacity * (1-d)**2));
      }
    }
  }
  for (let i = 0; i < points.count; i++) {
    const {x,y,z} = sample.fromBufferAttribute(points,i).applyMatrix4(pose);
    const h = Math.max(0,y-activeBed.height(x,z));
    if(h<.083) cover(x,z,0,4.5+96*h,Math.exp(-h*32));
    const t = Math.max(0,y-activeBed.height(x-h*sun.x/sun.y,z-h*sun.z/sun.y))/sun.y;
    cover(x-t*sun.x,z-t*sun.z,1,3.6+37*h,1.-1.55*h);
  }
  const shadow = new THREE.DataTexture(data, size, size, THREE.RGFormat);
  shadow.minFilter = shadow.magFilter = THREE.LinearFilter;
  shadow.needsUpdate = true;
  sandMaterial.uniforms.smallShade.value?.dispose();
  sandMaterial.uniforms.smallShade.value = shadow;
  sandMaterial.uniforms.shadeOrigin.value.set(...octopusSite);
}
export function reefTop(x: number, z: number) {
  return Math.max(getSeabedHeight(x, z), activeBed?.stoneTop(x, z) ?? -100);
}
export function getSeabedHeight(x: number, z: number) {
  return activeBed?.height(x, z) ?? baseHeight(x, z);
}

// Smooth offsets in metres on the face of the limestone. Hash the joints
// once at construction time. The same relief supports plants and swimmers.
function erosion(x: number, y: number) {
  const hash = (i: number, j: number) => {
    const h = Math.imul(i, 0x38a3a6d9) ^ Math.imul(j, 0x29f64c5b);
    const v = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    return (v ^ (v >>> 16)) / 2147483648;
  };
  const i = Math.floor(x), j = Math.floor(y);
  const u = THREE.MathUtils.smoothstep(x-i, 0, 1), v = THREE.MathUtils.smoothstep(y-j, 0, 1);
  return (1-v) * ((1-u)*hash(i,j) + u*hash(i+1,j)) + v * ((1-u)*hash(i,j+1) + u*hash(i+1,j+1));
}

// Mesh generation and contact queries share these bathymetric contours.
export function baseHeight(x: number, z: number, mounts: number[][] = []): number {
  const rimCurve = -8.5 + Math.sin(x * 0.11) * 3.2 + Math.cos(x * 0.23 + 0.8) * 1.4;
  const distPastRim = rimCurve - z;

  const tDrop = THREE.MathUtils.clamp(distPastRim / 15.0, 0, 1);
  const dropCurve = tDrop * tDrop * (3 - 2 * tDrop);
  const deepCurve = Math.pow(tDrop, 1.35);

  const shelfBase = -6.4 -
    Math.max(0, 12 - z) * 0.14 +
    Math.sin(x * 0.16) * Math.cos(z * 0.14) * 1.15 +
    Math.sin(x * 0.42 + z * 0.31) * 0.35;

  const ripples = (1.0 - dropCurve) *
    (Math.sin(x * 2.1 + z * 1.4 + Math.sin(z * 0.6) * 1.8) * 0.09 +
      Math.cos(x * 3.4 - z * 2.3) * 0.04);

  const cliffJagged = Math.sin(tDrop * Math.PI) *
    (Math.sin(x * 0.45 + z * 0.6) * 1.45 + Math.cos(x * 0.9 - z * 0.7) * 0.65);

  const canyonWalls = Math.min(2.95, Math.pow(Math.max(0, Math.abs(x) - 20) / 24, 2.0) * 7.0);
  // Two rough limestone buttresses continue the shelf beneath the keels.
  // Bear the ships at several points while leaving the channels open.
  const floor = shelfBase - deepCurve * 36.0 + ripples + cliffJagged + canyonWalls;
  const shoulder = (cx: number, cz: number, radius: number, top: number) => {
    const u = x-cx, v = z-cz;
    if(Math.abs(v)>radius*2.8 || Math.abs(u)>radius*3.2) return 0;
    const d = Math.hypot(u-.49*v + .42*Math.sin(.8*z+.45*x), v*.72 + .48*Math.sin(1.7*x+.53*z)) / radius;
    const reef = Math.sin(4*x+z)*.15 + Math.sin(z*3-x)*.13 + Math.sin(6*z+5*x)*.05;
    const edge = THREE.MathUtils.smoothstep(d + .17*reef, .49, 1.49);
    return Math.max(0,top - floor + reef - 1.1*d*d)*(1-edge);
  };
  // Lower shelves step down at different heights along the same fault.
  // Keep the channel between the two wrecks open all the way to the basin.
  const ledge = Math.max(
    shoulder(2.75,-11.7,2.42,-12.74), shoulder(-8.68,-14.4,3.71,-11.94),
    shoulder(.42,-12.04,1.86,-15.34), shoulder(4.81,-12.72,1.90,-16.14),
    shoulder(-.57,-13.59,1.40,-18.63), shoulder(-10.89,-15.10,2.62,-14.96)
  );
  const rough = (Math.sin(1.77*x + Math.sin(z*1.17))*Math.sin(z*1.34-x*.45)*.44 +
    Math.sin(4.24*x-2*z)*Math.cos(3.3*z+x)*.12 + .055*Math.cos(z*6.-x*5.6));
  const escarpment = Math.sin(tDrop*Math.PI);
  const outer=THREE.MathUtils.smoothstep(Math.max(Math.abs(x), Math.abs(z+3)),12,20);
  const shoals = .64*Math.cos(.63*x+Math.sin(.37*z))*Math.sin(.43*z+.1*x) +
    Math.sin(.46*x-.41*z)*Math.cos(.51*z+.25*x)*.49;
  const y = Math.min(-1.95, floor + ledge + escarpment * rough + outer * (shoals + .31 * rough) * (1 - .5 * escarpment));
  if (y >= -15 || distPastRim >= 16.4) return y;

  // Broken bedding planes in the steep section. Sample by elevation so the
  // strata wrap around headlands and shear off at gullies on the same face.
  // Feather the talus onto the basin floor beyond the end of the grade.
  const wall = THREE.MathUtils.smoothstep(-y, 15, 22) * (1 - THREE.MathUtils.smoothstep(distPastRim, 13.8, 16.4));
  const fault = erosion(.74*x + .17*z, .27*y - .42*x);
  const layer = y + .3*x + .37*Math.sin(.58*z + .39*x) + .8*fault;
  const bench = erosion(.54*x + .29*z, .58*layer);
  const pockets = erosion(1.34*x + .24*layer, .91*layer - .55*x);
  const grain = erosion(2.65*x - .7*layer, 1.59*layer + x);
  // Retain the rock supporting each of the two deep instrument mounts.
  let support = Infinity;
  for (const mount of mounts) {
    support = Math.min(support, (x - mount[0]) ** 2 + (z - mount[2]) ** 2);
  }
  const offset = 1.71*fault + 1.13*bench + .41*pockets + .14*grain
    + .84*Math.sin(1.38*x + .73*z + .39*y + .9*bench);
  return y + wall * THREE.MathUtils.smoothstep(support, .16, 1.9) * offset;
}

/**
 * Instanced swaying marine flora (slender arched dark-olive seagrass & kelp-tuft clusters)
 * rooted tightly in rock skirts & sand crevices — samples Cycles lm_reef_terrain.webp directly
 * so tufts tucked under boulders receive exact ray-traced shadows & contact AO!
 */
function createMarineFloraTufts(
  uniforms: OceanUniforms,
  terrainLM: THREE.Texture,
  obstacles: ObstacleSphere[],
  neighbours: THREE.Sphere[],
  colonies: ObstacleSphere[],
  gardens: ReturnType<typeof reefGardens>,
  touches: (p: THREE.Vector3, radius: number) => boolean,
): THREE.InstancedMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const across: number[] = [];
  const heights: number[] = [];
  const indices: number[] = [];

  const bladeCount = 21;
  const segs = 12;
  let vBase = 0;

  for (let b = 0; b < bladeCount; b++) {
    // Integrate along each blade. A few older leaves fold back towards
    // the sand. The midrib and both margins follow the same twisted arc.
    const yaw = b * 2.4 + 0.4 * Math.sin(27 * b);
    const hMax = 0.16 + (b % 7) * 0.044 + 0.071 * Math.sin(31 * b);
    const wBase = 0.0036 + (b % 5) * 0.00133;
    const twist = Math.sin(8.4 * b);
    const tilt = 0.42 + 0.28 * (b % 6) + 0.23 * Math.sin(b * 9);
    const dir = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const p = dir.clone().multiplyScalar(0.007 + 0.004 * (b % 5));
    const tan = new THREE.Vector3(),
      acrossDir = new THREE.Vector3(),
      n = new THREE.Vector3();
    for (let j = 0; j <= segs; j++) {
      const t = j / segs;
      const a = tilt * t + 0.45 * twist * t * t + 0.25 * t * Math.sin(8 * t + b);
      tan.set(dir.x * Math.sin(a), Math.cos(a), dir.z * Math.sin(a));
      if (j) p.addScaledVector(tan, hMax / segs);
      acrossDir.set(-dir.z, 0, dir.x).applyAxisAngle(tan, t * twist * 1.79);
      n.crossVectors(tan, acrossDir);
      const w = wBase * (1 - 0.56 * t * t - 0.37 * Math.pow(t, 9));
      for (const edge of [-1, 0, 1]) {
        const v = p
          .clone()
          .addScaledVector(acrossDir, edge * w)
          .addScaledVector(n, Math.abs(edge) * w * 0.31);
        const norm = n
          .clone()
          .addScaledVector(acrossDir, -edge * 0.45)
          .normalize();
        positions.push(v.x, v.y, v.z);
        normals.push(norm.x, norm.y, norm.z);
        colors.push(
          0.076 + (0.092 + 0.047 * (b % 4)) * t,
          0.092 + (0.13 + 0.026 * (b % 5)) * t,
          0.024 + 0.054 * t,
        );
        heights.push(t);
        across.push(edge);
      }
      if (j < segs)
        for (let k = 0; k < 2; k++) {
          const m = vBase + j * 3 + k;
          indices.push(m, m + 3, m + 1, m + 1, m + 3, m + 4);
        }
    }
    vBase += (segs + 1) * 3;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aTip', new THREE.Float32BufferAttribute(heights, 1));
  geo.setAttribute('across', new THREE.Float32BufferAttribute(across, 1));
  geo.setIndex(indices);

  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      ...REEF_BOUNCE_UNIFORMS,
      uOceanTime: uniforms.uTime,
      uOceanSunDir: uniforms.uSunDir,
      uOceanCamDepth: uniforms.uCamDepth,
      tCyclesLM: { value: terrainLM },
      sunDepth: uniforms.sunDepth,
      animals: uniforms.visitors,
    },
    vertexShader: /* glsl */ `
      attribute float aTip;
      attribute vec3 color;
      attribute float across;
      varying float leaf;
      uniform float uOceanTime;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vColor;
      varying float vTip;

      void main() {
        leaf=across; vColor = color;
        vTip = aTip;
        vec4 instBase = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 localP = position;

        // Gentle organic ocean-surge sway strongest at blade tips
        float phase = instBase.x * 0.55 + instBase.z * 0.42;
        float surge = sin(uOceanTime * 1.45 + phase) * 0.11 + cos(uOceanTime * 2.35 + phase * 1.7) * 0.045;
        float sway = aTip * aTip * smoothstep(.008,.29,position.y);
        float ripple=sin(13.*position.x+position.y*17.-uOceanTime*2.+phase);
        localP.y-=abs(surge)*sway*.22;
        localP.z+=sway*.009*ripple;
        localP.x += surge * sway;
        localP.z += cos(uOceanTime * 1.18 + phase * 1.3) * 0.075 * sway;

        vec4 wp = modelMatrix * instanceMatrix * vec4(localP, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tCyclesLM;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vColor;
      varying float vTip;varying float leaf;
      ${OCEAN_OPTICS_GLSL}
      ${REEF_BOUNCE_CUSTOM_GLSL}
      ${REEF_SHADOW_GLSL}
      ${SWIMMER_SHADOW_GLSL}

      void main() {
        // Exact planar UV matching SeabedTerrain Cycles lightmap!
        vec2 lmUv = vec2(
          clamp(0.02 + 0.96 * ((vWorldPos.x + 44.0) / 88.0), 0.01, 0.99),
          clamp(1.0 - (0.02 + 0.96 * ((vWorldPos.z + 52.0) / 78.0)), 0.01, 0.99)
        );
        vec3 cData = texture2D(tCyclesLM, lmUv).rgb;
        float sunSh=reefSun(vWorldPos,normalize(vWorldNormal))*movingShade(vWorldPos);
        float ao = mix(0.18, 1.0, pow(clamp(cData.g, 1e-4, 1.0), 1.35)) * mix(0.55, 1.0, vTip);
        float skyGi = mix(0.22, 1.0, clamp(cData.b * 1.12, 0.0, 1.0));

        vec3 N = normalize(vWorldNormal);
        float ndl=.33+.56*abs(dot(N,uOceanSunDir));
        // Backlit subsurface translucency through thin underwater kelp blades!
        vec3 V = normalize(cameraPosition - vWorldPos);
        float sss = pow(max(dot(V, -uOceanSunDir), 0.0), 3.0) * vTip * sunSh * 0.55;

        float midrib=exp(-abs(leaf)*13.);
        float fibers=sin(leaf*22.+.8*sin(vTip*17.))*(1.-smoothstep(.03,.29,fwidth(leaf)));
        float flecks=sin(70.*vTip+leaf*2.)*sin(135.*vTip-6.*leaf);
        vec3 blade=vColor*(.22+.69*vTip+.10*leaf+.29*midrib+.072*fibers);
        blade=mix(blade,vec3(.38,.28,.105),smoothstep(.62,.99,flecks)*vTip*.55);
        blade*=.90+.10*sin(vTip*54.+leaf*2.);
        vec3 lit = blade * (vec3(1.15, 1.10, 0.92) * ndl * sunSh + vec3(.24,.32,.35)*(.4+.6*ao*skyGi))
                 + vec3(0.069,0.119,0.022)*sss
                 + sampleReefBounce(vWorldPos, N, N, blade) * (.45 + .55 * ao);

        vec3 col = applyBeerLambertWater(lit, vWorldPos, N, sunSh * mix(0.3, 1.0, ao) * 0.65);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const tuft = new THREE.Vector3();
  const maxCount = 204;
  const mesh = new THREE.InstancedMesh(geo, mat, maxCount);
  const dummy = new THREE.Object3D();

  let seed = 9182736;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  let placed = 0;
  let attempts = 0;
  while (placed < maxCount && attempts < 2400) {
    attempts++;
    let x: number;
    let z: number;
    // 72% nestled naturally in rock-base skirts & shipwreck lee, 28% sparse sand pockets
    if (placed < Math.floor(maxCount * 0.72) && obstacles.length > 0) {
      const obs = obstacles[attempts % obstacles.length];
      const ang = rnd() * Math.PI * 2;
      const rad = obs.radius * (0.68 + rnd() * 0.95);
      x = obs.center.x + Math.cos(ang) * rad;
      z = obs.center.z + Math.sin(ang) * rad;
    } else {
      x = (rnd() - 0.5) * 24.0;
      z = -13.5 + rnd() * 20.0;
    }

    const y = getSeabedHeight(x, z);
    // Keep on sunlit shelf & upper drop-off rim (real marine grass stops where light fades!)
    if (y < -15.5 || y > -3.0) continue;
    // Skip ultra-steep vertical cliff faces
    const slopeX = Math.abs(getSeabedHeight(x + 0.35, z) - y);
    const slopeZ = Math.abs(getSeabedHeight(x, z + 0.35) - y);
    if (slopeX + slopeZ > 0.42) continue;

    tuft.set(x,y,z);
    if (neighbours.some(site => site.distanceToPoint(tuft) < .068)) continue;
    if (reefTop(x, z) > y + 0.065) continue;
    dummy.position.set(x, y - 0.022, z);
    dummy.rotation.set((rnd() - 0.5) * 0.25, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.25);
    const sc = 0.37 + rnd() * 0.54;
    dummy.scale.set(sc * (0.85 + rnd() * 0.35), sc * (0.75 + rnd() * 0.65), sc * (0.85 + rnd() * 0.35));
    dummy.updateMatrix();
    if (activeBed?.debris(x, z, .07 + .2 * sc)) continue;
    // Leave space for the whole bent leaf above the sand, including
    // the sweep of the tips in surge. A bare root alone is insufficient.
    tuft.set(x, y + .18 * sc, z);
    const reach = .245 * sc;
    if (touches(tuft, reach) || colonies.some(c => c.center.distanceToSquared(tuft) < (c.radius + reach) ** 2)) continue;
    if (gardens.crowded(tuft, reach)) continue;
    activeBed?.imprint(x, z, sc * 0.25, 0.79);
    mesh.setMatrixAt(placed, dummy.matrix);
    placed++;
  }
  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.name = 'MarineFloraTufts';
  return mesh;
}

/**
 * Fit each arm to the sand underneath. Bake these small static meshes together.
 */
function createSeaStars(
  uniforms: OceanUniforms,
  terrainLM: THREE.Texture,
  microNorm: THREE.Texture,
  neighbours: THREE.Sphere[],
): THREE.Mesh {
  const pos: number[] = [];
  const idx: number[] = [];
  // Shared vertices keep the notches closed.
  const colors = [.94, .77, .61];
  pos.push(0, .038, 0);
  const sides = 140, rows = 17;
  for (let row = 1; row <= rows; row++) {
    const t = row / rows, start = 1 + (row - 1) * sides;
    for (let i = 0; i < sides; i++) {
      const a = i * Math.PI * 2 / sides, arm = (.5 + .5 * Math.cos(5 * a)) ** 4;
      const radius = t * (.043 + arm * (.115 + .012 * Math.sin(a * 3)));
      const tilt = a + .245 * t * t * Math.sin(a * 2+.31);
      const ridge = Math.cos(t * 35) * arm;
      const spine = (.5+.5*Math.cos(5*a))**28;
      const stud = spine*(.5+.5*Math.cos(t*43))**3;
      const h = .002 + .036 * Math.sqrt(1 - t * t) * (1 - .51 * t) + .0017 * ridge + .0037*stud;
      pos.push(radius * Math.cos(tilt), h, radius * Math.sin(tilt));
      const pigment = .76 + .16 * Math.sin(17 * a + t * 34) + .18 * ridge + .27 * arm;
      const shade=(.47+.53*Math.sqrt(1-t*t))*(1-.57*stud);
      colors.push(shade*pigment, shade*pigment*(.52+.43*t)+.13*spine, shade*pigment*(.34+.56*t)+.08*spine);
      const u = start + i, v = start + (i + 1) % sides;
      if (row === 1) idx.push(0, v, u);
      else idx.push(u - sides, v - sides, u, u, v - sides, v);
    }
  }
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    color: new THREE.Color(0xc27049), // rich natural terracotta-ochre cushion starfish
    roughness: 0.72,
    metalness: 0.02,
  });
  patchUnderwaterMaterial(mat, uniforms, {
    worldTerrainLM: terrainLM,
    microDetailNormalMap: microNorm,
    microDetailScale: 6.5,
    microDetailStrength: 0.55,
    causticBoost: 1.15,
    surface: 'star',
    cacheTag: 'uw_starfish',
  });

  const count = 13;
  const vertices: number[] = [], shades: number[] = [], faces: number[] = [];
  let seed = 271828;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let placed = 0;
  for (let i = 0; i < 160 && placed < count; i++) {
    const x = -7.5 + rnd() * 15.5;
    const z = -9.5 + rnd() * 14.0;
    const y = getSeabedHeight(x, z);
    if (y < -12.5 || y > -3.5) continue;
    if (reefTop(x, z) > y + .018 || Math.hypot(x-octopusSite[0], z-octopusSite[1]) < .82) continue;
    const sx = getSeabedHeight(x + .12, z) - getSeabedHeight(x - .12, z);
    const sz = getSeabedHeight(x, z + .12) - getSeabedHeight(x, z - .12);
    if (Math.abs(sx) + Math.abs(sz) > .18) continue;
    const center = new THREE.Vector3(x, y, z);
    const yaw = rnd() * Math.PI * 2, scale = .62 + rnd() * .72;
    // Allow room for the entire longest arm, including its lateral bend.
    const reach = .204 * scale;
    if (neighbours.some(site => site.distanceToPoint(center) < reach) || activeBed?.debris(x, z, reach)) continue;
    neighbours.push(new THREE.Sphere(center, reach));
    const u = scale * Math.cos(yaw), v = scale * Math.sin(yaw);
    const base = vertices.length / 3;
    const pigment = .98 + .58 * Math.sin(x * 128 + z * 73);
    for (let k = 0; k < pos.length; k += 3) {
      const sidestep=Math.sin(16*pos[k]+15*pos[k+2]+yaw)*.20;
      const arm=pos[k]*(1+sidestep), tip=pos[k+2]*(.94-.46*sidestep);
      const px=x+arm*u-tip*v, pz=z+arm*v+tip*u;
      const level = getSeabedHeight(px, pz);
      vertices.push(px, level + scale * (pos[k + 1] - .003), pz);
      shades.push(colors[k], colors[k + 1] * pigment, colors[k + 2] * pigment);
    }
    for (const index of idx) faces.push(index + base);
    activeBed?.imprint(x, z, .128 * scale, .96);
    for (let arm = 0; arm < 5; arm++) {
      const a = yaw + arm * 2 * Math.PI / 5;
      activeBed?.imprint(x + .091 * scale * Math.cos(a), z + .091 * scale * Math.sin(a), .061 * scale, .86);
    }
    placed++;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  geo.setIndex(faces);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ReefSeaStars';
  return mesh;
}

/**
 * Gorgonian sea fans attached to the reef.
 */
function createGorgonianSeaFans(
  reef: THREE.Group,
  bed: ReefContact,
  gardens: ReturnType<typeof reefGardens>,
  occupied: Collision['occupied'],
  uniforms: OceanUniforms,
  mineral: THREE.Data3DTexture,
  obstacles: ObstacleSphere[],
): THREE.InstancedMesh {
  const geo = seaFan();
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      ...REEF_BOUNCE_UNIFORMS,
      uOceanTime: uniforms.uTime,
      uOceanSunDir: uniforms.uSunDir,
      uOceanCamDepth: uniforms.uCamDepth,
      carbonate: { value: mineral },
      sunDepth: uniforms.sunDepth,
      animals: uniforms.visitors,
    },
    vertexShader: /* glsl */ `
      attribute float radius;
      uniform float uOceanTime;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vTip;
      varying vec3 vStem;
      varying float pigment;
      varying float girth;
      void main() {
        float aTip=max(0.,position.y-.082);
        girth=radius;
        vTip = clamp(aTip*1.61,0.,1.);
        vStem=position;
        vec4 instBase = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 lp = position;
        float ph = instBase.x * 0.5 + instBase.z * 0.4;
        pigment=.5+.5*sin(33.2*ph);
        lp.z+=aTip*.08*sin(6.*lp.x+ph+3.*lp.y);
        lp.x+=aTip*(.072*sin(ph*1.74)+.035*sin(12.*lp.y+5.*lp.x+ph*5.));
        lp.y+=aTip*.054*sin(10.*lp.x+ph*7.);
        lp.x*=.82+.27*pigment;
        float crown=smoothstep(.11,.64,length(lp.xy-vec2(0.,.13)));
        float wave=sin(lp.x*9.+ph*7.)+.6*sin(lp.x*16.+ph*19.);
        lp.xy+=(lp.xy-vec2(0.,.13))*(.105*crown*wave);
        lp.z+=.037*crown*sin(lp.x*13.+ph*5.);
        lp.y+=aTip*(.118*sin(3.6*lp.x+ph*3.)+.039*cos(13.*lp.x+ph));
        float surge=uOceanTime*1.21+ph-1.26*aTip+.51*lp.x;
        float flex=.102*sin(surge)+.046*sin(1.47*surge+2.2*lp.x+ph);
        lp.z += flex * aTip * aTip;
        lp.x += cos(uOceanTime * 0.92 + ph * 1.3) * 0.06 * aTip * aTip;
        vec4 wp = modelMatrix * instanceMatrix * vec4(lp, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * vec3(normal.x,normal.y-2.*aTip*flex*normal.z,normal.z));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CARBONATE}
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vTip;
      varying vec3 vStem;
      varying float pigment;
      varying float girth;
      ${OCEAN_OPTICS_GLSL}
      ${REEF_BOUNCE_CUSTOM_GLSL}
      ${REEF_SHADOW_GLSL}
      ${SWIMMER_SHADOW_GLSL}
      ${REEF_WATER}
      void main() {
        vec3 N=normalize(vWorldNormal);
        float fine=1.-smoothstep(.0016,.0059,girth);
        float tip=clamp(.50*vTip+.48*fine,0.,1.);
        // The axis, porous sheath and polyp mouths all travel with the colony.
        vec3 slope;
        vec4 film=carbonateLayers(vStem*2.27+.17*pigment,slope);
        float flare=1.-smoothstep(.072,.167,vStem.y+.074*(film.g-.5));
        vec3 t=vStem*315.;
        vec3 cell=t+.22*sin(t.zxy*2.73)+.13*cos(t.yzx*4.46);
        float width=length(fwidth(t));
        vec3 offset=fract(cell)-.5;
        float d=length(offset);
        float visible=(1.-smoothstep(.39,1.18,width));
        float cup=smoothstep(.06,.22,d)*(1.-smoothstep(.23,.45,d))*visible;
        float centre=(1.-smoothstep(.075,.24,d))*visible;
        vec3 facet=carbonateNormal(N,(.30+.62*flare)*slope+offset*(1.46*centre-1.56*cup));
        float band=smoothstep(.31,.68,.53*film.r+.39*film.g+.14*sin(24.*vStem.y+15.*vStem.x));
        vec3 rose=mix(vec3(.43,.107,.057),vec3(.225,.049,.202),pigment);
        vec3 young=mix(rose,vec3(.37,.255,.277),.19+.43*band);
        vec3 stem=mix(rose*.40,rose*.71,film.g);
        vec3 flesh=mix(stem,young,tip);
        flesh*=.33+.45*film.b+.52*film.g+.23*film.r+.44*cup-.67*centre;
        flesh+=vec3(.152,.113,.094)*cup*fine;
        // Encrusting algae and grit reclaim the shaded margins of the foot.
        vec3 foot=carbonatePigment(film,stem);
        flesh=mix(flesh,foot*.76,flare*(.33+.57*band));
        float shade=reefSun(vWorldPos,N)*movingShade(vWorldPos);
        vec3 V=normalize(cameraPosition-vWorldPos);
        float sun=dot(facet,uOceanSunDir);
        float back=pow(max(dot(V,-uOceanSunDir),0.),2.)*fine;
        float ndl=.84*max(sun,0.)+fine*(.13+.31*max(-sun,0.))+.36*back;
        float sky=.93+.22*facet.y;
        vec3 light=vec3(.19,.24,.30)*sky+shade*ndl*vec3(1.05,1.,.96);
        float contact=smoothstep(.067,.153,vStem.y+.033*(film.g-.5));
        vec3 lit=flesh*light*(.54+.46*contact);
        lit*=exp(-max(0.,-vWorldPos.y-7.)*vec3(.178,.089,.05));
        lit*=.87+.94*computeOpticalCaustics(vWorldPos,facet,uOceanSunDir,uOceanTime,shade);
        lit+=sampleReefBounce(vWorldPos,N,facet,flesh)*(.54+.46*contact);
        vec3 ray=vWorldPos-cameraPosition;
        gl_FragColor=vec4(reefWater(lit,ray,length(ray)),1.);
      }
    `,
  });

  const count = 24;
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const dummy = new THREE.Object3D();
  const plant = fanNursery(reef, bed, gardens, occupied);
  let seed = 1618033;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let placed = 0;
  for (let i = 0; i < 360 && placed < count; i++) {
    const obs = obstacles[i % Math.max(1, obstacles.length)];
    const ang = rnd() * Math.PI * 2;
    const rad = (obs?.radius ?? 1.4) * (0.68 + rnd() * 1.05);
    const x = (obs ? obs.center.x : 0) + Math.cos(ang) * rad;
    const z = (obs ? obs.center.z : -6) + Math.sin(ang) * rad;
    const y = getSeabedHeight(x, z);
    if (reefTop(x, z) < y + 0.08 && i % 4) continue;
    if (reefTop(x, z) > -6.15 || reefTop(x, z + 0.08) < reefTop(x, z) - 0.25) continue;
    if (y < -16.5 || y > -3.2) continue;
    // The attachment must be supported across its width on broken rock.
    const anchor = reefTop(x, z);
    let height = anchor;
    for (let j = 0; j < 8; j++)
      height = Math.min(height, reefTop(x + 0.068 * Math.cos(j * 0.7854), z + 0.068 * Math.sin(j * 0.7854)));
    dummy.position.set(x, anchor, z);
    // Keep the original scatter sequence. The site normal now supplies tilt.
    rnd();
    dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
    rnd();
    dummy.scale.setScalar(0.45 + rnd() * 0.69);
    if (anchor - height > 0.146) continue;
    if (!plant(dummy)) continue;
    const scale = dummy.scale.y;
    const foot = dummy.position;
    bed.imprint(foot.x, foot.z, .16 * scale, .86);
    const sun = uniforms.uSunDir.value;
    for (let j = 1; j <= 4; j++) {
      const h = .118 * j * scale;
      bed.imprint(foot.x - sun.x*h/sun.y, foot.z - sun.z*h/sun.y, .098 * scale + .36*h, .36);
    }
    dummy.updateMatrix();
    mesh.setMatrixAt(placed++, dummy.matrix);
  }
  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.name = 'GorgonianSeaFans';
  return mesh;
}

// Small colonies share a mesh and the same living tissue as the large
// colonies. Keep the seed stream independent of the number of vertices.
function plantSpecimens(
  scans: Awaited<ReturnType<typeof loadSpecimens>>,
  tissue: ReturnType<typeof specimenMaterial>,
  obstacles: ObstacleSphere[],
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = 'InstancedSmithsonianCorals';
  let seed = 88224466;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const dummy = new THREE.Object3D();

  const perSpecies = 8;
  for (const [sIdx, { name, sprig }] of scans.entries()) {
    const inst = new THREE.InstancedMesh(sprig, tissue(name), perSpecies);
    let placed = 0;
    for (let attempt = 0; attempt < 280 && placed < perSpecies; attempt++) {
      let x: number;
      let z: number;
      if (placed < 4) {
        // Keep open sand between the denser groups.
        x = -2.8 + rnd() * 11.2;
        z = -9.2 + rnd() * 11.8;
      } else if (placed < 7 && obstacles.length > 0) {
        const obs = obstacles[(attempt + sIdx * 5) % obstacles.length];
        const ang = rnd() * Math.PI * 2;
        const rad = obs.radius * (0.72 + rnd() * 1.15);
        x = obs.center.x + Math.cos(ang) * rad;
        z = obs.center.z + Math.sin(ang) * rad;
      } else {
        x = -10.5 + rnd() * 21.0;
        z = -11.5 + rnd() * 16.0;
      }
      const y = getSeabedHeight(x, z);
      if (y < -14.8 || y > -3.2) continue;
      const sx = Math.abs(getSeabedHeight(x + 0.35, z) - y);
      const sz = Math.abs(getSeabedHeight(x, z + 0.35) - y);
      if (sx + sz > 0.45) continue;

      const sc = .24 + rnd() * .46;
      dummy.position.set(x, y - 0.16 * sc, z);
      dummy.rotation.set((rnd() - 0.5) * 0.28, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.28);
      dummy.scale.set(sc * (0.85 + rnd() * 0.3), sc * (0.75 + rnd() * 0.5), sc * (0.85 + rnd() * 0.3));
      dummy.updateMatrix();
      // The scan origin is not necessarily the holdfast. Seat tilted bases
      // using the lowest part of the actual colony over the sloping floor.
      const local = sprig.getAttribute('position');
      const sample = new THREE.Vector3();
      let gap = Infinity;
      for (let k = 0; k < local.count; k += 5) {
        sample.fromBufferAttribute(local, k).applyMatrix4(dummy.matrix);
        gap = Math.min(gap, sample.y - getSeabedHeight(sample.x, sample.z));
      }
      if (gap > -.045 * sc) {
        dummy.position.y -= gap + .045 * sc;
        dummy.updateMatrix();
      }
      inst.setColorAt(placed, new THREE.Color(0.82 + rnd() * 0.52, 0.74 + rnd() * 0.46, 0.68 + rnd() * 0.44));
      inst.setMatrixAt(placed++, dummy.matrix);
    }
    inst.count = placed;
    inst.instanceMatrix.needsUpdate = true;
    inst.name = `InstCoral_${name}`;
    grp.add(inst);
  }
  return grp;
}

// Original meshes and UVs, including separate handles, straps and latches.
// Register these before generating contact, sunlight, sediment and collision.
async function loadCargo(file: string, names: string[]) {
  const res = await fetch('./reef/' + file + '.bin');
  if (!res.ok) throw Error('Missing wreck cargo ' + file);
  const data = unpack(new Uint8Array(await res.arrayBuffer()));
  const items = new Map<string, THREE.BufferGeometry>();
  let offset = 0;
  const Index = file === 'cask' ? Uint16Array : Uint32Array;
  for (const name of names) {
    const [n, count] = new Uint32Array(data, offset, 2);
    offset += 8;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data, offset, n*3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(data, offset + n*12, n*3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(data, offset + n*24, n*2), 2));
    geo.setIndex(new THREE.BufferAttribute(new Index(data, offset + n*32, count), 1));
    offset += 32*n + Index.BYTES_PER_ELEMENT * count;
    items.set(name, geo);
  }
  if (offset !== data.byteLength) throw Error('Invalid cargo data for ' + file);
  return items;
}

export async function buildOceanReefWorld(
  uniforms: OceanUniforms,
  onProgress?: (pct: number, label: string) => void,
  /** Half the sides on each strand of weed, for the reef that phones get. */
  slim = false,
): Promise<OceanReefWorld> {
  const group = new THREE.Group();
  group.name = 'OceanReefWorld';

  onProgress?.(8, 'Preparing the dive…');
  const gltfLoader = new GLTFLoader();
  const manifestPromise = fetch('./reef_manifest.json').then((res) => res.json() as Promise<ReefManifest>);
  const terrainPromise = manifestPromise.then((manifest) => {
    const mounts = manifest.beacons.filter(b => b.pos[1] < -15).map(b => b.pos.slice());
    return {
      mounts,
      terrain: (x: number, z: number) => baseHeight(x, z, mounts),
    };
  });

  onProgress?.(18, 'Loading the reef…');
  const [manifest, { mounts, terrain }, sandDiff, sandNorm, rockDiff, rockNorm, terrainLM, propsLM, gltf, relief, applyLight, scans, plankMap, branches, cask, cargo, pinnaceColour, pinnaceNormal, rockArm] = await Promise.all([
    manifestPromise,
    terrainPromise,
    loadPicture('./textures/coast_sand_01_diffuse.webp'),
    loadPicture('./textures/coast_sand_01_nor_gl.webp'),
    loadPicture('./textures/rock_pitted_mossy_diffuse.webp'),
    loadPicture('./textures/rock_pitted_mossy_nor_gl.webp'),
    manifestPromise.then((m) => loadPicture(m.terrainLightmap)),
    manifestPromise.then((m) => loadPicture(m.propsLightmap)),
    loadModel(gltfLoader, 'reef_world').then(scene => {
      onProgress?.(65, 'Loading the reef…');
      return scene;
    }),
    terrainPromise.then(({ terrain: t }) => livingReef(uniforms, t)),
    loadStaticLight(),
    loadSpecimens(),
    loadPicture('./reef/weathered-planks.webp'),
    loadCrest(),
    loadCargo('cask', ['wooden_barrels_01_barrel01']),
    loadCargo('cargo', ['treasure_chest', 'wooden_crate_01', 'wooden_bucket_01']),
    loadPicture('./reef/pinnace.webp'),
    loadPicture('./reef/pinnace-normal.webp'),
    loadPicture('./textures/rock_pitted_mossy_arm.webp'),
  ]);
  plankMap.wrapS = plankMap.wrapT = THREE.RepeatWrapping;
  plankMap.anisotropy = 8;
  plankMap.colorSpace = THREE.SRGBColorSpace;

  // Configure linear data lightmaps (R=SunShadow, G=ContactAO, B=SkyGI) — exact Blender glTF flipY=false alignment!
  for (const lm of [terrainLM, propsLM]) {
    lm.flipY = false;
    lm.colorSpace = THREE.NoColorSpace;
    lm.minFilter = THREE.LinearMipmapLinearFilter;
    lm.magFilter = THREE.LinearFilter;
    lm.wrapS = THREE.ClampToEdgeWrapping;
    lm.wrapT = THREE.ClampToEdgeWrapping;
    lm.anisotropy = 16;
    lm.needsUpdate = true;
  }

  // Seat loose debris in the actual new seabed. The exported wreck
  // combines several distant objects in each material, so group them by site.
  gltf.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.parent?.name !== 'Reef_Wreck') return;
    const name = o.material.name, p = o.geometry.getAttribute('position');
    const restored = cargo.get(name) ?? cask.get(name);
    if (restored) {
      o.geometry.dispose();
      o.geometry = restored;
    } else if (name === 'dead_tree_trunk_02') {
      // The fork used to pierce the rail. Lay it lengthwise in the channel
      // between the east bank and the granite, following the grade there.
      const rotation = new THREE.Euler(-.22, -.33, 0);
      const centre = new THREE.Vector3(3.33, -10.43, -8.53);
      const site = new THREE.Vector3(8.92, terrain(8.92, -5.25) + .085, -5.25);
      const normal = o.geometry.getAttribute('normal');
      const v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        if (p.getZ(i) > -4) {
          p.setXYZ(i, (p.getX(i) + 2.6) * .61 - 2.88, (p.getY(i) + 8) * .61 - 8.56, (p.getZ(i) - .8) * .61 + 1.22);
        } else {
          v.fromBufferAttribute(p, i).sub(centre).applyEuler(rotation).multiplyScalar(.79).add(site);
          p.setXYZ(i, v.x, v.y, v.z);
          v.fromBufferAttribute(normal, i).applyEuler(rotation);
          normal.setXYZ(i, v.x, v.y, v.z);
        }
      }
    } else if (name === 'seadogs_compass') {
      // The lid is open. Settle the base of the case on the grade, so
      // the hinge and the rim sink into the sediment but the face stays up.
      const centre = new THREE.Vector3(.406, -8.46, -2.473);
      const { x, z } = centre;
      const normal = new THREE.Vector3(
        terrain(x - .09, z) - terrain(x + .09, z),
        .18,
        terrain(x, z - .09) - terrain(x, z + .09),
      ).normalize();
      const caseNormal = new THREE.Vector3(.027, .963, .269).normalize();
      const tilt = new THREE.Quaternion().setFromUnitVectors(caseNormal, normal);
      o.geometry.translate(-x, -centre.y, -z);
      o.geometry.applyQuaternion(tilt);
      o.geometry.translate(x, terrain(x, z) + .009, z);
    } else if (name === 'Barrel_01') {
      // Three separate drums share one material. Each occupies 1,800
      // consecutive triangles in the export. Measure the crest separately
      // for each one so the two on the shelf can settle at different depths.
      const faces = o.geometry.index!;
      const sites = [
        { x: 2.67, z: -7.055, dx: .072, dz: -.025, yaw: .52, size: .83, reveal: .29 },
        { x: 3.50, z: -7.13, dx: .279, dz: -.12, yaw: 2.5, size: .83, reveal: .192 },
        { x: 6.45, z: -8.1, dx: 0, dz: 0, yaw: 0, size: 1, reveal: .31 },
      ];
      for (const [drum, { x, z, dx, dz, yaw, size, reveal }] of sites.entries()) {
        const cs = size * Math.cos(yaw), sn = size * Math.sin(yaw);
        const vertices = new Set<number>();
        const start = drum * 1800 * 3;
        for (let j = start; j < start + 1800 * 3; j++) vertices.add(faces.getX(j));
        let crest = -Infinity;
        for (const i of vertices) {
          const u = x + dx + cs * (p.getX(i) - x) + sn * (p.getZ(i) - z);
          const v = z + dz + cs * (p.getZ(i) - z) - sn * (p.getX(i) - x);
          p.setXYZ(i, u, size * p.getY(i), v);
          crest = Math.max(crest, p.getY(i) - terrain(u, v));
        }
        for (const i of vertices) p.setY(i, p.getY(i) + reveal - crest);
      }
      // Separate the flat end plates from the rolled rims. Shared normals
      // in the export threw triangular shadows across the caps.
      const creased = toCreasedNormals(o.geometry, .66);
      o.geometry.dispose();
      o.geometry = mergeVertices(creased, 1e-5);
      creased.dispose();
    } else if (/lantern|buoy/i.test(name)) {
      let min = Infinity;
      for (let i=0; i<p.count; i++)
        min = Math.min(min, p.getY(i) - terrain(p.getX(i), p.getZ(i)));
      if (min > -.06) o.geometry.translate(0,-min-.09,0);
    } else return;
    o.geometry.computeBoundingBox();
    o.geometry.computeBoundingSphere();
  });
  const library = await gardenLibrary(uniforms, relief.samoa, rockNorm, relief.carbonate, {
    ...REEF_BOUNCE_UNIFORMS,
    ground: relief.ground,
    turf: relief.turf,
    coast: { value: sandDiff },
    grain: { value: sandNorm },
    limestone: { value: rockDiff },
    relief: { value: rockNorm },
    cavities: { value: rockArm },
    baked: { value: terrainLM },
  });
  relief.turf.value=library[2].photo;
  relief.crag.value=rockDiff;
  relief.bump.value=rockNorm;
  relief.cavities.value=rockArm;
  const heads = relief.group;
  gltf.scene.add(heads);
  // Install the same intact deck and rails for sunlight, attachment,
  // collision and rendering before any spatial indices are built.
  const sockets = new THREE.DataTexture();
  const { fouling, turf } = applyLight(gltf.scene);
  pinnaceColour.flipY = pinnaceNormal.flipY = false;
  pinnaceColour.colorSpace = THREE.SRGBColorSpace;
  const lamps = sternLanterns(uniforms, rockDiff, library[2].photo);
  gltf.scene.add(lamps);
  // The same new branches must cast shadows, support nearby life and
  // deflect the camera. Replace the old scans before indexing the world.
  for (const { name, colony } of scans) {
    const old = gltf.scene.getObjectByName('Coral_' + name) as THREE.Mesh;
    old.geometry.dispose();
    old.geometry = colony;
  }
  const bed = buildReefContact(gltf.scene, uniforms.uSunDir.value, terrain);
  bed.imprint(.406, -2.473, .168, .89); // Compass case
  uniforms.sunDepth.value = bed.sunMap;
  relief.ground.value = bed.map;
  relief.sand.value = sandDiff;
  activeBed = bed;
  const tissue = specimenMaterial(uniforms, library[0].photo, library[2].photo, bed.map, relief.carbonate);


  const surface = (type: 'sand' | 'stone' | 'gravel' | 'drum') =>
    reefSurface(uniforms, bed.map, sandDiff, sandNorm, rockDiff, rockNorm, rockArm, terrainLM, library[2].photo, relief.carbonate, type);
  const seabedMat = surface('sand'), rockMat = surface('stone');
  sandMaterial = seabedMat;
  const patchedCache = new Map<string, THREE.Material>();

  gltf.scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj.parent === heads || obj === lamps) return;
    // glTF keeps a multi-material object's authored name on its parent group.
    const nm = obj.parent?.name.startsWith('Reef_') ? obj.parent.name : obj.name;

    if (nm === 'SeabedTerrain' || nm.startsWith('SeabedTerrain')) {
      obj.geometry.dispose();
      obj.geometry = bed.floor;
      obj.material = seabedMat;
      return;
    }
    if (nm === 'Reef_Wreck' && obj.material.name === 'Barrel_01') {
      obj.material = surface('drum');
      return;
    }
    if (nm === 'Reef_Rocks') {
      obj.material = rockMat;
      return;
    }

    if (nm.startsWith('Coral_')) {
      obj.material = tissue(nm.slice('Coral_'.length));
      return;
    }
    const applyPropMat = (srcMat: THREE.Material): THREE.Material => {
      if (!(srcMat instanceof THREE.MeshStandardMaterial)) return srcMat;
      const hasUv1 = Boolean(obj.geometry.attributes.uv1);
      const isWreck = nm.includes('Wreck') || nm.includes('Ship') || nm.includes('Galleon');
      const compass = srcMat.name === 'seadogs_compass';
      const kind = compass
        ? 'compass'
        : isWreck
        ? 'ship'
        : nm.includes('Buoy')
        ? 'buoy'
        : nm.includes('Shell')
        ? 'shell'
        : 'rock';
      const key = `${srcMat.uuid}::${kind}::${hasUv1 ? 'uv1' : 'no'}`;
      const cached = patchedCache.get(key);
      if (cached) return cached;

      const mat = srcMat.clone();
      if (isWreck && srcMat.name.includes('pinnace')) {
        mat.map = pinnaceColour;
        mat.normalMap = pinnaceNormal;
        mat.roughnessMap = mat.metalnessMap = null;
        mat.roughness = .86;
        mat.metalness = .02;
      }
      if (compass) {
        mat.color.multiplyScalar(1.23);
        mat.metalness = .32;
        mat.roughness = .83;
      } else if (isWreck || nm.includes('Barrel') || nm.includes('Crate') || nm.includes('Debris')) {
        mat.color.multiply(new THREE.Color(1.19, 0.92, 0.72));
        mat.envMapIntensity=.42;
        mat.roughness = Math.max(mat.roughness, 0.74);
        if (mat.normalMap) mat.normalScale.set(1.25, 1.25);
      } else if (nm.includes('Buoy')) {
        mat.color.multiply(new THREE.Color(0.92, 0.78, 0.72));
        mat.roughness = Math.max(mat.roughness, 0.68);
        if (mat.normalMap) mat.normalScale.set(1.3, 1.3);
      } else if (nm.includes('Shell')) {
        mat.color.multiply(new THREE.Color(1.02, 0.96, 0.88));
      } else {
        mat.color.multiply(new THREE.Color(1.10, 0.93, 0.82));
        if (mat.normalMap) mat.normalScale.set(1.42, 1.42);
      }

      const timber = isWreck && /dutch_ship|pinnace/.test(srcMat.name);
      const isWood = timber || (isWreck && /hull|ship|wood|barrel|crate|chest|trunk|bucket/i.test(srcMat.name));
      const cargoItem = cargo.has(srcMat.name);
      const loose = isWreck && !timber && (isWood || compass);
      if (cargoItem) {
        mat.color.set(0xffffff);
        mat.roughness = 1;
        mat.metalness = .22;
        mat.normalScale.set(.97,.97);
      }
      patchUnderwaterMaterial(mat, uniforms, {
        cargoItem,
        sediment: loose ? { bed: bed.map, sand: sandDiff } : undefined,
        timber: timber ? { boards: plankMap, sand: sandDiff, sockets } : undefined,
        cyclesDataMap: hasUv1 && !isWood && !compass ? propsLM : null,
        microDetailNormalMap: kind === 'rock' || isWood ? rockNorm : null,
        encrust: isWood ? library[2].photo : undefined,
        patina: compass || kind === 'rock' || isWood ? rockDiff : undefined,
        surface: compass ? 'instrument' : isWood ? 'wood' : kind === 'rock' ? 'stone' : undefined,
        microDetailScale: timber || cargoItem ? 8.7 : 1.65,
        microDetailStrength: timber || cargoItem ? .28 : .62,
        causticBoost: isWood ? 0.95 : 1.12,
        cacheTag: `uw_reef_${kind}`,
      });
      patchedCache.set(key, mat);
      return mat;
    };

    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map(applyPropMat);
    } else {
      obj.material = applyPropMat(obj.material);
    }
  });

  // Include the exposed lips in the same shadows, wildlife clearance,
  // reef planting and two-sided collision queries as the original rocks.
  const ledges = wallLedges(bed, mounts, erosion);
  bed.addLimestone(ledges, true);
  // The rock group's baked visibility buffers only cover the original scans.
  const outcrops = new THREE.Mesh(ledges, rockMat);
  outcrops.name = 'LimestoneLedges';
  gltf.scene.add(outcrops);

  // Mount each instrument flush to its support. The old stern marker was
  // several metres inside the wreck's collision volume, below the hull.
  const wreck = gltf.scene.getObjectByName('Reef_Wreck');
  gltf.scene.updateMatrixWorld(true);
  for (const def of manifest.beacons) {
    const [x, , z] = def.pos;
    if (def.id === 'b3' && wreck) {
      const ray = new THREE.Raycaster(new THREE.Vector3(1.6, 0, -14.4), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObject(wreck)[0];
      if (hit?.face) {
        def.pos = hit.point.toArray();
        def.mountNormal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).toArray();
        def.label = 'SHIPWRECK HULL';
        continue;
      }
    }
    def.pos[1] = reefTop(x, z);
    def.mountNormal = new THREE.Vector3(
      reefTop(x - .16, z) - reefTop(x + .16, z),
      .32,
      reefTop(x, z - .16) - reefTop(x, z + .16),
    ).normalize().toArray();
    bed.imprint(x, z, .38, .93);
  }
  group.add(gltf.scene);

  const obstacles: ObstacleSphere[] = manifest.obstacles.map((o) => ({
    center: new THREE.Vector3(...o.center),
    radius: o.radius,
  }));
  const shelters: ShelterZone[] = manifest.shelters.map((s) => ({
    center: new THREE.Vector3(...s.center),
    radius: s.radius,
    label: s.label,
  }));

  const instCorals = plantSpecimens(scans, tissue, obstacles);
  const triangles = indexTriangles(gltf.scene);
  const { slide, crest, occupied, steer } = collide(triangles);
  plantCorals(instCorals, bed, manifest.beacons.map(b => b.pos), occupied);
  group.add(instCorals);
  const buds = library.find(kind => kind.shape === 'digitate')!.mat;
  const plates = library.find(kind => kind.shape === 'laminar')!.mat;
  const coloniesOnStone = reefColonies(bed, branches, buds, plates, manifest.beacons, occupied);
  group.add(coloniesOnStone);
  const urchins = createSeaUrchins(uniforms, terrainLM, obstacles, bed, occupied, [instCorals, coloniesOnStone]);
  group.add(urchins);
  const livingObstacles: ObstacleSphere[] = [];
  // Include the crest and the large individual corals in near-camera contact.
  const matrix = new THREE.Matrix4();
  for (const plants of [instCorals, coloniesOnStone]) {
    plants.traverse(o => {
      if (!(o instanceof THREE.InstancedMesh)) return;
      o.geometry.computeBoundingSphere();
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, matrix);
        const volume = o.geometry.boundingSphere!.clone().applyMatrix4(matrix);
        if (volume.radius > .105) livingObstacles.push({ center: volume.center, radius: volume.radius * .73 });
      }
    });
  }
  const limestone = coralBases(gltf.scene, instCorals, bed, rockMat);
  const gardens = reefGardens(library, gltf.scene, bed, manifest.beacons, livingObstacles, slide, coloniesOnStone);
  const fans = createGorgonianSeaFans(group, bed, gardens, occupied, uniforms, relief.carbonate, obstacles);
  // Reserve the actual settled locations, including relocated urchins.
  const neighbours: THREE.Sphere[] = [];
  function reserve(mesh: THREE.InstancedMesh, radius: number) {
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      neighbours.push(new THREE.Sphere(
        new THREE.Vector3().setFromMatrixPosition(matrix), radius * matrix.getMaxScaleOnAxis()));
    }
  }
  for (const o of urchins.children) {
    if (o instanceof THREE.InstancedMesh && !o.material.transparent) reserve(o, .24);
  }
  const grass = createMarineFloraTufts(uniforms, terrainLM, obstacles, neighbours, livingObstacles, gardens, occupied);
  reserve(grass, .14);
  group.add(grass);
  group.add(shellGravel(surface('gravel'), bed, fans));
  group.add(createSeaStars(uniforms, terrainLM, rockNorm, neighbours));
  group.add(fans);

  // The few-centimetre growth fits inside the swimmer's clearance
  // around the solid outcrop. Include it in the static shadow pass.
  group.add(relief.tips);
  bed.castShadow(relief.tips.geometry);
  const drawDetails = visibleDetails(group, bed);
  bed.publishCanopy();
  group.add(gardens.group);
  gardens.shadeRoots(fans);
  shadeTimbers(sockets, gardens.holdfasts, turf);
  const shells = new THREE.MeshStandardMaterial({vertexColors:true, roughness:.94, envMapIntensity:.32});
  patchUnderwaterMaterial(shells, uniforms, {
    patina:rockDiff, surface:'growth', causticBoost:.89, cacheTag:'encrusted_hardware',
  });
  const beds = new THREE.Mesh(fouling,shells);
  beds.name = 'Wreck_shell_beds';
  gltf.scene.add(beds);
  const sides = slim ? 6 : 12;
  const weed = new THREE.MeshStandardMaterial({vertexColors:true, roughness:.94, envMapIntensity:.32});
  weed.onBeforeCompile = shader => {
    shader.vertexShader = 'uniform float uOceanTime;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       float flow = sin(1.47*uOceanTime + position.x*2.47 - position.z*.82);
       int ring = (gl_VertexID % ${4 * sides + 1}) / ${sides};
       float flex = smoothstep(0.,4.,float(ring));
       transformed.xz += flex * vec2(.00114*flow, .00054*sin(position.y*3.1+uOceanTime));`,
    );
    shader.uniforms.filament = { value: library[2].photo };
    shader.fragmentShader = 'uniform sampler2D filament;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
       // Sample the interior of the same reef study used on the hull.
       vec2 u = vUwWorldPos.xz + vec2(.41,.73)*vUwWorldPos.y;
       vec2 v = vUwWorldPos.zy - vec2(.78,.33)*vUwWorldPos.x;
       vec2 crop = vec2(.92,.64);
       vec3 flake = texture2D(filament, .06 + crop*abs(fract(u*4.1)-.5)*2.).rgb;
       vec3 speck = texture2D(filament, .06 + crop*abs(fract(v*7.9)-.5)*2.).rgb;
       float mottling = dot(flake+.68*speck,vec3(.26,.63,.11));
       float shade = smoothstep(.07,.39,mottling);
       diffuseColor.rgb *= (.136+.82*shade+.74*flake)*vec3(1.,.75,.72);`,
    );
  };
  patchUnderwaterMaterial(weed, uniforms, {
    surface:'wood', causticBoost:.81, cacheTag:'timber_garden',
    microDetailScale:11, microDetailNormalMap:rockNorm, microDetailStrength:.78,
  });
  const fronds = new THREE.Mesh(slim ? simplerTufts(turf) : turf, weed);
  fronds.name = 'Wreck_fronds';
  gltf.scene.add(fronds);
  gltf.scene.add(limestone);
  const hullMeshes: ReefBounceHullMesh[] = [];
  if (wreck) {
    wreck.updateWorldMatrix(true, true);
    for (const child of wreck.children) {
      if (!(child instanceof THREE.Mesh)) continue;
      const matName = Array.isArray(child.material)
        ? child.material.map((m) => m.name).join(' ')
        : child.material.name;
      if (/dutch_ship|pinnace/.test(matName)) {
        hullMeshes.push({ geometry: child.geometry, matrixWorld: child.matrixWorld.clone() });
      }
    }
  }
  const drawStatic = drawPatches(patchReef(group), bed.hidden);
  const dive = planHeights((x,z) => Math.max(crest(x,z), reefTop(x,z)), livingObstacles, manifest.beacons);
  const reefFrustum = new THREE.Frustum(), reefVp = new THREE.Matrix4();
  return {
    group,
    manifest,
    obstacles: livingObstacles,
    slide,
    steer,
    autoDive: diveAlong(dive),
    weathering:rockDiff,
    shelters,
    getHeight: bed.height,
    bounceWorld: {
      getHeight: bed.height,
      getStoneTop: bed.stoneTop,
      getProximity: bed.proximity,
      getSunVisibility: bed.sunVisibility,
      hullMeshes,
    },
    update(_time, camera, sharedFrustum) {
      let frustum = sharedFrustum;
      if (!frustum) {
        camera.updateMatrixWorld(true);
        reefFrustum.setFromProjectionMatrix(reefVp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        frustum = reefFrustum;
      }
      drawDetails(camera, frustum);
      drawStatic(camera, frustum);
      gardens.update(camera, frustum);
    },
    parts: { bed, gardens, solid: triangles.meshes, sand: seabedMat, dive },
  };
}
