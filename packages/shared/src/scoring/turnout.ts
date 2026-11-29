import type { TurnoutClass } from './turnout-class.ts';

// L-scoring-constants: factors and shares are integer percentages, so votes to win is exact integer arithmetic.
export const TURNOUT_TABLE = {
  presidential_general: { factorPct: 100, sharePct: 55 }, // L-turnout-table
  midterm_general: { factorPct: 75, sharePct: 40 }, // L-turnout-table
  odd_year_general: { factorPct: 45, sharePct: 20 }, // L-turnout-table
  primary: { factorPct: 35, sharePct: 15 }, // L-turnout-table
  standalone_local: { factorPct: 25, sharePct: 10 }, // L-turnout-table
  odd_year_statewide: { factorPct: 45, sharePct: 20 }, // D-329
  spring_local: { factorPct: 25, sharePct: 10 }, // D-329
  spring_with_presidential_primary: { factorPct: 35, sharePct: 15 }, // D-329
  runoff: { factorPct: 25, sharePct: 10 }, // D-329
} as const satisfies Record<TurnoutClass, { factorPct: number; sharePct: number }>;

/** The 10% margin over the last winner, in percent. */
export const VOTES_MARGIN_PCT = 110; // L-scoring-constants
/** Half of the expected turnout, in percent. */
export const VOTES_ESTIMATE_HALF_PCT = 50; // L-scoring-constants
/** The low end of an estimate as a fraction of it: half. */
export const VOTES_LOW_FRACTION = [1, 2] as const; // D-482
/** The high end of an estimate as a fraction of it: one and a half times. */
export const VOTES_HIGH_FRACTION = [3, 2] as const; // D-482

/** The turnout factor and share of a class, in integer percent; never null. */
export function turnoutRow(turnoutClass: TurnoutClass): { factorPct: number; sharePct: number } {
  return TURNOUT_TABLE[turnoutClass];
}
