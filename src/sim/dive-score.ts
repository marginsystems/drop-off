import { REMIX } from '../remix.config.ts';

/** Where the arcade ranks the dives: everything recovered so far, and the time of a whole dive. */
export const BOARDS = { points: 'beacons', time: 'five-beacons' } as const;

/**
 * What one beacon is worth, given the seconds since the last one or since the start of the dive.
 * Four full speed bonuses together are worth less than one beacon, so more beacons always rank higher.
 */
export function beaconPoints(seconds: number): number {
  const { points, quickPoints, quickSeconds } = REMIX.beacons;
  return points + Math.round(quickPoints * Math.max(0, 1 - seconds / quickSeconds));
}
