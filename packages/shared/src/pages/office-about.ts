import { assertNever } from '../errors.ts';
import { formatCompact } from '../i18n/format/compact.ts';
import { formatWholeMoney } from '../i18n/format/money.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import { roundDiv } from '../num/rounding.ts';
import type { LocalSetBy } from '../bundle/schemas.ts';
import type { FieldMeta, OfficeDetail } from '../schemas/index.ts';
import { filledAt } from '../text/filled-at.ts';
import { payMinimum } from '../text/pay-minimum.ts';
import { paySetByFallback } from '../text/pay-set-by.ts';
import { officeDepthOf } from './depth.ts';
import type { OfficeDepth, Proof } from './depth.types.ts';
import { toDisplayValue } from './display-value.ts';
import type { DisplayValue } from './display-value.ts';
import { OFFICE_TEST_IDS } from './office-test-ids.ts';
import type { PageCtx } from './words.ts';

// What an office does, what it pays and how long its term is, in words.

/** A fact of the page with the key it is listed by. */
export type Fact = {
  key: string;
  label: string;
  value: DisplayValue;
  /** The caption under the value: its period, what it counts. */
  line?: string | null;
  /** "up to" or "at least" before a figure that is a limit the law sets and not the pay. */
  qualifier?: 'upTo' | 'atLeast';
  testID: string;
};

export type PayPeriod = NonNullable<OfficeDetail['payPeriod']>;

/** From this many cents the pay figure is written compact, and from this many the budget is. */
const PAY_COMPACT_FROM_CENTS = 10_000_000;

export const CENTS_PER_DOLLAR = 100;

/**
 * Whether the page may state a value: its sources agree on it. Where they do not, the page says
 * nothing of it and never picks one (D-1175).
 */
export function agreed(proof: Proof | null | undefined): boolean {
  return proof === null || proof === undefined || (proof.conflict?.length ?? 0) === 0;
}

export function factOf(field: string, label: string, value: DisplayValue): Fact {
  return { key: field, label, value, testID: `${OFFICE_TEST_IDS.field}-${field}` };
}

/** Words drawn as written. "About" stands before a number, never before a sentence, a name or a date. */
export function words(text: string | null): DisplayValue {
  return { text, about: false };
}

/**
 * What the office pays, as one fact: the amount with its period under it, or the word for an unpaid
 * office. Where only a limit the law sets is known, that figure with "up to" or "at least" before it:
 * never as the pay (D-317). Null where neither is known, or its sources do not agree.
 */
export function presentPayFact(
  office: OfficeDetail & { readonly paySetBy?: LocalSetBy | null | undefined },
  t: TFunction,
  ctx: PageCtx,
  depth: OfficeDepth = officeDepthOf(office),
): Fact | null {
  const testID = `${OFFICE_TEST_IDS.field}-payAmountCents`;
  const base = { key: 'payAmountCents', label: t('cards:fact.pay'), testID };
  if (office.payKind === 'none') {
    return agreed(depth.proofs['payKind'])
      ? { ...base, value: words(t('office:pay.unpaid')) }
      : null;
  }
  const pay = payOf(office);
  if (pay.cents !== null) {
    return agreed(depth.proofs[pay.field])
      ? {
          ...base,
          value: toDisplayValue({ value: pay.cents, meta: pay.proof }, (cents) =>
            formatPayFigure(cents, t, ctx),
          ),
          line: payCaption(office, pay.period, t),
        }
      : null;
  }
  const max = payMaxOf(depth);
  if (max !== null) {
    return agreed(max.proof)
      ? {
          ...base,
          value: words(formatPayFigure(max.cents, t, ctx)),
          qualifier: 'upTo',
          line:
            max.period === null
              ? t('office:pay.upToCaptionNoPeriod')
              : t('office:pay.upToCaption', { period: payPeriodLabel(max.period, t) }),
        }
      : null;
  }
  const min = payMinimum(office);
  if (min !== null && agreed(depth.proofs['payMinCents'])) {
    return {
      ...base,
      testID: `${OFFICE_TEST_IDS.field}-payMinCents`,
      value: words(formatPayFigure(min.cents, t, ctx)),
      qualifier: 'atLeast',
      line: t('office:pay.atLeastCaption', { period: payPeriodLabel(min.period, t) }),
    };
  }
  const setByLine = paySetByFallback(office);
  if (setByLine !== null && agreed(depth.proofs['paySetBy'])) {
    return {
      ...base,
      testID: `${OFFICE_TEST_IDS.field}-paySetBy`,
      value: words(setByLine),
    };
  }
  return null;
}

