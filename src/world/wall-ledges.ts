import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ReefContact } from './reef-contact.ts';

// Bands of resistant limestone project out from the wall. Give each shelf
// a closed lower face so a diver can look up under it or approach sideways.
export function wallLedges(bed: ReefContact, mounts: number[][], noise: (x: number, y: number) => number) {
  // Choose resolution in metres at construction, independent of the camera.
  const shells = [5, 7, 9].map(detail => {
    const shell = new THREE.IcosahedronGeometry(1, detail);
    shell.deleteAttribute('normal');
    shell.deleteAttribute('uv');
    return mergeVertices(shell);
  });
  const positions: number[] = [], indices: number[] = [], access: number[] = [];
  const h = bed.height, smooth = THREE.MathUtils.smoothstep;
  let seed = 19157;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;

  const floor = bed.floor.getAttribute('position'), faces = bed.floor.index!.array;
  const a = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3();
  const normal = new THREE.Vector3(), site = new THREE.Vector3();
  let area = 0;
  for (let i = 0; i < faces.length; i += 3) {
    a.fromBufferAttribute(floor, faces[i]);
    if (a.y > -16 || Math.abs(a.x) > 39 || a.z < -36) continue;
    ab.fromBufferAttribute(floor, faces[i+1]).sub(a);
    ac.fromBufferAttribute(floor, faces[i+2]).sub(a);
    normal.crossVectors(ab, ac);
    const size = normal.length();
    if (size < 1e-8 || normal.y > .33 * size) continue;
    // Choose sites in square metres of exposed face. Sample both sides of
    // each site so that a single wrinkle in the sand cannot grow a ledge.
    const layer = noise(.54*a.x + .22*a.z, .83*a.y + .13*a.x);
    area += .5 * size * (.44 + .35*layer) * smooth(-a.y, 16, 21);
    if (area < 1) continue;
    area--;
    const u = Math.sqrt(random()), v = random();
    site.copy(a).addScaledVector(ab, u*(1-v)).addScaledVector(ac, u*v);
    const { x, y, z } = site;
    const gx = h(x-.24,z)-h(x+.24,z), gz = h(x,z-.24)-h(x,z+.24);
    const slope = Math.hypot(gx, gz);
    const steep = smooth(slope/.48, 3.4, 8);
    if (random() >= steep) continue;

    const nx = gx/slope, nz = gz/slope;
    const span = .52 + .88*random(), rise = span*(.22+.44*random());
    const reach = (.28 + .23*random()) * Math.sqrt(span);
    const dip = .34*noise(x*.37, z*.46) + .13*layer;
    const shear = .51*random()-.255;
    if (bed.stoneTop(x,z) > y+.14 || mounts.some(m => Math.hypot(m[0]-x,m[2]-z) < 2.4)) continue;
    const unit = shells[span < .89 ? 0 : span < 1.21 ? 1 : 2];
    const p = unit.getAttribute('position');
    const first = access.length;
    for (let k = 0; k < p.count; k++) {
      const s = p.getX(k), t = p.getY(k), d = p.getZ(k);
      // Keep the seams in world space across adjacent shelves. The radial
      // warp keeps the shell closed through each hollow and undercut.
      const axis = span*(s+shear*t);
      const u = x + nz*axis + nx*reach*d;
      const v = z - nx*axis + nz*reach*d;
      const level = y + rise*t + dip*axis;
      const seam = noise(1.36*u + .93*v, 3.27*level - .4*u);
      const pore = noise(3.61*u - 2.3*v, 5.43*level + 2.42*v);
      // Broader shoulders at the crown and a recessed, scoured underside.
      const joint = noise(7.9*u + 3.21*v, 9.8*level - 4.92*v);
      const shoulder = t*t*(1-t*t)*(.52+.29*layer);
      const r = 1 + shoulder + .18*seam + .082*pore + .043*joint + .14*s*t + .17*d*t;
      const along = axis*r;
      const out = reach*(r*(d+.17*t)-.28);
      positions.push(x+nz*along+nx*out, y+rise*r*t+dip*along, z-nx*along+nz*out);
      access.push(.63+.28*d+.07*seam);
    }
    for (const k of unit.index!.array) indices.push(first + k);
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('access', new THREE.Float32BufferAttribute(access, 1));
  geo.computeVertexNormals();
  return geo;
}
