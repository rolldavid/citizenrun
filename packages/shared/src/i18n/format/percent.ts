import { roundHalfAwayFromZero } from '../../num/rounding.ts';
import type { TFunction } from './t-function.ts';

/** Basis points as a percentage with one decimal place, rounded half away from zero (L-rounding). */
export function formatPercent(basisPoints: number, locale: string): string {
  // Basis points / 10 are tenths of a percent; rounding those whole keeps 2665 from 26.649999.
  const percent = roundHalfAwayFromZero(basisPoints / 10) / 10;
  const number = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    useGrouping: true,
  }).format(percent);
  return `${number}%`;
}

/** One tenth of a percent, the least a share is written as. */
const LEAST_BP = 10;
/** The most a share below the whole is written as: 99.9%. */
const MOST_BP = 9_990;
const WHOLE_BP = 10_000;

/**
 * The same, without the decimal place of a whole percentage: "25%", and "25.5%". A share above none
 * that rounds to 0 is "under 0.1%", and one below the whole never reads "100%". `place` is where in
 * its sentence it stands.
 */
export function formatShare(
  basisPoints: number,
  locale: string,
  t: TFunction,
  place: 'start' | 'within' = 'within',
): string {
  const tenths = roundHalfAwayFromZero(basisPoints / 10);
  if (basisPoints > 0 && tenths === 0) {
    const share = formatPercent(LEAST_BP, locale);
    return place === 'start'
      ? t('common:share.underStart', { share })
      : t('common:share.under', { share });
  }
  if (basisPoints < WHOLE_BP && tenths >= WHOLE_BP / 10) {
    return formatPercent(MOST_BP, locale);
  }
  return tenths % 10 === 0
    ? `${new Intl.NumberFormat(locale).format(tenths / 10)}%`
    : formatPercent(basisPoints, locale);
}
