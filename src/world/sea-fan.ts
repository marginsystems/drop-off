import type { ReefContact } from './reef-contact.ts';
import type { reefGardens } from './reef-gardens.ts';
import * as THREE from 'three';

// A gorgonian grows as a set of tapering veins. New veins split from a
// neighbour as space opens up, then fuse again across the growing sheet.
// Both meshes follow the same skeleton, including the small terminal forks.
export function seaFan(close = false) {
  const pos: number[] = [],
    normal: number[] = [],
    weight: number[] = [],
    index: number[] = [];
  const V = THREE.Vector3;
  const { sin, cos, PI } = Math;
  let seed = 82717;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  type Knot = { p: THREE.Vector3; r: number };
  const knot = (p: THREE.Vector3, r: number): Knot => ({ p, r });

  // Transport one continuous ring along the centreline. Adjacent sections
  // share their vertices, so bending the colony cannot open a gap at a joint.
  function branch(path: Knot[], sides: number, roundEnd = false) {
    const tangent = new V(),
      across = new V(),
      up = new V(),
      n = new V();
    let previous = -1;
    function ring(p: THREE.Vector3, r: number, axis: THREE.Vector3) {
      tangent.copy(axis).normalize();
      if (previous < 0) across.set(-tangent.y, tangent.x, 0);
      up.crossVectors(tangent, across).normalize();
      across.crossVectors(up, tangent);
      const at = pos.length / 3;
      const swell = sides === 3 ? 1.19 : 1;
      for (let i = 0; i < sides; i++) {
        const a = (2 * PI * i) / sides + 0.41;
        const bump = 0.069 * sin(3 * a + p.x * 213 + p.y * 337) + 0.046 * cos(a * 5 + p.z * 413 + p.y * 151);
        const w = r * swell * (1 + bump);
        n.copy(across).multiplyScalar(cos(a)).addScaledVector(up, sin(a));
        pos.push(p.x + w * n.x, p.y + w * n.y, p.z + w * n.z);
        normal.push(n.x, n.y, n.z);
        weight.push(r);
        if (previous < 0) continue;
        const j = (i + 1) % sides;
        index.push(previous + i, previous + j, at + i, at + i, previous + j, at + j);
      }
      previous = at;
    }
    const last = path.length - 1;
    for (let i = 0; i <= last; i++) {
      const a = path[Math.max(0, i - 1)],
        b = path[i],
        c = path[Math.min(i + 1, last)];
      const axis = c.p.clone().sub(a.p);
      ring(b.p, b.r, axis);
      if (!close || i === last || path.length < 4 || sides === 4) continue;
      const d = path[Math.min(i + 2, last)];
      // Unit tangents limit overshoot on the tight turns at the rim.
      const run = c.p.clone().sub(b.p);
      const bend = axis.normalize().sub(d.p.clone().sub(b.p).normalize());
      const mid = b.p
        .clone()
        .lerp(c.p, 0.5)
        .addScaledVector(bend, 0.128 * run.length());
      ring(mid, 0.472 * (b.r + c.r), run);
    }
    if (!roundEnd) return;
    const tip = path[last],
      at = pos.length / 3;
    const p = tip.p.clone().addScaledVector(tangent, tip.r * 0.83);
    pos.push(p.x, p.y, p.z);
    normal.push(tangent.x, tangent.y, tangent.z);
    weight.push(tip.r);
    for (let i = 0; i < sides; i++) index.push(previous + i, previous + ((i + 1) % sides), at);
  }

  // Flared holdfast and ribs that run up into the main stalk.
  const fork = new V(0.008, 0.158, 0.004);
  branch(
    [
      knot(new V(0, -0.049, 0), 0.054),
      knot(new V(0, 0.055, 0), 0.051),
      knot(new V(-0.003, 0.085, 0), 0.033),
      knot(new V(0.001, 0.116, 0.006), 0.022),
      knot(fork, 0.019),
    ],
    close ? 18 : 11,
    true,
  );
  for (let i = 0; i < 13; i++) {
    const a = 2.4 * i,
      x = cos(a),
      z = sin(a),
      r = 0.039 + 0.029 * random();
    branch(
      [
        knot(new V(x * r, -0.023, z * r), 0.011),
        knot(new V(x * r * 0.85, 0.069 + 0.012 * sin(a * 3), z * r * 0.85), 0.012 + 0.005 * random()),
        knot(new V(x * 0.021, 0.097 + 0.008 * cos(7 * a), z * 0.022), 0.011),
        knot(new V(x * 0.008, 0.138, 0.003 + z * 0.008), 0.006),
      ],
      close ? 8 : 5,
    );
  }

  // Widen the front between the old rays. Vary the reach of whole sectors
  // as well as the last few millimetres of individual tips.
  const depth = 45;
  const veins: { angle: number; path: Knot[]; gauge: number }[] = [];
  type Vein = (typeof veins)[number];
  const rim = (a: number) =>
    0.579 +
    0.039 * cos(6.6 * a + 0.6) +
    0.021 * sin(12 * a) +
    0.013 * cos(22 * a - 0.9) +
    0.008 * sin(47 * a) -
    0.064 * Math.exp(-((a - 0.47) ** 2) * 109);
  const surface = (a: number, t: number) => {
    const d = (0.574 + (rim(a) - 0.574) * t * t) * t;
    const x = 0.935 * d * sin(a),
      y = d * (0.86 * cos(a) + 0.18);
    const corrugation =
      t * (0.039 * sin(11 * x + 6 * y) + 0.014 * sin(27 * x - 19 * y) + 0.004 * sin(67 * x + 51 * y));
    return fork
      .clone()
      .add(
        new V(
          x +
            0.011 * sin(17 * y - 14 * x) +
            0.003 * sin(41 * y + 52 * x) +
            0.0026 * sin(126 * y - 49 * x) +
            0.0037 * sin(84 * y + 61 * x),
          y +
            0.012 * sin(22 * x + 9 * y) +
            0.0035 * sin(63 * x - 32 * y) +
            0.0031 * sin(137 * x + 48 * y) +
            0.0035 * sin(93 * x + 74 * y),
          corrugation + 0.0019 * sin(86 * x - 48 * y) + 0.0015 * sin(148 * y + 29 * x),
        ),
      );
  };
  const add = (angle: number, start: Knot, gauge: number) => {
    const vein = { angle, path: [knot(start.p, Math.min(start.r, gauge * 1.11))], gauge };
    veins.push(vein);
    return vein;
  };
  const growth: Vein[] = [-1.44, -0.84, -0.25, 0.37, 0.92, 1.39].map((a, i) =>
    add(a, knot(fork, 0.018), [0.009, 0.007, 0.013, 0.009, 0.006, 0.008][i]),
  );
  const joins: [Knot, Knot, number][] = [];
  for (let j = 1; j <= depth; j++) {
    const t = j / depth;
    const count = Math.max(6, Math.round(2.27 * j));
    while (growth.length < count) {
      let gap = 0,
        at = 0;
      for (let i = 1; i < growth.length; i++) {
        const span = (growth[i].angle - growth[i - 1].angle) * (0.71 + 0.52 * random());
        if (span > gap) {
          gap = span;
          at = i;
        }
      }
      const left = growth[at - 1],
        right = growth[at];
      const parent = random() < 0.5 ? left : right;
      const angle = THREE.MathUtils.lerp(left.angle, right.angle, 0.41 + 0.18 * random());
      const daughter = add(angle, parent.path.at(-1)!, 0.00134 + 0.0044 * random() ** 3 * (1 - t) ** 2);
      growth.splice(at, 0, daughter);
    }
    for (const vein of growth) {
      const a = vein.angle + 0.034 * sin(6 * t + 12 * vein.angle) + 0.008 * sin(25 * t - 9 * vein.angle);
      const jitter =
        (0.68 * (random() - 0.5) + 0.53 * sin(33 * a + 9 * t) + (j === depth ? random() - 0.5 : 0)) / depth;
      const p = surface(a, t + jitter);
      const r = 0.00133 + random() * 0.00066 + (vein.gauge - 0.0013) * (1 - t) ** 1.65;
      const fine = 1 - THREE.MathUtils.smoothstep(r, 0.0019, 0.005);
      p.x += fine * (random() - 0.5) * 0.0024;
      p.y += fine * (random() - 0.5) * 0.0032;
      p.z += fine * (random() - 0.5) * 0.0028;
      vein.path.push(knot(p, r));
    }
    if (j < 5) continue;
    for (let i = 1; i < growth.length; i++) {
      const left = growth[i - 1].path,
        right = growth[i].path;
      if (left.length < 3 || right.length < 3) continue;
      const a = left.at(-1)!,
        b = right.at(-1)!;
      const gap = a.p.distanceTo(b.p);
      if (gap < 0.005 || gap > 0.036 || random() > 0.866 + 0.103 * sin(62 * a.p.x - 19 * a.p.y)) continue;
      const other = random() < 0.5 ? left : right;
      const from = other === left ? b : a;
      const to = random() < 0.52 ? other.at(-2)! : other.at(-1)!;
      joins.push([from, to, 0.00112 + 0.00053 * random()]);
    }
  }
  // All joins reference the final, smoothed centreline. A point interpolated
  // before smoothing can leave a small free end suspended beside a vein.
  for (const { path, gauge } of veins) {
    for (let i = 1; i + 1 < path.length; i++) {
      const { p, r } = path[i];
      p.lerp(path[i - 1].p.clone().lerp(path[i + 1].p, 0.5), r > 0.003 ? 0.48 : 0.22);
    }
    const { p, r } = path.at(-1)!;
    const tip = p.clone().sub(path.at(-2)!.p).normalize();
    path.push(knot(p.clone().addScaledVector(tip, 0.002 + 0.008 * random()), r * 0.71));
    branch(path, gauge > 0.005 ? (close ? 9 : 6) : close ? 5 : 3, true);
  }
  for (const [a, b, r] of joins) {
    const len = a.p.distanceTo(b.p);
    if (len < 0.003) continue;
    const path = [knot(a.p, r * 1.1)];
    const bend = a.p.clone().lerp(b.p, 0.5).sub(fork).normalize();
    const drift = (random() < 0.31 ? -1 : 1) * (0.15 + 0.18 * random()) * len;
    const skew = 0.5 * (random() - 0.5);
    const z = 0.004 * (random() - 0.5);
    if (close) {
      for (const t of [0.305, 0.695]) {
        const pt = a.p
          .clone()
          .lerp(b.p, t)
          .addScaledVector(bend, drift * (0.87 + skew * (t - 0.5)));
        pt.z += z;
        path.push(knot(pt, r * (0.86 + 0.24 * t)));
      }
    }
    path.push(knot(b.p, r * 1.09));
    branch(path, close ? 4 : 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geo.setAttribute('radius', new THREE.Float32BufferAttribute(weight, 1));
  geo.setIndex(index);
  return geo;
}

// Resolve the position once when the reef grows. Reserve the swept area
// of the living sheet, leaving room for motion on either side of each fan.
export function fanNursery(
  reef: THREE.Group,
  bed: ReefContact,
  gardens: ReturnType<typeof reefGardens>,
  occupied: (p: THREE.Vector3, radius: number, propsOnly: boolean) => boolean,
) {
  const planted: THREE.Sphere[] = [];
  const matrix = new THREE.Matrix4();
  const colony = new THREE.Matrix4();
  type Neighbour = { bounds: THREE.Sphere; pose: THREE.Matrix4; geometry: THREE.BufferGeometry };
  const local: Neighbour[] = [];
  function remember(geometry: THREE.BufferGeometry, pose: THREE.Matrix4) {
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const bounds = geometry.boundingSphere!.clone().applyMatrix4(pose);
    local.push({ bounds, pose: pose.clone(), geometry });
  }
  reef.traverse((o) => {
    if (!(o instanceof THREE.InstancedMesh) || o.material.transparent) return;
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, matrix);
      remember(o.geometry, matrix);
    }
  });
  const up = new THREE.Vector3(0, 1, 0),
    probe = new THREE.Vector3();
  const elevation = (x: number, z: number) => Math.max(bed.height(x, z), bed.stoneTop(x, z));
  return (obj: THREE.Object3D) => {
    const origin = obj.position.clone(),
      az = obj.rotation.y,
      span = obj.scale.y;
    const nearby = local.filter((o) => o.bounds.distanceToPoint(origin) < 2.6);
    const count = local.length;
    gardens.neighbours(origin, 2.6, remember);
    nearby.push(...local.splice(count));
    for (let attempt = 0; attempt < 210; attempt++) {
      const i = attempt % 70;
      const size = span * (1 - 0.17 * Math.floor(attempt / 70));
      obj.scale.setScalar(size);
      const r = 0.104 * Math.sqrt(i);
      const site = bed.supportPoint(origin.x + r * Math.cos(i * 2.4), origin.z + r * Math.sin(i * 2.4));
      const { x, y, z } = site;
      if (Math.abs(y - origin.y) > 0.43) continue;
      const e = 0.0625;
      const a = elevation(x - e, z),
        b = elevation(x + e, z),
        c = elevation(x, z - e),
        d = elevation(x, z + e);
      if (
        Math.max(a, b, c, d, y) - Math.min(a, b, c, d, y) > 0.105 ||
        Math.abs(a + b + c + d - 4 * y) > 0.104
      )
        continue;
      const lean = new THREE.Vector3(a - b, e * 2, c - d).normalize();
      const stone = y > bed.height(x, z) + 0.06;
      if (!stone && y > bed.height(x, z) + 0.008) continue;
      obj.position.copy(site).addScaledVector(up, -(stone ? 0.091 : 0.045) * size);
      obj.quaternion.setFromUnitVectors(up, lean.lerp(up, 0.46).normalize());
      obj.rotateY(az + 0.91 * Math.sin(2.3 * attempt));
      obj.updateMatrix();
      matrix.copy(obj.matrix).invert();
      if (planted.some((s) => s.distanceToPoint(site) < size * 0.58)) continue;
      // A single sphere greatly overestimates the spread of a plate, sea
      // urchin or seagrass tuft. Check the actual branches in the fan frame.
      const crowded = nearby.some(({ bounds, pose, geometry }) => {
        if (bounds.distanceToPoint(site) > size) return false;
        colony.multiplyMatrices(matrix, pose);
        const vertices = geometry.getAttribute('position');
        for (let k = 0; k < vertices.count; k += 2) {
          probe.fromBufferAttribute(vertices, k).applyMatrix4(colony);
          const { x, y, z } = probe;
          if (y < 0 || y > 0.89 || Math.abs(z) > 0.093 + 0.165 * y) continue;
          if (Math.abs(x) < Math.min(0.62, 0.094 + 2.35 * Math.max(0, y - 0.078))) return true;
        }
        return false;
      });
      if (crowded) continue;
      // The lower side branches must clear the substrate even at full flex.
      let clear = true;
      for (let j = -9; j <= 9 && clear; j++) {
        const dx = j * 0.062;
        for (const dz of [-0.078, 0, 0.078]) {
          probe.set(dx, 0.126 + 0.23 * Math.abs(dx), dz).applyMatrix4(obj.matrix);
          if (probe.y <= elevation(probe.x, probe.z) + 0.006) {
            clear = false;
            break;
          }
        }
      }
      if (!clear) continue;
      // The wreck casts a separate shadow but isn't a planting surface.
      // Keep the holdfast, flanks and the flexible crown clear of its planks.
      if (occupied(site, 0.085 * size, true)) continue;
      for (const x of [-0.39, 0, 0.39]) {
        probe.set(x, 0.43, 0).applyMatrix4(obj.matrix);
        if (occupied(probe, (x ? 0.365 : 0.455) * size, true)) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      planted.push(new THREE.Sphere(probe.set(0, 0.4, 0).applyMatrix4(obj.matrix).clone(), 0.49 * size));
      return true;
    }
    return false;
  };
}
