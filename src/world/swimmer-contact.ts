import { swimmerFlow } from './swimmer-flow.ts';
import * as THREE from 'three';
import type { ObstacleSphere } from './seabed-and-reef.ts';
import type { Tail } from './swimming.ts';

// The controller sweeps the same player radius against these samples as it
// does against living reef. Work in local metres and reuse storage each tick.
export function swimmerContacts() {
  const samples: ObstacleSphere[] = [];
  const flow = swimmerFlow();
  function landmark(slot:number,p:THREE.Vector3,r:number) {
    flow.points[slot].set(p.x,p.y,p.z,r);
  }
  const caudal = new THREE.Vector3();
  let n = 0;
  let whaleCount = 0;
  const bounds = new THREE.Box3();
  const limit = new THREE.Vector3();
  const travel = new THREE.Vector3();
  const ahead = new THREE.Vector3(), away = new THREE.Vector3();
  const motion = new THREE.Vector3();
  // Sweep from the shark's centre through its nose, allowing for the
  // next turn and the whale's forward motion during the approach.
  function skirtWhale(position: THREE.Vector3, heading: THREE.Vector3, course: THREE.Vector3) {
    if (!whaleCount || position.distanceToSquared(samples[0].center) > 34 * 34) return 0;
    ahead.copy(heading).multiplyScalar(2.6).addScaledVector(course, 1.35);
    motion.subVectors(samples[0].center, samples[9].center).normalize();
    ahead.addScaledVector(motion, -1.12);
    const inv = 1 / Math.max(.1, ahead.lengthSq());
    const reach = 2.82;
    let closest = reach;
    for (let i = 0; i < whaleCount; i++) {
      const { center, radius } = samples[i];
      const x = center.x - position.x, y = center.y - position.y, z = center.z - position.z;
      const t = Math.min(1, Math.max(0, (ahead.x * x + ahead.y * y + ahead.z * z) * inv));
      const dx = t * ahead.x - x, dy = t * ahead.y - y, dz = t * ahead.z - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= (radius + Math.max(0, closest)) ** 2) continue;
      const gap = Math.sqrt(d2) - radius;
      if (gap >= closest) continue;
      closest = gap;
      away.set(dx, dy, dz);
    }
    if (closest >= reach) return 0;
    const pressure = 1 - THREE.MathUtils.smoothstep(closest, .73, reach);
    course.addScaledVector(away.normalize(), 2.65 * pressure).normalize();
    return pressure;
  }

  // Give fish time to swim around the moving skin, including both flukes.
  // The school steering takes over again as each fish clears the animal.
  function turnAtWhale(position: THREE.Vector3, velocity: THREE.Vector3, target: THREE.Vector3, force: number, reach=2.4) {
    if (!whaleCount) return 0;
    ahead.copy(position).addScaledVector(velocity, .42);
    // Account for the whale advancing into the school during reaction time.
    ahead.add(travel);
    if (bounds.clampPoint(ahead, limit).distanceToSquared(ahead) >= reach ** 2) return 0;
    let closest = reach;
    for (let i = 0; i < whaleCount; i++) {
      const { center, radius } = samples[i];
      const d2 = ahead.distanceToSquared(center);
      if (d2 >= (radius + Math.max(0, closest)) ** 2) continue;
      const gap = Math.sqrt(d2) - radius;
      if (gap >= closest) continue;
      closest = gap;
      away.subVectors(ahead, center);
      if (gap < .12) away.subVectors(position, center);
    }
    if (closest < reach) {
      const turn = 1 - THREE.MathUtils.smoothstep(closest, .12, reach);
      target.addScaledVector(away.normalize(), force * turn);
      return turn;
    }
    return 0;
  }
  // Each set of skin samples moves with its animal. Test a fish's path
  // relative to that motion, including the moving flippers and wing tips.
  const swimmers = [2.7, 4.6, 5.4].map(reach => ({
    reach, start: 0, end: 0, centre: new THREE.Vector3(), velocity: new THREE.Vector3(),
  }));
  let lastTime = -1;
  function track(index: number, animal: THREE.Object3D, time: number, start: number) {
    const body = swimmers[index];
    const dt = time - lastTime;
    body.start = start;
    body.end = n;
    body.velocity.subVectors(animal.position, body.centre);
    if (lastTime >= 0 && dt > 0 && body.velocity.lengthSq() < 1) body.velocity.divideScalar(dt);
    else body.velocity.set(0, 0, 0);
    body.centre.copy(animal.position);
  }

  function yieldToSwimmers(position: THREE.Vector3, velocity: THREE.Vector3, dt: number) {
    turnAtWhale(position, velocity, velocity, 12 * dt);
    for (const body of swimmers) {
      if (position.distanceToSquared(body.centre) > body.reach * body.reach) continue;
      motion.subVectors(velocity, body.velocity);
      const inv = 1 / Math.max(.01, motion.lengthSq());
      let nearest = 1.12;
      for (let i = body.start; i < body.end; i++) {
        const { center, radius } = samples[i];
        ahead.subVectors(position, center);
        const lead = THREE.MathUtils.clamp(-ahead.dot(motion) * inv, 0, .43);
        ahead.addScaledVector(motion, lead);
        const gap = ahead.length() - radius;
        if (gap >= nearest) continue;
        nearest = gap;
        away.copy(ahead);
      }
      if (nearest < 1.12) {
        velocity.addScaledVector(away.normalize(), dt * 11 * (1 - THREE.MathUtils.smoothstep(nearest, .08, 1.12)));
      }
    }
  }

  function at(animal: THREE.Object3D, x: number, y: number, z: number, radius: number) {
    const s = samples[n++] ?? { center: new THREE.Vector3(), radius };
    s.center.set(x, y, z).applyQuaternion(animal.quaternion).add(animal.position);
    s.radius = radius;
    samples[n - 1] = s;
    return s.center;
  }

  function update(
    t: number,
    whale: THREE.Object3D,
    manta: THREE.Object3D,
    turtle: THREE.Object3D,
    shark: THREE.Object3D,
    tail: Tail,
    shade?: THREE.Vector4[],
    bend = 0,
  ) {
    n = 0;
    // Keep these bends in phase with swimming.whale, including the
    // change in pitch along the chord of the flukes.
    // Shadow landmarks share the collision samples. Slots 3–7 span the
    // body, 8–9 are the flukes and 10–11 are the pectoral fins.
    function whaleAt(x: number, y: number, z: number, radius: number, slot = 0) {
      const back = (11 - z) / 22;
      const beat = t * 1.05 - back * 4.6;
      const trim =
        0.112 *
        THREE.MathUtils.smoothstep(z, 1.5, 2.45) *
        Math.max(0, Math.abs(x) - 1.57) *
        Math.sin(0.68 * t + 0.74 * x);
      const span = Math.abs(x) / 2.92;
      const roll = THREE.MathUtils.smoothstep(-z, 8.6, 9.53) * (0.21 * Math.cos(beat) - 0.057 * span);
      const chord = z + 9.73 + 0.5 * span * span;
      y += 1.65 * Math.max(0, back - 0.28) ** 2 * Math.sin(beat) + trim + roll * chord;
      z += chord * (Math.cos(roll) - 1);
      if (z < 2.1 && Math.abs(bend) > .00001) {
        const a = (z - 2.1) * bend, h = Math.sin(.5 * a);
        z = 2.1 + Math.sin(a) * (1 / bend - x);
        x = x * Math.cos(a) + 2 * h * h / bend;
      }
      const p = at(whale, x, y, z, radius);
      if (shade && slot) shade[slot].set(p.x, p.y, p.z, radius);
    }
    whaleAt(0, 0.11, 10.15, 0.732, 3);
    whaleAt(0, 0.1, 9.35, 1.05);
    for (let i = 0; i < 14; i++) {
      const z = 8.52 - i * 1.22;
      const r = 1.589 - 0.028 * Math.max(0, z - 4.8) ** 2 - 0.115 * Math.max(0, -z - 0.35);
      whaleAt(0, 0.08, z, r, i === 3 ? 4 : i === 7 ? 5 : i === 12 ? 6 : 0);
    }
    whaleAt(0, 1.086, -5.891, 0.275);
    whaleAt(0, 1.145, -6.435, 0.318);
    for (let j = 0; j < 4; j++) whaleAt(0, 0.037, -5.51 - j * 0.69, 0.95 - j * 0.108);
    for (let i = 0; i < 5; i++) whaleAt(0, 0.052, -8.08 - i * 0.48, 0.581 - i * 0.072, i === 4 ? 7 : 0);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        const u = (i + 1) / 7;
        const arc = Math.sin(Math.PI * u);
        const x = s * (1.09 + 2.13 * u + 0.34 * arc);
        const y = -0.45 - 0.89 * u - 0.23 * arc;
        const z = 4.9 - 2.38 * u;
        for (const k of [-1, 1]) {
          const offset = k * 0.372 * Math.sqrt(1 - u * u);
          whaleAt(x, y + offset * 0.16 * u, z + offset, 0.297 - 0.116 * u, i === 6 && k === 1 ? (s < 0 ? 10 : 11) : 0);
        }
      }
      for (let j = 1; j < 8; j++) {
        const u = j / 7,
          x = 2.92 * s * u;
        const z = -9.76 - 0.12 * u - 0.73 * u * u + 0.239 * Math.sin(u * 2.73);
        const y = 0.063 + 0.253 * u * u + 0.097 * s * u;
        const chord = j === 7 ? 0 : 0.56 - 0.415 * u * u;
        whaleAt(x, y, z, 0.264 - 0.054 * u, j === 7 ? (s < 0 ? 8 : 9) : 0);
        if (chord) {
          whaleAt(x, y, z - chord, 0.258 - 0.054 * u);
          whaleAt(x, y, z + chord, 0.258 - 0.054 * u);
        }
      }
    }
    whaleCount = n;
    // Both schools meet the whale now. Cull against its bent silhouette
    // before checking the separate fin and body samples.
    bounds.makeEmpty();
    for (let i = 0; i < whaleCount; i++) {
      const { center, radius } = samples[i];
      bounds.expandByPoint(limit.copy(center).addScalar(radius));
      bounds.expandByPoint(limit.copy(center).subScalar(radius));
    }
    travel.subVectors(samples[0].center, samples[9].center).setLength(-.64);
    at(turtle, 0, 0, -0.23, 0.186);
    at(turtle, 0, 0, 0.13, 0.203);
    landmark(7, at(turtle, 0, 0, 0.52, 0.116), .14);
    for (const s of [-1, 1]) {
      at(turtle, s * 0.255, -0.04, -0.11, 0.12);
      const beat = t * 2.1 + 0.34 * Math.sin(t * 0.87) - 0.59;
      at(turtle, s * 0.54, -0.086 + 0.17 * Math.sin(beat), 0.015, 0.082);
    }

    track(0, turtle, t, whaleCount);

    // Sample the changing chord of each wing and the trailing whip. Keep
    // the same stroke phase as swimming.manta and a fixed sample count.
    const beat = t * 1.61 + 0.22 * Math.sin(0.77 * t);
    const time = beat - (0.36 + 0.12 * Math.sin(0.48 * t)) * Math.sin(beat - 2.64);
    for (let i = 0; i < 5; i++) at(manta, 0, 0, 0.92 - i * 0.348, 0.255);
    landmark(5, manta.position, .46);
    at(manta, 0, 0.077, -0.622, 0.102);
    for (let i = 0; i < 7; i++) {
      const tip = 0.125 + i * 0.187;
      const u = (tip + 0.119) / 1.41;
      at(
        manta,
        0.054 * tip * tip * Math.sin(time * 0.71 - 3.8 * tip),
        0.015 - 0.022 * u + 0.041 * tip * tip * Math.sin(time - 3 * tip),
        -0.62 - tip,
        0.018 + 0.014 * (1 - u),
      );
    }
    for (const s of [-1, 1]) {
      const drive = 0.92 + 0.13 * Math.sin(0.4 * t - 0.36) + 0.038 * s * Math.sin(0.58 * t);
      at(manta, s * 0.311, 0, 0.979, 0.141);
      at(manta, s * 0.287, -0.121, 1.143, 0.096);
      at(
        manta,
        s * (0.168 + 0.02 * Math.cos(0.64 * t)),
        -0.105 + 0.04 * Math.sin(1.49 * t + s * 0.157),
        1.341,
        0.071,
      );
      at(manta, s * 0.206, -0.006, -0.526, 0.096);
      at(manta, s * 0.361, 0, 0.69, 0.2);
      at(manta, s * 0.345, 0, 0.23, 0.2);
      at(manta, s * 0.31, 0, -0.17, 0.186);
      for (let i = 0; i < 9; i++) {
        const span = 0.18 + 0.189 * i;
        const front = 0.926 - 0.601 * span;
        const rear = -0.368 + 0.126 * span;
        const count = i < 4 ? 4 : i < 6 ? 3 : i < 8 ? 2 : 1;
        for (let j = 0; j < count; j++) {
          const z = rear + ((front - rear) * (j + 0.5)) / count;
          let x = 0.35,
            y = 0;
          for (let k = 0; k < 4; k++) {
            const d = span * (k + 0.5) * 0.25;
            const ang =
              drive *
              (0.61 + 0.36 * d) *
              THREE.MathUtils.smoothstep(d, 0, 0.62) *
              (Math.sin(time - 1.44 * d + 0.63 * z) + 0.067);
            x += span * 0.25 * Math.cos(ang);
            y += span * 0.25 * Math.sin(ang);
          }
          const wing = at(manta, s * x, y, z, 0.107 - i * 0.008);
          if (i===8) landmark(s<0 ? 4 : 6,wing,.16);
        }
      }
    }

    track(1, manta, t, swimmers[0].end);
    const curve = 0.16 * tail.turn.value;
    function sharkPoint(x: number, y: number, z: number, radius: number) {
      y += THREE.MathUtils.smoothstep(Math.abs(x), 0.5, 1.22) * 0.059 * Math.sin(t * 0.82 + 0.54 * x);
      x += 0.022 * Math.sin(tail.phase.value + 0.32) * THREE.MathUtils.smoothstep(z, 1, 2.8);
      const back = (2.9 - z) / 5.8;
      const flex = THREE.MathUtils.smoothstep(back, 0.27, 1.1) * Math.max(0, back - 0.22);
      x += Math.sin(tail.phase.value - back * 4.6) * tail.amplitude.value * flex;
      if (z < 0.94 && Math.abs(curve) > 0.00001) {
        const angle = (z - 0.94) * curve;
        z = 0.94 + Math.sin(angle) * (1 / curve - x);
        x = x * Math.cos(angle) + 2 * Math.sin(0.5 * angle) ** 2 / curve;
      }
      return at(shark, x, y, z, radius);
    }
    for (let i = 0; i < 10; i++) {
      const z = 2.11 - 0.492 * i;
      const r = 0.537 - 0.116 * Math.max(0, Math.abs(z - 0.36) - 0.51) ** 1.42;
      const point = sharkPoint(0, -0.17, z, r);
      if (i === 3) landmark(1,point,.57);
      if (i === 7) landmark(2,point,.37);
      if (i === 9) {
        caudal.copy(point);
        landmark(3,point,.25);
      }
    }
    for (const s of [-1, 1]) sharkPoint(s * 0.84, -0.68, 0.52, 0.255);
    sharkPoint(0, 0.53, 0.36, 0.31);
    const nose = sharkPoint(0, -0.208, 2.571, 0.215);
    track(2, shark, t, swimmers[1].end);
    landmark(0,nose,.276);
    if (shade) flow.update(t, shade);
    lastTime = t;
    return nose;
  }
  // A hard turn can sweep a fin sideways faster than a sardine can
  // accelerate. Displace the last few centimetres with the moving skin.
  function clearWhale(p:THREE.Vector3) {
    if (!whaleCount || bounds.clampPoint(p, limit).distanceToSquared(p) > .17 ** 2) return;
    for (let i = 0; i < whaleCount; i++) {
      const {center,radius}=samples[i];
      const gap=radius+.17;
      if (p.distanceToSquared(center)<gap*gap) p.copy(away.subVectors(p,center).setLength(gap)).add(center);
    }
  }
  function clearShark(p:THREE.Vector3) {
    const body=swimmers[2];
    if (p.distanceToSquared(body.centre)>3.25*3.25) return;
    // A sweep of the pectoral fin can nudge a fish back into the
    // trunk. Repeat only while a correction actually moved the fish.
    for(let pass=0;pass<4;pass++) {
      let moved=false;
      for(let i=body.start;i<body.end;i++) {
        const {center,radius}=samples[i];
        const gap=radius+.145;
        if(p.distanceToSquared(center)>=gap*gap) continue;
        p.copy(away.subVectors(p,center).setLength(gap)).add(center);
        moved=true;
      }
      if(!moved) break;
    }
  }
  return { flow, samples, update, yieldToSwimmers, skirtWhale, clearShark, turnAtWhale, clearWhale, caudal };
}
