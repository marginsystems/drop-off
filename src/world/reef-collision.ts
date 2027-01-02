import * as THREE from 'three';

// The baked obstacles are useful planting guides, but they fill the gaps
// between rocks, above decks and under overhangs. Use the actual triangles
// for swimming. This index is independent of the renderer's visible subset.
const stride = 2.5;
const key = (x: number, y: number, z: number) => x * 1048576 + y * 1024 + z;

export interface TriangleIndex {
  /** By cell: layer and corners of every triangle that touches it. */
  cells: { get(id: number): ArrayLike<number> | undefined; has(id: number): boolean };
  /** By column: the top of the wreck, and of everything. */
  wreck: Map<number, number>;
  crests: Map<number, number>;
  vertices: (THREE.BufferAttribute | THREE.InterleavedBufferAttribute)[];
  overhang: boolean[];
}

export function indexTriangles(root: THREE.Object3D) {
  const cells = new Map<number, number[]>();
  const wreck = new Map<number, number>();
  const crests = new Map<number, number>();
  const meshes: THREE.Mesh[] = [];
  const vertices: (THREE.BufferAttribute | THREE.InterleavedBufferAttribute)[] = [];
  const overhang: boolean[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj.name === 'SeabedTerrain' || obj instanceof THREE.InstancedMesh)
      return;
    const geo: THREE.BufferGeometry = obj.geometry;
    if (!geo.index) return;
    const p = geo.getAttribute('position');
    const layer = vertices.push(p) - 1;
    meshes.push(obj);
    overhang.push(
      obj.parent?.name === 'Reef_Wreck' || (obj.name.startsWith('Coral_') && obj.name !== 'Coral_Bommie'),
    );
    const hardware = obj.parent?.name === 'Reef_Wreck' || obj.name === 'Stern_lanterns';
    const idx = geo.index.array;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t],
        b = idx[t + 1],
        c = idx[t + 2];
      const x0 = Math.floor(stride * Math.min(p.getX(a), p.getX(b), p.getX(c)));
      const x1 = Math.floor(stride * Math.max(p.getX(a), p.getX(b), p.getX(c)));
      const y0 = Math.floor(stride * Math.min(p.getY(a), p.getY(b), p.getY(c)));
      const y1 = Math.floor(stride * Math.max(p.getY(a), p.getY(b), p.getY(c)));
      const z0 = Math.floor(stride * Math.min(p.getZ(a), p.getZ(b), p.getZ(c)));
      const z1 = Math.floor(stride * Math.max(p.getZ(a), p.getZ(b), p.getZ(c)));
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++)
          for (let z = z0; z <= z1; z++) {
            const id = key(x, y, z);
            let bucket = cells.get(id);
            if (!bucket) {
              cells.set(id, (bucket = []));
              const column = x * 1024 + z;
              crests.set(column, Math.max(crests.get(column) ?? -Infinity, (y + 1) / stride));
            }
            if (hardware && y === y1) {
              const column = x * 1024 + z;
              wreck.set(column, Math.max(wreck.get(column) ?? -Infinity, (y + 1) / stride));
            }
            bucket.push(layer, a, b, c);
          }
    }
  });
  return { cells, wreck, crests, vertices, overhang, meshes };
}

