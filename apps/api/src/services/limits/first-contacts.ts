const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;

/** Seconds until the first of a day's first contacts is a day old, at least 1. */
export function firstContactWait(oldest: readonly (Date | null)[], now: Date): number {
  const times = oldest.flatMap((date) => (date === null ? [] : [date.getTime()]));
  const first = times.length === 0 ? now.getTime() : Math.min(...times);
  return Math.max(1, Math.ceil((first + DAY_MS - now.getTime()) / SECOND_MS));
}
