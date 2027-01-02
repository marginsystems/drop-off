import { loadModel, loadPicture, shape } from './packed-assets.ts';
import { fitBase, fouling } from './beacon-mounts.ts';
import { sardineRun } from './sardines.ts';
import { chromis, CHROMIS_GLSL } from './chromis.ts';
import { swimmerContacts } from './swimmer-contact.ts';
import { lyretail, ANTHIAS_GLSL } from './anthias.ts';
import { blueWhaleGeometry, whaleCruise } from './rorqual.ts';
import { crabSpots } from './reef-colonies.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { type OceanUniforms, patchUnderwaterMaterial } from '../render/ocean-optics.ts';
import type { BeaconDef, OceanReefWorld, ShelterZone } from './seabed-and-reef.ts';
import { getSeabedHeight, reefTop, seatOctopus, octopusSite } from './seabed-and-reef.ts';

import { animateSkin, swimShader, type Stroke, type Tail } from './swimming.ts';
import { REMIX } from '../remix.config.ts';

function createBlueWhale(uniforms: OceanUniforms, bend: { value: number }): THREE.Mesh {
  const geo = shape('whale', blueWhaleGeometry);
  const mat = new THREE.MeshStandardMaterial({
    roughness: .61,
    metalness: 0,
  });
  patchUnderwaterMaterial(mat, uniforms, { causticBoost: 0.45, cacheTag: 'uw_whale_base', surface: 'whale' });
  animateSkin(mat, uniforms, 'whale', undefined, bend);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'AbyssalBlueWhale';
  return mesh;
}

interface FishAgent {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  home: THREE.Vector3;
  phase: number;
  beat: number;
  scale: number;
  silver: boolean;
  steer: THREE.Vector3;
  heading: THREE.Vector3;
  dorsal: THREE.Vector3;
  roll: number;
  cover?: { retreat:number; offset:THREE.Vector3; };
}

// Keep the two shoals in the same water. Sort a separate list along one
// axis so the scan stops at the edge of each neighbourhood without changing
// instance IDs (individual pigment and tail beat are tied to those IDs).
const byFishX = (a: FishAgent, b: FishAgent) => a.pos.x - b.pos.x;
function schoolTurns(nearby: FishAgent[]) {
  const delta = new THREE.Vector3(), approach = new THREE.Vector3();
  // Give each fish a clear starting position before the first swim step.
  for (let i = 0; i < nearby.length; i++) {
    const a = nearby[i];
    for (let j = 0; j < i; j++) {
      const b = nearby[j];
      const gap = .16 * (a.scale + b.scale);
      delta.subVectors(a.pos, b.pos);
      if (delta.lengthSq() < gap * gap) a.pos.copy(b.pos).add(delta.setLength(gap));
    }
    a.pos.y = Math.max(a.pos.y, reefTop(a.pos.x, a.pos.z) + (a.silver ? .47 : .27));
  }
  return () => {
    nearby.sort(byFishX);
    for (const f of nearby) {
      f.steer.set(0, 0, 0);
      f.heading.copy(f.vel).normalize();
    }
    for (let i = 0; i < nearby.length; i++) {
      const a = nearby[i];
      for (let j = i + 1; j < nearby.length; j++) {
        const b = nearby[j];
        if (b.pos.x - a.pos.x > 1.25) break;
        delta.subVectors(b.pos, a.pos);
        const d2 = delta.lengthSq();
        if (d2 > 1.25 ** 2) continue;
        approach.subVectors(b.vel, a.vel);
        if (a.silver === b.silver) {
          const follow = (a.silver ? .84 : .54) * (1 - d2 / 1.25 ** 2) ** 2;
          a.steer.addScaledVector(approach, follow);
          b.steer.addScaledVector(approach, -follow);
        }
        // Steer to opposite sides of the predicted point of closest
        // approach. Waiting for contact makes fast fish bounce or overlap.
        const t = THREE.MathUtils.clamp(-delta.dot(approach) / (.01 + approach.lengthSq()), 0, .16);
        delta.addScaledVector(approach, t);
        const space = .195 * (a.scale + b.scale) + .055;
        const d = delta.length();
        if (d >= space) continue;
        const turn = 18 * (1 - d / space) ** 2 / Math.max(d, .002);
        a.steer.addScaledVector(delta, -turn);
        b.steer.addScaledVector(delta, turn);
      }
    }
  };
}

export interface BeaconItem {
  id: string;
  label: string;
  depthLabel: string;
  pos: THREE.Vector3;
  collected: boolean;
  group: THREE.Group;
  ledMat: THREE.MeshStandardMaterial;
  ledLight: THREE.PointLight;
  phase: number;
}

export interface MarineLifeUpdate {
  sharkDist: number;
  danger: number; // 0..1
  inShelter: string | null;
  sharkCaughtPlayer: boolean;
  collectedBeacon: BeaconItem | null;
  collectedCount: number;
  totalBeacons: number;
}

/**
 * Real-Time Ampullae of Lorenzini Bio-Electric / Thermal X-Ray Signature Material!
 * Renders glowing Fresnel thermal contour + internal pulsing cardiac bio-field (visible through rock/hull!).
 */
function createBioXRayMaterial(
  uniforms: OceanUniforms,
  coreColor: THREE.Color,
  rimColor: THREE.Color,
  pulseSpeed: number,
  options?: {
    stroke?: Stroke;
    tail?: Tail;
    heartbeat?: boolean;
    depthTest?: boolean;
  },
): THREE.ShaderMaterial {
  const stroke = options?.stroke;
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: options?.depthTest ?? false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: uniforms.uTime,
      uOctopus: uniforms.uOctopus,
      uCoreCol: { value: coreColor.clone() },
      uRimCol: { value: rimColor.clone() },
      uPulseSpeed: { value: pulseSpeed },
      uHeartbeat: { value: options?.heartbeat ? 1.0 : 0.0 },
      uTailPhase: options?.tail?.phase ?? { value: 0 },
      uTailTurn: options?.tail?.turn ?? { value: 0 },
      uTailAmp: options?.tail?.amplitude ?? { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      ${stroke ? swimShader(stroke) : ''}
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        vec3 pos = ${stroke ? 'posed(position,uTime)' : 'position'};
        vec3 bodyNormal = ${stroke ? 'posedNormal(position,normal,pos,uTime)' : 'normal'};
        vLocalPos = pos;
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        #ifdef USE_INSTANCING
          mv = modelViewMatrix * instanceMatrix * vec4(pos, 1.0);
          vNormalV = normalize(normalMatrix * mat3(instanceMatrix) * normal);
        #else
          vNormalV = normalize(normalMatrix * bodyNormal);
        #endif
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCoreCol;
      uniform vec3 uRimCol;
      uniform float uPulseSpeed;
      uniform float uHeartbeat;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float fresnel = pow(max(1.0 - ndv, 1e-4), 2.1);
        float core = pow(max(ndv, 1e-4), 1.6);

        // Living bio-electric cardiac/neural pulse wave!
        float pulse = 0.72 + 0.28 * sin(uTime * uPulseSpeed);
        float heartGlow = 0.0;
        if (uHeartbeat > 0.5) {
          // Great White Shark pulsing thoracic heart & electric lateral-line spinal impulse!
          float cyc = fract(uTime * 0.92);
          float lub = exp(-pow((cyc - 0.14) * 18.0, 2.0));
          float dub = exp(-pow((cyc - 0.29) * 20.0, 2.0)) * 0.75;
          float beat = lub + dub;
          float dHeart = length(vLocalPos - vec3(0.0, -0.08, 1.15));
          heartGlow = exp(-dHeart * 2.2) * (0.65 + beat * 2.6);
          // Travelling nervous-system electrical wave down dorsal spine!
          float spine = exp(-abs(vLocalPos.x) * 4.5) * exp(-abs(vLocalPos.y - 0.05) * 3.5);
          float nerve = sin(vLocalPos.z * 3.2 - uTime * 7.5) * 0.5 + 0.5;
          heartGlow += spine * pow(max(nerve, 1e-4), 3.0) * 0.65;
        }

        // Subtle bio-contour scanlines across X-Ray body
        float scan = 0.85 + 0.15 * sin(vLocalPos.z * 18.0 - uTime * 3.2);
        vec3 col = (uRimCol * fresnel * 1.45 + uCoreCol * core * 0.42) * pulse * scan
                 + vec3(2.8, 1.8, 0.7) * heartGlow;
        float alpha = clamp((fresnel * 0.85 + core * 0.25 + heartGlow * 0.85), 0.0, 1.0);
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });
}