export function collide({ cells, wreck, crests, vertices, overhang }: TriangleIndex) {
  const tri = new THREE.Triangle(),
    delta = new THREE.Vector3(),
    normal = new THREE.Vector3();
  function crest(x: number, z: number) {
    let y = -Infinity;
    for (let i = Math.floor((x - 0.5) * stride); i <= Math.floor((x + 0.5) * stride); i++)
      for (let k = Math.floor((z - 0.5) * stride); k <= Math.floor((z + 0.5) * stride); k++)
        y = Math.max(y, crests.get(i * 1024 + k) ?? -Infinity);
    return y;
  }
  // Planting uses the same triangle index as swimming. Rocks can support
  // a rooted colony, while the hull and existing coral must remain clear.
  function nearest(pos: THREE.Vector3, radius: number, propsOnly: boolean, anyHit = false) {
    let shortest = radius * radius;
    const invStride = 1 / stride;
    const halfCell = 0.5 * invStride;
    const x1 = Math.floor((pos.x + radius) * stride),
      y1 = Math.floor((pos.y + radius) * stride),
      z1 = Math.floor((pos.z + radius) * stride);
    for (let x = Math.floor((pos.x - radius) * stride); x <= x1; x++) {
      const dx = Math.max(0, Math.abs(pos.x - (x + 0.5) * invStride) - halfCell);
      const dx2 = dx * dx;
      if (dx2 > shortest) continue;
      for (let y = Math.floor((pos.y - radius) * stride); y <= y1; y++) {
        const dy = Math.max(0, Math.abs(pos.y - (y + 0.5) * invStride) - halfCell);
        const dxy2 = dx2 + dy * dy;
        if (dxy2 > shortest) continue;
        for (let z = Math.floor((pos.z - radius) * stride); z <= z1; z++) {
          // A triangle is registered in every cell its bounds touch. Skip
          // cells outside the search sphere before touching the cell cache.
          const dz = Math.max(0, Math.abs(pos.z - (z + 0.5) * invStride) - halfCell);
          if (dxy2 + dz * dz > shortest) continue;
          const ids = cells.get(key(x, y, z));
          if (!ids) continue;
          for (let j = 0; j < ids.length; j += 4) {
            if (propsOnly && !overhang[ids[j]]) continue;
            const p = vertices[ids[j]];
            tri.a.fromBufferAttribute(p, ids[j + 1]);
            tri.b.fromBufferAttribute(p, ids[j + 2]);
            tri.c.fromBufferAttribute(p, ids[j + 3]);
            tri.closestPointToPoint(pos, delta).sub(pos);
            const d = delta.lengthSq();
            if (d < shortest && d > 1e-14) {
              if (anyHit) return d;
              shortest = d;
              normal.copy(delta);
            }
          }
        }
      }
    }
    return shortest;
  }
  function occupied(point: THREE.Vector3, radius: number, propsOnly = false) {
    return nearest(point, radius, propsOnly, true) < radius * radius;
  }
  function slide(pos: THREE.Vector3, vel: THREE.Vector3, radius = 0.215) {
    // Resolve at most two contacts, e.g. where deck and rail meet.
    for (let pass = 0; pass < 2; pass++) {
      const shortest = nearest(pos, radius, false);
      if (shortest >= radius * radius) break;
      const length = Math.sqrt(shortest);
      normal.multiplyScalar(-1 / length);
      pos.addScaledVector(normal, radius - length + 0.00005);
      vel.addScaledVector(normal, -Math.min(0, normal.dot(vel)));
    }
  }
  // The cliff height field leaves openings under the wreck. Use the same
  // three-dimensional cells as the player so the school sees rails, lamps
  // and overhangs. Turn early, with a short final probe for thin objects.
  const probe = new THREE.Vector3();
  function steer(pos: THREE.Vector3, vel: THREE.Vector3, dt: number) {
    // Give projecting coral and the sides of rock shelves a berth even
    // where the top-down depth sample still reads clear water.
    const clearance = .19;
    const d2 = nearest(pos, clearance, false);
    if (d2 < clearance * clearance) {
      const dist = Math.sqrt(d2);
      normal.multiplyScalar(-1 / dist);
      const closing = Math.max(0, -vel.dot(normal));
      vel.addScaledVector(normal, (clearance-dist)*dt*(68 + 85*closing));
    }
    for (let lead = .11; lead <= .5; lead += .18) {
      probe.copy(pos).addScaledVector(vel, lead);
      const u = Math.floor(probe.x * stride), v = Math.floor(probe.z * stride);
      const high = wreck.get(u * 1024 + v);
      if (high === undefined || high + .48 < probe.y) continue;
      const y = Math.floor(probe.y * stride);
      if (!cells.has(key(u, y, v)) && !cells.has(key(u, y - 1, v)) && !cells.has(key(u, y + 1, v))) continue;
      if (!occupied(probe, .42)) continue;
      // Turn up if approaching a roof from above and down if below.
      const lift = pos.y + 1.5 > high ? 1 : -1;
      vel.y += lift * dt * Math.min(17, 6 * vel.length());
      vel.x *= Math.exp(-dt*3.8);
      vel.z *= Math.exp(-dt*3.8);
      break;
    }
  }
  return { slide, crest, occupied, steer };
}

export type Collision = ReturnType<typeof collide>;
