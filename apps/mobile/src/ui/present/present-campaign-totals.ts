import { formatDate, formatMoney, formatShare } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import type { CampaignTotalsProps } from '@/ui/components/campaign-totals';
import type { SetFigure } from '@/ui/components/figure-set';
import type { MoneyFact, MoneyFactsProps } from '@/ui/components/money-facts';
import type { SourceLineProps } from '@/ui/components/source-line';

import type { CampaignMoneyShape, CashShape } from './present-campaign-money';
import type { FundingT, PresentCtx } from './present-funding';
import { presentLine } from './present-line';
import { presentSourceLine } from './present-money-depth';

/** What a campaign's own summary says beside what it raised; every amount null when not given. */
export type CampaignFiguresShape = {
  spentCents: number | null;
  cashCents: number | null;
  /** The campaign filed its cash as below zero, so there is no amount and it is not unknown. */
  cashBelowZero: boolean;
  debtsCents: number | null;
  /** The day the cash and the debts are of. */
  balancesAsOf: string | null;
};

/** What this presenter reads of a period's own totals. The API's campaign totals are one. */
export type CampaignTotalsShape = CampaignFiguresShape & {
  coveredFrom: string | null;
  loansRepaidCents: number | null;
  homeStateShareBp: number | null;
  homeDistrictShareBp: number | null;
  districtUnsureShareBp: number | null;
};

const NOTHING_OF_THEIR_OWN = 'money.own_money_none';

/** A group of facts; none where nothing of it is known. */
export function factGroup(
  id: string,
  heading: string | null,
  facts: readonly (MoneyFact | null)[],
): MoneyFactsProps['groups'][number][] {
  const known = facts.filter((fact) => fact !== null);
  return known.length === 0 ? [] : [{ id, heading, facts: known }];
}

/**
 * The money of one campaign at a glance: what was raised, what was spent and what was left, the debts
 * only where there are any, and the day of the reports once; a state's list has none, for its day is
 * the one of the last gift. Everything else is behind it, by what a person asks:
 * where the money came from, the person's own money, what is owed; then the sentences and pages it was
 * read from. What was spent is the campaign's own total, or, where that is not known, what its
 * itemized payments add up to, which says so. Nothing is added up here.
 */
