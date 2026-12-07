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
