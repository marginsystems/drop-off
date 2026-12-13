import { foliose } from './foliose.ts';
import * as THREE from 'three';
import type { ReefContact } from './reef-contact.ts';

// Reserve a clear path for each crab as it moves along the rock face.
export const crabSpots = [
  [1.2, -2.4],
  [-2.2, -3.7],
  [2.7, -5.7],
] as const;
const tau = Math.PI * 2;
function plates(form: number) {
  const positions: number[] = [],
    tissue: number[] = [],
    indices: number[] = [];
  foliose(
    (x, y, z, light, growth, face) => {
      positions.push(x * 0.53, y * 0.53 + 0.038, z * 0.53);
      tissue.push(light, growth, face);
    },
    indices,
    form,
    1,
    96,
  );
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('tissue', new THREE.Float32BufferAttribute(tissue, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function reefColonies(
  bed: ReefContact,
  crest: THREE.BufferGeometry[],
  buds: THREE.Material,
  laminar: THREE.Material,
  beacons: ReadonlyArray<{ pos: number[] }>,
  occupied: (p: THREE.Vector3, radius: number, propsOnly: boolean) => boolean,
) {
  const group = new THREE.Group(),
    obj = new THREE.Object3D();
  group.name = 'ReefCrest';
  let seed = 31263;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const used: THREE.Vector3[] = [];
  for (let k = 0; k < 4; k++) {
    const branch = k % 2 === 0;
    // Preserve the original scatter stream independently of the surface mesh.
    const form = Math.floor(rand() * 4294967296);
    const samples = branch ? 5850 : 4547;
    for (let i = 1; i < samples; i++) rand();
    const geo = branch ? crest[k >> 1] : plates(form);
    const mesh = new THREE.InstancedMesh(geo, branch ? buds : laminar, 27);
    mesh.name = branch ? 'CrestBranches' : 'FoliosePlates';
    let placed = 0;
    for (let i = 0; i < 1300 && placed < 20; i++) {
      const x = rand() * 20 - 10,
        z = rand() * 14 - 11;
      const y = bed.outcrop(x, z);
      if (
        bed.stoneTop(x, z) > y + 0.015 ||
        bed.stoneTop(x + 0.2, z) > y + 0.21 ||
        bed.stoneTop(x, z + 0.2) > y + 0.21
      ) {
        continue;
      }
      if (
        (x + 1.1) ** 2 + (z + 2.2) ** 2 < 0.82 ||
        (x + 5.5) ** 2 + (z - 0.55) ** 2 < 0.53 ||
        y < -12 ||
        y < bed.height(x, z) + 0.17 ||
        Math.abs(bed.stoneTop(x + 0.1, z) - y) > 0.16
      )
        continue;
      const sc = 0.27 + rand() ** 1.3 * 0.64;
      if (used.some((v) => Math.hypot(x - v.x, z - v.z) < 0.49 * sc + 0.21)) continue;
      obj.position.copy(bed.supportPoint(x, z));
      obj.position.y -= (branch ? 0.064 : 0.105) * sc;
      used.push(new THREE.Vector3(x, y, z));
      obj.rotation.set((rand() - 0.5) * 0.51, rand() * tau, (rand() - 0.5) * 0.48);
      obj.scale.set(sc, sc * (0.78 + 0.59 * rand()), sc * (0.7 + 0.44 * rand()));
      obj.updateMatrix();
      const palette = branch
        ? [0xc6935c, 0xad686d, 0xac7556, 0x966f7f, 0xba855e]
        : [0xc7703a, 0xb54531, 0xbb8342, 0x984f59, 0xb97b52];
      const tint = new THREE.Color(palette[Math.floor(rand() * palette.length)]);
      if (beacons.some(({ pos }) => Math.hypot(pos[0] - x, pos[2] - z) < 0.35 + 0.58 * sc)) continue;
      if (crabSpots.some(([cx, cz]) => Math.hypot(cx - x, cz - z) < 0.29 + 0.49 * sc)) continue;
      mesh.setColorAt(placed, tint);
      mesh.setMatrixAt(placed++, obj.matrix);
    }
    // The exposed western bank supports short colonies along its ridgeline.
    // Keep the seed for the older reef independent of these placements.
    let remaining = 7;
    for (let j = 0; j < 60 && remaining > 0; j++) {
      const a = (k * 60 + j) * 2.39996;
      const x = -13.1 + 2.12 * Math.sin(a * 1.83);
      const z = -5.64 + 2.17 * Math.sin(a);
      const y = bed.stoneTop(x, z);
      const size = 0.52 + 0.33 * Math.cos(7 * a) ** 2;
      if (y < -7.66 || y > -5.38 || Math.abs(bed.stoneTop(x + 0.08, z) - y) > 0.15) continue;
      if (used.some((v) => Math.hypot(x - v.x, z - v.z) < 0.55)) continue;
      obj.position.copy(bed.supportPoint(x, z));
      obj.position.y -= 0.088 * size;
      used.push(new THREE.Vector3(x, y, z));
      obj.rotation.set(0.1 * Math.sin(a), a, 0.21 * Math.cos(a));
      obj.scale.set(size * 1.27, size * 0.8, size * 1.19);
      obj.updateMatrix();
      mesh.setColorAt(placed, new THREE.Color(branch ? 0x83694d : 0xa37751));
      mesh.setMatrixAt(placed++, obj.matrix);
      remaining--;
    }
    mesh.count = placed;
    group.add(mesh);
  }
  // A colony can be well attached at its foot and still grow through a
  // deck above it. Look for an open surface near each obstructed crown.
  // Use the slope at the actual holdfast. The lowest shelf should clear
  // the stone while the calcified core penetrates it.
  function seatPlate(pose: THREE.Matrix4) {
    pose.decompose(obj.position, obj.quaternion, obj.scale);
    const { x, z } = obj.position;
    const root = bed.supportPoint(x, z);
    const d = Math.max(0.066, 0.24 * obj.scale.x);
    const rise = (u: number, v: number) => THREE.MathUtils.clamp(bed.stoneTop(u, v) - root.y, -d, d);
    const normal = new THREE.Vector3(
      rise(x - d, z) - rise(x + d, z),
      2 * d,
      rise(x, z - d) - rise(x, z + d),
    ).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const tilt = new THREE.Quaternion().setFromUnitVectors(up, normal);
    obj.quaternion.premultiply(tilt.slerp(new THREE.Quaternion(), 0.29));
    obj.position.copy(root);
    obj.position.y += 0.007 * obj.scale.y;
    obj.updateMatrix();
    pose.copy(obj.matrix);
  }
  const pose = new THREE.Matrix4(),
    initial = new THREE.Matrix4();
  const crowns: THREE.Sphere[] = [];
  function obstructed(volume: THREE.Sphere) {
    return (
      crowns.some((other) => other.intersectsSphere(volume)) || occupied(volume.center, volume.radius, true)
    );
  }
  for (const mesh of group.children as THREE.InstancedMesh[]) {
    mesh.geometry.computeBoundingSphere();
    const bounds = mesh.geometry.boundingSphere!;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, pose);
      const plate = mesh.name === 'FoliosePlates';
      if (plate) {
        initial.copy(pose);
        seatPlate(pose);
        mesh.setMatrixAt(i, pose);
      }
      const origin = new THREE.Vector3().setFromMatrixPosition(pose);
      const volume = bounds.clone().applyMatrix4(pose);
      const radius = volume.radius;
      const burial = bed.stoneTop(origin.x, origin.z) - origin.y;
      if (!obstructed(volume)) {
        crowns.push(volume);
        continue;
      }
      for (let j = 1; j <= 900; j++) {
        const r = 0.147 * Math.sqrt(j);
        const q = bed.supportPoint(origin.x + r * Math.cos(j * 2.4), origin.z + r * Math.sin(j * 2.4));
        if (Math.abs(q.y - origin.y) > 1.17 || q.y < bed.height(q.x, q.z) + 0.18) continue;
        // The western bank grows directly on the stone, beyond the coral outcrops.
        if (origin.x >= -10 && q.y > bed.outcrop(q.x, q.z) + 0.01) continue;
        if (used.some((p) => q.distanceToSquared(p) < (0.24 + 0.68 * radius) ** 2)) continue;
        if (beacons.some(({ pos }) => Math.hypot(q.x - pos[0], q.z - pos[2]) < 0.45 + radius)) continue;
        if (crabSpots.some(([x, z]) => Math.hypot(q.x - x, q.z - z) < 0.35 + radius)) continue;
        q.y -= burial;
        if (plate) seatPlate(pose.copy(initial).setPosition(q));
        else pose.setPosition(q);
        if (obstructed(volume.copy(bounds).applyMatrix4(pose))) continue;
        mesh.setMatrixAt(i, pose);
        used.push(q);
        break;
      }
      mesh.getMatrixAt(i, pose);
      crowns.push(volume.copy(bounds).applyMatrix4(pose));
    }
  }
  bed.shadeColonies(group);
  return group;
}
