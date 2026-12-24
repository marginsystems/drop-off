import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { drawPatches, type Patches } from '../src/world/reef-visibility.ts';
import { farther } from '../tools/lighter-meshes.ts';

/** Two metres of rippled rock, cut into two patches side by side. */
function rock() {
  const geo = new THREE.PlaneGeometry(2, 1, 80, 40).rotateX(-Math.PI / 2);
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setY(i, 0.004 * Math.sin(40 * p.getX(i)) * Math.cos(30 * p.getZ(i)));
  geo.computeVertexNormals();
  const index = Array.from(geo.index!.array), halves: number[][] = [[], []];
  for (let i = 0; i < index.length; i += 3) {
    const middle = (p.getX(index[i]) + p.getX(index[i + 1]) + p.getX(index[i + 2])) / 3;
    halves[middle < 0 ? 0 : 1].push(...index.slice(i, i + 3));
  }
  geo.setIndex(halves.flat());
  const spans = [{ start: 0, count: halves[0].length }, { start: halves[0].length, count: halves[1].length }];
  return { geo, p, spans };
}

test('a distant patch has far fewer triangles and still meets its neighbour', async () => {
  const { geo, p, spans } = rock();
  const { index, ends } = await farther(geo, spans, 0.014);
  assert.equal(ends.length, 2);
  assert.equal(ends[1], index.length);
  assert(index.length < 0.4 * geo.index!.count, `${index.length} of ${geo.index!.count}`);
  const seam = (corners: ArrayLike<number>) =>
    [...new Set(Array.from(corners).filter((c) => Math.abs(p.getX(c)) < 1e-6))].sort((a, b) => a - b);
  const near = seam(geo.index!.array);
  assert.equal(near.length, 41);
  assert.deepEqual(seam(index.slice(0, ends[0])), near);
  assert.deepEqual(seam(index.slice(ends[0])), near);
});

test('a patch is drawn with the detail its distance needs', async () => {
  const { geo, spans } = rock();
  const source = Uint16Array.from(geo.index!.array);
  const levels = await Promise.all([[4, 0.006], [9, 0.014]].map(async ([from, slack]) => {
    const { index, ends } = await farther(geo, spans, slack);
    return { from, source: index, ends };
  }));
  const cells = spans.map(({ start, count }, i) => {
    const bounds = new THREE.Box3(new THREE.Vector3(i - 1, -0.01, -0.5), new THREE.Vector3(i, 0.01, 0.5));
    return { bounds, sphere: bounds.getBoundingSphere(new THREE.Sphere()), visible: false, start, end: start + count };
  });
  const drawn = (far: Patches['far']) => {
    const mesh = new THREE.Mesh(geo.clone());
    const draw = drawPatches([{ mesh, source, cells: cells.map((cell) => ({ ...cell })), far }], () => false);
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    return (metres: number) => {
      camera.position.set(0, 0, metres);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);
      draw(camera);
      return mesh.geometry.drawRange.count;
    };
  };
  const [near, middle, last] = [source.length, levels[0].source.length, levels[1].source.length];
  assert(near > middle && middle > last);
  // Each patch reaches 0.71 m around its middle, which is half a metre to the side.
  const phone = drawn(levels), computer = drawn(undefined);
  for (const [metres, count] of [[3, near], [6, middle], [20, last], [6, middle], [3, near]]) {
    assert.equal(phone(metres), count, `${metres} m`);
    assert.equal(computer(metres), near);
  }
  // It keeps its detail a little longer on the way back.
  phone(4.9);
  assert.equal(phone(4.6), middle);
  assert.equal(phone(4.2), near);
  assert.equal(phone(4.6), near);
});
