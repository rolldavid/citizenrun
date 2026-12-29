// The election years of an office whose key no source cites: its result-derived cycle (D-923, D-942).
import type { Citation, OfficeRef } from './types.ts';

/** Elected in the years `first + k × every`, k any integer; `citation` anchors the years. */
export type KeyCycleLike = {
  readonly first: number;
  readonly every: number;
  readonly citation: Citation;
};

/**
 * The cycle an office is elected on: the cited one when there is one, else the office's derived
 * cycle, else none. A cited cycle always wins.
 */
export function cycleOf(
  office: OfficeRef,
  cited: KeyCycleLike | undefined,
): KeyCycleLike | undefined {
  return cited ?? office.derivedCycle ?? undefined;
}

/** Whether `year` is one of the cycle's years; a cycle whose spacing is not a whole number of at least one year has none. */
export function inCycle(cycle: KeyCycleLike, year: number): boolean {
  if (!Number.isInteger(cycle.every) || cycle.every < 1 || !Number.isInteger(year)) {
    return false;
  }
  return (year - cycle.first) % cycle.every === 0;
}

/**
 * Derives an office's election cycle from two or more regular (non-unexpired) filing or ballot
 * years. Rejects single-year inputs (no spacing proof), any consecutive 1-year gap (an unmarked
 * unexpired seat), gaps outside `[minEvery, maxEvery]` (default 2..4 years), or inconsistent gaps.
 */
export function cycleFromRegularYears(input: {
  readonly years: readonly number[];
  readonly citation: Citation;
  readonly minEvery?: number;
  readonly maxEvery?: number;
}): KeyCycleLike | null {
  const minEvery = input.minEvery ?? 2;
  const maxEvery = input.maxEvery ?? 4;
  if (
    !Number.isInteger(minEvery) ||
    !Number.isInteger(maxEvery) ||
    minEvery < 2 ||
    maxEvery < minEvery
  ) {
    return null;
  }

  const distinct = [...new Set(input.years.filter((y) => Number.isInteger(y)))].sort(
    (a, b) => a - b,
  );
  if (distinct.length < 2) return null;

  let spacing: number | null = null;
  for (let i = 1; i < distinct.length; i += 1) {
    const prev = distinct[i - 1];
    const curr = distinct[i];
    if (prev === undefined || curr === undefined) return null;
    const gap = curr - prev;
    if (gap <= 1 || gap < minEvery || gap > maxEvery) return null;
    if (spacing === null) {
      spacing = gap;
    } else if (gap !== spacing) {
      return null;
    }
  }

  const first = distinct[0];
  if (first === undefined || spacing === null) return null;
  return { first, every: spacing, citation: input.citation };
}

/** First cycle year on or after `fromYear`, or null when the cycle's spacing is invalid. */
export function nextCycleYear(cycle: KeyCycleLike, fromYear: number): number | null {
  if (!Number.isInteger(cycle.every) || cycle.every < 1 || !Number.isInteger(fromYear)) {
    return null;
  }
  if (fromYear <= cycle.first) return cycle.first;
  const steps = Math.ceil((fromYear - cycle.first) / cycle.every);
  return cycle.first + steps * cycle.every;
}

/**
 * Earliest upcoming election year on or after `fromYear` across a board's dated seat cycles.
 * Used when an unsized multi-seat board has individual seat cycles and takes the earliest date.
 */
export function earliestCycleYear(
  cycles: readonly KeyCycleLike[],
  fromYear: number,
): number | null {
  let earliest: number | null = null;
  for (const cycle of cycles) {
    const year = nextCycleYear(cycle, fromYear);
    if (year === null) continue;
    if (earliest === null || year < earliest) {
      earliest = year;
    }
  }
  return earliest;
}
