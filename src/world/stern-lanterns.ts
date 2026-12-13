import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { patchUnderwaterMaterial, type OceanUniforms } from '../render/ocean-optics.ts';

// Undistorted frame of the pinnace. X runs aft, Y up and Z across the transom.
const local = new THREE.Matrix4().set(
  -0.6749,
  -0.221,
  -0.704,
  0,
  0.1621,
  0.8864,
  -0.4336,
  0,
  0.7199,
  -0.4067,
  -0.5624,
  0,
  0,
  0,
  0,
  1,
);

// Tarnished copper lamp with a turned foot, vented cowl and corroded ribs.
// Leave missing panes open to the water. The lamps have no light source.
export function sternLanterns(uniforms: OceanUniforms, patina: THREE.Texture, turf: THREE.Texture) {
  const parts: THREE.BufferGeometry[] = [];
  const mount = local.clone().invert();
  const bronze = 0x765338,
    green = 0x476356,
    iron = 0x473932;
  for (const side of [-1, 1]) {
    const start = parts.length;
    const part = (geo: THREE.BufferGeometry, hue: number) => {
      const colour = new THREE.Color(hue),
        attr = geo.getAttribute('position');
      const shades = new THREE.BufferAttribute(new Float32Array(attr.count * 3), 3);
      for (let i = 0; i < attr.count; i++) {
        const shade = 0.8 + 0.2 * Math.sin(attr.getX(i) * 65 + attr.getY(i) * 37 + side);
        shades.setXYZ(i, shade * colour.r, shade * colour.g, shade * colour.b);
      }
      geo.setAttribute('color', shades);
      parts.push(geo);
    };
    const turned = (points: number[][], hue: number, n = 20) => {
      part(
        new THREE.LatheGeometry(
          points.map(([r, h]) => new THREE.Vector2(r, h)),
          n,
        ),
        hue,
      );
    };
    turned(
      [
        [0, -0.066],
        [0.057, -0.066],
        [0.061, 0.008],
        [0.057, 0.018],
        [0.038, 0.022],
        [0.029, 0.051],
        [0.021, 0.135],
        [0.019, 0.246],
        [0.033, 0.254],
        [0.027, 0.28],
        [0.058, 0.301],
        [0.08, 0.321],
        [0.086, 0.34],
        [0, 0.342],
      ],
      bronze,
    );
    turned(
      [
        [0, 0.337],
        [0.094, 0.336],
        [0.099, 0.342],
        [0.096, 0.36],
        [0.085, 0.363],
        [0, 0.363],
      ],
      green,
    );
    turned(
      [
        [0, 0.552],
        [0.103, 0.55],
        [0.116, 0.565],
        [0.116, 0.579],
        [0.1, 0.583],
        [0.083, 0.613],
        [0.043, 0.646],
        [0.038, 0.659],
        [0, 0.66],
      ],
      green,
    );
    turned(
      [
        [0, 0.651],
        [0.041, 0.656],
        [0.04, 0.689],
        [0.05, 0.697],
        [0.045, 0.71],
        [0.012, 0.725],
        [0, 0.726],
      ],
      bronze,
    );
    for (const [radius, y, width] of [
      [0.055, 0.023, 0.006],
      [0.021, 0.228, 0.004],
      [0.074, 0.314, 0.005],
      [0.097, 0.353, 0.005],
      [0.106, 0.552, 0.005],
      [0.116, 0.577, 0.006],
      [0.043, 0.66, 0.004],
    ]) {
      part(new THREE.TorusGeometry(radius, width, 6, 24).rotateX(Math.PI / 2).translate(0, y, 0), bronze);
    }
    // A dark burner and a ring still held in the cap.
    turned(
      [
        [0, 0.36],
        [0.036, 0.364],
        [0.038, 0.385],
        [0.017, 0.4],
        [0.016, 0.431],
        [0, 0.432],
      ],
      iron,
    );
    part(new THREE.TorusGeometry(0.025, 0.004, 7, 18).translate(0, 0.745, 0), green);
    for (let j = 0; j < 8; j++) {
      const a = (j * Math.PI) / 4;
      part(
        new THREE.CylinderGeometry(0.006, 0.008, 0.215, 7)
          .rotateX(0.071)
          .translate(0, 0.455, 0.095)
          .rotateY(a),
        bronze,
      );
      if ((j + side * 2 + 8) % 5 !== 0) {
        const pane = new THREE.CylinderGeometry(0.1, 0.086, 0.2, 1, 1, true, a, Math.PI / 4).translate(
          0,
          0.456,
          0,
        );
        part(pane, 0x213338);
      }
      part(new THREE.SphereGeometry(0.007, 7, 5).translate(0, 0.346, 0.097).rotateY(a), iron);
      part(new THREE.BoxGeometry(0.011, 0.02, 0.007).translate(0, 0.675, 0.038).rotateY(a), iron);
    }
    // Broken clusters of small fluted shells on the sloping cap and casting lips.
    let seed = 4841 + side * 603;
    const rand = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (const [y, rad, tilt, count] of [
      [0.344, 0.097, 1.48, 11],
      [0.566, 0.114, 1.43, 8],
      [0.613, 0.081, 0.99, 12],
      [0.021, 0.045, 0.46, 6],
    ]) {
      const a0 = rand() * 6.28;
      for (let k = 0; k < count; k++) {
        const a = a0 + Math.floor(k / 4) * 1.57 + (k % 4) * 0.156 + rand() * 0.09;
        const r = 0.004 + 0.008 * rand();
        const d = (rand() - 0.5) * (y === 0.613 ? 0.042 : 0.014);
        // Fit the two slopes meeting at the shoulder of the hood.
        const contact = y === 0.613 && d > 0 ? rad - 1.21 * d * Math.sin(tilt) : rad - d * Math.cos(tilt);
        const shell = new THREE.LatheGeometry(
          [
            new THREE.Vector2(1.18, -0.41),
            new THREE.Vector2(0.83, 0.43),
            new THREE.Vector2(0.48, 0.78),
            new THREE.Vector2(0.27, 0.68),
            new THREE.Vector2(0.1, 0),
          ],
          9,
        );
        const pos = shell.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          const s = 0.89 + 0.24 * rand();
          pos.setXYZ(i, s * pos.getX(i), pos.getY(i) * (0.82 + rand() * 0.32), s * pos.getZ(i));
        }
        shell.computeVertexNormals();
        shell
          .scale(r, r, r)
          .rotateX(tilt)
          .translate(0, y + d * Math.sin(tilt), contact - 0.0008)
          .rotateY(a);
        part(shell, rand() > 0.37 ? 0xb7a287 : 0x685749);
      }
    }
    for (let j = start; j < parts.length; j++) {
      parts[j]
        .rotateY(0.23 * side)
        .rotateZ(-0.086)
        .rotateX(side * 0.017)
        .translate(23.003, -3.06, 6.381 + side * 0.671)
        .applyMatrix4(mount);
    }
  }
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.73,
    metalness: 0.39,
    side: THREE.DoubleSide,
    envMapIntensity: 0.54,
  });
  patchUnderwaterMaterial(material, uniforms, {
    surface: 'verdigris',
    patina,
    encrust: turf,
    cacheTag: 'stern_copper',
  });
  const pair = new THREE.Mesh(mergeGeometries(parts), material);
  pair.name = 'Stern_lanterns';
  return pair;
}
