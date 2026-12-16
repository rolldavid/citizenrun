import { clamp } from '../num/rounding.ts';

/** The pay factor of an unpaid seat (D-943). */
export const PAY_FACTOR_MIN = 0.5; // D-943: unpaid seat
/** The pay factor when pay is not known, as SCALE_UNKNOWN (D-943). */
export const PAY_FACTOR_UNKNOWN = 0.6; // D-943: pay not known, as SCALE_UNKNOWN
/** At or above this pay a year the factor is 1 (D-943). */
export const PAY_REF_DOLLARS = 200_000; // D-943: at or above this a year, factor 1

const CENTS_PER_DOLLAR = 100;
/** The span from an unpaid seat to the reference pay (L-pay-rank). */
const PAY_FACTOR_SPAN = 1 - PAY_FACTOR_MIN;

/** The pay a sort and the combined rank use, in whole cents a year, and whether it is the pay or the statutory "up to" maximum. */
export type PaySort = { cents: number | null; basis: 'annual' | 'up_to' | null };

/** The pay a sort and the combined rank use: annual pay, else the statutory yearly maximum ("up to"); an unpaid seat is 0 a year. */
export function paySort(
  payAnnualCents: number | null,
  payKind: string | null,
  payMaxAnnualCents: number | null,
): PaySort {
  if (payKind === 'none') {
    return { cents: 0, basis: 'annual' };
  }
  if (payAnnualCents !== null) {
    return { cents: payAnnualCents, basis: 'annual' };
  }
  if (payMaxAnnualCents !== null) {
    return { cents: payMaxAnnualCents, basis: 'up_to' };
  }
  return { cents: null, basis: null };
}

/** 0.5 for an unpaid seat up to 1 at $200,000 a year on a log scale; 0.6 when not known. RangeError for negative pay. */
export function payFactor(pay: PaySort): number {
  if (pay.cents === null) {
    return PAY_FACTOR_UNKNOWN;
  }
  if (!(pay.cents >= 0)) {
    throw new RangeError('Pay is never negative.');
  }
  const position = Math.log10(1 + pay.cents / CENTS_PER_DOLLAR) / Math.log10(1 + PAY_REF_DOLLARS);
  return PAY_FACTOR_MIN + PAY_FACTOR_SPAN * clamp(position, 0, 1);
}