/** What stands under the pay: its period, and that benefits come with it. */
function payCaption(office: OfficeDetail, period: PayPeriod | null, t: TFunction): string | null {
  if (period === null) {
    return null;
  }
  const label = payPeriodLabel(period, t);
  return (office.benefits?.length ?? 0) > 0
    ? t('office:lead.payAndBenefits', { period: label })
    : label;
}

export type Pay = {
  cents: number | null;
  period: PayPeriod | null;
  /** The field whose proof stands behind the amount. */
  field: 'payAmountCents' | 'payAnnualCents';
  proof: FieldMeta | null;
};

/**
 * The pay the page states: the amount with its own period, else the yearly figure. A yearly figure
 * also stands in for an amount whose period is not known, so no amount is given a period it was
 * not sent with.
 */
export function payOf(office: OfficeDetail): Pay {
  const { payAmountCents, payAnnualCents, payPeriod, fieldMeta } = office;
  if (payAmountCents !== null && (payPeriod !== null || payAnnualCents === null)) {
    return {
      cents: payAmountCents,
      period: payPeriod,
      field: 'payAmountCents',
      proof: fieldMeta.payAmountCents ?? null,
    };
  }
  if (payAnnualCents !== null) {
    return {
      cents: payAnnualCents,
      period: 'year',
      field: 'payAnnualCents',
      proof: fieldMeta.payAnnualCents ?? null,
    };
  }
  return { cents: null, period: null, field: 'payAmountCents', proof: null };
}

/** The most the law allows the office to be paid, where that is known (D-942 O-C). */
export function payMaxOf(
  depth: OfficeDepth,
): { cents: number; period: PayPeriod | null; proof: Proof | null } | null {
  const { max, maxPeriod } = depth.pay;
  return max.value === null ? null : { cents: max.value, period: maxPeriod, proof: max.proof };
}

/** The line of an office only the members of a body vote for; null for every other. */
export function presentMembersLine(
  office: Pick<OfficeDetail, 'electorate'>,
  t: TFunction,
): string | null {
  return office.electorate === 'members' ? t('office:electorate.members') : null;
}

/** A sum of money in whole dollars, compact: "$174K". */
export function compactMoney(cents: number, t: TFunction, ctx: PageCtx): string {
  return t('office:money.compact', {
    amount: formatCompact(roundDiv(cents, CENTS_PER_DOLLAR), ctx.locale, t),
  });
}

/** The pay figure: whole below $100,000, compact from there, so it fits the narrowest measure. */
export function formatPayFigure(cents: number, t: TFunction, ctx: PageCtx): string {
  return cents < PAY_COMPACT_FROM_CENTS
    ? formatWholeMoney(cents, ctx.locale)
    : compactMoney(cents, t, ctx);
}

export function payPeriodLabel(period: PayPeriod | null, t: TFunction): string {
  switch (period) {
    case 'year':
      return t('office:pay.periodYear');
    case 'month':
      return t('office:pay.periodMonth');
    case 'meeting':
      return t('office:pay.periodMeeting');
    case 'day':
      return t('office:pay.periodDay');
    case null:
      return t('office:pay.label');
    default:
      return assertNever(period);
  }
}

/** The length of a term as a fact; null where it is not known, or its sources do not agree. */
function termFact(office: OfficeDetail, depth: OfficeDepth, t: TFunction): Fact | null {
  if (office.termYears === null || !agreed(depth.proofs['termYears'])) {
    return null;
  }
  return factOf(
    'termYears',
    t('office:field.termYears'),
    toDisplayValue({ value: office.termYears, meta: office.fieldMeta.termYears ?? null }, (count) =>
      t('office:pay.termValue', { count }),
    ),
  );
}

export type AboutProps = {
  /** What the office does, in the first sentence on file of what it controls; null where none is. */
  description: string | null;
  /** How a party seat is filled where nobody files for it; null for every other seat. */
  filled: string | null;
  /** The pay and the term, as far as they are known. */
  facts: Fact[];
  /** Who may vote, where that is not everybody; null elsewhere. */
  members: string | null;
};

/** Below the first view: one sentence of what the office does, then its pay and its term. */
export function presentAbout(
  office: OfficeDetail,
  t: TFunction,
  ctx: PageCtx,
  depth: OfficeDepth = officeDepthOf(office),
): AboutProps {
  const description = office.powers.map((power) => power.description).find((text) => text !== '');
  const at = filledAt(office);
  let filled: string | null = null;
  if (at !== null) {
    filled =
      at === 'caucus' ? t('office:partySelection.caucus') : t('office:partySelection.partyMeeting');
  }
  return {
    description: description ?? null,
    filled,
    members: presentMembersLine(office, t),
    facts: [presentPayFact(office, t, ctx, depth), termFact(office, depth, t)].filter(
      (each): each is Fact => each !== null,
    ),
  };
}
