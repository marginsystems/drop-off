import { SUN_PLANE_DEPTH } from './reef-coating.ts';
import { behindSeabed, seabedOcclusion } from './reef-visibility.ts';
import * as THREE from 'three';

type Height = (x: number, z: number) => number;
const size = 1536,
  span = 96,
  pitch = span / size;
const pixel = (x: number, z: number) => Math.floor((x + 48) / pitch) + size * Math.floor((z + 56) / pitch);
const inside = (x: number, z: number) => Math.abs(x) < 47.95 && Math.abs(z + 8) < 47.95;
const clamp = THREE.MathUtils.clamp;

// Rasterize the static geometry once, in vertical and sun-facing projections.
// The depth data belongs to the actual rock surfaces, including overhangs.
function project(geo: THREE.BufferGeometry, field: Float32Array, dx = 0, dz = 0) {
  const p = geo.getAttribute('position'),
    idx = geo.index;
  if (!idx) return;
  const x = new Float32Array(p.count),
    z = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    x[i] = (p.getX(i) + 48 - (p.getY(i) + SUN_PLANE_DEPTH) * dx) / pitch - 0.5;
    z[i] = (p.getZ(i) + 56 - (p.getY(i) + SUN_PLANE_DEPTH) * dz) / pitch - 0.5;
  }
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i),
      b = idx.getX(i + 1),
      c = idx.getX(i + 2);
    const u = x[b] - x[a],
      v = z[b] - z[a],
      s = x[c] - x[a],
      t = z[c] - z[a],
      det = u * t - v * s;
    if (Math.abs(det) < 1e-7) continue;
    const l = Math.max(0, Math.ceil(Math.min(x[a], x[b], x[c]))),
      r = Math.min(size - 1, Math.max(x[a], x[b], x[c]));
    const j0 = Math.max(0, Math.ceil(Math.min(z[a], z[b], z[c]))),
      j1 = Math.min(size - 1, Math.max(z[a], z[b], z[c]));
    for (let j = j0; j <= j1; j++) {
      for (let k = l; k <= r; k++) {
        const f = ((k - x[a]) * t - (j - z[a]) * s) / det,
          g = ((j - z[a]) * u - (k - x[a]) * v) / det;
        if (f < 0 || g < 0 || f + g > 1) continue;
        const y = p.getY(a) * (1 - f - g) + p.getY(b) * f + p.getY(c) * g;
        const cell = j * size + k;
        if (y > field[cell]) field[cell] = y;
      }
    }
  }
}

function diffuse(values: Float32Array, r: number, tmp: Float32Array) {
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < size; y++) {
      let sum = 0;
      for (let x = -r; x < size; x++) {
        if (x + r < size) sum += values[y * size + x + r];
        if (x > r) sum -= values[y * size + x - r - 1];
        if (x >= 0) tmp[x * size + y] = sum / (2 * r + 1);
      }
    }
    values.set(tmp);
  }
}

/** Reads a map of the reef from above. */
export function fromAbove(field: Float32Array): Height {
  return (x, z) => (inside(x, z) ? field[pixel(x, z)] : -100);
}

// Concentrate tessellation under the dive path. The height query uses the
// very same two triangles as the bed, even for centimetre-scale animals.
export function floorLines() {
  const axis = (from: number, to: number, lo: number, hi: number) => {
    const a: number[] = [];
    for (let q = from; q < to; q += q >= lo && q < hi ? 0.09375 : q < -39 || q > 39 ? 1.5 : 0.3) a.push(q);
    a.push(to);
    return a;
  };
  return {
    xs: axis(-72, 72, -13, 13),
    // A short horizontal run covers several times as much cliff face.
    // Split the existing intervals, keeping the shelf vertices in place.
    zs: axis(-72, 54, -20, 9).flatMap(z =>
      z > -29 && z < -20.01 ? [z, z + .1, z + .2] : [z]),
  };
}

