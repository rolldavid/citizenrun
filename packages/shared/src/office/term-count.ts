import type { OfficeDetail } from '../schemas/civic.ts';

// A count of our own of the terms someone has served, held against the limit the law sets. A source
// that says itself that a holder has reached the limit needs none of this.

const MS_PER_DAY = 86_400_000;
const DAYS_PER_YEAR = 365.25;

/** The time in a seat from `since` to `today` in whole terms: at least one, as PIPE-derived counts. */
export function termsSince(since: string, termYears: number, today: string): number {
  const days = (Date.parse(today) - Date.parse(since)) / MS_PER_DAY;
  return Math.max(1, Math.round(days / (termYears * DAYS_PER_YEAR)));
}

/**
 * How many terms in a row a holder has served by our count, where that is as many as the law allows;
 * else null, and nothing is said of the limit. Past the limit voters returned the holder, so the
 * count is wrong; under it the days in the seat do not bear it out.
 */
export function termsAtLimit(
  holder: {
    since: string | null;
  } & Pick<OfficeDetail, 'termYears' | 'termLimitTerms'>,
  /** The office's own calendar day, YYYY-MM-DD. */
  today: string,
): number | null {
  const { since, termYears, termLimitTerms } = holder;
  if (since === null || termYears === null || termYears <= 0 || termLimitTerms === null) {
    return null;
  }
  return termsSince(since, termYears, today) === termLimitTerms ? termLimitTerms : null;
}
