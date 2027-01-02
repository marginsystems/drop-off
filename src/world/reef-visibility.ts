import * as THREE from 'three';

export type Hidden = (eye: THREE.Vector3, target: THREE.Sphere, box?: THREE.Box3) => boolean;
export interface Patches {
  mesh: THREE.Mesh;
  /** All triangles of the mesh, one patch after the other. */
  source: Uint32Array | Uint16Array;
  cells: { bounds: THREE.Box3; sphere: THREE.Sphere; visible: boolean; start: number; end: number }[];
  /** For a phone: the same patches with fewer triangles, for a patch that is at least so many metres away. */
  far?: { from: number; source: Uint32Array | Uint16Array; ends: ArrayLike<number> }[];
}

// The asset pack combines distant objects into a single mesh for each material.
// Partition its index buffers spatially once. This keeps the full vertex data,
// original triangles and draw-call batching while avoiding off-screen work.
export function patchReef(root: THREE.Object3D): Patches[] {
  const found: Patches[] = [];
  root.traverse((m) => {
    if (!(m instanceof THREE.Mesh) || m instanceof THREE.InstancedMesh) return;
    const g: THREE.BufferGeometry = m.geometry,
      index = g.index;
    if (!index || index.count < 30000 || g.groups.length || !m.matrixWorld.equals(new THREE.Matrix4()))
      return;
    const p = g.getAttribute('position'),
      // The table's living rim is dense enough for sub-metre culling
      // when swimming along the lip. Keep every visible branch at full detail.
      step = m.name === 'SeabedTerrain' ? 3 : m.name === 'AcroporaBranches' ? 0.32 : 1.25;
    const keys = new Map<number, number>();
    const cells: Patches['cells'] = [];
    const bins = new Uint16Array(index.count / 3);
    for (let j = 0; j < index.count; j += 3) {
      const i = index.getX(j);
      const key =
        Math.floor(p.getX(i) / step) * 65536 +
        Math.floor(p.getY(i) / step) * 256 +
        Math.floor(p.getZ(i) / step);
      let k = keys.get(key);
      if (k === undefined) {
        k = cells.length;
        keys.set(key, k);
        cells.push({
          bounds: new THREE.Box3(),
          sphere: new THREE.Sphere(),
          visible: false,
          start: 0,
          end: 0,
        });
      }
      bins[j / 3] = k;
      const cell = cells[k],
        b = cell.bounds;
      cell.end += 3;
      for (let a = j; a < j + 3; a++) {
        const v = index.getX(a),
          x = p.getX(v),
          y = p.getY(v),
          z = p.getZ(v);
        b.min.x = Math.min(x, b.min.x);
        b.min.y = Math.min(y, b.min.y);
        b.min.z = Math.min(z, b.min.z);
        b.max.x = Math.max(x, b.max.x);
        b.max.y = Math.max(y, b.max.y);
        b.max.z = Math.max(z, b.max.z);
      }
    }
    if (cells.length <= 1) return;
    const source = index.array.slice() as Patches['source'];
    let offset = 0;
    for (const cell of cells) {
      cell.start = offset;
      offset += cell.end;
      cell.end = cell.start;
      cell.bounds.expandByScalar(0.02);
      cell.bounds.getBoundingSphere(cell.sphere);
    }
    for (let j = 0; j < index.count; j += 3) {
      const cell = cells[bins[j / 3]];
      source[cell.end++] = index.getX(j);
      source[cell.end++] = index.getX(j + 1);
      source[cell.end++] = index.getX(j + 2);
    }
    found.push({ mesh: m, source, cells });
  });
  return found;
}

export function drawPatches(patches: Patches[], hidden: Hidden) {
  const eye = new THREE.Vector3();
  const planes = new THREE.Frustum(),
    clip = new THREE.Matrix4();
  let activePlanes = planes;
  const jobs = patches.map(({ mesh: m, source, cells, far = [] }) => {
    const g: THREE.BufferGeometry = m.geometry,
      index = g.index!;
    index.setUsage(THREE.DynamicDrawUsage);
    const shown = new Uint8Array(cells.length);
    return () => {
      let changed = false;
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        const visible = activePlanes.intersectsBox(cell.bounds) && !hidden(eye, cell.sphere, cell.bounds);
        if (visible !== cell.visible) {
          cell.visible = visible;
          changed = true;
        }
        if (!visible || !far.length) continue;
        // A diver who floats at the limit does not make a patch go back and forth.
        const away = cell.sphere.center.distanceTo(eye) - cell.sphere.radius;
        let level = 0;
        while (level < far.length && away > far[level].from - (shown[i] > level ? 0.4 : 0)) level++;
        if (level !== shown[i]) {
          shown[i] = level;
          changed = true;
        }
      }
      if (!changed && g.drawRange.count !== Infinity) return;
      let n = 0;
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        if (!cell.visible) continue;
        const less = shown[i] ? far[shown[i] - 1] : undefined;
        const start = less ? (i ? less.ends[i - 1] : 0) : cell.start, end = less ? less.ends[i] : cell.end;
        index.array.set((less?.source ?? source).subarray(start, end), n);
        n += end - start;
      }
      g.setDrawRange(0, n);
      m.visible = n !== 0;
      if (n) {
        index.clearUpdateRanges();
        index.addUpdateRange(0, n);
        index.needsUpdate = true;
      }
    };
  });
  return (camera: THREE.Camera, sharedFrustum?: THREE.Frustum) => {
    eye.copy(camera.position);
    if (sharedFrustum) {
      activePlanes = sharedFrustum;
    } else {
      planes.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      activePlanes = planes;
    }
    for (let j = 0; j < jobs.length; j++) jobs[j]();
  };
}

