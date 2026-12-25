import { roundHalfAwayFromZero } from '../../num/rounding.ts';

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

/** The same, without the decimal place of a whole percentage: "25%", and "25.5%". */
export function formatShare(basisPoints: number, locale: string): string {
  const tenths = roundHalfAwayFromZero(basisPoints / 10);
  return tenths % 10 === 0
    ? `${new Intl.NumberFormat(locale).format(tenths / 10)}%`
    : formatPercent(basisPoints, locale);
}
