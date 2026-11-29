import { clamp, roundHalfAwayFromZero } from '../num/rounding.ts';

const LEAN_POINTS_PER_RATIO = 100; // L-lean-combine
const LEAN_DECIMALS = 2; // L-lean-combine
const LEAN_WEIGHT_TOLERANCE = 1e-9; // L-lean-combine
const LEAN_MAX_POINTS = 100; // L-lean-combine
/** The lean is the mean of two values: 2020's lean and 2020's lean moved by the swing (L-lean-combine). */
const LEAN_VALUES_AVERAGED = 2;

/** One county's share of a district and its two-party margins as ratios. */
export type CountySwing = { weight: number; margin2020: number; margin2024: number };

/** District lean in points, 2 decimals, within -100..100 (D-323); null when 2020 has no two-party votes. RangeError when the county weights do not sum to 1. */
export function combineLean(
  dem2020: number,
  rep2020: number,
  counties: readonly CountySwing[],
): number | null {
  const total = dem2020 + rep2020;
  if (total === 0) {
    return null;
  }
  const lean2020 = (dem2020 - rep2020) / total;
  let weightSum = 0;
  let swing = 0;
  for (const county of counties) {
    weightSum += county.weight;
    swing += county.weight * (county.margin2024 - county.margin2020);
  }
  if (!(Math.abs(weightSum - 1) <= LEAN_WEIGHT_TOLERANCE)) {
    throw new RangeError('County weights must sum to 1.');
  }
  const lean = (lean2020 + (lean2020 + swing)) / LEAN_VALUES_AVERAGED;
  return clamp(
    roundHalfAwayFromZero(lean * LEAN_POINTS_PER_RATIO, LEAN_DECIMALS),
    -LEAN_MAX_POINTS,
    LEAN_MAX_POINTS,
  );
}
