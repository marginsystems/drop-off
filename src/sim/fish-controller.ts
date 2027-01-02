import * as THREE from 'three';
import type { ObstacleSphere } from '../world/seabed-and-reef.ts';
import { REMIX } from '../remix.config.ts';

export interface FishSwimState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  forward: THREE.Vector3;
  quat: THREE.Quaternion;
  depth: number;
  speed: number;
  dashRush: number;
  justDashed: boolean;
}

export const startPosition = REMIX.player.start;
export const startPitch = 0.022;

/**
 * Silky-smooth, zero-glitch 3D Hydrodynamic Fish POV Controller:
 * - Spring-damped mouse steering with natural banking roll into turns
 * - Organic rhythmic tail-beat propulsion surge & whisper-subtle lateral head sway
 * - Tail-burst dash (Shift / Space) with dynamic speed rush + shutter blur kick
 * - Smooth fluid repulsion sliding off seafloor & photogrammetry boulders (ZERO camera jitter/snaps!)
 */
export class FishSwimController {
  private pos = new THREE.Vector3(...startPosition);
  private vel = new THREE.Vector3(0, 0, -0.12);
  private yaw = 0; // 0 = looking straight toward -Z (over the sunlit shelf into the abyssal drop-off!)
  private pitch = startPitch;
  private targetYaw = 0;
  private targetPitch = startPitch;
  private bankRoll = 0;

  private swimPhase = 0;
  private dashEnergy = 1.0;
  private dashRush = 0.0;
  private dashCooldown = 0.0;
  private shakeTimer = 0.0;

  private keys = new Set<string>();
  private dragging = false;
  private stickStrafe = 0;
  private stickForward = 0;

  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly camEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly forward = new THREE.Vector3(0, 0, -1);
  private readonly right = new THREE.Vector3(1, 0, 0);
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly thrust = new THREE.Vector3();
  private readonly burstDir = new THREE.Vector3();
  private readonly outState: FishSwimState;

  constructor() {
    this.outState = {
      pos: this.pos.clone(),
      vel: this.vel.clone(),
      forward: this.forward.clone(),
      quat: new THREE.Quaternion(),
      depth: 5.2,
      speed: 0,
      dashRush: 0,
      justDashed: false,
    };
  }

  resetSpawn(): void {
    this.pos.set(...startPosition);
    this.vel.set(0, 0, -0.12);
    this.yaw = 0;
    this.pitch = startPitch;
    this.targetYaw = 0;
    this.targetPitch = startPitch;
    this.bankRoll = 0;
    this.dashRush = 0;
    this.dashEnergy = 1.0;
  }

  takePosition(position: THREE.Vector3): void {
    this.pos.copy(position);
  }

  triggerHitShake(): void {
    this.shakeTimer = 0.55;
  }

  onKeyDown(code: string): void {
    this.keys.add(code);
  }

  onKeyUp(code: string): void {
    this.keys.delete(code);
  }

  clearInputs(): void {
    this.keys.clear();
    this.dragging = false;
    this.setStick(0, 0);
  }

  /** A thumb stick: how hard to strafe and swim, each from -1 to 1. Works together with the keys. */
  setStick(strafe: number, forward: number): void {
    this.stickStrafe = strafe;
    this.stickForward = forward;
  }

  setDragging(down: boolean): void {
    this.dragging = down;
  }

  onMouseMove(dx: number, dy: number, locked: boolean): void {
    if (!locked && !this.dragging) return;
    const sens = REMIX.player.lookSpeed;
    this.targetYaw -= dx * sens;
    this.targetPitch = THREE.MathUtils.clamp(this.targetPitch - dy * sens, -1.32, 1.32);
  }

