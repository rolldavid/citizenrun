import { WILSON_Z } from './constants.ts';

export { WILSON_Z };

/** The 95% Wilson score interval for k successes of m; m >= 1, 0 <= k <= m (L-wilson). */
export function wilsonInterval(k: number, m: number): { lower: number; upper: number } {
  if (!Number.isInteger(m) || !Number.isInteger(k) || m < 1 || k < 0 || k > m) {
    throw new RangeError('wilsonInterval needs integers with m >= 1 and 0 <= k <= m');
  }
  const z2 = WILSON_Z * WILSON_Z;
  const p = k / m;
  const d = 1 + z2 / m;
  const c = p + z2 / (2 * m);
  const r = WILSON_Z * Math.sqrt((p * (1 - p)) / m + z2 / (4 * m * m));
  return { lower: (c - r) / d, upper: (c + r) / d };
}

/**
 * The smallest count of m that clears a lower bound above one half, m = 5 to 30 (L-wilson).
 * Written as data, never computed from wilsonInterval.
 */
export const SMALLEST_PASSING: ReadonlyArray<{ readonly of: number; readonly for: number }> = [
  { of: 5, for: 5 },
  { of: 6, for: 6 },
  { of: 7, for: 7 },
  { of: 8, for: 7 },
  { of: 9, for: 8 },
  { of: 10, for: 9 },
  { of: 11, for: 9 },
  { of: 12, for: 10 },
  { of: 13, for: 11 },
  { of: 14, for: 11 },
  { of: 15, for: 12 },
  { of: 16, for: 12 },
  { of: 17, for: 13 },
  { of: 18, for: 14 },
  { of: 19, for: 14 },
  { of: 20, for: 15 },
  { of: 21, for: 15 },
  { of: 22, for: 16 },
  { of: 23, for: 17 },
  { of: 24, for: 17 },
  { of: 25, for: 18 },
  { of: 26, for: 18 },
  { of: 27, for: 19 },
  { of: 28, for: 20 },
  { of: 29, for: 20 },
  { of: 30, for: 21 },
];