export function presentCampaignTotals(
  period: CampaignMoneyShape & {
    through: string | null;
    totals?: CampaignTotalsShape | null | undefined;
    /** The person has several campaigns, and nothing says which of them the money is of. */
    severalCampaigns?: boolean | null | undefined;
  },
  t: FundingT,
  ctx: PresentCtx,
  bind: {
    /** Null where the total is only said in a sentence, elsewhere. */
    raised: { label: string; value: string | null } | null;
    level: 'federal' | 'state' | 'local';
    /** The parts of what was raised that were sent as amounts. */
    parts: readonly { id: 'committees' | 'individuals'; cents: number | null }[];
    totalCents: number | null;
    /** The sentences the total was sent in. */
    lines: readonly string[];
    /** What is said where the reports state another total; it is never a press away. */
    conflict: string | null;
    cash: CashShape | null;
    /** What the itemized payments leave out, said where they stand for what was spent. */
    spendingLines: readonly string[];
    sources: readonly (SourceLineProps | null)[];
    testID: string;
  },
): CampaignTotalsProps {
  const money = (cents: number): string => formatMoney(cents, ctx.locale);
  const day = (date: string): string => formatDate(date, ctx.locale, 'medium');
  const share = (bp: number): string => formatShare(bp, ctx.locale, t as unknown as TFunction);
  const totals = period.totals ?? null;
  const { through } = period;
  const reportDay = bind.level === 'federal' ? through : null;

  const itemized = period.ownSpending ?? null;
  const spentWhole = totals?.spentCents ?? null;
  const spentCents = spentWhole ?? itemized?.totalCents ?? null;
  const spentThrough = spentWhole === null ? (itemized?.through ?? null) : through;
  const ofItemized = spentWhole === null && itemized !== null;
  // The summary's own cash stands before the one kept with the office held, which is of one day.
  const ownCash = totals?.cashCents ?? null;
  // Nothing is said of a cash filed below zero, and no other day's amount stands for it.
  const overdrawn = totals?.cashBelowZero === true;
  const cashCents = overdrawn ? null : (ownCash ?? bind.cash?.cents ?? null);
  const cashDay = ownCash === null ? (bind.cash?.asOf ?? null) : (totals?.balancesAsOf ?? null);

  const figure = (
    id: string,
    label: string,
    cents: number | null,
    of: string | null,
  ): SetFigure => {
    const value = cents === null ? null : money(cents);
    return {
      id,
      label,
      value,
      // The block says one day; an amount of another day says its own.
      detail: value === null || of === null ? null : of,
      said:
        value === null
          ? null
          : [t('funding:ui.history.said', { label, value }), ...(of === null ? [] : [of])].join(
              ' ',
            ),
    };
  };
  const beside: SetFigure[] =
    spentCents === null && cashCents === null
      ? []
      : [
          figure(
            'spent',
            ofItemized ? t('funding:ui.campaign.spent') : t('funding:ui.glance.spent'),
            spentCents,
            spentThrough === null || spentThrough === through
              ? null
              : t('funding:ui.campaign.through', { date: day(spentThrough) }),
          ),
          ...(overdrawn
            ? []
            : [
                figure(
                  'cash',
                  t('funding:ui.campaign.cash'),
                  cashCents,
                  cashDay === null || cashDay === reportDay
                    ? null
                    : t('funding:ui.campaign.on', { date: day(cashDay) }),
                ),
              ]),
        ];

  // Of a person with several campaigns a zero may be of one of them alone, so none is said.
  const several = period.severalCampaigns === true;
  const debts = totals?.debtsCents ?? null;
  const own = period.ownMoney ?? null;
  const ownLine = own === null ? null : presentLine(own.line, t);
  const ownNone = own?.line.template === NOTHING_OF_THEIR_OWN;
  const repaid = totals?.loansRepaidCents ?? null;
  const said = (cents: number | null): string | null => (cents === null ? null : money(cents));
  const amount = (id: string, label: string, cents: number | null): MoneyFact | null =>
    cents === null || (several && cents === 0) ? null : { id, label, value: money(cents) };
  const ofOwn = (id: string, label: string, cents: number | null): MoneyFact | null =>
    several ? amount(id, label, cents) : { id, label, value: said(cents) };
  const ofGifts = (unsure: number | null): string =>
    unsure === null || unsure === 0
      ? t('funding:ui.glance.ofNamed')
      : t('funding:ui.glance.ofNamedUnsure', { share: share(unsure) });

  const groups = [
    ...factGroup('from', t('funding:ui.glance.from'), [
      ...bind.parts.map(({ id, cents }): MoneyFact => {
        const { totalCents } = bind;
        const ofTotal =
          id !== 'committees' || cents === null || cents < 0 || !totalCents || cents > totalCents
            ? null
            : share(Math.round((cents * 10_000) / totalCents));
        return {
          id,
          label:
            id === 'committees'
              ? t('funding:ui.glance.committees')
              : t('funding:ui.lead.namedGifts'),
          value: cents === null ? null : money(cents),
          note: ofTotal === null ? null : t('funding:ui.glance.ofTotal', { share: ofTotal }),
          testID: id === 'committees' ? 'funding.from-committees' : 'funding.from-individuals',
        };
      }),
      totals === null || totals.homeStateShareBp === null
        ? null
        : {
            id: 'homeState',
            label: t('funding:ui.glance.homeState'),
            value: share(totals.homeStateShareBp),
            note: ofGifts(null),
          },
      totals === null || totals.homeDistrictShareBp === null
        ? null
        : {
            id: 'homeDistrict',
            label: t('funding:ui.glance.homeDistrict'),
            value: share(totals.homeDistrictShareBp),
            note: ofGifts(totals.districtUnsureShareBp),
          },
    ]),
    ...factGroup('own', t('funding:ui.glance.own'), [
      ...(own === null || ownNone
        ? []
        : [
            ofOwn('given', t('funding:ui.glance.given'), own.givenCents),
            ofOwn('lent', t('funding:ui.glance.lent'), own.lentCents),
          ]),
      // Nothing paid back is news only beside a loan.
      repaid === 0 && (own?.lentCents ?? 0) === 0
        ? null
        : amount('repaid', t('funding:ui.glance.repaid'), repaid),
    ]),
    // A debt is said in the open, over these; that there is none is said here alone.
    ...factGroup('owes', t('funding:ui.glance.owesHead'), [
      debts === 0 ? amount('debts', t('funding:ui.glance.debts'), debts) : null,
    ]),
  ];
  const coveredFrom = totals?.coveredFrom ?? null;
  const lines = [
    ...bind.lines,
    ...(ofItemized ? bind.spendingLines : []),
    ...(ownLine === null ? [] : [ownLine]),
    ...(coveredFrom === null ? [] : [t('funding:ui.glance.begins', { date: day(coveredFrom) })]),
  ];
  const sources = [
    ...bind.sources,
    ownCash !== null || overdrawn || bind.cash === null
      ? null
      : presentSourceLine(bind.cash.sourceUrl, t, `${bind.testID}-cash-source`, 'cash'),
  ].filter((source) => source !== null);
  return {
    raised: bind.raised,
    beside,
    lines: [
      ...(bind.conflict === null ? [] : [bind.conflict]),
      ...(several ? [t('funding:ui.glance.someMissing')] : []),
      ...(debts === null || debts === 0
        ? []
        : [
            several
              ? t('funding:ui.glance.owesSeveral', { amount: money(debts) })
              : t('funding:ui.glance.owes', { amount: money(debts) }),
          ]),
      ...(beside.length > 0 || bind.raised === null || bind.raised.value === null
        ? []
        : [overdrawn ? t('funding:ui.glance.spendingNotKnown') : t('funding:ui.glance.notKnown')]),
    ],
    day: reportDay === null ? null : t('funding:ui.glance.day', { date: day(reportDay) }),
    detail:
      groups.length === 0 && lines.length === 0 && sources.length === 0
        ? null
        : {
            groups,
            lines,
            sources,
            labels: { open: t('funding:ui.glance.open'), close: t('funding:ui.glance.close') },
          },
    testID: bind.testID,
  };
}
