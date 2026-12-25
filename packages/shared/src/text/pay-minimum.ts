import { formatMoney } from '../i18n/format/money.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { OfficeSummary, PayMaxPeriod } from '../schemas/civic.ts';

/** The least the law lets an office pay, and what that is paid per. */
export type PayMinimum = { cents: number; period: PayMaxPeriod };

/** What decides whether a minimum is said. An older server's answer lacks the minimum's two fields. */
export type PayMinimumInput = Pick<
  OfficeSummary,
  'payKind' | 'payAnnualCents' | 'payAmountCents' | 'payMaxCents'
> &
  Partial<Pick<OfficeSummary, 'payMinCents' | 'payMinPeriod'>>;

/**
 * The legal minimum an office is shown with, or null (D-1111). A known pay, an unpaid seat or a
 * maximum always wins over it, and a minimum of nothing says nothing. It is never the pay: no sort,
 * filter, rank, count or deal line reads it.
 */
export function payMinimum(office: PayMinimumInput): PayMinimum | null {
  const { payMinCents: cents, payMinPeriod: period } = office;
  if (
    office.payKind === 'none' ||
    office.payAnnualCents !== null ||
    office.payAmountCents !== null ||
    office.payMaxCents !== null ||
    typeof cents !== 'number' ||
    cents <= 0 ||
    period === null ||
    period === undefined
  ) {
    return null;
  }
  return { cents, period };
}

/** The minimum as a whole sentence, which stands after the pay's own "not known yet". */
export function payMinimumSentence(minimum: PayMinimum, t: TFunction, locale: string): string {
  const amount = formatMoney(minimum.cents, locale);
  switch (minimum.period) {
    case 'year':
      return t('cards:payMinimum.year', { amount });
    case 'month':
      return t('cards:payMinimum.month', { amount });
    case 'meeting':
      return t('cards:payMinimum.meeting', { amount });
    case 'day':
      return t('cards:payMinimum.day', { amount });
  }
}
