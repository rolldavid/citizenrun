import { formatMoney, formatWholeMoney } from '../i18n/format/money.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { ImpactLevel } from '../scoring/impact-level.ts';

export type DealInput = {
  pay: {
    amountCents: number | null;
    period: 'year' | 'month' | 'meeting' | 'day' | null;
    kind: 'salary' | 'stipend' | 'per_meeting' | 'none' | null;
    benefits: readonly string[] | null;
    about: boolean;
  };
  hours: { perWeek: number | null; fullTime: boolean | null; about: boolean };
  // Null when the office has no issue with a relevance above 0.
  impact: { level: ImpactLevel | null; issueName: string | null } | null;
  votes: { value: number | null; about: boolean };
  /** A statutory pay maximum, said "up to" when the pay itself is not known (D-942 O-C, D-317). */
  payMax?: { cents: number; period: 'year' | 'month' | 'meeting' | 'day' } | null;
  /** The President's and the Vice President's electoral votes to win (D-943). */
  electoral?: { votesToWin: number } | null;
};

function assertNotNegative(value: number): void {
  if (!(value >= 0)) {
    throw new RangeError('A deal value is never negative.');
  }
}

/** The "up to" sentence of a pay maximum: never the pay itself (D-317). */
function payUpToLine(
  payMax: NonNullable<DealInput['payMax']>,
  t: TFunction,
  locale: string,
): string {
  assertNotNegative(payMax.cents);
  const amount = formatMoney(payMax.cents, locale);
  switch (payMax.period) {
    case 'year':
      return t('cards:deal.payUpToYear', { amount });
    case 'month':
      return t('cards:deal.payUpToMonth', { amount });
    case 'meeting':
      return t('cards:deal.payUpToMeeting', { amount });
    case 'day':
      return t('cards:deal.payUpToDay', { amount });
  }
}

function payLine(
  pay: DealInput['pay'],
  payMax: DealInput['payMax'],
  t: TFunction,
  locale: string,
): string {
  const { amountCents, period, about } = pay;
  if (pay.kind === 'none' || amountCents === 0) {
    return t('cards:deal.payNone');
  }
  if (amountCents === null) {
    return payMax === null || payMax === undefined
      ? t('cards:deal.payUnknown')
      : payUpToLine(payMax, t, locale);
  }
  assertNotNegative(amountCents);
  switch (period) {
    case 'year': {
      const amount = formatWholeMoney(amountCents, locale);
      if (pay.benefits !== null && pay.benefits.length > 0) {
        return about
          ? t('cards:deal.payYearBenefits_about', { amount })
          : t('cards:deal.payYearBenefits', { amount });
      }
      return about
        ? t('cards:deal.payYear_about', { amount })
        : t('cards:deal.payYear', { amount });
    }
    case 'month': {
      const amount = formatWholeMoney(amountCents, locale);
      return about
        ? t('cards:deal.payMonth_about', { amount })
        : t('cards:deal.payMonth', { amount });
    }
    case 'meeting': {
      const amount = formatWholeMoney(amountCents, locale);
      return about
        ? t('cards:deal.payMeeting_about', { amount })
        : t('cards:deal.payMeeting', { amount });
    }
    case 'day': {
      const amount = formatWholeMoney(amountCents, locale);
      return about ? t('cards:deal.payDay_about', { amount }) : t('cards:deal.payDay', { amount });
    }
    case null:
      // A known amount with no period is pay not known (L-deal-line).
      return t('cards:deal.payUnknown');
  }
}

function hoursLine(hours: DealInput['hours'], t: TFunction): string {
  if (hours.fullTime === true) {
    return t('cards:deal.fullTime');
  }
  if (hours.perWeek !== null) {
    assertNotNegative(hours.perWeek);
    return hours.about
      ? t('cards:deal.hours_about', { count: hours.perWeek })
      : t('cards:deal.hours', { count: hours.perWeek });
  }
  return t('cards:deal.hoursUnknown');
}

function impactLine(impact: NonNullable<DealInput['impact']>, t: TFunction): string {
  const { level, issueName } = impact;
  if (level === null) {
    return t('cards:deal.impactNone');
  }
  if (issueName === null) {
    throw new RangeError('An impact level needs its issue name.');
  }
  // The issue's stored name is data and is not translated.
  switch (level) {
    case 'high':
      return t('cards:deal.impactHigh', { issue: issueName });
    case 'medium':
      return t('cards:deal.impactMedium', { issue: issueName });
    case 'low':
      return t('cards:deal.impactLow', { issue: issueName });
  }
}

function votesLine(
  votes: DealInput['votes'],
  electoral: DealInput['electoral'],
  t: TFunction,
): string {
  if (electoral !== null && electoral !== undefined) {
    assertNotNegative(electoral.votesToWin);
    // An office won by electoral votes states them in place of any votes to win.
    return t('cards:deal.electoralVotes', { count: electoral.votesToWin });
  }
  if (votes.value === null) {
    return t('cards:deal.votesUnknown');
  }
  assertNotNegative(votes.value);
  // The count is passed as a number; the catalog's {{count, number}} formats it.
  return votes.about
    ? t('cards:deal.votes_about', { count: votes.value })
    : t('cards:deal.votes', { count: votes.value });
}

/**
 * The deal line's whole sentences, in order: pay, hours, impact (left out when `impact` is null)
 * and votes; a null value gives its not-known sentence. A pay not known with a maximum known reads
 * "up to" the maximum; an office won by electoral votes states them as its votes. RangeError for
 * a negative pay maximum, hours or votes value, or an impact level with no issue name.
 */
export function dealLine(input: DealInput, t: TFunction, locale: string): string[] {
  const lines = [payLine(input.pay, input.payMax, t, locale), hoursLine(input.hours, t)];
  if (input.impact !== null) {
    lines.push(impactLine(input.impact, t));
  }
  lines.push(votesLine(input.votes, input.electoral, t));
  return lines;
}
