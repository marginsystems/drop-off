import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';

// The long axis crosses the bank obliquely. Yaw, pitch and the bend behind
// the shoulders all follow the same course, independent of the swimmer.
export function whaleCruise() {
  const bend = { value: 0 };
  let angle = 0.56,
    metresPerRadian = 22.5;
  function advance(body: THREE.Object3D, time: number, dt: number) {
    // Integrate in metres per second to keep momentum through a turn.
    const speed = REMIX.animals.whaleSpeed + 0.083 * Math.cos(1.05 * time - 1.4) + 0.052 * Math.sin(0.17 * time);
    angle += (speed * dt) / metresPerRadian;
    const s = Math.sin(angle),
      c = Math.cos(angle);
    const heave = 0.534 * angle + 0.84,
      drift = 1.32 * angle;
    // Come up over the lip on one circuit and pass below the shelf on
    // the next. The same arc drives pitch, the tail's bend and speed.
    const phase = 0.5 * angle + Math.PI / 4;
    const lift = 0.25 * (1 + s) * (1 + Math.sin(phase));
    const slope = 0.25 * (c * (1 + Math.sin(phase)) + 0.5 * (1 + s) * Math.cos(phase));
    const curvature = 0.25 * (c * Math.cos(phase) - s * (1 + Math.sin(phase)) - 0.25 * (1 + s) * Math.sin(phase));
    const x = 34 * c;
    const y = -29.8 + 3 * s + 2.6 * c + 0.6 * Math.sin(heave) + 16.4 * lift;
    const z = -47 + 22 * s + 9 * c + 0.33 * Math.sin(drift) + 3.65 * lift;
    const dx = -34 * s;
    const dy = 3 * c - 2.6 * s + 0.6 * 0.534 * Math.cos(heave) + 16.4 * slope;
    const dz = 22 * c - 9 * s + 0.33 * 1.32 * Math.cos(drift) + 3.65 * slope;
    body.position.set(x, y, z);
    body.lookAt(x + dx, y + dy, z + dz);
    const ddz = -22 * s - 9 * c - 0.33 * 1.32 ** 2 * Math.sin(drift) + 3.65 * curvature;
    const turn = (-x * dz - dx * ddz) / Math.hypot(dx, dz) ** 3;
    bend.value = THREE.MathUtils.clamp(turn, -0.071, 0.071);
    // Bank into the turn and ease back as the path opens up.
    // The mesh and every contact sample share this rotation.
    const bank = Math.atan((speed * speed * turn) / 9.81);
    body.rotateZ(-bank * 2.65 + 0.016 * Math.sin(1.05 * time - 1.83));
    metresPerRadian = Math.hypot(dx, dy, dz);
  }
  return { bend, advance };
}

// Longitudinal stations in metres from the head to the tail stock. The last
// column allocates rings to the next interval, especially near the orbit.
const stations = [
  [10.76, 0, 0, 6],
  [10.68, 0.394, 0.194, 7],
  [10.25, 0.792, 0.41, 8],
  [8.8, 1.104, 0.695, 8],
  [7.1, 1.279, 0.892, 9],
  [6.3, 1.37, 0.993, 7],
  [6.08, 1.406, 1.046, 50],
  [5.8, 1.441, 1.096, 12],
  [5.38, 1.487, 1.17, 10],
  [4.3, 1.551, 1.324, 15],
  [2.1, 1.591, 1.52, 9],
  [-0.4, 1.477, 1.45, 8],
  [-3.4, 1.198, 1.19, 16],
  [-5.85, 0.791, 0.906, 18],
  [-7.95, 0.411, 0.59, 12],
  [-9.34, 0.253, 0.245, 9],
  [-9.72, 0.185, 0.114, 7],
  [-9.943, 0.11, 0.042, 3],
  [-9.979, 0, 0, 0],
];
const step = THREE.MathUtils.smoothstep;
const bell = (x: number) => Math.exp(-x * x);

