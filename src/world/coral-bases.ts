import * as THREE from 'three';
import type { ReefContact } from './reef-contact.ts';

// Keep the original distribution and search nearby only when a small colony
// cuts through a large scan or another colony. Use the planted geometry,
// including the lateral spread of each branch, rather than its file origin.
export function plantCorals(
  group: THREE.Group,
  bed: ReefContact,
  markers: number[][],
  blockedByProp: (p: THREE.Vector3, radius: number, propsOnly: boolean) => boolean,
) {
  const occupied: THREE.Sphere[] = [];
  const pose = new THREE.Matrix4(),
    point = new THREE.Vector3(),
    start = new THREE.Vector3();
  for (const m of group.children) {
    if (!(m instanceof THREE.InstancedMesh)) continue;
    const vertices = m.geometry.getAttribute('position');
    m.geometry.computeBoundingSphere();
    for (let i = 0; i < m.count; i++) {
      m.getMatrixAt(i, pose);
      start.setFromMatrixPosition(pose);
      const y0 = bed.height(start.x, start.z);
      const crown = m.geometry.boundingSphere.clone().applyMatrix4(pose);
      const radius = crown.radius * 0.82;
      for (let j = 0; j < 110; j++) {
        const reach = 0.185 * Math.sqrt(j);
        const x = start.x + reach * Math.cos(j * 2.4),
          z = start.z + reach * Math.sin(j * 2.4),
          y = bed.height(x, z);
        if (Math.abs(y - y0) > 0.58 || Math.hypot(x - 0.05, z + 1.35) < 0.49 + radius) continue;
        if (markers.some(([a, , b]) => Math.hypot(x - a, z - b) < 0.45 + radius)) continue;
        if (occupied.some((s) => Math.hypot(x - s.center.x, z - s.center.z) < radius + s.radius)) continue;
        if (bed.stoneTop(x, z) > y + 0.043) continue;
        pose.setPosition(x, start.y + y - y0, z);
        let min = Infinity,
          blocked = false;
        for (let k = 0; k < vertices.count; k += 9) {
          point.fromBufferAttribute(vertices, k).applyMatrix4(pose);
          const h = bed.height(point.x, point.z);
          if (bed.stoneTop(point.x, point.z) > Math.max(h + 0.04, point.y - 0.018)) {
            blocked = true;
            break;
          }
          min = Math.min(min, point.y - h);
        }
        if (blocked || min < -0.28) continue;
        pose.elements[13] += Math.min(0, -min - 0.018);
        point.copy(m.geometry.boundingSphere.center).applyMatrix4(pose);
        if (blockedByProp(point, crown.radius, true)) continue;
        occupied.push(new THREE.Sphere(new THREE.Vector3(x, y, z), radius));
        m.setMatrixAt(i, pose);
        break;
      }
    }
  }
  bed.shadeColonies(group);
}

// Build one eroded limestone surface under both the main reef scans and the
// smaller colonies. Sample where each branch meets sand. Overlapping patches
// share vertices and edges, including on slopes.
export function coralBases(scene: THREE.Group, plants: THREE.Group, bed: ReefContact, stone: THREE.Material) {
  const step = 0.024,
    stride = 8192;
  const ground = new Map<number, number>();
  const samples = new Map<number, THREE.Vector3>();
  const p = new THREE.Vector3(),
    m = new THREE.Matrix4();
  function collect(geo: THREE.BufferGeometry) {
    const points = geo.getAttribute('position');
    for (let i = 0; i < points.count; i += 4) {
      p.fromBufferAttribute(points, i).applyMatrix4(m);
      const h = p.y - bed.height(p.x, p.z);
      if (h < -0.024 || h > 0.044) continue;
      if (bed.outcrop(p.x, p.z) > p.y + 0.025) continue;
      const bin = Math.round(p.x / 0.081) + stride * Math.round(p.z / 0.081);
      if (!samples.has(bin)) samples.set(bin, p.clone());
    }
  }
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh && o.name.startsWith('Coral_') && o.name !== 'Coral_Bommie') {
      m.copy(o.matrixWorld);
      collect(o.geometry);
    }
  });
  plants.traverse((o) => {
    if (!(o instanceof THREE.InstancedMesh)) return;
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m);
      collect(o.geometry);
    }
  });
  for (const { x, z } of samples.values()) {
    const ix = Math.round(x / step),
      iz = Math.round(z / step);
    const r = 0.145 + 0.022 * Math.sin(7 * x - 4 * z) + 0.031 * Math.cos(14 * z + 3 * x);
    const peak = 0.072 + 0.023 * Math.sin(17 * x + 12 * z) + 0.018 * Math.sin(35 * z + 9 * x);
    bed.settle(x, z, r * 0.87, peak);
    for (let i = ix - 11; i <= ix + 11; i++)
      for (let j = iz - 11; j <= iz + 11; j++) {
        const d = ((i * step - x) ** 2 + (j * step - z) ** 2) / (r * r);
        if (d > 1.42) continue;
        const k = i + stride * j;
        const h = peak * (1 - 0.97 * d);
        ground.set(k, Math.max(ground.get(k) ?? -0.05, h));
      }
  }
  const vertices: number[] = [],
    index: number[] = [],
    access: number[] = [];
  const ids = new Map<number, number>();
  for (const [k, h] of ground) {
    const j = Math.round(k / stride);
    const x = (k - j * stride) * step,
      z = j * step;
    // Smooth the ridges where two patches meet and taper the outer
    // centimetres into the drift. Keep fine pitting in the mineral shader.
    const rough =
      0.01 * Math.sin(38 * x + Math.sin(27 * z)) * Math.cos(30 * z + 23 * x) +
      0.004 * Math.sin(59 * z + 36 * x) * Math.cos(47 * x - 21 * z);
    let shoulder = 0;
    for (const offset of [-1, 1, -stride, stride]) shoulder += ground.get(k + offset) ?? -0.055;
    const height = 0.41 * h + 0.1475 * shoulder + rough - 0.009;
    ids.set(k, vertices.length / 3);
    vertices.push(x, bed.height(x, z) + height, z);
    access.push(0.8 + 0.18 * THREE.MathUtils.smoothstep(height, 0, 0.1));
  }
  for (const [k, a] of ids) {
    const b = ids.get(k + 1),
      c = ids.get(k + stride),
      d = ids.get(k + stride + 1);
    if (b !== undefined && c !== undefined && d !== undefined) index.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(index);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('access', new THREE.Float32BufferAttribute(access, 1));
  geo.computeVertexNormals();
  bed.addLimestone(geo);
  const mesh = new THREE.Mesh(geo, stone);
  mesh.name = 'CoralLimestone';
  return mesh;
}