/** 16 Translucent Bioluminescent Deep-Sea Jellyfish pulsing along the twilight drop-off cliff! */
function createBiolumJellyfish(uniforms: OceanUniforms): { group: THREE.Group; update: (t: number) => void } {
  const grp = new THREE.Group();
  grp.name = 'AbyssalJellyfish';

  // Sculpted scalloped translucent bell + 6 graceful trailing oral tentacles
  const bellGeo = new THREE.SphereGeometry(0.26, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const bellMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: uniforms.uTime },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying float vHeight;
      varying vec3 vWp;
      void main() {
        vec3 p = position;
        vHeight = clamp(p.y / 0.26, 0.0, 1.0);
        float phase = modelMatrix[3][0] * 0.7 + modelMatrix[3][2] * 0.5;
        float pulse = sin(uTime * 1.9 + phase);
        // Graceful umbrella contraction at bell rim!
        float rim = 1.0 - vHeight;
        p.xz *= 1.0 + pulse * 0.18 * rim * rim;
        p.y += pulse * 0.04 * vHeight;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWp = wp.xyz;
        vec4 mv = viewMatrix * wp;
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying float vHeight;
      varying vec3 vWp;
      void main() {
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float rim = pow(max(1.0 - ndv, 1e-4), 1.85);
        float pulse = 0.65 + 0.35 * sin(uTime * 2.4 + vWp.x);
        float distFade = exp(-length(vWp - cameraPosition) * 0.065);
        vec3 col = mix(vec3(0.24, 0.68, 1.15), vec3(0.85, 0.38, 1.15), rim) * (0.55 + rim * 1.35) * pulse;
        float alpha = clamp((rim * 0.72 + (1.0 - vHeight) * 0.22) * distFade, 0.0, 0.78);
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });

  // Trailing sinuous oral arms geometry (6 ribbon tendrils hanging beneath bell)
  const tPos: number[] = [];
  const tIdx: number[] = [];
  let vb = 0;
  for (let arm = 0; arm < 6; arm++) {
    const a = (arm / 6) * Math.PI * 2;
    const rx = Math.cos(a) * 0.085;
    const rz = Math.sin(a) * 0.085;
    const segs = 10;
    const len = 0.78 + (arm % 3) * 0.22;
    for (let s = 0; s <= segs; s++) {
      const f = s / segs;
      const w = 0.014 * (1 - f * 0.75);
      const y = 0.02 - f * len;
      tPos.push(rx - w, y, rz, rx + w, y, rz);
    }
    for (let s = 0; s < segs; s++) {
      const k = vb + s * 2;
      tIdx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    vb += (segs + 1) * 2;
  }
  const tendGeo = new THREE.BufferGeometry();
  tendGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  tendGeo.setIndex(tIdx);
  const tendMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: uniforms.uTime },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying float vDrop;
      varying vec3 vWp;
      void main() {
        vec3 p = position;
        vDrop = clamp(-p.y / 1.0, 0.0, 1.0);
        float ph = modelMatrix[3][0] + modelMatrix[3][2];
        p.x += sin(uTime * 1.8 - vDrop * 4.5 + ph) * 0.11 * vDrop;
        p.z += cos(uTime * 1.5 - vDrop * 4.0 + ph * 1.3) * 0.11 * vDrop;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWp = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vDrop;
      varying vec3 vWp;
      void main() {
        float distFade = exp(-length(vWp - cameraPosition) * 0.07);
        vec3 col = mix(vec3(0.45, 0.85, 1.2), vec3(0.75, 0.32, 0.95), vDrop);
        float a = (1.0 - vDrop) * 0.42 * distFade;
        gl_FragColor = vec4(col * a, a);
      }
    `,
  });

  const jellies: Array<{ obj: THREE.Group; base: THREE.Vector3; phase: number }> = [];
  const spots: Array<[number, number, number]> = [
    [-4.8, -11.4, -14.5],
    [-1.8, -13.2, -16.8],
    [3.6, -11.8, -15.2],
    [7.8, -13.5, -17.4],
    [-6.5, -15.8, -18.2],
    [-2.5, -17.4, -20.5],
    [2.4, -16.2, -19.2],
    [6.2, -18.0, -21.0],
    [-8.2, -12.6, -15.8],
    [0.6, -10.8, -13.4],
    [-3.2, -14.8, -18.0],
    [4.8, -15.0, -16.6],
    [-5.4, -19.5, -22.2],
    [1.2, -20.2, -23.0],
    [8.8, -11.4, -14.0],
    [-0.4, -12.2, -15.4],
  ];
  for (let i = 0; i < spots.length; i++) {
    const jg = new THREE.Group();
    const bell = new THREE.Mesh(bellGeo, bellMat);
    const tend = new THREE.Mesh(tendGeo, tendMat);
    jg.add(bell, tend);
    const base = new THREE.Vector3(...spots[i]);
    jg.position.copy(base);
    jg.scale.setScalar(0.72 + (i % 4) * 0.22);
    grp.add(jg);
    jellies.push({ obj: jg, base, phase: i * 1.13 });
  }

  return {
    group: grp,
    update(t: number) {
      for (const j of jellies) {
        j.obj.position.y = j.base.y + Math.sin(t * 0.65 + j.phase) * 0.55;
        j.obj.position.x = j.base.x + Math.cos(t * 0.35 + j.phase) * 0.35;
        j.obj.rotation.z = Math.sin(t * 0.5 + j.phase) * 0.14;
      }
    },
  };
}

export class OceanMarineLife {
  readonly group = new THREE.Group();
  /** Dedicated X-Ray / Ampullae of Lorenzini Thermal Bio-Electric Signature Scene (rendered through rock/wreck in Bio-Sense!). */
  readonly bioScene = new THREE.Scene();

  // Real CC0 5.8m Anatomical Great White Shark predator state
  private readonly shark = new THREE.Group();
  private readonly sharkBio = new THREE.Group();
  private sharkPos = new THREE.Vector3(...REMIX.shark.start);
  private sharkVel = new THREE.Vector3(2.4, 0, 0.3);
  private sharkHeading = new THREE.Vector3(1, 0, 0);
  private sharkAngle = 0;
  readonly contacts = swimmerContacts();
  private readonly tail = { phase: { value: 0 }, amplitude: { value: .46 }, turn: { value: 0 } };
  private sharkState: 'patrol' | 'stalk' | 'retreat' = 'patrol';
  private sharkRetreatTimer = 0;
  private sharkLungeCooldown = 0;

  // 4.2m Giant Manta Ray gliding over the drop-off & sunlit surface
  private readonly manta = new THREE.Group();
  private readonly mantaBio = new THREE.Group();
  private mantaAngle = -.991;
  private mantaPace = .048;

  // Real CC0 1.35m Loggerhead Sea Turtle cruising the sunlit coral reef
  private readonly turtle = new THREE.Group();
  private readonly turtleBio = new THREE.Group();
  private turtleAngle = 0;
  // A smooth route above the actual reef. Look ahead so the animal starts
  // climbing before the lip instead of snapping to the terrain height.
  private readonly turtleTrack = (() => {
    const point = (t:number) => new THREE.Vector3(-.59-Math.sin(t)*5.1,
      -6.17+Math.sin(t*2)*.32,-3.67+Math.sin(t)*1.82+(1-Math.cos(t))*1.77);
    const nodes = Array.from({length:96},(_,i)=>point(i*Math.PI/48));
    const clearance = nodes.map(p=>{
      let y=p.y;
      for(let j=0;j<12;j++){
        const a=j*Math.PI/6;
        y=Math.max(y,reefTop(p.x+.57*Math.sin(a),p.z+.57*Math.cos(a))+.68);
      }
      return Math.max(y,reefTop(p.x,p.z)+.73);
    });
    nodes.forEach((p,i)=>{
      const floor = Math.max(...nodes.map((q,j)=>clearance[j]-.37*Math.hypot(q.x-p.x,q.z-p.z)));
      p.y=Math.min(-1.45,floor);
    });
    return new THREE.CatmullRomCurve3(nodes,true);
  })();

  // Resting octopus, blue crabs and seahorses
  private readonly octopus = new THREE.Group();
  // One response drives the coat, eyes, sucker rows and bio-sense silhouette.
  private readonly display: THREE.Vector3;
  private displayAge = Infinity;
  private alert = false;
  private readonly octopusBio = new THREE.Group();
  private readonly crabs: Array<{ root: THREE.Group; base: THREE.Vector3; phase: number }> = [];
  private readonly seahorses: Array<{ root: THREE.Group; base: THREE.Vector3; phase: number }> = [];

  // 16 Translucent Bioluminescent Deep-Sea Jellyfish along the twilight drop-off (only built when enabled)
  private readonly jellyfish: { group: THREE.Group; update: (t: number) => void } | null = null;

  private readonly whale: THREE.Mesh;
  private readonly sardines: ReturnType<typeof sardineRun>[];
  private readonly cruise = whaleCruise();

  // Silver-blue chromis and lyretail anthias.
  private readonly schoolMesh: THREE.InstancedMesh;
  private readonly anthiasMesh: THREE.InstancedMesh;
  private readonly schoolBioMesh: THREE.InstancedMesh;
  private readonly schoolTailPhase: THREE.InstancedBufferAttribute;
  private readonly anthiasTailPhase: THREE.InstancedBufferAttribute;
  private readonly diverTrack = new THREE.Vector3();
  private drifting = false;
  private readonly schoolTurns: () => void;
  private readonly fishAgents: FishAgent[] = [];
  private readonly anthiasAgents: FishAgent[] = [];
  private readonly dummy = new THREE.Object3D();

  // Static subtrees frozen after boot positioning and creature attachment
  private readonly staticNodes: THREE.Object3D[] = [];
  private readonly trackedAnimals: readonly THREE.Group[];
  private readonly turtleNext = new THREE.Vector3();
  private readonly scratchSlope = new THREE.Vector3();
  private readonly sharkTarget = new THREE.Vector3();
  private readonly sharkGrade = new THREE.Vector3();
  private readonly sharkLookPt = new THREE.Vector3();
  private readonly fishFrame = new THREE.Matrix4();
  private readonly fishOrigin = new THREE.Vector3();
  private readonly diverApproach = new THREE.Vector3();
  private readonly scratchThreat = new THREE.Vector3();
  private readonly whaleHeading = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  // 5 Grounded Sunken Oceanographic Sonar Beacons + X-Ray EM Radar Spheres
  readonly beacons: BeaconItem[] = [];
  private readonly beaconBioRings: THREE.Mesh[] = [];

  private readonly shade: THREE.Vector4[];
  private readonly steer: OceanReefWorld['steer'];

  constructor(
    uniforms: OceanUniforms,
    beaconDefs: BeaconDef[],
    weathering: THREE.Texture,
    steer: OceanReefWorld['steer'],
  ) {
    this.steer = steer;
    this.display = uniforms.uOctopus.value;
    this.shade=uniforms.visitors.value;
    this.group.name = 'OceanMarineLife';
    this.trackedAnimals = [this.manta, this.turtle, this.shark];

    // 1. Great White Shark root + Bio-Sense X-Ray twin
    this.shark.position.copy(this.sharkPos);
    this.shark.name = 'GreatWhiteShark';
    this.group.add(this.shark);
    this.sharkBio.position.copy(this.sharkPos);
    this.bioScene.add(this.sharkBio);

    // 1b. Giant Manta Ray, Loggerhead Sea Turtle & Common Octopus roots + Bio-Sense twins
    this.manta.name = 'GiantMantaRay';
    this.manta.position.set(1.5, -4.6, -9.2);
    this.group.add(this.manta);
    this.bioScene.add(this.mantaBio);

    this.turtle.name = 'LoggerheadSeaTurtle';
    this.turtle.position.set(-1.6, -5.2, -3.4);
    this.group.add(this.turtle);
    this.bioScene.add(this.turtleBio);

    // Common Octopus perched visibly on sunlit foreground coral garden patch
    const [octoX, octoZ] = octopusSite;
    this.octopus.name = 'ReefOctopus';
    this.octopus.position.set(octoX, getSeabedHeight(octoX, octoZ) - .0015, octoZ);
    this.octopus.rotation.y = 0.72;
    this.group.add(this.octopus);
    this.octopusBio.position.copy(this.octopus.position);
    this.octopusBio.rotation.copy(this.octopus.rotation);
    this.bioScene.add(this.octopusBio);
    this.staticNodes.push(this.octopus, this.octopusBio);

    // 1c. Subtle deep jellyfish group disabled in favor of pure photorealistic documentary wildlife
    if (REMIX.animals.jellyfish) {
      this.jellyfish = createBiolumJellyfish(uniforms);
      this.group.add(this.jellyfish.group);
    }

    this.whale = createBlueWhale(uniforms, this.cruise.bend);
    this.cruise.advance(this.whale, 0, 0);
    this.group.add(this.whale);
    this.sardines = [sardineRun(uniforms, this.contacts), sardineRun(uniforms, this.contacts, true)];
    for (const school of this.sardines) {
      this.group.add(school.mesh);
      this.bioScene.add(school.signature);
      this.staticNodes.push(school.mesh, school.signature);
    }
    this.contacts.update(0, this.whale, this.manta, this.turtle, this.shark, this.tail, this.shade, this.cruise.bend.value);

    // Blue-green chromis and golden reef anthias.
    const fishGeo = shape('chromis', chromis);
    // Two batches per species. Only the fin membranes transmit the
    // background. Opaque bodies still occlude the opposite pectoral fin.
    const shoalPaint = (color: number, metalness: number, roughness: number, causticBoost: number, silver=false) =>
      [false, true].map((fin) => {
        const mat = new THREE.MeshStandardMaterial({
          color, metalness, roughness: fin ? .58 : roughness,
          transparent: fin, depthWrite: !fin, side: fin ? THREE.DoubleSide : THREE.FrontSide,
        });
        mat.forceSinglePass = true;
        patchUnderwaterMaterial(mat, uniforms, { surface: 'shoal', causticBoost, cacheTag: silver ? 'uw_chromis' : 'uw_anthias' });
        const base = mat.onBeforeCompile;
        mat.onBeforeCompile = (shader, renderer) => {
          base.call(mat, shader, renderer);
          // Bend the normal along with the fish so a highlight travels
          // down its flank instead of sliding over a rigid reflection.
          shader.vertexShader = 'attribute float tailPhase; attribute vec2 finRay; varying vec2 vane;\n' + shader.vertexShader
            .replace('#include <beginnormal_vertex>', `
              #include <beginnormal_vertex>
              vane = finRay;
              float back=clamp((.066-position.z)/.196,0.,1.);
              float phase=tailPhase-back*4.;
              float scull=sign(position.x)*smoothstep(.006,.015,abs(position.x))
                *vane.x*.006*sin(tailPhase*.5+vane.y*.11);
              float stroke=sin(phase)*back*back*.027;
              float slope=.027/.196*(4.*cos(phase)*back*back-2.*sin(phase)*back);
              objectNormal.z-=objectNormal.x*slope;
            `).replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed.x+=stroke+scull;');
          shader.fragmentShader='varying vec2 vane;\n'+shader.fragmentShader.replace(
            '#include <lights_fragment_begin>',
            `
            // Filter fin rays once several fall within a pixel.
            float rays=cos(vane.y*19.)*(1.-smoothstep(.02,.23,fwidth(vane.y)));
            float thin=smoothstep(.06,.85,vane.x);
            // Light transmitted through the thin rays, without a glowing body.
            float through=max(0.,dot(-normalize(vUwWorldNormal),uOceanSunDir));
            material.diffuseColor+=diffuseColor.rgb*.32*thin*through;
            material.diffuseColor*=1.+.21*rays*thin;
            diffuseColor.a *= 1.-thin*(.57-.15*rays);
            #include <lights_fragment_begin>
            `
          );
          {
            const axes='varying vec3 eyeAxis,eyeAlong,eyeUp;\n';
            shader.vertexShader=axes+shader.vertexShader.replace('#include <begin_vertex>', `
              #include <begin_vertex>
              mat3 frame=mat3(modelMatrix)*mat3(instanceMatrix);
              eyeAlong=normalize(frame[2]);
              eyeUp=normalize(frame[1]);
              eyeAxis=normalize(frame[0])*sign(position.x);
            `);
            shader.fragmentShader=axes+shader.fragmentShader.replace(
              'vec3 lit = gl_FragColor.rgb;', 'vec3 lit = gl_FragColor.rgb;\n'+(silver ? CHROMIS_GLSL : ANTHIAS_GLSL)
            );
          }
        };
        return mat;
      });
    const chromisMat = shoalPaint(REMIX.animals.chromisColor, .18, .37, 1.34, true);
    const anthiasMat = shoalPaint(REMIX.animals.anthiasColor, .15, .40, 1.35);
    const shoals = [
      [-23,-3.2,3],[-17,-5.2,13],[14,-3.6,10],[23,-3.6,1],[31,-4.1,-12],
      [-28,-7,-10],[-13,-12,-23],[1,-16,-22],[17,-16,-22],[-5,-29,-26],[14,-35,-32],
    ];
    const count = 152+shoals.length*13;
    this.schoolMesh = new THREE.InstancedMesh(fishGeo, chromisMat, count);
    this.schoolMesh.name = 'Reef chromis';
    this.schoolMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    // Resident shoals stay near individual coral heads. Coordinates are
    // the tops of live colonies, including the ones below the shelf.
    const refuges = [
      [-8.90,-6.74,.84],[-7.03,-7.56,-3.19],[1.74,-8.03,-4.96],[-10.55,-6.49,-6.05],
      [5.12,-7.87,-6.48],[8.40,-6.56,-.76],[15.24,-5.87,5.30],[-18.56,-5.64,7.86],
      [1.96,-12.54,-13.81],[-7.72,-12.82,-16.05],
    ];
    const roaming=88+6*8, residents=16;
    const anthiasCount = roaming+refuges.length*residents;
    this.anthiasMesh = new THREE.InstancedMesh(shape('anthias', lyretail), anthiasMat, anthiasCount);
    this.anthiasMesh.name = 'Reef anthias';
    this.anthiasMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    // Electric-cyan bio-spark X-Ray twin for the reef fish school!
    const fishBioMat = createBioXRayMaterial(
      uniforms,
      new THREE.Color(0.08, 0.75, 1.0),
      new THREE.Color(0.35, 1.35, 1.65),
      5.0,
      { depthTest: true },
    );
    this.schoolBioMesh = new THREE.InstancedMesh(fishGeo, fishBioMat, count);
    this.schoolBioMesh.instanceMatrix = this.schoolMesh.instanceMatrix;
    this.bioScene.add(this.schoolBioMesh);
    this.staticNodes.push(this.schoolMesh, this.anthiasMesh, this.schoolBioMesh);

    const clusterCenters = [
      new THREE.Vector3(-7.61, -3.7, -2.45),
      new THREE.Vector3(3.8, -5.8, -5.8),
      new THREE.Vector3(-12.37, -5.27, -5.72),
    ];
    const coralHomes = [
      new THREE.Vector3(-9.85, -6.39, -1.62),
      new THREE.Vector3(.93, -6.5, -5.2),
      new THREE.Vector3(3.4, -6.8, -7.2),
      new THREE.Vector3(-3.6, -6.8, -6.2),
    ];

    let seed = 884422;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    let reefSeed=seed;
    for (let i = 0; i < count; i++) {
      if(i===152)reefSeed=seed;
      const c = i<152 ? clusterCenters[i%3] : new THREE.Vector3(...shoals[Math.floor((i-152)/13)]);
      this.fishAgents.push({
        silver: true, steer: new THREE.Vector3(), heading: new THREE.Vector3(),
        dorsal: new THREE.Vector3(0, 1, 0), roll: 0, beat: i * 4.41,
        pos: new THREE.Vector3(
          c.x + (rnd() - 0.5) * 5.45,
          c.y + (rnd() - 0.5) * .79 + .33 * Math.cos(i * 4.2),
          c.z + (rnd() - 0.5) * 3.4,
        ),
        vel: new THREE.Vector3(
          (i % 3 === 1 ? -1 : 1) * (.83 + rnd() * .48),
          (rnd() - .5) * .32,
          .47 + (rnd() - .5) * .68,
        ),
        home: c.clone(),
        phase: rnd() * Math.PI * 2,
        scale: (0.42 + rnd() ** 2 * 0.66)*(c.y< -12 ? 1.83:1),
      });
    }
    // The near-reef shoals keep their original distribution.
    seed=reefSeed;
    for (let i = 0; i < roaming; i++) {
      const c = i<88 ? coralHomes[i%4] : new THREE.Vector3(...shoals[Math.floor((i-88)/8)]);
      if(i>=88)c.y=Math.max(c.y-1.55,reefTop(c.x,c.z)+.88);
      this.anthiasAgents.push({
        silver: false, steer: new THREE.Vector3(), heading: new THREE.Vector3(),
        dorsal: new THREE.Vector3(0, 1, 0), roll: 0, beat: i * 4.41,
        pos: new THREE.Vector3(c.x + (rnd() - 0.5) * 2.6, c.y + (rnd() - 0.5) * 1.2, c.z + (rnd() - 0.5) * 2.6),
        vel: new THREE.Vector3((i % 2 === 1 ? -1 : 1) * (.57 + rnd() * .51), (rnd() - .5) * .23, (rnd() - .5) * .91),
        home: c.clone(),
        phase: rnd() * Math.PI * 2,
        scale: 0.32 + rnd() ** 2 * 0.60,
      });
    }
    for(const [x,y,z] of refuges) {
      const home=new THREE.Vector3(x,y,z);
      for(let j=0;j<residents;j++){
        const phase=2*Math.PI*rnd();
        const width=.16+.84*rnd(), height=.4+.92*rnd();
        const offset=new THREE.Vector3(width*Math.cos(phase),height,width*Math.sin(phase)*.62);
        this.anthiasAgents.push({
          silver:false,steer:new THREE.Vector3(),heading:new THREE.Vector3(),dorsal:new THREE.Vector3(0,1,0),
          roll:0,beat:phase,phase,home,scale:.47+.41*rnd(),pos:home.clone().add(offset),
          vel:new THREE.Vector3(.3+.13*Math.cos(phase),.07*Math.sin(phase),.23),
          cover:{retreat:0,offset},
        });
      }
    }
    this.schoolTurns = schoolTurns([...this.fishAgents, ...this.anthiasAgents]);
    const schoolTailPhase = new THREE.InstancedBufferAttribute(new Float32Array(this.schoolMesh.count), 1).setUsage(THREE.DynamicDrawUsage);
    const anthiasTailPhase = new THREE.InstancedBufferAttribute(new Float32Array(this.anthiasMesh.count), 1).setUsage(THREE.DynamicDrawUsage);
    this.schoolTailPhase = schoolTailPhase;
    this.anthiasTailPhase = anthiasTailPhase;
    this.schoolMesh.geometry.setAttribute('tailPhase', schoolTailPhase);
    this.anthiasMesh.geometry.setAttribute('tailPhase', anthiasTailPhase);
    for(const mesh of [this.schoolMesh,this.anthiasMesh,this.schoolBioMesh]){
      // A bounding sphere computed on frame one becomes stale as the school swims.
      mesh.frustumCulled=false;
      if(mesh===this.schoolBioMesh)continue;
      for(let i=0;i<mesh.count;i++){
        const hue=rnd();
        mesh.setColorAt(i,new THREE.Color(.73+.39*hue,.78+.32*rnd(),.95-.28*hue));
      }
    }
    this.group.add(this.schoolMesh, this.anthiasMesh);

    // Each recorder releases from a permanent bayonet mount.
    const ring = (radius:number,tube:number,y:number) =>
      new THREE.TorusGeometry(radius,tube,6,40).rotateX(Math.PI/2).translate(0,y,0);
    const turn = (profile: [number, number][], steps=48) =>
      new THREE.LatheGeometry(profile.map(([r,h]) => new THREE.Vector2(r,h)), steps);
    const seals: THREE.BufferGeometry[]=[
      turn([[0,0],[.247,0],[.258,.005],[.249,.044],[.241,.054],[.232,.058],
        [.175,.058],[.162,.066],[.138,.066],[.126,.055],[.126,.026],[0,.026]]),
      ring(.119,.006,.031),ring(.101,.003,.036),ring(.043,.004,.049),
    ];
    const lowerMetal: THREE.BufferGeometry[]=[
      ring(.256,.003,.009),ring(.238,.002,.054),
      turn([[.128,.026],[.132,.055],[.141,.068],[.158,.068],[.162,.066],[.162,.058],
        [.175,.058],[.175,.069],[.158,.075],[.133,.075],[.122,.066],[.122,.033]]),
      turn([[0,.025],[.106,.025],[.103,.034],[.061,.034],[.051,.049],[.033,.049],[.032,.034],[0,.034]]),
    ];
    const studs: THREE.BufferGeometry[]=[ring(.084,.0017,.036)];
    const flange = [
      ring(.173,.013,.093),ring(.164,.008,.304),ring(.107,.011,.392),
      ring(.167,.0034,.319),ring(.101,.0035,.401),
      // One-piece moulded aerial with a ribbed strain relief and rolled tip.
      turn([[0,0],[.013,0],[.013,.017],[.011,.023],[.011,.032],[.009,.046],
        [.005,.265],[.006,.273],[.006,.284],[.004,.288],[0,.289]],16)
        .rotateZ(-.14).translate(-.096,.426,.12),
    ];
    for(let k=0;k<5;k++) flange.push(ring(.011-k*.00045,.0018,.008*k).rotateZ(-.14).translate(-.095,.435,.12));
    const titanium: THREE.BufferGeometry[] = [
      turn([[0,.073],[.164,.073],[.169,.074],[.17,.081],[.158,.105],[.155,.122],
        [.151,.27],[.156,.302],[.148,.336],[0,.336]]),
      ring(.17,.003,.346),
      ring(.151,.002,.38),ring(.096,.0045,.392),
      // Concave reflector inside the dome, with an integral emitter socket.
      turn([[.09,.389],[.088,.402],[.082,.404],[.056,.391],[.041,.39],[.035,.401],[0,.401]]),
    ];
    const brass = [
      turn([[0,.327],[.165,.327],[.171,.331],[.173,.34],[.17,.348],[.17,.368],[.165,.377],
        [.145,.383],[.129,.383],[.126,.379],[.121,.378],[.119,.387],[.092,.39],[0,.39]]),
      ring(.108,.007,.497),ring(.169,.006,.118),ring(.161,.007,.278),
      new THREE.CylinderGeometry(.016,.024,.065,16).translate(-.096,.404,.12)
    ];
    for(let j=0;j<10;j++){
      const a=j*Math.PI/5;
      const x=Math.cos(a)*.212,z=Math.sin(a)*.212;
      lowerMetal.push(new THREE.CylinderGeometry(.018,.018,.011,16).translate(x,.061,z));
      studs.push(new THREE.CylinderGeometry(.012,.013,.015,6).rotateY(a).translate(x,.07,z));
      // Shallow socket in the face of each bolt, and a lock ring below it.
      seals.push(new THREE.CylinderGeometry(.005,.005,.002,6).translate(x,.077,z));
      studs.push(new THREE.CylinderGeometry(.003,.004,.009,12).translate(.068*Math.cos(a),.038,.068*Math.sin(a)));
      if(j%2===0) seals.push(new THREE.BoxGeometry(.017,.008,.026).translate(.143,.073,0).rotateY(a));
      titanium.push(new THREE.CylinderGeometry(.006,.006,.003,10).translate(.136*Math.cos(a),.384,.136*Math.sin(a)));
      titanium.push(new THREE.CylinderGeometry(.009,.011,.166,10).translate(.161*Math.cos(a),.196,.161*Math.sin(a)));
    }
    for(let j=0;j<4;j++){
      const a=j*Math.PI*.5;
      brass.push(new THREE.CylinderGeometry(.006,.009,.138,10).translate(.107*Math.cos(a),.434,.107*Math.sin(a)));
    }
    const anchorGeo=mergeGeometries(seals), receiverGeo=mergeGeometries(lowerMetal), studsGeo=mergeGeometries(studs);
    const baseFlangeGeo=mergeGeometries(flange);
    const collarGeo=mergeGeometries(brass);
    // Stepped Fresnel cover with a curved crown and a recessed emitter array.
    const ridges: [number,number][] = [[.092,-.006],[.095,.008]];
    for (let k=0; k<5; k++) {
      const y=.009+k*.011, r=.094-.00059*k*k;
      ridges.push([r,y],[r+.001,y+.003],[r-.004,y+.01]);
    }
    const domeGeo=turn([...ridges,[.078,.066],[.07,.072],[.054,.08],[.031,.085],[0,.087]],56);
    // Seated optical stack. Concentric reflector flutes catch the lamp
    // through the prism cover, even when viewed along its axis.
    const prism:[number,number][]=[[0,.398],[.026,.398]];
    for(let k=0;k<7;k++){
      const r=.029+k*.0085,h=.406+.00052*k*k;
      prism.push([r,h],[r+.003,h+.004],[r+.006,h+.001]);
    }
    prism.push([.087,.427],[.089,.411]);
    titanium.push(turn(prism.reverse(),64),ring(.028,.003,.414),ring(.064,.0015,.42));
    const bodyCylGeo=mergeGeometries(titanium);
    const ledGeo=turn([[0,-.014],[.025,-.014],[.028,.003],[.025,.008],[.016,.012],[0,.013]],44);
    const pilotRingGeo=ring(.058,.0065,.052);
    const pilotRingMat=new THREE.MeshStandardMaterial({
      color:0x4a160c,
      roughness:0.35,
      metalness:0.15,
      emissive:new THREE.Color(0xc43114),
      emissiveIntensity:0.9,
    });
    patchUnderwaterMaterial(pilotRingMat,uniforms,{causticBoost:.4,cacheTag:'uw_socket_pilot'});
    const calcite=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.91});
    patchUnderwaterMaterial(calcite,uniforms,{surface:'growth',patina:weathering,causticBoost:.82,cacheTag:'uw_limpets'});

    const gunmetalMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x566165),
      roughness: 0.62,
      metalness: 0.72,
    });
    const weatheredBrassMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xaa7846),
      roughness: 0.56,
      metalness: 0.68,
    });
    const darkRubberMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x191d21),
      roughness: 0.84,
      metalness: 0.12,
    });
    // Tinted cover without a second render pass.
    const glassDomeMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x94301b),
      roughness: 0.08,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.8,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    patchUnderwaterMaterial(glassDomeMat,uniforms,{surface:'lens',causticBoost:.65,cacheTag:'uw_lens'});
    patchUnderwaterMaterial(gunmetalMat, uniforms, {surface:'instrument',patina:weathering, causticBoost: 0.85, cacheTag: 'uw_beacon_metal' });
    patchUnderwaterMaterial(weatheredBrassMat, uniforms, {surface:'instrument',patina:weathering, causticBoost: 0.95, cacheTag: 'uw_beacon_brass' });
    patchUnderwaterMaterial(darkRubberMat, uniforms, { surface:'instrument',patina:weathering, causticBoost: 0.5, cacheTag: 'uw_beacon_rubber' });

    const effectiveDefs: BeaconDef[] = beaconDefs.length > 0 ? beaconDefs : [
      {
        id: 'b1',
        label: 'SHALLOW REEF TRANSPONDER',
        pos: [-5.6, getSeabedHeight(-5.6, -5.8), -5.8],
        depthLabel: '7.4 M',
      },
      {
        id: 'b2',
        label: 'DROP-OFF RIM BLACK BOX',
        pos: [-2.4, getSeabedHeight(-2.4, -10.8), -10.8],
        depthLabel: '10.6 M',
      },
      {
        id: 'b3',
        label: 'SHIPWRECK STERN BEACON',
        pos: [8.4, getSeabedHeight(8.4, -13.2), -13.2],
        depthLabel: '12.5 M',
      },
      {
        id: 'b4',
        label: 'ABYSSAL LEDGE PING',
        pos: [-5.2, getSeabedHeight(-5.2, -16.8), -16.8],
        depthLabel: '17.8 M',
      },
      {
        id: 'b5',
        label: 'DEEP CANYON RECORDER',
        pos: [1.8, getSeabedHeight(1.8, -20.5), -20.5],
        depthLabel: '23.0 M',
      },
    ];

    const beaconBioGeo = new THREE.SphereGeometry(0.45, 18, 14);
    const beaconBioMat = createBioXRayMaterial(
      uniforms,
      new THREE.Color(1.6, 0.38, 0.12),
      new THREE.Color(2.4, 0.78, 0.22),
      4.2,
      { depthTest: false },
    );

    for (let i = 0; i < effectiveDefs.length; i++) {
      const def = effectiveDefs[i];
      const [bx, by, bz] = def.pos;
      const mount = new THREE.Vector3(...(def.mountNormal ?? [0, 1, 0]));
      const bg = new THREE.Group();
      bg.position.set(bx, by, bz).addScaledVector(mount, -.025);
      bg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), mount);
      bg.rotateY(i * 1.37);
      const fixed=new THREE.Group();
      fitBase(def.id,bg,fixed,darkRubberMat);
      mount.set(0,1,0).applyQuaternion(bg.quaternion);
      const signal=bg.position.clone().addScaledVector(mount,.415);
      fixed.add(new THREE.Mesh(anchorGeo,darkRubberMat),new THREE.Mesh(receiverGeo,gunmetalMat),
        new THREE.Mesh(studsGeo,weatheredBrassMat),new THREE.Mesh(pilotRingGeo,pilotRingMat),
        new THREE.Mesh(fouling(532+i,true),calcite));
      const base = new THREE.Mesh(baseFlangeGeo, darkRubberMat);
      const body = new THREE.Mesh(bodyCylGeo, gunmetalMat);
      const collar = new THREE.Mesh(collarGeo, weatheredBrassMat);
      const dome = new THREE.Mesh(domeGeo, glassDomeMat);
      dome.position.y = 0.39;

      const ledMat = new THREE.MeshStandardMaterial({color:0x811512,roughness:.16,emissive:0xdb3319});
      patchUnderwaterMaterial(ledMat,uniforms,{causticBoost:.5,cacheTag:'uw_pinger'});
      const led = new THREE.Mesh(ledGeo, ledMat);
      led.position.y = 0.415;

      const ledLight = new THREE.PointLight(REMIX.beacons.lightColor, 0.0, 4.2, 2.0);
      ledLight.position.set(0, 0.50, 0);

      bg.name=def.id;
      bg.add(base,body,collar,dome,led,new THREE.Mesh(fouling(355+i,false),calcite));
      // Keep the number of lights stable during pickup and reset.
      fixed.add(ledLight);
      this.group.add(fixed,bg);
      this.staticNodes.push(fixed, bg);

      this.beacons.push({
        id: def.id,
        label: REMIX.beacons.names[def.id] ?? def.label,
        depthLabel: `${Math.abs(bg.position.y).toFixed(1)} M`,
        pos: signal,
        collected: false,
        group: bg,
        ledMat,
        ledLight,
        phase: (i * 0.23) % 1.0,
      });

      // X-Ray Electromagnetic Transponder Signature Sphere (visible through rocks in Lorenzini Bio-Sense!)
      const emSphere = new THREE.Mesh(beaconBioGeo, beaconBioMat);
      emSphere.position.copy(signal);
      this.bioScene.add(emSphere);
      this.beaconBioRings.push(emSphere);
    }
  }

  /** Load the six marine animals + build their X-Ray Bio-Electric twins! */
  async loadPhotorealCreatures(uniforms: OceanUniforms): Promise<void> {
    const loader = new GLTFLoader();
    const [sharkGltf, mantaGltf, turtleGltf, octoGltf, crabGltf, seahorseGltf, flank, scales] = await Promise.all([
      loadModel(loader, 'great_white_shark'),
      loadModel(loader, 'giant_manta_ray'),
      loadModel(loader, 'sea_turtle'),
      loadModel(loader, 'reef_octopus'),
      loadModel(loader, 'blue_crab'),
      loadModel(loader, 'seahorse'),
      loadPicture('./reef/anthias.jpg'),
      loadPicture('./reef/chromis.jpg'),
    ]);
    for (const [mesh, map] of [[this.schoolMesh, scales], [this.anthiasMesh, flank]] as const) {
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      for (const mat of mesh.material as THREE.MeshStandardMaterial[]) {
        mat.map = map;
        mat.needsUpdate = true;
      }
    }

    // Materials with the same deformation and map flags can reuse a compiled
    // program. Uniforms and textures remain separate for each part.
    const patchCreature = (
      root: THREE.Object3D,
      causticBoost: number,
      mode: 'shark' | 'manta' | 'turtle' | 'octopus' | 'reef',
    ) => {
      const matCache = new Map<string, THREE.Material>();
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const patched = mats.map((m) => {
          if (!(m instanceof THREE.MeshStandardMaterial)) return m;
          const nm = (m.name || obj.name || '').toLowerCase();
          const key = `${m.uuid}::${nm}`;
          const cached = matCache.get(key);
          if (cached) return cached;
          const mat = m.clone();
          if (mode === 'shark') {
            if (nm.includes('eye')) {
              mat.roughness = 0.26;
              mat.metalness = 0;
            } else if (nm.includes('tooth') || nm.includes('teeth') || nm.includes('enamel')) {
              // The GLB omits the enamel's metallic factor, which defaults to one.
              mat.metalness = 0;
              mat.roughness = 0.49;
              mat.color.setHex(0xf4efdd);
            } else {
              // Relief now follows the moving skin in local coordinates. The
              // old tangent texture stretched across the new gill creases.
              mat.normalMap = null;
              mat.roughness = Math.max(mat.roughness, 0.56);
              mat.metalness = Math.min(mat.metalness, 0.04);
              mat.color.multiply(new THREE.Color(0.84, 0.89, 0.92));
            }
            patchUnderwaterMaterial(mat, uniforms, {
              causticBoost, cacheTag: 'uw_cc0_shark', surface: nm.includes('coat') ? 'shark' : nm.includes('eye') ? 'sharkEye' : undefined,
            });
            animateSkin(mat, uniforms, 'shark', this.tail);
          } else if (mode === 'manta') {
            mat.roughness = Math.max(mat.roughness, 0.42);
            mat.metalness = Math.min(mat.metalness, 0.06);
            patchUnderwaterMaterial(mat, uniforms, { causticBoost, cacheTag: 'uw_manta', surface: 'ray' });
            animateSkin(mat, uniforms, 'manta');
          } else if (mode === 'turtle') {
            mat.roughness = Math.max(mat.roughness, 0.52);
            mat.metalness = Math.min(mat.metalness, 0.05);
            if (nm.includes('iris') || nm.includes('pupil')) {
              mat.roughness = .19;
              mat.color.multiplyScalar(.24);
            }
            if (mat.normalMap) mat.normalScale.setScalar(.36);
            patchUnderwaterMaterial(mat, uniforms, {
              causticBoost, cacheTag: 'uw_cc0_turtle', surface: nm.includes('coat') ? 'turtle' : undefined,
            });
            animateSkin(mat, uniforms, 'turtle');
          } else if (mode === 'octopus') {
            if (nm.includes('sucker')) {
              mat.color.multiply(new THREE.Color(.53,.405,.31));
              mat.roughness = .73;
            }
            patchUnderwaterMaterial(mat, uniforms, {
              causticBoost, cacheTag: 'uw_octopus', surface: nm.includes('coat') ? 'octopus' : undefined,
            });
            animateSkin(mat, uniforms, 'octopus');
          } else {
            mat.roughness = Math.max(mat.roughness, 0.48);
            mat.metalness = Math.min(mat.metalness, 0.06);
            patchUnderwaterMaterial(mat, uniforms, {
              causticBoost,
              surface: nm.includes('coat') ? 'mantle' : undefined,
              cacheTag: 'uw_cc0_reef',
            });
          }
          matCache.set(key, mat);
          return mat;
        });
        obj.material = Array.isArray(obj.material) ? patched : patched[0];
      });
    };

    // Clone X-Ray / Bio-Electric thermal meshes cleanly into bioScene (zero extra network fetches!)
    const cloneBioTwin = (src: THREE.Object3D, mat: THREE.ShaderMaterial): THREE.Group => {
      const twin = new THREE.Group();
      src.updateWorldMatrix(true, true);
      src.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const m = new THREE.Mesh(obj.geometry, mat);
        m.position.copy(obj.position);
        m.quaternion.copy(obj.quaternion);
        m.scale.copy(obj.scale);
        twin.add(m);
      });
      return twin;
    };

    // 1. Great White Shark + Fiery Molten-Crimson Predator Cardiac X-Ray Twin (visible THROUGH rock & galleon hull!)
    patchCreature(sharkGltf.scene, 0.72, 'shark');
    this.shark.add(sharkGltf.scene);
    const sharkBioMat = createBioXRayMaterial(
      uniforms,
      new THREE.Color(...REMIX.shark.glow),
      new THREE.Color(...REMIX.shark.glowEdge),
      3.8,
      { stroke: 'shark', tail: this.tail, heartbeat: true, depthTest: false },
    );
    this.sharkBio.add(cloneBioTwin(sharkGltf.scene, sharkBioMat));

    // 2. Giant Manta Ray + Golden-Emerald Bio-Electric Twin
    patchCreature(mantaGltf.scene, 0.88, 'manta');
    this.manta.add(mantaGltf.scene);
    const mantaBioMat = createBioXRayMaterial(
      uniforms,
      new THREE.Color(0.12, 0.95, 0.78),
      new THREE.Color(0.35, 1.75, 1.35),
      2.6,
      { stroke: 'manta', depthTest: false },
    );
    this.mantaBio.add(cloneBioTwin(mantaGltf.scene, mantaBioMat));

    // 3. Loggerhead Sea Turtle + Warm Amber-Gold Bio-Electric Twin
    patchCreature(turtleGltf.scene, 1.05, 'turtle');
    this.turtle.add(turtleGltf.scene);
    const turtleBioMat = createBioXRayMaterial(
      uniforms,
      new THREE.Color(0.95, 0.78, 0.16),
      new THREE.Color(1.65, 1.32, 0.34),
      2.2,
      { stroke: 'turtle', depthTest: false },
    );
    this.turtleBio.add(cloneBioTwin(turtleGltf.scene, turtleBioMat));

    // Conform the underside to the actual triangle beneath each point.
    // Reduce the slope influence up the body to preserve the eye sockets.
    const local = new THREE.Vector3();
    this.octopus.updateMatrix();
    octoGltf.scene.traverse((piece) => {
      if (!(piece instanceof THREE.Mesh)) return;
      const geo = piece.geometry;
      const p = geo.getAttribute('position');
      const above = new Float32Array(p.count);
      for (let i = 0; i < p.count; i++) {
        local.fromBufferAttribute(p, i).applyMatrix4(this.octopus.matrix);
        const y = p.getY(i);
        above[i] = y;
        const flex = THREE.MathUtils.smoothstep(y, .026, .162);
        const floor = getSeabedHeight(local.x, local.z) - this.octopus.position.y;
        // Cap the correction so adjacent layers keep their order on steep slopes.
        const rise = THREE.MathUtils.clamp(floor, -.039, .047);
        p.setY(i, y + floor - flex * rise - .0036);
      }
      geo.setAttribute('aboveSand', new THREE.BufferAttribute(above, 1));
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
      geo.boundingSphere!.radius += .065;
      if (piece.material.name.toLowerCase().includes('coat')) seatOctopus(p, this.octopus.matrix);
    });
    patchCreature(octoGltf.scene, .87, 'octopus');
    this.octopus.add(octoGltf.scene);
    const octoBioMat = createBioXRayMaterial(
      uniforms,
      new THREE.Color(0.75, 0.28, 1.35),
      new THREE.Color(1.35, 0.68, 2.0),
      3.2,
      { stroke: 'octopus', depthTest: false },
    );
    this.octopusBio.add(cloneBioTwin(octoGltf.scene, octoBioMat));

    // 5. Three Blue Crabs scuttling organically across sunlit sand & shipwreck debris!
    patchCreature(crabGltf.scene, 1.15, 'reef');
    for (let i = 0; i < crabSpots.length; i++) {
      const [cx, cz] = crabSpots[i];
      const cr = new THREE.Group();
      cr.add(i === 0 ? crabGltf.scene : crabGltf.scene.clone());
      const base = new THREE.Vector3(cx, reefTop(cx, cz) + 0.02, cz);
      cr.position.copy(base);
      this.group.add(cr);
      this.crabs.push({ root: cr, base, phase: i * 2.1 });
    }

    // 6. Four Longsnout Seahorses hovering delicately beside the Smithsonian branching corals!
    patchCreature(seahorseGltf.scene, 1.1, 'reef');
    const shSpots: Array<[number, number, number]> = [
      [-1.1, 0.45, -2.5],
      [0.8, 0.42, -3.9],
      [-2.5, 0.52, -4.3],
      [2.2, 0.48, -4.1],
    ];
    for (let i = 0; i < shSpots.length; i++) {
      const [sx, syOff, sz] = shSpots[i];
      const sr = new THREE.Group();
      sr.add(i === 0 ? seahorseGltf.scene : seahorseGltf.scene.clone());
      const base = new THREE.Vector3(sx, reefTop(sx, sz) + syOff, sz);
      sr.position.copy(base);
      sr.rotation.y = i * 1.4;
      this.group.add(sr);
      this.seahorses.push({ root: sr, base, phase: i * 1.7 });
    }
  }

  /** Freeze static subtrees (octopus, beacon housings, instanced fish meshes) after boot positioning. */
  freezeStatic(): void {
    this.group.updateMatrixWorld(true);
    this.bioScene.updateMatrixWorld(true);
    for (let i = 0; i < this.staticNodes.length; i++) {
      this.staticNodes[i].traverse((obj) => {
        obj.matrixAutoUpdate = false;
        obj.matrixWorldAutoUpdate = false;
      });
    }
  }

  private advanceFish(
    f: FishAgent,
    margin: number,
    dt: number,
    cosLimit: number,
    sinLimit: number,
    dragDecay: number,
    turnBrake: number,
    cosFast: number,
    sinFast: number,
    cosSlow: number,
    sinSlow: number,
  ): void {
    const { pos: p, vel: v } = f;
    const floor = reefTop(p.x, p.z) + margin;
    const ahead = reefTop(p.x + .49 * v.x, p.z + .49 * v.z) + margin;
    const lip = reefTop(p.x + .19 * v.x, p.z + .19 * v.z) + margin;
    const climb = THREE.MathUtils.clamp(Math.max(floor, ahead, lip) + .38 - p.y, 0, 1.83);
    v.y += (climb * 3.2 - v.y * .92) * dt;
    // Slow a dive while there's still room to level out. Start a turn
    // across a rising ledge before the body reaches its vertical face.
    v.y = Math.max(v.y, Math.min(0, (Math.max(floor, lip) - p.y) * 3.6));
    if (lip > p.y + .12 || ahead > p.y + .65) {
      const fast = lip > p.y + .12;
      const ca = fast ? cosFast : cosSlow;
      const sa = fast ? sinFast : sinSlow;
      const vx = v.x;
      v.x = (vx * ca + v.z * sa) * turnBrake;
      v.z = (v.z * ca - vx * sa) * turnBrake;
    }
    v.multiplyScalar(dragDecay);
    const x = p.x + v.x * dt, z = p.z + v.z * dt;
    const next = reefTop(x, z) + margin;
    const reach = p.y + Math.max(0, v.y) * dt;
    // A height lookup can jump metres across a vertical wall. Slide on
    // its open axis until the fish can clear it at its actual swim speed.
    if (next > reach) {
      if (reefTop(x, p.z) + margin <= reach) p.x = x;
      else if (reefTop(p.x, z) + margin <= reach) p.z = z;
      v.x *= .71;
      v.z *= .71;
      v.y = Math.max(v.y, .23);
    } else {
      p.x = x;
      p.z = z;
    }
    // Let the tail drive a finite turn even when a floor probe changes
    // height abruptly. Carry the new heading into the next swim step.
    const along = f.heading.dot(v), speed = v.length();
    if (along < cosLimit * speed) {
      v.addScaledVector(f.heading, -along).setLength(speed * sinLimit);
      v.addScaledVector(f.heading, speed * cosLimit);
    }
    p.y = Math.max(reefTop(p.x, p.z) + margin, p.y + v.y * dt);
    if (p.y > -.61) { p.y = -.61; v.y = Math.min(-.1, v.y); }
  }

  private poseFish(
    fish: FishAgent,
    tailPhase: THREE.InstancedBufferAttribute,
    index: number,
    dt: number,
    recover: number,
  ): void {
    const { vel, heading, dorsal } = fish;
    // Carry the dorsal axis through vertical dives. Rebuilding it from
    // world-up every tick flips the entire fish as its nose crosses down.
    dorsal.lerp(this.dummy.up, recover);
    this.fishFrame.lookAt(vel, this.fishOrigin, dorsal);
    dorsal.setFromMatrixColumn(this.fishFrame, 1);
    this.dummy.position.copy(fish.pos);
    this.dummy.quaternion.setFromRotationMatrix(this.fishFrame);
    const speed = vel.length();
    const yaw = (heading.z * vel.x - heading.x * vel.z) / Math.max(.2, speed);
    const lean = THREE.MathUtils.clamp(-.19 * yaw / Math.max(dt, .008), -.53, .53);
    fish.roll = THREE.MathUtils.damp(fish.roll, lean, 9, dt);
    this.dummy.rotateZ(fish.roll);
    // Accumulate phase so a burst never resets the tail mid-stroke.
    const beats = Math.min(34, 6 + 5.4 * speed / fish.scale);
    fish.beat = (fish.beat + beats * dt) % (4 * Math.PI);
    tailPhase.setX(index, fish.beat);
    this.dummy.rotateY(.035 * Math.sin(fish.beat - 1.6));
  }

  private computeAlarm(p: THREE.Vector3, source: THREE.Vector3, velocity: THREE.Vector3, reach: number): number {
    this.scratchThreat.subVectors(p, source);
    const d = this.scratchThreat.length();
    if (d >= reach) return 0;
    const closing = this.scratchThreat.dot(velocity) / Math.max(.02, d);
    return THREE.MathUtils.smoothstep(closing, .15, 1.7) * (1 - THREE.MathUtils.smoothstep(d, .9, reach));
  }

  resetBeacons(): void {
    this.displayAge = Infinity;
    this.alert = false;
    this.display.set(0,0,0);
    for (let i = 0; i < this.beacons.length; i++) {
      const b = this.beacons[i];
      b.collected = false;
      b.group.visible = true;
      if (this.beaconBioRings[i]) this.beaconBioRings[i].visible = true;
    }
    this.tail.turn.value = 0;
    this.sharkPos.set(...REMIX.shark.start);
    this.sharkState = 'patrol';
    this.sharkRetreatTimer = 0;
  }

  /** Position hero wildlife cleanly in frame for deterministic QA screenshot inspection. */
  setSharkShowcasePose(pos: THREE.Vector3, lookAt: THREE.Vector3): void {
    this.sharkPos.copy(pos);
    this.shark.position.copy(pos);
    this.sharkHeading.copy(lookAt).sub(pos).normalize();
    this.shark.lookAt(lookAt);
    this.sharkBio.position.copy(this.shark.position);
    this.sharkBio.quaternion.copy(this.shark.quaternion);

    // Scenic showcase poses for Giant Manta Ray & Sea Turtle
    this.manta.position.set(1.6, -4.1, -8.8);
    this.manta.lookAt(-5.0, -3.2, -5.5);
    this.mantaBio.position.copy(this.manta.position);
    this.mantaBio.quaternion.copy(this.manta.quaternion);

    this.turtle.position.set(-.59, -6.17, -3.67);
    this.turtle.lookAt(-4.9, -5.83, -2.15);
    this.turtleBio.position.copy(this.turtle.position);
    this.turtleBio.quaternion.copy(this.turtle.quaternion);
  }

  update(
    time: number,
    dt: number,
    playerPos: THREE.Vector3,
    playerDash: number,
    shelters: ShelterZone[],
    passiveMode: boolean,
  ): MarineLifeUpdate {
    // 1. Check if player is tucked safely in a reef crevice, boulder overhang, shipwreck, or shallow shelf
    let inShelter: string | null = null;
    if (playerPos.y > -7.2 && playerPos.z > -8.5) {
      inShelter = REMIX.zones.shallows;
    } else {
      for (const sh of shelters) {
        if (playerPos.distanceTo(sh.center) < sh.radius) {
          inShelter = sh.label;
          break;
        }
      }
    }

    this.cruise.advance(this.whale, time, dt);

    // 2b. Update 4.2m Giant Manta Ray soaring majestically over the sunlit drop-off canyon!
    {
      // Ease into the dive. Gain a little speed on the power stroke and coast through recovery.
      const beat = time * 1.61 + .22 * Math.sin(.77 * time);
      this.mantaPace += ((passiveMode ? .048 : REMIX.animals.mantaSpeed) - this.mantaPace) * (1 - Math.exp(-1.6 * dt));
      this.mantaAngle += dt * this.mantaPace * (1 - .079 * Math.cos(beat - 2.64));
      const mx = Math.sin(this.mantaAngle) * 13.5;
      const mz = -8.05 + Math.cos(this.mantaAngle) * 8.9;
      const my = -3.60 + Math.sin(this.mantaAngle * 2.0) * .41;
      const nMx = Math.sin(this.mantaAngle + 0.03) * 13.5;
      const nMz = -8.05 + Math.cos(this.mantaAngle + 0.03) * 8.9;
      const nMy = -3.60 + Math.sin((this.mantaAngle + 0.03) * 2.0) * .41;
      this.manta.position.set(mx, my, mz);
      this.manta.lookAt(nMx, nMy, nMz);
      // Lean into the tighter ends of the oval, easing out on the straights.
      this.manta.rotateZ(-.095 - .275 * Math.sin(this.mantaAngle) ** 2 + .038 * Math.sin(.38 * time - .6));

      // 2c. Update 1.35m Loggerhead Sea Turtle cruising calmly over the sunlit coral reef shelf!
      this.turtleAngle+=dt*(passiveMode?.052:REMIX.animals.turtleSpeed)*(.92+.17*Math.cos(time*.63));
      const t=this.turtleAngle, u=t/(2*Math.PI);
      const next=this.turtleTrack.getPoint((u+.012)%1, this.turtleNext);
      this.turtleTrack.getPoint(u%1,this.turtle.position);
      this.turtle.position.y+=.072*Math.sin(time*.63);
      next.y+=.072*Math.sin(time*.63+.17);
      this.turtle.lookAt(next);
      this.turtle.rotateZ(.12 * Math.sin(t * 1.7 + .52));
    }

    // A swimmer entering the den's reach provokes one short display. It
    // subsides if they linger. Backing out a little will not retrigger it.
    const range = this.octopus.position.distanceTo(playerPos);
    if (!this.alert && range < REMIX.animals.octopusShyness) {
      this.alert = true;
      this.displayAge = 0;
    }
    if (range > 2.05 && this.displayAge > 4.6) this.alert = false;
    this.displayAge += dt;
    const age = this.displayAge;
    const smooth = THREE.MathUtils.smoothstep;
    const attention = smooth(age,.095,.73)*(1.-smooth(age,2.1,6.6));
    const startle = smooth(age,.07,.34)*(1.-smooth(age,.42,.93));
    const side = (playerPos.x-this.octopus.position.x)*Math.cos(this.octopus.rotation.y)
               - (playerPos.z-this.octopus.position.z)*Math.sin(this.octopus.rotation.y);
    this.display.x = THREE.MathUtils.damp(this.display.x, attention, 13, dt);
    this.display.y = THREE.MathUtils.damp(this.display.y, startle, 22, dt);
    this.display.z = THREE.MathUtils.damp(this.display.z,
      attention*THREE.MathUtils.clamp(side/Math.max(range,.2),-1,1), 5, dt);

    this.jellyfish?.update(time);
    for (let i = 0; i < this.crabs.length; i++) {
      const c = this.crabs[i];
      const side = Math.sin(time * 0.55 + c.phase) * 0.13;
      const cx = c.base.x + side;
      const cz = c.base.z + Math.cos(time * 0.42 + c.phase) * 0.07;
      c.root.position.set(cx, reefTop(cx, cz) + 0.02, cz);
      const normal = this.dummy.up;
      const slope = this.scratchSlope.set(
        reefTop(cx - .054, cz) - reefTop(cx + .054, cz),
        .108,
        reefTop(cx, cz - .054) - reefTop(cx, cz + .054),
      ).normalize();
      c.root.quaternion.setFromUnitVectors(normal, slope);
      c.root.rotateY(Math.cos(time * 0.55 + c.phase) * 0.35 + c.phase);
    }
    for (let i = 0; i < this.seahorses.length; i++) {
      const s = this.seahorses[i];
      s.root.position.y = s.base.y + Math.sin(time * 1.2 + s.phase) * 0.09;
      s.root.rotation.y = s.phase + Math.sin(time * 0.45 + s.phase) * 0.55;
      s.root.rotation.z = Math.sin(time * 1.4 + s.phase) * 0.08;
    }

    // Sync Manta & Turtle X-Ray Bio-Electric twins
    this.mantaBio.position.copy(this.manta.position);
    this.mantaBio.quaternion.copy(this.manta.quaternion);
    this.turtleBio.position.copy(this.turtle.position);
    this.turtleBio.quaternion.copy(this.turtle.quaternion);

    // 3. Update Great White Shark Predator AI (patrols drop-off -> silently turns out of blue haze!)
    this.sharkLungeCooldown = Math.max(0, this.sharkLungeCooldown - dt);
    if (this.sharkRetreatTimer > 0) {
      this.sharkRetreatTimer -= dt;
      if (this.sharkRetreatTimer <= 0) this.sharkState = 'patrol';
    }

    const playerExposed = !passiveMode && !inShelter && (playerPos.z < -7.5 || playerPos.y < -10.5);
    const distToPlayer = this.sharkPos.distanceTo(playerPos);
    const detectRange = REMIX.shark.sight + playerDash * REMIX.shark.dashNoise;

    if (this.sharkState !== 'retreat') {
      if (playerExposed && distToPlayer < detectRange) {
        this.sharkState = 'stalk';
      } else {
        this.sharkState = 'patrol';
      }
    }

    const targetPos = this.sharkTarget;
    let desiredSpeed = 3.1;
    let turnRate = 1.15;
    let beat: number, amplitude: number;

    if (this.sharkState === 'stalk') {
      targetPos.copy(playerPos);
      // Accelerate menacingly as it closes in!
      desiredSpeed = distToPlayer < REMIX.shark.rushDistance ? REMIX.shark.rushSpeed : REMIX.shark.huntSpeed;
      turnRate = REMIX.shark.huntTurn;
      beat = 3.6;
      amplitude = 0.72;
    } else if (this.sharkState === 'retreat') {
      targetPos.set(Math.sin(time * 0.3) * 18, -19.0, -34.0);
      desiredSpeed = REMIX.shark.retreatSpeed;
      turnRate = 1.6;
      beat = 3.0;
      amplitude = 0.62;
    } else {
      // Haunting figure-8 patrol just beyond the drop-off ledge (-14m .. -30m)
      this.sharkAngle += dt * 0.16;
      targetPos.set(
        Math.sin(this.sharkAngle) * REMIX.shark.patrolWidth,
        -REMIX.shark.patrolDepth - (Math.sin(this.sharkAngle * 1.7) * 0.5 + 0.5) * REMIX.shark.patrolDive,
        -22.5 + Math.cos(this.sharkAngle * 2.0) * 6.5,
      );
      desiredSpeed = REMIX.shark.patrolSpeed;
      turnRate = REMIX.shark.patrolTurn;
      beat = 2.25;
      amplitude = 0.52;
    }

    this.tail.phase.value = (this.tail.phase.value + beat * dt) % (Math.PI * 2);
    this.tail.amplitude.value += (amplitude - this.tail.amplitude.value) * (1 - Math.exp(-dt * 5));
    const desiredDir = targetPos.sub(this.sharkPos).normalize();
    const noseX=this.sharkPos.x+this.sharkHeading.x*3.9;
    const noseZ=this.sharkPos.z+this.sharkHeading.z*3.9;
    const clearance=reefTop(noseX,noseZ)+2.6-this.sharkPos.y;
    if(clearance>0){
      const gradeX=reefTop(noseX-.55,noseZ)-reefTop(noseX+.55,noseZ);
      const gradeZ=reefTop(noseX,noseZ-.55)-reefTop(noseX,noseZ+.55);
      desiredDir.addScaledVector(this.sharkGrade.set(gradeX,.96,gradeZ).normalize(),Math.min(3.5,clearance)).normalize();
    }
    const pressure = this.contacts.skirtWhale(this.sharkPos, this.sharkHeading, desiredDir);
    turnRate += pressure * 2.35;
    desiredSpeed *= 1 - .17 * pressure;
    // The tail follows the curve travelled by the shoulders. Ease into
    // the turn so a sudden change of target never snaps the spine.
    const yaw = this.sharkHeading.z * desiredDir.x - this.sharkHeading.x * desiredDir.z;
    const turn = Math.tanh(yaw * turnRate * 4.8 / Math.max(desiredSpeed, 1));
    this.tail.turn.value += (turn - this.tail.turn.value) * (1 - Math.exp(-dt * 4.2));
    this.sharkHeading.lerp(desiredDir, 1 - Math.exp(-dt * turnRate)).normalize();
    this.sharkVel.copy(this.sharkHeading).multiplyScalar(desiredSpeed);
    this.sharkPos.addScaledVector(this.sharkVel, dt);

    // Keep shark safely clear of seafloor & below water surface
    const floorHere = getSeabedHeight(this.sharkPos.x, this.sharkPos.z);
    if (this.sharkPos.y < floorHere + 2.4) {
      this.sharkPos.y = floorHere + 2.4;
    }
    if (this.sharkPos.y > -2.6) {
      this.sharkPos.y = -2.6;
    }

    this.shark.position.copy(this.sharkPos);
    const lookPt = this.sharkLookPt.copy(this.sharkPos).add(this.sharkHeading);
    this.shark.lookAt(lookPt);
    this.shark.rotateZ(-.27 * this.tail.turn.value);
    for (let index = 0; index < this.trackedAnimals.length; index++) {
      const animal = this.trackedAnimals[index];
      const {x,y,z}=animal.position, q=animal.quaternion;
      const animalYaw=Math.atan2(2*(q.x*q.z+q.w*q.y),1-2*(q.x*q.x+q.y*q.y));
      this.shade[index].set(x,y,z,animalYaw);
    }
    this.sharkBio.position.copy(this.shark.position);
    this.sharkBio.quaternion.copy(this.shark.quaternion);

    const snout = this.contacts.update(time, this.whale, this.manta, this.turtle, this.shark, this.tail, this.shade, this.cruise.bend.value);
    for (let i = 0; i < this.sardines.length; i++) {
      this.sardines[i].update(time, dt, playerPos, this.sharkPos, snout, this.contacts.caudal, this.sharkVel);
    }
    let sharkCaughtPlayer = false;
    const sharkDist = this.sharkPos.distanceTo(playerPos);
    if (!passiveMode && this.sharkState === 'stalk' && (sharkDist < REMIX.shark.biteDistance || snout.distanceToSquared(playerPos) < .47 ** 2) && this.sharkLungeCooldown <= 0) {
      sharkCaughtPlayer = true;
      this.sharkState = 'retreat';
      this.sharkRetreatTimer = REMIX.shark.retreatSeconds;
      this.sharkLungeCooldown = REMIX.shark.bitePause;
    }

    const danger = passiveMode ? 0 : THREE.MathUtils.clamp(
      (1 - sharkDist / 20.0) * (this.sharkState === 'stalk' ? 1.15 : 0.45),
      0,
      1,
    );

    // Approach the lip gradually. Turn across a vertical face when there
    // is too little time to rise. Fish do not climb sheer walls in one frame.
    const turnLimit = 11 * dt;
    const cosLimit = Math.cos(turnLimit), sinLimit = Math.sin(turnLimit);
    const dragDecay = Math.exp(-dt * .46);
    const turnBrake = Math.exp(-dt * 3.8);
    const cosFast = Math.cos(dt * 7.4), sinFast = Math.sin(dt * 7.4);
    const cosSlow = Math.cos(dt * 3.8), sinSlow = Math.sin(dt * 3.8);
    this.schoolTurns();
    const recover = 1 - Math.exp(-3.6 * dt);
    // Only an approaching swimmer sets off the shoal. Let a stationary
    // diver watch the fish come back out. Discard teleports and resets.
    const approach = this.diverApproach;
    if (!passiveMode && this.drifting && dt>0 && this.diverTrack.distanceToSquared(playerPos)<1) {
      approach.subVectors(playerPos,this.diverTrack).divideScalar(dt).clampLength(0,7);
    } else approach.set(0,0,0);
    this.diverTrack.copy(playerPos);
    this.drifting=!passiveMode;
    const whaleNose=this.contacts.samples[0].center;
    const whaleHeading=this.whaleHeading.subVectors(whaleNose,this.whale.position).setLength(1.85);
    // Update the silver school.
    const tmpDir = this.tmpDir;
    for (let i = 0; i < this.fishAgents.length; i++) {
      const f = this.fishAgents[i];
      // Orbit sunlit reef home gently
      const offset=.12*f.home.x+.27*f.home.z;
      const orbitX = f.home.x + Math.sin(time * 0.35 + f.phase * 0.4+offset) * 4.35;
      const orbitY = f.home.y + Math.cos(time * 0.45 + f.phase) * 1.1;
      const orbitZ = f.home.z + Math.cos(time * 0.28 + f.phase * 0.6+offset) * 3.51;

      tmpDir.set(orbitX - f.pos.x, orbitY - f.pos.y, orbitZ - f.pos.z);
      f.vel.addScaledVector(tmpDir, dt * 0.85);

      // Part smoothly around the swimming player!
      const dp = tmpDir.subVectors(f.pos, playerPos);
      const dPlayerSq = dp.lengthSq();
      if (dPlayerSq < 9.5 && dPlayerSq > 0.001) {
        const push = (1 - Math.sqrt(dPlayerSq) / 3.1) * (10.5 + playerDash * 14.0);
        f.vel.addScaledVector(dp.normalize(), push * dt);
      }

      // Scatter violently away from the Great White Shark!
      const ds = tmpDir.subVectors(f.pos, this.sharkPos);
      const dSharkSq = ds.lengthSq();
      if (dSharkSq < 120.0 && dSharkSq > 0.01) {
        const panic = (1 - Math.sqrt(dSharkSq) / 11.0) * 18.0;
        f.vel.addScaledVector(ds.normalize(), panic * dt);
      }

      f.vel.addScaledVector(f.steer.clampLength(0, 14), dt);
      this.steer(f.pos, f.vel, dt);
      this.contacts.yieldToSwimmers(f.pos, f.vel, dt);
      // The outer fish bank first, ahead of the whale reaching them.
      const surge = this.computeAlarm(f.pos, whaleNose, whaleHeading, 8);
      if(surge>0) {
        f.vel.addScaledVector(this.scratchThreat.normalize(),surge*dt*6);
        f.vel.y-=surge*dt*2.8;
      }
      // Clamp natural silver-jack speed
      const spd = f.vel.length();
      const maxSpd = dSharkSq < 90 ? 7.5 : 3.2;
      if (spd > maxSpd) f.vel.multiplyScalar(maxSpd / spd);
      else if (spd < 1.1) f.vel.multiplyScalar(1.1 / Math.max(spd, 0.01));

      this.advanceFish(f, .47, dt, cosLimit, sinLimit, dragDecay, turnBrake, cosFast, sinFast, cosSlow, sinSlow);

      // Orient fish along velocity + quick shimmering tail wiggle
      this.poseFish(f, this.schoolTailPhase, i, dt, recover);
      this.dummy.scale.setScalar(f.scale);
      this.dummy.updateMatrix();
      this.schoolMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.schoolMesh.instanceMatrix.needsUpdate = true;
    this.schoolTailPhase.needsUpdate = true;

    // Anthias stay closer to the coral heads.
    for (let i = 0; i < this.anthiasAgents.length; i++) {
      const f = this.anthiasAgents[i];
      const cover=f.cover;
      if(cover) {
        // A wave of retreat travels across the feeding cloud. Each fish
        // senses the approach at its own position and returns more slowly.
        const stimulus=Math.max(
          this.computeAlarm(f.pos, playerPos, approach, 3.7 + playerDash),
          this.computeAlarm(f.pos, snout, this.sharkVel, 6.2),
          this.computeAlarm(f.pos, whaleNose, whaleHeading, 8),
        );
        const sensitivity=.08+.075*Math.sin(f.phase*8.3);
        const risk=THREE.MathUtils.smoothstep(stimulus,sensitivity,sensitivity+.32);
        const decay=.48+.23*Math.cos(f.phase);
        cover.retreat=THREE.MathUtils.damp(cover.retreat,risk,risk>cover.retreat ? 18 : decay,dt);
        const shelter=cover.retreat, feed=1-shelter;
        const pulse=time*1.14+.76*f.home.z+.25*f.phase;
        tmpDir.copy(cover.offset).multiplyScalar(.29+.71*feed);
        // Turn across the oncoming flow towards either shoulder
        // of the head. Near fish shear off before those behind them.
        const arc=4*shelter*feed;
        tmpDir.x+=arc*.47*Math.sin(f.phase);
        tmpDir.z+=arc*.34*Math.cos(f.phase);
        tmpDir.x+=feed*(.37*Math.sin(pulse)+.17*Math.sin(pulse*2.3+f.phase));
        tmpDir.y+=.12*feed*Math.cos(pulse*1.8+f.phase)-.13*shelter;
        tmpDir.z+=feed*.33*Math.cos(pulse+f.phase);
        tmpDir.add(f.home).sub(f.pos);
        const strength=3.2+7*shelter;
        tmpDir.multiplyScalar(strength).clampLength(0,1.02+1.62*shelter);
        tmpDir.y=Math.max(tmpDir.y,-1.26-.44*Math.cos(f.phase*3.31));
        f.vel.lerp(tmpDir,1-Math.exp(-dt*(3.6+8*shelter)));
      } else {
        const ox = f.home.x + Math.sin(time * 0.52 + f.phase) * 2.4;
        const oy = f.home.y + Math.cos(time * 0.65 + f.phase * 1.3) * 0.65;
        const oz = f.home.z + Math.cos(time * 0.44 + f.phase * 0.8) * 2.2;
        tmpDir.set(ox - f.pos.x, oy - f.pos.y, oz - f.pos.z);
        f.vel.addScaledVector(tmpDir, dt * 1.25);
      }
      f.vel.addScaledVector(f.steer.clampLength(0, 14), dt);
      this.steer(f.pos, f.vel, dt);
      this.contacts.yieldToSwimmers(f.pos, f.vel, dt);

      const dp = tmpDir.subVectors(f.pos, playerPos);
      const dSq = dp.lengthSq();
      const avoidance=cover ? 1.18 : 2.55;
      if (dSq < avoidance*avoidance && dSq > 0.001) {
        f.vel.addScaledVector(dp.normalize(), (1 - Math.sqrt(dSq) / avoidance) * (cover?34:9.5) * dt);
      }
      const spd = f.vel.length();
      if (spd > 2.6) f.vel.multiplyScalar(2.6 / spd);
      else if (spd < (cover ? .19 : .7)) f.vel.setLength(cover ? .19 : .7);
      this.advanceFish(f, .27, dt, cosLimit, sinLimit, dragDecay, turnBrake, cosFast, sinFast, cosSlow, sinSlow);
      this.poseFish(f, this.anthiasTailPhase, i, dt, recover);
      this.dummy.scale.setScalar(f.scale);
      this.dummy.scale.y*=.9+.12*Math.sin(f.phase);
      this.dummy.scale.x*=.83;
      this.dummy.updateMatrix();
      this.anthiasMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.anthiasMesh.instanceMatrix.needsUpdate = true;
    this.anthiasTailPhase.needsUpdate = true;

    // 5. Pulse & check 5 Grounded Sunken Deep-Sea Sonar Beacons (+ EM Radar Bio-Sense Spheres)
    let collectedBeacon: BeaconItem | null = null;
    let collectedCount = 0;
    for (let i = 0; i < this.beacons.length; i++) {
      const b = this.beacons[i];
      const emRing = this.beaconBioRings[i];
      if (b.collected) {
        if (emRing) emRing.visible = false;
        collectedCount++;
        continue;
      }
      // Realistic waterproof red/amber emergency beacon strobe pulse every ~2.0s!
      const cyc = (time * REMIX.beacons.flashes + b.phase) % 1.0;
      const blink = .035 + (cyc < .12 ? .965 * Math.sin((cyc / .12) * Math.PI) : 0);
      b.ledMat.emissive.setRGB(.31 + blink * 5.3, .052 + blink * .94, .009 + blink * .13);
      b.ledLight.intensity = blink * .28;
      if (emRing) {
        emRing.visible = true;
        const sc = 0.72 + blink * 1.65;
        emRing.scale.setScalar(sc);
      }

      if (!passiveMode && playerPos.distanceTo(b.pos) < REMIX.beacons.reach) {
        b.collected = true;
        b.ledLight.intensity = 0;
        b.group.visible = false;
        if (emRing) emRing.visible = false;
        collectedBeacon = b;
        collectedCount++;
      }
    }

    return {
      sharkDist,
      danger,
      inShelter,
      sharkCaughtPlayer,
      collectedBeacon,
      collectedCount,
      totalBeacons: this.beacons.length,
    };
  }
}