export function blueWhaleGeometry() {
  const xyz: number[] = [],
    skin: number[] = [],
    indices: number[] = [];
  function vertex(x: number, y: number, z: number, theta: number, seam = 0) {
    xyz.push(x, y, z);
    skin.push(theta, seam);
    return skin.length / 2 - 1;
  }

  const body = new THREE.CatmullRomCurve3(stations.map(([z, w, h]) => new THREE.Vector3(z, w, h)));
  const rings: THREE.Vector3[] = [];
  stations.forEach((s, k) => {
    for (let j = 0; j < s[3]; j++) rings.push(body.getPoint((k + j / s[3]) / (stations.length - 1)));
  });
  rings.push(body.getPoint(1));

  // Concentrate vertices around the lip, lids and paired nasal folds. The
  // pleats use arc coordinates so they follow the narrowing jaw into the chin.
  const arc: number[] = [];
  function to(end: number, n: number) {
    const start = arc.length ? arc[arc.length - 1] : 0;
    if (!arc.length) arc.push(0);
    for (let i = 1; i <= n; i++) arc.push(start + ((end - start) * i) / n);
  }
  to(0.21, 14);
  to(1.30, 20);
  to(1.43, 32);
  to(1.51, 6);
  to(1.62, 30);
  to(1.65, 4);
  to(1.73, 5);
  to(1.96, 8);
  to(2.47, 12);
  to(Math.PI, 13);
  const angles = [
    ...arc,
    ...arc
      .slice(1, -1)
      .reverse()
      .map((a) => -a),
  ];
  const sides = angles.length;
  const wrap = (i: number) => (sides + i) % sides;
  function torso(j: number, i: number) {
    const { x: z, y: w, z: h } = rings[j];
    if (!w) return vertex(0, z > 0 ? 0.092 : 0.06, z > 0 ? z : z + 0.108, Math.PI / 2);
    // Spread the tightly spaced lip samples around the tail stock.
    const uniform = (i > sides / 2 ? i - sides : i) * ((2 * Math.PI) / sides);
    const a = THREE.MathUtils.lerp(angles[i], uniform, step(-z, 6.95, 8.4)),
      c = Math.cos(a),
      s = Math.sin(a);
    const head = step(z, 4.2, 7.8),
      tip = step(z, 9.5, 10.75);
    const lip =
      (-.156*bell((z-5.92)/.8) + .114*bell((z-7.73)/1.06) - .193*head) * step(-z,-10.76,-9.92);
    const jaw = step(z,5.68,6.21);
    // Keep the skin and the contact between the two lips on the same
    // material coordinate, even where the lower jaw curls up at the tip.
    const join = jaw*(.011*Math.sin(5.9*z+s)+.004*Math.sin(16.2*z-3*s))*step(-z,-10.74,-10.14);
    const y0 = .061 + .082*head - .051*tip;
    let y = y0 + h*(c + lip*(1-c*c)) + join*s*s;
    const seam = h*c*(1-lip*c);
    const crease = jaw*(.024*bell(seam/.017)+.014*bell((seam-.044)/.083));
    const mandible = jaw*(.013*bell((seam+.038)/.043)+.019*bell((seam+.112)/.147));

    // Raised lid lips meet a convex cornea recessed under the brow.
    const dz=z-5.94;
    const lid=y-.063+.092*dz-.009*bell(dz/.096);
    const r=Math.hypot(dz/.076,lid/.022);
    const brow=bell(dz/.215)*(.056*bell((lid-.071)/.066)+.024*bell((lid+.059)/.049));
    const socket=.009*bell((r-1.29)/.43)-.017*bell(r/1.42)+.011*bell(r/.79);
    const cheek=.032*bell((z-5.52)/.52)*bell((y-.086)/.134);
    const x=s*(w*(1-crease+mandible)+brow+socket+cheek);
    if (c > 0) {
      const crown = step(c, 0, 0.56);
      const ridge = 0.083 * bell(x / 0.11) * step(z, 5.92, 6.75) * step(-z, -10.74, -10.25);
      const nostril = Math.abs(x) - (0.082 - 0.208 * (z - 6.04) + 0.234 * (z - 6.04) ** 2);
      const nasal =
        bell((z - 6.04) / 0.266) * (0.079 * bell((nostril - 0.058) / 0.082) - 0.044 * bell(nostril / 0.029));
      const trough = 0.049 * bell((Math.abs(x) - 0.294) / 0.146) * bell((z - 8.04) / 1.49);
      // The dorsal fin rises from a low keel on the back.
      y += 0.082 * crown * bell(x / 0.215) * bell((z + 5.975) / 0.641);
      y += crown * (ridge + nasal + 0.057 * bell((z - 6.42) / 0.67) * bell(x / 0.45) - trough);
    }
    // Lift the shared trailing edge into the notch between the flukes.
    const notch = 0.108 * step(-z, 9.45, 9.936) * bell(x / 0.085);
    return vertex(x, y, z + notch, Math.PI - Math.abs(a), seam);
  }

  // Cut openings along station lines. Each fin grows from a loop of actual
  // trunk vertices, including the underside and the narrow trailing edge.
  const ringAt = (z: number) => rings.findIndex((v) => v.x <= z);
  const shoulder = arc.findIndex((a) => a >= 1.73);
  const hip = Math.round(sides * 0.145);
  const openings = [
    { front: ringAt(-5.02), back: ringAt(-6.75), lo: -17, hi: 17, side: 0, tail: false },
    ...[-1, 1].flatMap((side) => [
      {
        front: ringAt(5.54),
        back: ringAt(3.45),
        lo: side > 0 ? shoulder : -shoulder - 17,
        hi: side > 0 ? shoulder + 17 : -shoulder,
        side,
        tail: false,
      },
      {
        front: ringAt(-8.72),
        back: ringAt(-9.87),
        lo: side > 0 ? hip : hip - sides / 2,
        hi: side > 0 ? sides / 2 - hip : -hip,
        side,
        tail: true,
      },
    ]),
  ];
  const bodyGrid = rings.map((_, j) => {
    if (j === 0 || j === rings.length - 1) return Array<number>(sides).fill(torso(j, 0));
    const holes = openings.filter(({ front, back }) => j > front && j < back);
    return angles.map((_, i) => {
      const a = i > sides / 2 ? i - sides : i;
      return holes.some(({ lo, hi }) => a > lo && a < hi) ? -1 : torso(j, i);
    });
  });
  function strip(a: number[], b: number[]) {
    for (let i = 0; i < a.length; i++) {
      const n = (i + 1) % a.length;
      if (a[i] < 0 || b[i] < 0 || a[n] < 0 || b[n] < 0) continue;
      if (a[i] !== a[n]) indices.push(a[i], a[n], b[i]);
      if (b[i] !== b[n]) indices.push(b[i], a[n], b[n]);
    }
  }
  for (let j = 1; j < rings.length; j++) strip(bodyGrid[j - 1], bodyGrid[j]);

  for (const { front, back, lo, hi, side, tail } of openings) {
    const rim: number[] = [],
      section: number[] = [];
    function attach(j: number, i: number) {
      rim.push(bodyGrid[j][wrap(i)]);
      section.push(Math.atan2((front + back - 2 * j) / (back - front), (lo + hi - 2 * i) / (hi - lo)));
    }
    for (let j = back; j > front; j--) attach(j, lo);
    for (let i = lo; i < hi; i++) attach(front, i);
    for (let j = front; j < back; j++) attach(j, hi);
    for (let i = hi; i > lo; i--) attach(back, i);

    function foil(t: number, a: number) {
      const c = Math.cos(a),
        chord = Math.sin(a);
      if (!side) {
        // Swept dorsal fin rising out of the low midline keel.
        const w = Math.sqrt(1 - t) * (1 - 0.61 * t);
        const z = -6.022 - 0.636 * t + 0.528 * chord * w + 0.103 * Math.sin(t * Math.PI);

        return new THREE.Vector3(
          -0.086 * c * w * (1 + 0.38 * chord),
          1.111 + 0.381 * t + 0.088 * (z + 6.022) + 0.018 * chord * w,
          z,
        );
      }
      const up = side * c;
      if (tail) {
        const u = 0.166 + 0.834 * Math.sin(t * Math.PI * 0.5);
        const w = Math.sqrt(1 - u ** 6);
        const mid = -9.76 - 0.21 * u - 0.73 * u * u + 0.239 * Math.sin(2.73 * u);
        const edge = (0.011 * Math.sin(33 * side * u) + 0.006 * Math.sin(52 * u + side)) * u * (1 - chord);
        const z = mid + w * (chord * (0.776 - 0.596 * u) + edge);
        return new THREE.Vector3(
          side * 2.92 * u,
          0.063 + 0.253 * u * u + 0.097 * side * u + up * w * (0.146 - 0.092 * u + 0.031 * chord),
          z,
        );
      }
      const u = 0.2 + 0.8 * t,
        bow = Math.sin(Math.PI * u);
      const w = Math.sqrt(1 - u * u);
      return new THREE.Vector3(
        side * (1.09 + 2.13 * u + 0.34 * bow),
        -0.45 - 0.89 * u - 0.23 * bow + w * (up * (0.214 - 0.126 * u + 0.037 * chord) + 0.092 * u * chord),
        4.9 - 2.38 * u + w * chord * (0.71 - 0.132 * u),
      );
    }
    let prev = rim;
    // Roll the shoulder from the tangent of the body onto the foil.
    const collar = 7,
      span = side ? 32 : 16;
    for (let j = 1; j < collar + span; j++) {
      const v = (j - collar) / span;
      const t = side ? v : Math.sin(Math.PI * 0.5 * v);
      const row = section.map((a, i) => {
        const p = foil(Math.max(0, t), a);
        let theta = side ? 1.27 + 0.91 * side * Math.cos(a) : Math.PI;
        if (j < collar) {
          const start = new THREE.Vector3().fromArray(xyz, 3 * rim[i]);
          const center =
            side === 0
              ? new THREE.Vector3(0, 1.055, -5.965)
              : tail
                ? new THREE.Vector3(0.221 * side, 0.06, -9.65)
                : new THREE.Vector3(1.41 * side, -0.568, 4.53);
          const w = j / collar;
          const control = start.clone().lerp(center, 0.53);
          if (tail) {
            const end = step(-start.z, 9.55, 9.835);
            control.x = start.x + (0.069 - 0.038 * end) * side;
            control.z = start.z + 0.015 + 0.12 * end;
          }
          if (!side) {
            control.y = start.y + 0.043 + 0.113 * (control.z - start.z);
            control.z = THREE.MathUtils.lerp(start.z, center.z, 0.425);
          }
          const elbow = p.clone().lerp(foil(0.09, a), -0.53);
          p.multiplyScalar(w * w * w)
            .addScaledVector(elbow, 3 * w * w * (1 - w))
            .addScaledVector(control, 3 * w * (1 - w) ** 2)
            .addScaledVector(start, (1 - w) ** 3);
          if (tail) {
            // Let the inner trailing edge curve away from the notch.
            const lip = step(-start.z, 9.74, 9.867) * step(-Math.sin(a), 0.58, 0.95);
            p.z -= 0.127 * lip * Math.sin(Math.PI * w) ** 2;
          }
          theta = THREE.MathUtils.lerp(skin[2 * rim[i]], theta, step(w, 0, 1));
        }
        return vertex(p.x, p.y, p.z, theta);
      });
      strip(prev, row);
      prev = row;
    }
    const tip = foil(1, 0);
    strip(prev, Array<number>(rim.length).fill(vertex(tip.x, tip.y, tip.z, side ? 1.27 : Math.PI)));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(skin, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.boundingSphere!.radius += 1.35;
  return g;
}
