import type { OfficeDetail } from '../schemas/civic.ts';

// A count of our own of the terms someone has served, held against the limit the law sets. A source
// that says itself that a holder has reached the limit needs none of this.

const MS_PER_DAY = 86_400_000;
/** How many days a year of a term has on average, over the leap years. */
export const DAYS_PER_YEAR = 365.25;

/** The time in a seat from `since` to `today` in whole terms: at least one, as PIPE-derived counts. */
export function termsSince(since: string, termYears: number, today: string): number {
  const days = (Date.parse(today) - Date.parse(since)) / MS_PER_DAY;
  return Math.max(1, Math.round(days / (termYears * DAYS_PER_YEAR)));
}

/**
 * Whether the holder is longer in the seat than the law allows. Voters returned them then, so a count
 * of ours that says they have reached the limit is wrong. A part that is not known proves nothing.
 */
export function isPastTermLimit(
  { since }: { since: string | null },
  { termYears, termLimitTerms }: Pick<OfficeDetail, 'termYears' | 'termLimitTerms'>,
  /** The office's own calendar day, YYYY-MM-DD. */
  today: string,
): boolean {
  return (
    since !== null &&
    termYears !== null &&
    termYears > 0 &&
    termLimitTerms !== null &&
    termsSince(since, termYears, today) > termLimitTerms
  );
}