// A conservative lower bound on the actual triangulated floor. At a
// common fraction along all rays to a sphere, the cross-section fits
// inside a square. Reject only when that whole square is below terrain.
export function seabedOcclusion(floor: THREE.PlaneGeometry, reefs: THREE.BufferGeometry[]) {
  const p = floor.getAttribute('position');
  const stride = floor.parameters.widthSegments + 1;
  const density = 4,
    size = 96 * density;
  const low = new Float32Array(size * size).fill(Infinity);
  for (let j = 0; j < floor.parameters.heightSegments; j++) {
    for (let k = 0; k < stride - 1; k++) {
      const i = j * stride + k;
      const y = Math.min(p.getY(i), p.getY(i + 1), p.getY(i + stride), p.getY(i + stride + 1));
      const left = Math.max(0, Math.floor(density * (p.getX(i) + 48)));
      const right = Math.min(size - 1, Math.floor(density * (p.getX(i + 1) + 48)));
      const top = Math.max(0, Math.floor(density * (p.getZ(i) + 56)));
      const bottom = Math.min(size - 1, Math.floor(density * (p.getZ(i + stride) + 56)));
      for (let v = top; v <= bottom; v++)
        for (let u = left; u <= right; u++) {
          const t = v * size + u;
          if (y < low[t]) low[t] = y;
        }
    }
  }
  // For an opaque height field, a complete column under the lowest
  // triangle is inside the terrain. Only accept cells wholly enclosed by
  // the projected surface. Skip open boundaries and folded projections.
  for (const geo of reefs) {
    if (!geo.userData.heightField) continue;
    const points = geo.getAttribute('position'),
      indices = geo.index!.array;
    const minY = new Float32Array(low.length).fill(Infinity);
    const area = new Uint8Array(low.length);
    const boundary = new Set<number>(),
      n = points.count;
    for (let j = 0; j < indices.length; j += 3) {
      const i = indices[j],
        b = indices[j + 1],
        c = indices[j + 2];
      const ax = points.getX(i),
        az = points.getZ(i),
        bx = points.getX(b),
        bz = points.getZ(b),
        cx = points.getX(c),
        cz = points.getZ(c);
      const lo = Math.min(points.getY(i), points.getY(b), points.getY(c));
      const u0 = Math.floor(density * (Math.min(ax, bx, cx) + 48)),
        u1 = Math.floor(density * (Math.max(ax, bx, cx) + 48));
      const v0 = Math.floor(density * (Math.min(az, bz, cz) + 56)),
        v1 = Math.floor(density * (Math.max(az, bz, cz) + 56));
      for (let z = v0; z <= v1; z++)
        for (let x = u0; x <= u1; x++) {
          const key = z * size + x;
          minY[key] = Math.min(minY[key], lo);
          const px = (x + 0.5) / density - 48,
            pz = (z + 0.5) / density - 56;
          if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) <= 0) area[key] = 2;
          else if (
            !area[key] &&
            (bz - az) * (px - ax) >= (bx - ax) * (pz - az) &&
            (cz - bz) * (px - bx) >= (cx - bx) * (pz - bz) &&
            (az - cz) * (px - cx) >= (ax - cx) * (pz - cz)
          )
            area[key] = 1;
        }
      for (let k = 0; k < 3; k++) {
        const u = indices[j + k],
          v = indices[j + ((k + 1) % 3)];
        const e = n * Math.min(u, v) + Math.max(u, v);
        if (!boundary.delete(e)) boundary.add(e);
      }
    }
    for (const e of boundary) {
      const i = Math.floor(e / n),
        b = e % n;
      const ax = points.getX(i),
        az = points.getZ(i),
        bx = points.getX(b),
        bz = points.getZ(b);
      for (
        let z = Math.floor(density * (Math.min(az, bz) + 56));
        z <= Math.floor(density * (Math.max(az, bz) + 56));
        z++
      )
        for (
          let x = Math.floor(density * (Math.min(ax, bx) + 48));
          x <= Math.floor(density * (Math.max(ax, bx) + 48));
          x++
        )
          area[z * size + x] = 2;
    }
    for (let i = 0; i < area.length; i++)
      if (area[i] === 1 && isFinite(minY[i])) low[i] = Math.max(low[i], minY[i]);
  }
  return low;
}

export function behindSeabed(low: Float32Array): Hidden {
  const density = 4,
    size = 96 * density;
  return (eye, target, box) => {
    const { center: c, radius: r } = target;
    if (r > 2.5 || c.distanceToSquared(eye) < 9) return false;
    // A thin plank or rail fits a much tighter axis-aligned extent than
    // its bounding sphere. Use the upper face and full projected footprint.
    const top = box ? box.max.y : c.y + r;
    const rx = box ? (box.max.x - box.min.x) * 0.5 : r;
    const rz = box ? (box.max.z - box.min.z) * 0.5 : r;
    const samples = box ? 16 : 8;
    sample: for (let n = 1; n < samples; n++) {
      const t = n / samples;
      const y = eye.y + (top - eye.y) * t + 0.025;
      if (y > -1.75) continue;
      const x = eye.x + (c.x - eye.x) * t + 48,
        z = eye.z + (c.z - eye.z) * t + 56;
      const x0 = Math.floor(density * (x - rx * t)),
        x1 = Math.floor(density * (x + rx * t));
      const z0 = Math.floor(density * (z - rz * t)),
        z1 = Math.floor(density * (z + rz * t));
      if (x0 < 0 || z0 < 0 || x1 >= size || z1 >= size) continue;
      for (let j = z0; j <= z1; j++)
        for (let i = x0; i <= x1; i++) {
          const min = low[j * size + i];
          if (!Number.isFinite(min) || min <= y) continue sample;
        }
      return true;
    }
    return false;
  };
}
