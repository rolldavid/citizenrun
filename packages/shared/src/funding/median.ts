// L-money-median: the one median of the money feature, and the median line beside an earmarked row.
import { MEDIAN_MIN_CAMPAIGNS, ROW_FLOOR_CENTS } from './constants.ts';

export { MEDIAN_MIN_CAMPAIGNS };

/** The median of the campaigns' amounts, in cents, or null under MEDIAN_MIN_CAMPAIGNS. */
export function medianCents(amounts: readonly number[]): number | null {
  for (const amount of amounts) {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new RangeError(`not a non-negative whole number of cents: ${String(amount)}`);
    }
  }
  if (amounts.length < MEDIAN_MIN_CAMPAIGNS) {
    return null;
  }
  const sorted = [...amounts].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  if (sorted.length % 2 === 1) {
    return upper;
  }
  const lower = sorted[middle - 1] ?? 0;
  // The mean of the two middle values, rounded half up.
  return Math.floor((lower + upper + 1) / 2);
}

type MedianValues = { cycle: number; floorCents: number; committee: string; medianCents: number };

export type MedianLine =
  | {
      template: 'money.earmark_median_house' | 'money.earmark_median_senate_later';
      values: MedianValues;
    }
  | {
      template: 'money.earmark_median_senate_year';
      values: MedianValues & { year: number };
    };

const SENATE_YEAR = /^senate_(\d{4})$/;

/** The median line beside an earmarked row, or null. Medians are never recomputed here. */
export function medianLine(
  r: {
    channel: string;
    recipientKind: string;
    amountShown: boolean;
    cycle: number;
    committeeName: string;
  },
  group: string | null,
  comparison: { campaigns: number; medianCents: number | null } | null,
): MedianLine | null {
  if (r.channel !== 'earmarked_through' || r.recipientKind !== 'campaign' || !r.amountShown) {
    return null;
  }
  if (
    group === null ||
    comparison === null ||
    comparison.campaigns < MEDIAN_MIN_CAMPAIGNS ||
    comparison.medianCents === null
  ) {
    return null;
  }
  const values: MedianValues = {
    cycle: r.cycle,
    floorCents: ROW_FLOOR_CENTS,
    committee: r.committeeName,
    medianCents: comparison.medianCents,
  };
  if (group === 'house') {
    return { template: 'money.earmark_median_house', values };
  }
  if (group === 'senate_later') {
    return { template: 'money.earmark_median_senate_later', values };
  }
  const year = SENATE_YEAR.exec(group)?.[1];
  if (year !== undefined) {
    return {
      template: 'money.earmark_median_senate_year',
      values: { ...values, year: Number(year) },
    };
  }
  return null;
}
