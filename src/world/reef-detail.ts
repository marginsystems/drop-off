import { shape } from './packed-assets.ts';
import { seaFan } from './sea-fan.ts';
import type { ReefContact } from './reef-contact.ts';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as THREE from 'three';
import { type OceanUniforms, patchUnderwaterMaterial } from '../render/ocean-optics.ts';
import type { ObstacleSphere } from './seabed-and-reef.ts';

type Height = (x: number, z: number) => number;
function seedStream(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function alignToBed(obj: THREE.Object3D, height: Height, x: number, z: number, yaw: number) {
  const e = 0.09;
  const normal = new THREE.Vector3(
    height(x - e, z) - height(x + e, z),
    2 * e,
    height(x, z - e) - height(x, z + e),
  ).normalize();
  obj.position.set(x, height(x, z), z);
  obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
  obj.rotateY(yaw);
}

// Build a low, five-lobed test, with two lengths of spines growing from sockets
// on its surface. Vary the tilt at each root so the needles overlap in tufts.
function urchinTest(seed: number) {
  const rand = seedStream(seed);
  const p: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const shafts: number[] = [];
  const vertex = (v: THREE.Vector3, c: THREE.Color, run = 0, phase = -1) => {
    shafts.push(run, phase);
    p.push(v.x, v.y, v.z);
    colors.push(c.r, c.g, c.b);
  };
  const tau = Math.PI * 2;
  function socket(a: number, y: number) {
    const r = 0.057 * Math.sqrt(1 - y * y) * (1 + 0.038 * Math.cos(a * 5));
    return new THREE.Vector3(r * Math.cos(a), 0.035 + y * 0.05, r * Math.sin(a));
  }
  const rows = 32,
    cols = 60;
  for (let j = 0; j <= rows; j++) {
    const y = Math.sin((j / rows - 0.5) * Math.PI);
    for (let k = 0; k < cols; k++) {
      const a = (tau * k) / cols;
      const v = socket(a, y);
      const band = Math.cos(5 * a);
      // Raised, pigmented ring on the upper surface.
      if (y > 0.96)
        v.y +=
          (0.005 + 0.0014 * Math.sin(9 * a)) * Math.exp(-(((y - 0.983) * 98) ** 2)) -
          0.0029 * (y - 0.96) * 25;
      const node = Math.cos(30 * a) * Math.sin(1.57 * j);
      v.addScaledVector(new THREE.Vector3(v.x, v.y - 0.035, v.z), 0.032 * node * (1 - y * y));
      const pigment =
        y > 0.966
          ? y > 0.99
            ? 0x211421
            : 0x984319
          : band > 0.972 && y > 0.27
            ? 0x25759a
            : band > 0.83
              ? 0x272038
              : 0x170e1b;
      vertex(v, new THREE.Color(pigment).multiplyScalar(0.32 + rand() * 1.21 + node * 0.23));
      if (j === rows) continue;
      const i = j * cols + k,
        next = j * cols + ((k + 1) % cols);
      indices.push(i, i + cols, next, next, i + cols, next + cols);
    }
  }
  for (let k = 0; k < 647; k++) {
    const long = k < 105;
    const a = k * 2.399963 + rand() * 0.16;
    const lower = k >= 449;
    const y = long
      ? -0.093 + (1.02 * k) / 105
      : k < 345
        ? rand() * 1.31 - 0.33
        : lower
          ? -0.5 + 0.68 * rand()
          : 0.31 + 0.623 * rand();
    const root = socket(a, y);
    root.addScaledVector(new THREE.Vector3(root.x, root.y - 0.035, root.z), -0.009);
    const bristle = k >= 345;
    const tilt = THREE.MathUtils.clamp(y * 0.96 + (rand() - 0.5) * 0.27, -0.99, 0.99);
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const tangent = new THREE.Vector3(-dir.z, 0, dir.x);
    dir.multiplyScalar(Math.sqrt(1 - tilt * tilt)).addScaledVector(tangent, (rand() - 0.5) * 0.42);
    dir.y = tilt;
    dir.normalize();
    const cross = new THREE.Vector3().crossVectors(dir, tangent).normalize();
    // Tuck the short lower spines under the animal. Deflect the longer
    // ones along the substrate before they reach the bed.
    const length = long ? 0.076 + 0.104 * rand() : bristle ? 0.008 + 0.028 * rand() : 0.014 + 0.066 * rand();
    if (dir.y * length + root.y < 0.004) {
      dir.y = Math.max(-0.96, (0.004 - root.y) / length);
      const scale = Math.sqrt(1 - dir.y * dir.y) / Math.hypot(dir.x, dir.z);
      dir.x *= scale;
      dir.z *= scale;
      cross.crossVectors(dir, tangent).normalize();
    }
    const radius = (long ? 0.0021 : bristle ? 0.00094 : 0.00155) * (0.65 + rand() * 0.64);
    const bend = (rand() - 0.5) * length * 0.055;
    const base = p.length / 3;
    const n = long ? 5 : bristle ? 3 : 4;
    const color = new THREE.Color(long ? 0x1a1220 : 0x281928).multiplyScalar(0.4 + rand());
    const pale = rand() < 0.061;
    const rings = long ? 3 : 2;
    const id = rand();
    for (let j = 0; j < rings; j++) {
      const t = [-0.003, Math.min(length * 0.46, 0.008), length * 0.62][j];
      const center = root
        .clone()
        .addScaledVector(dir, t)
        .addScaledVector(tangent, j === 2 ? bend : 0);
      const w = radius * [1.48, 1, 0.51][j];
      const tint = color.clone().multiplyScalar(j === 0 ? 2.6 : j === 1 ? 0.69 : 1.25);
      if (pale && j === 2) tint.lerp(new THREE.Color(0x745f68), 0.45);
      for (let q = 0; q < n; q++) {
        const phase = (q * tau) / n;
        vertex(
          center
            .clone()
            .addScaledVector(tangent, w * Math.cos(phase))
            .addScaledVector(cross, w * Math.sin(phase)),
          tint,
          Math.max(0, t),
          id,
        );
        const i = base + j * n + q,
          b = base + j * n + ((q + 1) % n);
        if (j + 1 < rings) indices.push(i, b, i + n, b, b + n, i + n);
        else indices.push(i, b, base + rings * n);
      }
    }
    vertex(
      root.clone().addScaledVector(dir, length),
      bristle ? new THREE.Color(0x432a35) : pale ? new THREE.Color(0x776468) : color,
      length,
      id,
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('shaft', new THREE.Float32BufferAttribute(shafts, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createSeaUrchins(
  uniforms: OceanUniforms,
  lm: THREE.Texture,
  obstacles: ObstacleSphere[],
  bed: ReefContact,
  occupied: (p: THREE.Vector3, radius: number) => boolean,
  colonies: THREE.Group[],
) {
  const height = bed.height;
  const group = new THREE.Group();
  group.name = 'ReefSeaUrchins';
  const rand = seedStream(314159);
  const obj = new THREE.Object3D();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.83 });
  patchUnderwaterMaterial(mat, uniforms, { worldTerrainLM: lm, causticBoost: 0.21, cacheTag: 'uw_urchin' });
  // Coordinates are per spine, so narrow bands stay fixed to the shaft
  // when the animal gently reorients a bundle of spines.
  const prepare = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prepare.call(mat, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uOceanTime;
        attribute vec2 shaft;
        varying vec3 spineSkin; varying vec2 spine;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        spine=shaft;spineSkin=position;
        float bundle=dot(instanceMatrix[3].xz,vec2(.67,.84))+position.x*7.+position.z*9.+shaft.y*.38;
        float tilt=shaft.x*.049*sin(.89*uOceanTime+bundle);
        transformed.xz+=vec2(tilt,-tilt*.54);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 spineSkin; varying vec2 spine;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 grains=spineSkin*554.;
        vec3 tissue=grains+.24*sin(grains.zxy*2.5);
        float pores=length(fract(tissue)-.5);
        float shell=(1.-step(0.,spine.y))*(1.-smoothstep(.36,1.35,length(fwidth(grains))));
        diffuseColor.rgb*=1.+shell*(.42*cos(12.*pores)-.13);
        diffuseColor.rgb+=vec3(.018,.047,.048)*shell*(1.-smoothstep(.1,.27,pores));
        float ray=spine.x*(446.+191.*spine.y);
        float stripes=.5+.5*cos(ray+spine.y*17.);
        float detail=1.-smoothstep(1.2,3.,fwidth(ray));
        float stripe=mix(.5,stripes,detail);
        float shaftGlow=step(0.,spine.y)*smoothstep(.0001,.0038,spine.x);
        diffuseColor.rgb*=.79+.42*stripe;
        diffuseColor.rgb+=vec3(.037,.041,.063)*shaftGlow*stripe*stripe*smoothstep(.62,.96,spine.y);
        float basal=1.-smoothstep(.0018,.0065,spine.x);
        diffuseColor.rgb+=vec3(.008,.022,.038)*basal*smoothstep(.62,.99,spine.y);
        `,
      );
  };
  const count = 48;
  const animals = [3, 29].map((seed) => new THREE.InstancedMesh(urchinTest(seed), mat, count / 2));
  const shade = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 vUv;
      void main(){vUv = uv;gl_Position = projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 vUv;
      void main(){float d=length(vUv-0.5); gl_FragColor=vec4(0.005,0.017,0.022,0.82*(1.-smoothstep(0.05,0.50,d)));}`,
    }),
    count,
  );
  const sites = [
    [-0.61, 2.28],
    [-2.12, 1.04],
    [-2.1, -1.3],
    [0.63, -0.46],
  ];
  for (let a = 0; a < 300 && sites.length < count; a++) {
    const obs = obstacles[a % obstacles.length],
      angle = rand() * 2 * Math.PI;
    const d = obs.radius * (0.88 + rand() * 0.52);
    const x = obs.center.x + Math.cos(angle) * d,
      z = obs.center.z + Math.sin(angle) * d;
    if (
      height(x, z) < -13 ||
      bed.stoneTop(x, z) > height(x, z) + 0.015 ||
      sites.some(([u, v]) => Math.hypot(x - u, z - v) < 0.42)
    )
      continue;
    sites.push([x, z]);
  }
  // Reserve the space swept by the spines. The centre may be on clear
  // sand while the animal itself straddles a rock, spar or coral branch.
  const crowns: THREE.Sphere[] = [],
    pose = new THREE.Matrix4();
  for (const colony of colonies)
    for (const child of colony.children) {
      if (!(child instanceof THREE.InstancedMesh)) continue;
      if (!child.geometry.boundingSphere) child.geometry.computeBoundingSphere();
      for (let i = 0; i < child.count; i++) {
        child.getMatrixAt(i, pose);
        crowns.push(child.geometry.boundingSphere!.clone().applyMatrix4(pose));
      }
    }
  const centre = new THREE.Vector3();
  sites.forEach(([ox, oz], i) => {
    const yaw = rand() * Math.PI * 2;
    const size = i === 0 ? 1.12 : 0.58 + rand() * 0.6;
    for (let j = 0; j < 190; j++) {
      const r = 0.106 * Math.sqrt(j);
      const x = ox + r * Math.cos(j * 2.4),
        z = oz + r * Math.sin(j * 2.4);
      if (sites.some(([u, v], k) => k !== i && Math.hypot(u - x, v - z) < 0.42)) continue;
      if (bed.stoneTop(x, z) > height(x, z) + 0.008 || bed.debris(x, z, .2 * size)) continue;
      alignToBed(obj, height, x, z, yaw);
      centre
        .set(0, 0.066 * size, 0)
        .applyQuaternion(obj.quaternion)
        .add(obj.position);
      if (crowns.some((s) => s.distanceToPoint(centre) < 0.2 * size) || occupied(centre, 0.226 * size))
        continue;
      sites[i] = [x, z];
      break;
    }
    const [x, z] = sites[i];
    alignToBed(obj, height, x, z, yaw);
    bed.imprint(x, z, 0.182, 0.94);
    obj.position.y -= 0.008;
    obj.scale.set(size, size * (0.88 + rand() * 0.24), size);
    obj.updateMatrix();
    const mesh = animals[i % 2];
    mesh.setMatrixAt(i >> 1, obj.matrix);
    mesh.setColorAt(i >> 1, new THREE.Color(0.67 + rand() * 0.55, 0.7 + rand() * 0.27, 0.68 + rand() * 0.49));
    obj.position.y += 0.015;
    obj.scale.setScalar(size * 0.46);
    obj.updateMatrix();
    shade.setMatrixAt(i, obj.matrix);
  });
  animals[0].count = Math.ceil(sites.length / 2);
  animals[1].count = Math.floor(sites.length / 2);
  shade.count = sites.length;
  group.add(...animals, shade);
  return group;
}

export function shellGravel(mat: THREE.ShaderMaterial, bed: ReefContact, fans: THREE.InstancedMesh) {
  const group = new THREE.Group();
  group.name = 'WeatheredGravel';
  const rand = seedStream(22371),
    obj = new THREE.Object3D();
  const sites: number[][] = [];
  for (let i = 0; i < 3600 && sites.length < 315; i++) {
    const x = rand() * 24 - 12,
      z = rand() * 17 - 11;
    if (bed.height(x, z) < -14 || bed.stoneTop(x, z) > bed.height(x, z) + 0.03) continue;
    if (bed.proximity(x, z) > 0.031 || rand() < 0.045) sites.push([x, z]);
  }
  const palette = [0x705d48, 0xceac84, 0x7d7062, 0x916955, 0xb39c79, 0x8b8671, 0xd9c4a0, 0xb0957a];
  for (let k = 0; k < 5; k++) {
    const g = new THREE.IcosahedronGeometry(1, k < 1 ? 2 : 1);
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    const stone = mergeVertices(g);
    const p = stone.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i);
      const r = 1 + 0.085 * Math.sin(x * 4 + 2 * z + k) * Math.cos(3 * y + k) + 0.11 * x * z + 0.078 * rand();
      p.setXYZ(i, x * r + 0.16 * y, y * r + 0.1 * z * z, z * r);
    }
    stone.computeVertexNormals();
    const pieces = new THREE.InstancedMesh(stone, mat, sites.length * 4 + fans.count);
    let n = 0;
    for (const [cx, cz] of sites) {
      for (let j = 0; j < 4; j++) {
        const reach = 0.05 + rand() * 0.47,
          a = rand() * Math.PI * 2;
        const x = cx + reach * Math.cos(a),
          z = cz + reach * Math.sin(a);
        if (bed.stoneTop(x, z) > bed.height(x, z) + 0.015) continue;
        const r = k < 1 ? 0.024 + 0.107 * rand() ** 3 : 0.008 + 0.039 * rand() ** 2;
        alignToBed(obj, bed.height, x, z, rand() * Math.PI * 2);
        obj.scale.set(r, r * (0.33 + rand() * 0.4), r * (0.46 + rand() * 0.48));
        obj.position.y -= obj.scale.y * (0.19 + rand() * 0.41);
        obj.updateMatrix();
        const tint = palette[Math.floor(rand() * palette.length)];
        if (bed.debris(x, z, r)) continue;
        if (r > 0.018) bed.imprint(x - 0.1 * r, z - 0.15 * r, r * 1.36, 0.87);
        pieces.setMatrixAt(n, obj.matrix);
        pieces.setColorAt(n++, new THREE.Color(tint));
      }
    }
    // Where a reef fan would otherwise have only loose sand to grow on,
    // bury a cluster of coral rubble under the base in the local slope.
    const pose = new THREE.Matrix4();
    for (let i = 0; i < fans.count; i++) {
      fans.getMatrixAt(i, pose);
      const foot = new THREE.Vector3().setFromMatrixPosition(pose);
      if (bed.stoneTop(foot.x, foot.z) > bed.height(foot.x, foot.z) + 0.06) continue;
      const scale = pose.getMaxScaleOnAxis(),
        a = i * 1.27 + k * 2.4;
      const r = (k === 0 ? 0.132 : 0.036 + 0.018 * Math.sin(i + k)) * scale;
      const shift = k === 0 ? 0 : scale * (0.11 + 0.03 * Math.cos(i + k));
      const x = foot.x + Math.cos(a) * shift,
        z = foot.z + Math.sin(a) * shift;
      if (bed.debris(x, z, r)) continue;
      alignToBed(obj, bed.height, x, z, a);
      obj.scale.set(r, r * 0.46, r * 0.78);
      obj.position.y -= r * 0.13;
      obj.updateMatrix();
      pieces.setMatrixAt(n, obj.matrix);
      pieces.setColorAt(n++, new THREE.Color(palette[(i + k) % palette.length]));
      bed.imprint(x, z, r * 1.4, 0.92);
    }
    pieces.count = n;
    group.add(pieces);
  }
  return group;
}