export function floorHeight(level: (k: number) => number, base: Height, { xs, zs } = floorLines()): Height {
  const w = xs.length,
    h = zs.length;
  function cell(q: number, axis: number[]) {
    let l = 0,
      r = axis.length - 1;
    while (r - l > 1) {
      const m = (l + r) >> 1;
      if (q < axis[m]) r = m;
      else l = m;
    }
    return l;
  }
  return (x, z) => {
    if (x < xs[0] || x > xs[w - 1] || z < zs[0] || z > zs[h - 1]) return base(x, z);
    const i = cell(x, xs),
      j = cell(z, zs),
      k = i + j * w;
    const a = (x - xs[i]) / (xs[i + 1] - xs[i]),
      b = (z - zs[j]) / (zs[j + 1] - zs[j]);
    const u = level(k + 1),
      v = level(k + w);
    return a + b < 1
      ? level(k) * (1 - a - b) + u * a + v * b
      : level(k + w + 1) * (a + b - 1) + u * (1 - b) + v * (1 - a);
  };
}

export function buildReefContact(root: THREE.Object3D, sun: THREE.Vector3, base: Height) {
  const count = size * size,
    upper = new Float32Array(count).fill(-100),
    shadow = new Float32Array(count).fill(-100);
  const dx = sun.x / sun.y,
    dz = sun.z / sun.y;
  const rocks: THREE.BufferGeometry[] = [],
    coral: THREE.BufferGeometry[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.name === 'SeabedTerrain') return;
    const stone = o.parent?.name === 'Reef_Rocks';
    if (stone) rocks.push(o.geometry);
    if (stone) project(o.geometry, upper);
    if (o.name.startsWith('Coral_')) coral.push(o.geometry);
    project(o.geometry, shadow, dx, dz);
  });
  const bare = upper.slice();
  for (const g of coral) project(g, upper);
  const outcrop = (x: number, z: number) => (inside(x, z) ? bare[pixel(x, z)] : -100);
  function sunlight(x: number, y: number, z: number) {
    x -= (y + SUN_PLANE_DEPTH) * dx;
    z -= (y + SUN_PLANE_DEPTH) * dz;
    if (!inside(x, z)) return 1;
    const i = pixel(x, z);
    return shadow[i] < y + 0.043 ? 1 : 0;
  }
  function shadeStone() {
    for (const rock of rocks) {
      const p = rock.getAttribute('position'),
        light = new Float32Array(p.count);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i),
          y = p.getY(i),
          z = p.getZ(i);
        light[i] =
          (sunlight(x, y, z) * 2 +
            sunlight(x + 0.029, y, z) +
            sunlight(x - 0.029, y, z) +
            sunlight(x, y, z + 0.029) +
            sunlight(x, y, z - 0.029)) /
          6;
      }
      rock.setAttribute('sunlit', new THREE.BufferAttribute(light, 1));
    }
  }
  const contact = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    if (upper[i] < -55) continue;
    const x = ((i % size) + 0.5) * pitch - 48,
      z = (Math.floor(i / size) + 0.5) * pitch - 56;
    contact[i] = clamp((upper[i] - base(x, z)) * 7, 0, 1);
  }
  const scratch = new Float32Array(count);
  diffuse(contact, 2, scratch);
  diffuse(contact, 3, scratch);
  const proximity = (x: number, z: number) => (inside(x, z) ? contact[pixel(x, z)] : 0);
  const stoneTop = fromAbove(upper);
  const sunVisibility = (x: number, z: number) => (inside(x, z) ? data[4 * pixel(x, z) + 3] / 255 : 1);
  const { xs, zs } = floorLines(),
    w = xs.length,
    h = zs.length;
  const floor = new THREE.PlaneGeometry(1, 1, w - 1, h - 1);
  const positions = floor.getAttribute('position'),
    uv = floor.getAttribute('uv');
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = xs[i],
        z = zs[j],
        k = j * w + i;
      const foot = proximity(x, z);
      const drift = foot * (0.106 + 0.047 * Math.cos(5 * x + 2 * z) + 0.033 * Math.sin(7 * z - x * 4));
      const ripples =
        0.008 *
        Math.sin(8.8 * x + 19.5 * z + 1.8 * Math.sin(2.2 * x + z) + 0.55 * Math.sin(z * 4.1 - x * 5.7));
      positions.setXYZ(k, x, base(x, z) + drift + ripples * (1 - foot), z);
      uv.setXY(k, 0.02 + (0.96 * (x + 44)) / 88, 1 - (0.02 + (0.96 * (z + 52)) / 78));
    }
  }
  floor.setAttribute('uv1', uv);
  floor.computeVertexNormals();
  const height = floorHeight((k) => positions.getY(k), base, { xs, zs });
  const data = new Uint8Array(4 * count),
    lit = new Float32Array(count),
    penumbra = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = ((i % size) + 0.5) * pitch - 48,
      z = (Math.floor(i / size) + 0.5) * pitch - 56;
    const y = height(x, z),
      depth = Math.round(-y * 1024);
    data[4 * i] = depth >> 8;
    data[4 * i + 1] = depth & 255;
    data[4 * i + 2] = Math.round(255 * contact[i]);
    // Separate contact shade from a hull casting a shadow tens of metres
    // down through the water. Only the latter spreads across the sand.
    const sx = x - (y + SUN_PLANE_DEPTH) * dx, sz = z - (y + SUN_PLANE_DEPTH) * dz;
    const gap = inside(sx, sz) ? shadow[pixel(sx, sz)] - y : -1;
    const distant = THREE.MathUtils.smoothstep(gap, 2.5, 9);
    lit[i] = gap < .043 ? 1 : distant;
    penumbra[i] = distant * Math.exp(-.028 * Math.max(0, gap - 5));
  }
  diffuse(lit, 1, scratch);
  diffuse(lit, 1, scratch);
  diffuse(penumbra, 10, scratch);
  diffuse(penumbra, 12, scratch);
  for (let i = 0; i < count; i++) {
    data[4 * i + 3] = Math.round(lit[i] * (1 - penumbra[i]) * 255);
  }
  const map = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  // Small, static objects still need a soft contact shadow at swimming distance.
  function imprint(x: number, z: number, radius: number, opacity: number) {
    if (!inside(x, z)) return;
    const cx = (x + 48) / pitch - 0.5,
      cz = (z + 56) / pitch - 0.5;
    const r = Math.max(0.95, radius / pitch);
    for (let j = Math.max(0, Math.ceil(cz - r)); j <= Math.min(size - 1, cz + r); j++) {
      for (let i = Math.max(0, Math.ceil(cx - r)); i <= Math.min(size - 1, cx + r); i++) {
        const d = ((i - cx) ** 2 + (j - cz) ** 2) / (r * r);
        if (d >= 1) continue;
        const idx = 4 * (j * size + i);
        data[idx + 3] = Math.round(data[idx + 3] * (1 - opacity * (1 - d) ** 2));
      }
    }
  }
  // Shade the actual edge of each overhang. The smoothed terrain map
  // alone loses the shadow on a thin lip and leaves a pale rim below it.
  for (let i = 0; i < count; i++) {
    if (bare[i] < -55) continue;
    const h = bare[i] + (256 * data[4 * i] + data[4 * i + 1]) / 1024;
    if (h < 0.016 || h > 0.64) continue;
    const x = ((i % size) + 0.5) * pitch - 48,
      z = (Math.floor(i / size) + 0.5) * pitch - 56;
    imprint(x - 0.24 * h * dx, z - 0.24 * h * dz, 0.117, 0.58);
    data[4 * i + 2] = Math.max(data[4 * i + 2], 127);
  }
  // Record living cover outside the central shelf as well. The blue
  // channel controls the rubble bed, alpha local contact and cast shade.
  // Keep the planting substrate fixed while the colonies are placed.
  // Only fauna should sample the top of the completed canopy.
  const canopy: Array<[number, number, number, number]> = [];
  function publishCanopy() {
    for (const [x, z, r, top] of canopy) {
      const cx = (x + 48) / pitch - 0.5,
        cz = (z + 56) / pitch - 0.5;
      const y = height(x, z);
      for (let j = Math.max(0, Math.ceil(cz - r)); j <= Math.min(size - 1, cz + r); j++)
        for (let i = Math.max(0, Math.ceil(cx - r)); i <= Math.min(size - 1, cx + r); i++) {
          const d = ((i - cx) ** 2 + (j - cz) ** 2) / (r * r);
          if (d < 1) upper[j * size + i] = Math.max(upper[j * size + i], y + top * 0.71 * Math.sqrt(1 - d));
        }
    }
    canopy.length = 0;
  }
  function settle(x: number, z: number, radius: number, height: number, projected = false) {
    if (!inside(x, z)) return;
    const cx = (x + 48) / pitch - 0.5,
      cz = (z + 56) / pitch - 0.5;
    canopy.push([x, z, (radius * 0.91) / pitch, height]);
    // Only a holdfast smaller than the shadow filter needs a fallback.
    if (projected) return;
    const r = Math.max(1.8, (1.55 * radius) / pitch);
    for (let j = Math.max(0, Math.ceil(cz - r)); j <= Math.min(size - 1, cz + r); j++) {
      for (let i = Math.max(0, Math.ceil(cx - r)); i <= Math.min(size - 1, cx + r); i++) {
        const d = ((i - cx) ** 2 + (j - cz) ** 2) / (r * r);
        if (d >= 1) continue;
        const k = j * size + i,
          weight = 1 - d;

        data[k * 4 + 2] = Math.max(data[k * 4 + 2], Math.round(215 * weight * weight));
        data[k * 4 + 3] = Math.round(data[k * 4 + 3] * (1 - 0.91 * weight ** 2));
      }
    }
    imprint(x - dx * height * 0.69, z - dz * height * 0.69, radius * 1.36, 0.88);
  }
  // Reuse the terrain bake buffers until all static growth has been planted.
  // The sun-facing and vertical projections measure different occluders.
  const growth = [lit.fill(-100), penumbra.fill(-100), scratch];
  // Project the true footprint of loose cargo into the contact mask. The
  // hull sits above the channel and already casts its own solar shadow.
  for (const item of root.getObjectByName('Reef_Wreck')?.children ?? []) {
    if (!(item instanceof THREE.Mesh) || !/trunk|barrel|bucket|crate|chest|wooden_lantern|compass/.test(item.material.name.toLowerCase())) continue;
    project(item.geometry, growth[0]);
  }
  // Reserve only the exposed footprints before the canopy joins this
  // projection. Near-surface triangle tests can miss a root inside a drum.
  const cargo = new Set<number>();
  for (let i = 0; i < count; i++) {
    if (growth[0][i] > -55 && growth[0][i] + (256 * data[4*i] + data[4*i+1]) / 1024 > .002)
      cargo.add(i);
  }
  for (const i of cargo) {
    const x = ((i % size) + .5) * pitch - 48, z = (Math.floor(i / size) + .5) * pitch - 56;
    imprint(x, z, .18, .44);
  }
  function debris(x: number, z: number, radius: number) {
    if (!inside(x,z)) return false;
    const reach = Math.ceil(radius / pitch);
    const centre = pixel(x,z);
    for (let j = -reach; j <= reach; j++)
      for (let i = -reach; i <= reach; i++)
        if (cargo.has(centre + i + j * size)) return true;
    return false;
  }
  function shadeColonies(group: THREE.Group) {
    const matrix = new THREE.Matrix4();
    for (const m of group.children) {
      if (!(m instanceof THREE.InstancedMesh)) continue;
      const copy = m.geometry.clone();
      const p = copy.getAttribute('position');
      for (let i = 0; i < m.count; i++) {
        m.getMatrixAt(i, matrix);
        p.copyArray(m.geometry.getAttribute('position').array);
        p.applyMatrix4(matrix);
        project(copy, growth[1], dx, dz);
      }
      copy.dispose();
    }
  }
  // Keep the sun-facing depth field available to surfaces above the floor.
  // The original prop atlas reused paint UVs on unrelated hull components.
  const sunMap = new THREE.DataTexture(shadow, size, size, THREE.RedFormat, THREE.FloatType);
  sunMap.magFilter = sunMap.minFilter = THREE.NearestFilter;
  sunMap.needsUpdate = true;
  function shadeGardens(geometry: THREE.BufferGeometry, sites: {pose: THREE.Matrix4; rooted?: boolean}[]) {
    if (!sites.length) return;
    const copy = geometry.clone();
    const p = copy.getAttribute('position') as THREE.BufferAttribute;
    for (const site of sites) {
      p.copyArray(geometry.getAttribute('position').array);
      p.applyMatrix4(site.pose);
      if (site.rooted) project(copy, growth[0]);
      project(copy, growth[1], dx, dz);
    }
    copy.dispose();
  }
  function finishSunMap() {
    const [vertical, solar, shade] = growth;
    for (let i = 0; i < count; i++) {
      shadow[i] = Math.max(shadow[i], solar[i]);
      const depth = (256 * data[4*i] + data[4*i+1]) / 1024;
      const gap = vertical[i] + depth;
      // A high overhang casts a shadow, but does not darken the contact
      // zone of the sand many metres below it.
      vertical[i] = THREE.MathUtils.smoothstep(gap, 0, .09) * (1 - THREE.MathUtils.smoothstep(gap, .65, 1.6));
      const x = ((i % size) + .5)*pitch - 48 - (SUN_PLANE_DEPTH-depth)*dx;
      const z = (Math.floor(i / size) + .5)*pitch - 56 - (SUN_PLANE_DEPTH-depth)*dz;
      const distance = inside(x, z) ? solar[pixel(x, z)] + depth : -1;
      shade[i] = THREE.MathUtils.smoothstep(distance, .025, .11) * Math.exp(-.21 * Math.max(0, distance-.4));
    }
    // Filter visibility after the depth test to preserve gaps in the branches.
    diffuse(vertical, 1, solar);
    diffuse(shade, 1, solar);
    for (let i = 0; i < count; i++) {
      data[4*i+2] = Math.max(data[4*i+2], Math.round(191 * vertical[i]));
      data[4*i+3] = Math.round(data[4*i+3] * (1 - .92 * shade[i]));
    }
    growth.length = 0;
    map.needsUpdate = true;
    project(floor, shadow, dx, dz);
    sunMap.needsUpdate = true;
    shadeStone();
  }
  const cover = seabedOcclusion(floor, coral);
  return {
    /** What the lookups read, to save them for a phone. */
    fields: { upper, cover, levels: positions },
    sunMap,
    debris,
    shadeGardens,
    finishSunMap,
    castShadow(geo: THREE.BufferGeometry) {
      project(geo, shadow, dx, dz);
      sunMap.needsUpdate = true;
    },
    addLimestone(geo: THREE.BufferGeometry, solid = false) {
      if (solid) {
        project(geo, bare);
        project(geo, upper);
      }
      project(geo, growth[1], dx, dz);
      rocks.push(geo);
    },
    hidden: behindSeabed(cover),
    map,
    floor,
    height,
    proximity,
    stoneTop,
    sunVisibility,
    // The projected heights are exact at texel centres. A few centimetres
    // away on a steep slope the same height can be in open water.
    supportPoint(x: number, z: number) {
      const u = (Math.floor(x / pitch) + 0.5) * pitch;
      const v = (Math.floor(z / pitch) + 0.5) * pitch;
      return new THREE.Vector3(u, Math.max(height(u, v), stoneTop(u, v)), v);
    },
    imprint,
    outcrop,
    settle,
    publishCanopy,
    shadeColonies,
  };
}
export type ReefContact = ReturnType<typeof buildReefContact>;
