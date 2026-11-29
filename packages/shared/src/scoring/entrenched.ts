import { EASE_WEIGHTS } from './ease-weights.ts';
import type { HolderUpNext } from './holders.ts';

/** Uncontested in both of the last two cycles (L-entrenched). */
const UNCONTESTED_BOTH = 1;
const LEAP_DAY = '02-29';
const DAY_BEFORE_LEAP_DAY = '02-28';
/** February, as a zero-based month of Date.UTC. */
const FEBRUARY = 1;
const LEAP_DAY_OF_MONTH = 29;
const YEAR_DIGITS = 4;

function hasLeapDay(year: number): boolean {
  return new Date(Date.UTC(year, FEBRUARY, LEAP_DAY_OF_MONTH)).getUTCMonth() === FEBRUARY;
}

/** The date `years` before `today`, both 'YYYY-MM-DD'; 28 February when that date is 29 February in a year without one. */
function yearsBefore(today: string, years: number): string {
  const year = Number(today.slice(0, YEAR_DIGITS)) - years;
  let monthDay = today.slice(YEAR_DIGITS + 1);
  if (monthDay === LEAP_DAY && !hasLeapDay(year)) {
    monthDay = DAY_BEFORE_LEAP_DAY;
  }
  return `${String(year).padStart(YEAR_DIGITS, '0')}-${monthDay}`;
}

/** "May be entrenched": true when uncontested is 1 and a holder up next has held the office since 8 years before `today` ('YYYY-MM-DD') or longer; false when uncontested is known and not 1, or every holder up next started after that; null otherwise. */
export function entrenched(
  uncontested: number | null,
  holdersUpNext: readonly HolderUpNext[],
  today: string,
): boolean | null {
  if (uncontested === null) {
    return null;
  }
  if (uncontested !== UNCONTESTED_BOTH) {
    return false;
  }
  // A tenure count, not a fitted weight, so it is read from the published file.
  const cutoff = yearsBefore(today, EASE_WEIGHTS.entrenched_min_years);
  if (holdersUpNext.some((h) => h.since !== null && h.since <= cutoff)) {
    return true;
  }
  if (
    holdersUpNext.length > 0 &&
    holdersUpNext.every((h) => h.since !== null && h.since > cutoff)
  ) {
    return false;
  }
  return null;
}