// Instance buffers cover the whole map. Submit just the small, fixed reef
// inhabitants inside the current camera frustum, preserving each instance tint.
export function visibleDetails(group: THREE.Group, bed: Pick<ReefContact, 'hidden'>) {
  const frustum = new THREE.Frustum(),
    vp = new THREE.Matrix4();
  let activeFrustum = frustum;
  const batches: ((camera: THREE.Camera) => void)[] = [];
  const closeFans: THREE.InstancedMesh[] = [];
  group.traverse((o) => {
    if (!(o instanceof THREE.InstancedMesh)) return;
    o.geometry.computeBoundingSphere();
    o.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    o.instanceColor?.setUsage(THREE.DynamicDrawUsage);
    const all = o.instanceMatrix.array.slice();
    const colors = o.instanceColor?.array.slice();
    const obj = new THREE.Matrix4();
    const bounds = Array.from({ length: o.count }, (_, i) => {
      o.getMatrixAt(i, obj);
      const s = o.geometry.boundingSphere!.clone().applyMatrix4(obj);
      s.radius += o.name === 'GorgonianSeaFans' ? 0.3 : o.name === 'MarineFloraTufts' ? 0.17 : 0.08;
      return s;
    });
    o.frustumCulled = false;
    const detail =
      o.name === 'GorgonianSeaFans' ? new THREE.InstancedMesh(shape('close fan', () => seaFan(true)), o.material, o.count) : null;
    let detailLast: Int32Array | null = null;
    let detailPrevCount = 0;
    if (detail) {
      detail.name = 'FanBranchDetail';
      detail.frustumCulled = false;
      detail.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      detailLast = new Int32Array(bounds.length).fill(-1);
      closeFans.push(detail);
    }
    const last = Int32Array.from(bounds, (_, i) => i);
    let prevCount = bounds.length;
    batches.push((camera) => {
      let changed = false;
      let detailChanged = false;
      let n = 0;
      let dn = 0;
      const camPos = camera.position;
      const projY = camera.projectionMatrix.elements[5];
      for (let i = 0; i < bounds.length; i++) {
        const s = bounds[i];
        if (!activeFrustum.intersectsSphere(s)) continue;
        const d2 = s.center.distanceToSquared(camPos);
        if (s.radius < 0.18 && d2 > 144) continue;
        if (bed.hidden(camPos, s)) continue;
        if (detail && d2 < (2.68 * s.radius * projY) ** 2) {
          if (detailLast![dn] !== i) {
            detailLast![dn] = i;
            detailChanged = true;
            for (let j = 0; j < 16; j++) detail.instanceMatrix.array[16 * dn + j] = all[16 * i + j];
          }
          dn++;
          continue;
        }
        if (last[n] !== i) {
          last[n] = i;
          changed = true;
          for (let j = 0; j < 16; j++) o.instanceMatrix.array[16 * n + j] = all[16 * i + j];
          if (colors && o.instanceColor) {
            for (let j = 0; j < 3; j++) o.instanceColor.array[3 * n + j] = colors[3 * i + j];
          }
        }
        n++;
      }
      if (n < prevCount) last.fill(-1, n, prevCount);
      prevCount = n;
      o.count = n;
      o.visible = n > 0;
      if (detail) {
        if (dn < detailPrevCount) detailLast!.fill(-1, dn, detailPrevCount);
        detailPrevCount = dn;
        detail.count = dn;
        detail.visible = dn > 0;
        if (detailChanged && detail.visible) {
          detail.instanceMatrix.clearUpdateRanges();
          detail.instanceMatrix.addUpdateRange(0, dn * detail.instanceMatrix.itemSize);
          detail.instanceMatrix.needsUpdate = true;
        }
      }
      if (!changed || !o.visible) return;
      o.instanceMatrix.clearUpdateRanges();
      o.instanceMatrix.addUpdateRange(0, n * o.instanceMatrix.itemSize);
      o.instanceMatrix.needsUpdate = true;
      if (o.instanceColor) {
        o.instanceColor.clearUpdateRanges();
        o.instanceColor.addUpdateRange(0, n * o.instanceColor.itemSize);
        o.instanceColor.needsUpdate = true;
      }
    });
  });
  for (const mesh of closeFans) group.add(mesh);
  return (camera: THREE.Camera, sharedFrustum?: THREE.Frustum) => {
    if (sharedFrustum) {
      activeFrustum = sharedFrustum;
    } else {
      camera.updateMatrixWorld(true);
      frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      activeFrustum = frustum;
    }
    for (let i = 0; i < batches.length; i++) batches[i](camera);
  };
}
