export const BOUNCE_ARRIVAL = {
  seconds: 0.6,
} as const;

export interface BounceArrivalOptions {
  readonly seconds?: number;
}

export interface BounceArrival {
  begin(): number;
  isCurrent(token: number): boolean;
  markReady(token: number): boolean;
  isReady(): boolean;
  reset(): void;
  update(lightAmount: number, seconds: number): number;
  currentStrength(): number;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstep01(t: number): number {
  const x: number = clamp01(t);
  return x * x * (3 - 2 * x);
}

export function bounceArrivalFactor(secondsSinceReady: number, durationSeconds: number = BOUNCE_ARRIVAL.seconds): number {
  if (durationSeconds <= 0) return secondsSinceReady >= 0 ? 1 : 0;
  return smoothstep01(secondsSinceReady / durationSeconds);
}

export function createBounceArrival(options?: BounceArrivalOptions): BounceArrival {
  const duration: number = options?.seconds ?? BOUNCE_ARRIVAL.seconds;
  let generation: number = 0;
  let readyGeneration: number = -1;
  let readySince: number | null = null;
  let strength: number = 0;

  return {
    begin(): number {
      generation += 1;
      readySince = null;
      strength = 0;
      return generation;
    },
    isCurrent(token: number): boolean {
      return token === generation;
    },
    markReady(token: number): boolean {
      if (token !== generation) return false;
      readyGeneration = token;
      readySince = null;
      strength = 0;
      return true;
    },
    isReady(): boolean {
      return readyGeneration === generation && generation > 0;
    },
    reset(): void {
      generation += 1;
      readyGeneration = -1;
      readySince = null;
      strength = 0;
    },
    update(lightAmount: number, seconds: number): number {
      if (readyGeneration !== generation || generation === 0) {
        strength = 0;
        return 0;
      }
      const glow: number = clamp01(lightAmount);
      if (glow <= 0) {
        readySince = null;
        strength = 0;
        return 0;
      }
      if (readySince === null || seconds < readySince) readySince = seconds;
      strength = glow * bounceArrivalFactor(seconds - readySince, duration);
      return strength;
    },
    currentStrength(): number {
      return strength;
    },
  };
}
