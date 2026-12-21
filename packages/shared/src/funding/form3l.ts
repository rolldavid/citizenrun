// L-money-lines: money.bundled's period and threshold, read from the row's Form 3L filings.
import { FORM3L_THRESHOLD_CENTS_BY_YEAR } from './constants.ts';
import type { Form3lFacts } from './types.ts';

/** The period and the threshold money.bundled prints, from the row's Form 3L filings; null when any fact is missing. */
export function form3lFacts(
  files: ReadonlyArray<{ coverageFrom: string | null; coverageThrough: string | null }>,
  thresholds: Readonly<Record<number, number>> = FORM3L_THRESHOLD_CENTS_BY_YEAR,
): Form3lFacts | null {
  let periodFrom: string | null = null;
  let periodTo: string | null = null;
  let thresholdCents: number | null = null;
  for (const file of files) {
    const from = file.coverageFrom;
    const through = file.coverageThrough;
    if (from === null || through === null) {
      return null;
    }
    const threshold = thresholds[Number(through.slice(0, 4))];
    if (threshold === undefined) {
      return null;
    }
    if (periodFrom === null || from < periodFrom) periodFrom = from;
    if (periodTo === null || through > periodTo) periodTo = through;
    // The smallest threshold of the years keeps "amounts of {threshold} or less in a period are
    // not reported" true for every filing the row sums.
    if (thresholdCents === null || threshold < thresholdCents) thresholdCents = threshold;
  }
  if (periodFrom === null || periodTo === null || thresholdCents === null) {
    // No filing.
    return null;
  }
  return { periodFrom, periodTo, thresholdCents };
}