  // Project onto the inclined bed using its local normal. Clamping only
  // the vertical axis can snap the camera metres upwards at a cliff.
  private followBottom(height: (x: number, z: number) => number) {
    const p = this.pos;
    for (let pass = 0; pass < 3; pass++) {
      const h = height(p.x, p.z),
        gap = p.y - h;
      if (gap > 2.65) return;
      const dx = (height(p.x - 0.112, p.z) - height(p.x + 0.112, p.z)) / 0.224;
      const dz = (height(p.x, p.z - 0.112) - height(p.x, p.z + 0.112)) / 0.224;
      const inv = 1 / Math.hypot(dx, 1, dz);
      const depth = Math.max(0.52 * inv, 0.237) - gap * inv;
      if (depth <= 0.0002) return;
      const n = this.contactNormal.set(dx, 1, dz).multiplyScalar(inv);
      p.addScaledVector(n, depth);
      this.vel.addScaledVector(n, -Math.min(0, this.vel.dot(n)));
    }
  }
  private readonly contactNormal = new THREE.Vector3();

  update(
    dt: number,
    active: boolean,
    getHeight: (x: number, z: number) => number,
    obstacles: ObstacleSphere[],
    slide?: (p: THREE.Vector3, v: THREE.Vector3) => void,
  ): FishSwimState {
    const stepDt = Math.min(dt, 0.04);
    this.outState.justDashed = false;

    // Keyboard fallback yaw/pitch if user isn't moving mouse
    if (active) {
      if (this.keys.has('ArrowLeft')) this.targetYaw += 1.65 * stepDt;
      if (this.keys.has('ArrowRight')) this.targetYaw -= 1.65 * stepDt;
      if (this.keys.has('ArrowUp')) {
        this.targetPitch = THREE.MathUtils.clamp(this.targetPitch + 1.2 * stepDt, -1.3, 1.3);
      }
      if (this.keys.has('ArrowDown')) {
        this.targetPitch = THREE.MathUtils.clamp(this.targetPitch - 1.2 * stepDt, -1.3, 1.3);
      }
    }

    // Critically damped silky underwater head/camera inertia (eliminates jittery mouse steps!)
    const prevYaw = this.yaw;
    const angAlpha = 1 - Math.exp(-stepDt * 14.5);
    this.yaw += (this.targetYaw - this.yaw) * angAlpha;
    this.pitch += (this.targetPitch - this.pitch) * angAlpha;

    // Natural hydrodynamic banking roll into turns (classic GoPro-on-fish / underwater glide feel!)
    const yawRate = (this.yaw - prevYaw) / Math.max(stepDt, 0.001);
    const targetRoll = THREE.MathUtils.clamp(-yawRate * 0.14, -0.26, 0.26);
    this.bankRoll += (targetRoll - this.bankRoll) * (1 - Math.exp(-stepDt * 7.5));

    // Compute swim basis
    this.euler.set(this.pitch, this.yaw, this.bankRoll, 'YXZ');
    this.forward.set(0, 0, -1).applyEuler(this.euler).normalize();
    this.right.set(1, 0, 0).applyEuler(this.euler).normalize();
    this.up.set(0, 1, 0);

    // Input axes
    let fwdIn = 0;
    let strafeIn = 0;
    let vertIn = 0;
    let wantDash = false;

    if (active) {
      if (this.keys.has('KeyW')) fwdIn += 1;
      if (this.keys.has('KeyS')) fwdIn -= 1;
      if (this.keys.has('KeyD')) strafeIn += 1;
      if (this.keys.has('KeyA')) strafeIn -= 1;
      fwdIn = THREE.MathUtils.clamp(fwdIn + this.stickForward, -1, 1);
      strafeIn = THREE.MathUtils.clamp(strafeIn + this.stickStrafe, -1, 1);
      if (this.keys.has('KeyE')) vertIn += 1;
      if (this.keys.has('KeyQ')) vertIn -= 1;
      wantDash = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('Space');
    }

    // Tail-burst dash impulse!
    this.dashCooldown = Math.max(0, this.dashCooldown - stepDt);
    if (wantDash && this.dashCooldown <= 0 && this.dashEnergy > 0.25) {
      this.dashCooldown = REMIX.player.dashPause;
      this.dashEnergy = Math.max(0, this.dashEnergy - REMIX.player.dashCost);
      this.dashRush = 1.0;
      const burstDir = fwdIn < -0.1 ? this.burstDir.copy(this.forward).negate() : this.forward;
      this.vel.addScaledVector(burstDir, REMIX.player.dashSpeed);
      this.outState.justDashed = true;
    } else {
      this.dashEnergy = Math.min(1.0, this.dashEnergy + stepDt * REMIX.player.dashRefill);
    }
    this.dashRush *= Math.exp(-stepDt * 3.8);

    // Organic rhythmic fish tail-beat propulsion!
    const effort = Math.min(1, Math.hypot(fwdIn, strafeIn, vertIn));
    this.swimPhase += stepDt * (2.2 + effort * 6.8 + this.dashRush * 6.0);
    const tailPulse = 1.0 + Math.sin(this.swimPhase * 2.0) * 0.14 * effort;

    const thrust = this.thrust.set(0, 0, 0);
    thrust.addScaledVector(this.forward, fwdIn * REMIX.player.swimPower * tailPulse);
    thrust.addScaledVector(this.right, strafeIn * REMIX.player.strafePower);
    thrust.addScaledVector(this.up, vertIn * REMIX.player.risePower);

    // Gentle forward cruise drift if gliding effortlessly with slight ocean current surge
    thrust.x += Math.sin(this.swimPhase * 0.22) * 0.28;
    thrust.y += Math.cos(this.swimPhase * 0.19) * 0.14;

    this.vel.addScaledVector(thrust, stepDt);

    // Realistic quadratic/exponential underwater fluid drag
    const drag = Math.exp(-stepDt * (REMIX.player.drag - this.dashRush * 0.55));
    this.vel.multiplyScalar(drag);
    // Keep a burst shorter than the contact radius at each substep so it
    // cannot pass through a rail, thin plate, or the back of a hull.
    const steps = Math.max(1, Math.ceil((this.vel.length() * stepDt) / 0.137));
    for (let i = 0; i < steps; i++) {
      this.pos.addScaledVector(this.vel, stepDt / steps);
      this.pos.x = THREE.MathUtils.clamp(this.pos.x, -36, 36);
      this.pos.z = THREE.MathUtils.clamp(this.pos.z, -36, 20);
      this.followBottom(getHeight);
      const fishRad = 0.25;
      for (const obs of obstacles) {
        const dx = this.pos.x - obs.center.x;
        const dy = this.pos.y - obs.center.y;
        const dz = this.pos.z - obs.center.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        const minD = obs.radius + fishRad;
        if (distSq < minD * minD && distSq > 1e-6) {
          const d = Math.sqrt(distSq);
          const nx = dx / d;
          const ny = dy / d;
          const nz = dz / d;
          const push = minD - d;
          this.pos.x += nx * push;
          this.pos.y += ny * push;
          this.pos.z += nz * push;
          const vn = this.vel.x * nx + this.vel.y * ny + this.vel.z * nz;
          if (vn < 0) {
            this.vel.x -= nx * vn;
            this.vel.y -= ny * vn;
            this.vel.z -= nz * vn;
          }
        }
      }
      slide?.(this.pos, this.vel);
      this.followBottom(getHeight);
      if (this.pos.y > -0.65) {
        this.pos.y = -0.65;
        this.vel.y = Math.min(0, this.vel.y);
      }
    }

    const speed = this.vel.length();
    const swimYawWobble = Math.sin(this.swimPhase * 0.7) * 0.003 * Math.min(1, speed / 3.8);
    const swimRollWobble = Math.cos(this.swimPhase * 0.7) * 0.0035 * Math.min(1, speed / 3.8);

    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - stepDt);
      const decay = this.shakeTimer / 0.55;
      const amp = decay * decay * 0.085;
      shakeX = Math.sin(this.shakeTimer * 44.0) * amp;
      shakeY = Math.cos(this.shakeTimer * 37.0) * amp * 0.75;
    }

    this.camEuler.set(
      this.pitch + shakeY,
      this.yaw + swimYawWobble + shakeX,
      this.bankRoll + swimRollWobble,
      'YXZ',
    );

    this.outState.pos.copy(this.pos);
    this.outState.vel.copy(this.vel);
    this.outState.forward.copy(this.forward);
    this.outState.quat.setFromEuler(this.camEuler);
    this.outState.depth = Math.max(0, -this.pos.y);
    this.outState.speed = speed;
    this.outState.dashRush = this.dashRush;

    return this.outState;
  }
}
