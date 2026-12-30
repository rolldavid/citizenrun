import { formatDate, formatMoney, formatNumber, formatShare } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { cycleLabel, SMALL_DONOR_LIMIT_CENTS } from '@citizenrun/shared/funding';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { SetFigure } from '@/ui/components/figure-set';
import type { GiftFiguresProps } from '@/ui/components/gift-figures';
import type { MoneyHistoryEntryProps, MoneyHistoryProps } from '@/ui/components/money-history';
import type { OutsideKind, OutsideTotalsProps } from '@/ui/components/outside-totals';

import type { FundingT, PresentCtx } from './present-funding';
import { presentLine, presentLines } from './present-line';

// The depth of campaign money (D-1117): gift figures, small donors, outside spending, every period on
// record and the race. Every figure is one that was sent. Nothing is added, compared or ranked here.

/** What these presenters read of a total of outside spending. The API's total is one. */
export type OutsideTotalShape = {
  channel: string;
  position: 'support' | 'oppose' | null;
  cents: number;
  line: RenderedLine;
};

/** What these presenters read of a period's gifts and small donors. The API's period is one. */
export type GiftsShape = {
  gifts?: {
    giftCount: number;
    averageCents: number;
    medianCents: number;
    lines: { donors: RenderedLine; average: RenderedLine; covered: RenderedLine };
  } | null;
  smallDonors?: { cents: number; shareBp: number | null; line: RenderedLine } | null;
};

/** What these presenters read of a period on record. The API's history entry is one. */
export type HistoryEntryShape = {
  scope: string;
  level: 'federal' | 'state' | 'local';
  scopeName: string | null;
  cycle: number;
  from: string | null;
  to: string | null;
  through: string | null;
  office: { title: string; slug: string } | null;
  coverage: string;
  coverageLine: RenderedLine | null;
  raisedCents: number | null;
  raisedNotKnown: RenderedLine | null;
  /** The total may not hold every campaign of the person; an older answer does not say. */
  severalCampaigns?: boolean | undefined;
  smallDonors: { cents: number; shareBp: number | null } | null;
  gifts: { giftCount: number; averageCents: number; covered: RenderedLine } | null;
  outside: readonly Omit<OutsideTotalShape, 'line'>[];
};

/** The campaign period an amount is of. Outside the federal level `cycle` is an election year. */
export type PeriodShape = {
  level: 'federal' | 'state' | 'local';
  cycle: number;
  from?: string | null | undefined;
  to?: string | null | undefined;
};

/** The order the sides of a kind stand in, everywhere. */
const SIDES: readonly string[] = ['support', 'oppose', 'none'];
/** What every sentence of a period nobody filed a report for starts with. */
export const NO_REPORT = 'money.no_report_';

/** A period's days as people write them; the server sends a calendar date. */
function day(date: string, ctx: PresentCtx): string {
  return formatDate(date, ctx.locale, 'medium');
}

/**
 * The name of a period. Two-year periods are the federal ones: a state's or a place's period is its
 * own days, of any length, and where those are not sent the year of its election, which may be odd.
 */
export function periodName(period: PeriodShape, t: FundingT, ctx: PresentCtx): string {
  if (period.level === 'federal') {
    return cycleLabel(period.cycle);
  }
  const { from, to } = period;
  return typeof from === 'string' && typeof to === 'string'
    ? t('funding:ui.outside.span', { from: day(from, ctx), to: day(to, ctx) })
    : t('funding:ui.outside.year', { year: period.cycle });
}

/** Small-donor money and the gift figures of a period; null when neither is known. */
export function presentGiftFigures(
  period: GiftsShape,
  t: FundingT,
  ctx: PresentCtx,
  testID: string,
): { props: GiftFiguresProps | null; dropped: number } {
  const small = period.smallDonors ?? null;
  const gifts = period.gifts ?? null;
  const smallLine = small === null ? null : presentLine(small.line, t);
  const lines =
    gifts === null
      ? { texts: [], dropped: 0 }
      : presentLines([gifts.lines.donors, gifts.lines.covered], t);
  const dropped = lines.dropped + (small !== null && smallLine === null ? 1 : 0);
  // A figure never stands without the words that say what it is of.
  const smallDonors =
    small === null || smallLine === null
      ? null
      : {
          label: t('funding:ui.gifts.smallDonors'),
          figure: formatMoney(small.cents, ctx.locale),
          share:
            small.shareBp === null
              ? null
              : {
                  of: small.shareBp / 10_000,
                  label: t('funding:ui.gifts.ofIndividuals', {
                    share: formatShare(
                      small.shareBp,
                      ctx.locale,
                      t as unknown as TFunction,
                      'start',
                    ),
                  }),
                },
          line: smallLine,
        };
  const giftProps =
    gifts === null || lines.dropped > 0
      ? null
      : {
          figures: [
            figure(
              'count',
              t('funding:ui.gifts.count'),
              formatNumber(gifts.giftCount, ctx.locale),
              t,
            ),
            figure(
              'average',
              t('funding:ui.gifts.average'),
              formatMoney(gifts.averageCents, ctx.locale),
              t,
            ),
            figure(
              'median',
              t('funding:ui.gifts.median'),
              formatMoney(gifts.medianCents, ctx.locale),
              t,
            ),
          ],
          lines: lines.texts,
        };
  return {
    props:
      smallDonors === null && giftProps === null ? null : { smallDonors, gifts: giftProps, testID },
    dropped,
  };
}

/** A small figure whose spoken sentence is its label and its value. */
function figure(id: string, label: string, value: string, t: FundingT): SetFigure {
  return { id, label, value, said: t('funding:ui.history.said', { label, value }) };
}

type KindId = 'independent' | 'independentSoFar' | 'members' | 'naming';

/** The kind a channel is of; null for one this build does not know. */
function kindOf(channel: string): KindId | null {
  switch (channel) {
    case 'ie_support':
    case 'ie_oppose':
      return 'independent';
    case 'state_ie':
      return 'independentSoFar';
    case 'comm_cost_support':
    case 'comm_cost_oppose':
      return 'members';
    case 'ec':
      return 'naming';
    default:
      return null;
  }
}

function kindLabel(kind: KindId, t: FundingT): string {
  switch (kind) {
    case 'independent':
      return t('funding:ui.outside.independent');
    case 'independentSoFar':
      return t('funding:ui.outside.independentSoFar');
    case 'members':
      return t('funding:ui.outside.members');
    case 'naming':
      return t('funding:ui.outside.naming');
  }
}

function sideLabel(position: 'support' | 'oppose' | null, t: FundingT): string {
  switch (position) {
    case 'support':
      return t('funding:ui.outside.for');
    case 'oppose':
      return t('funding:ui.outside.against');
    case null:
      return t('funding:ui.outside.noSide');
  }
}

/** The period a total's own sentence names: a cycle, an election year or a state's days. */
function periodOf(line: RenderedLine | null, t: FundingT, ctx: PresentCtx): string | null {
  const { cycle, year, from, to } = line?.values ?? {};
  if (typeof cycle === 'number') {
    return cycleLabel(cycle);
  }
  // The days first, as the total's own sentence has them.
  if (typeof from === 'string' && typeof to === 'string') {
    return t('funding:ui.outside.span', { from: day(from, ctx), to: day(to, ctx) });
  }
  return typeof year === 'number' ? t('funding:ui.outside.year', { year }) : null;
}

/**
 * The totals by kind, for before against. Kinds stand in the order sent, and a side with no total has
 * no place: it is never said that nothing was spent. `named` is the period of totals sent with no
 * line of their own.
 */
export function presentOutsideKinds(
  totals: readonly (Omit<OutsideTotalShape, 'line'> & { line?: RenderedLine })[],
  t: FundingT,
  ctx: PresentCtx,
  named: string | null = null,
): { kinds: OutsideKind[]; dropped: number } {
  let dropped = 0;
  const kinds = new Map<KindId, { label: string; sides: SetFigure[] }>();
  for (const total of totals) {
    const kind = kindOf(total.channel);
    const said = total.line === undefined ? undefined : presentLine(total.line, t);
    if (kind === null || said === null) {
      dropped += 1;
      continue;
    }
    const name = kindLabel(kind, t);
    const period = periodOf(total.line ?? null, t, ctx) ?? named;
    const held = kinds.get(kind) ?? {
      label: period === null ? name : t('funding:ui.outside.period', { kind: name, period }),
      sides: [],
    };
    const side = sideLabel(total.position, t);
    const amount = formatMoney(total.cents, ctx.locale);
    held.sides.push({
      id: total.position ?? 'none',
      label: side,
      value: amount,
      said: said ?? t('funding:ui.outside.said', { kind: name, side, amount }),
    });
    kinds.set(kind, held);
  }
  const place = (side: { id: string }): number => SIDES.indexOf(side.id);
  return {
    kinds: [...kinds].map(([id, { label, sides }]) => ({
      id,
      label,
      sides: [...sides].sort((a, b) => place(a) - place(b)),
    })),
    dropped,
  };
}

/**
 * How long the bar of each side is against the larger side of its own kind, by kind and side. A kind
 * with one side has none: there is nothing to compare it with, and no kind is set against another.
 */
export function outsideShares(
  totals: readonly Omit<OutsideTotalShape, 'line'>[] | undefined,
): (kind: string, side: string) => number | null {
  const kinds = new Map<string, { side: string; cents: number }[]>();
  for (const { channel, position, cents } of totals ?? []) {
    const kind = kindOf(channel);
    if (kind !== null) {
      kinds.set(kind, [...(kinds.get(kind) ?? []), { side: position ?? 'none', cents }]);
    }
  }
  return (kind, side) => {
    const sides = kinds.get(kind) ?? [];
    const cents = sides.find((each) => each.side === side)?.cents;
    const largest = Math.max(0, ...sides.map((each) => each.cents));
    return sides.length < 2 || cents === undefined || largest === 0 ? null : cents / largest;
  };
}

/** A period's outside spending as a block of its own; null with no total sent. */
export function presentOutsideTotals(
  totals: readonly OutsideTotalShape[] | undefined,
  t: FundingT,
  ctx: PresentCtx,
  testID: string,
): { props: OutsideTotalsProps | null; dropped: number } {
  const { kinds, dropped } = presentOutsideKinds(totals ?? [], t, ctx);
  return {
    props:
      kinds.length === 0
        ? null
        : {
            title: t('funding:ui.outside.title'),
            note: t('funding:ui.outside.note'),
            kinds,
            testID,
          },
    dropped,
  };
}

/** Where a period was run: the federal level, or the state or the place by its name. */
export function placeOf(
  entry: {
    scope: string;
    level: 'federal' | 'state' | 'local';
    scopeName?: string | null | undefined;
  },
  t: FundingT,
): string {
  switch (entry.level) {
    case 'federal':
      return t('funding:ui.level.federal');
    case 'state':
      return (
        entry.scopeName ??
        t(`common:state.${entry.scope.toLowerCase()}`, {
          defaultValue: t('funding:ui.level.state'),
        })
      );
    case 'local':
      return entry.scopeName ?? t('funding:ui.level.local');
  }
}

/** What the amount of a period is. A state's total is not "raised", and its heading has its days. */
function amountLine(entry: HistoryEntryShape, t: FundingT, ctx: PresentCtx): string {
  if (entry.level === 'federal') {
    return entry.through === null
      ? t('funding:ui.history.raised')
      : t('funding:ui.history.raisedThrough', { date: day(entry.through, ctx) });
  }
  return t('funding:ui.history.contributions');
}

/** The period a page shows over its history, and the total that stands there. */
export type ShownPeriod = {
  scope: string;
  cycle: number;
  /** Null where no total stands. */
  cents: number | null;
};

function presentEntry(
  entry: HistoryEntryShape,
  t: FundingT,
  ctx: PresentCtx,
  isAbove: boolean,
  testID: string,
): { props: MoneyHistoryEntryProps; dropped: number } {
  const covered = entry.coverage === 'covered';
  let dropped = 0;
  const text = (line: RenderedLine | null): string | null => {
    const rendered = line === null ? null : presentLine(line, t);
    dropped += line !== null && rendered === null ? 1 : 0;
    return rendered;
  };
  // Why there is no report is said; that a total is not known is not.
  const reason = covered ? entry.raisedNotKnown : entry.coverageLine;
  const first =
    covered && entry.raisedCents !== null
      ? amountLine(entry, t, ctx)
      : reason?.template.startsWith(NO_REPORT) === true
        ? text(reason)
        : null;
  const heading = t('funding:ui.history.heading', {
    period: periodName(entry, t, ctx),
    place: placeOf(entry, t),
  });
  const amount =
    covered && entry.raisedCents !== null ? formatMoney(entry.raisedCents, ctx.locale) : null;
  const head = {
    id: `${entry.scope}:${String(entry.cycle)}`,
    heading,
    amount,
    outsideLabel: t('funding:ui.history.byOthers'),
    testID,
  };
  if (isAbove) {
    return {
      props: {
        ...head,
        shownAbove: t('funding:ui.history.shownAbove'),
        office: null,
        lines: [],
        figures: [],
        covered: null,
        outside: [],
      },
      dropped,
    };
  }
  const figures: SetFigure[] = [];
  const small = entry.smallDonors;
  if (small !== null) {
    const label = t('funding:ui.history.smallDonors');
    const amountGiven = formatMoney(small.cents, ctx.locale);
    const { shareBp } = small;
    if (shareBp === null) {
      figures.push(figure('small', label, amountGiven, t));
    } else {
      const share = (place: 'start' | 'within'): string =>
        formatShare(shareBp, ctx.locale, t as unknown as TFunction, place);
      figures.push({
        id: 'small',
        label,
        value: amountGiven,
        detail: t('funding:ui.gifts.ofIndividuals', { share: share('start') }),
        said: t('funding:ui.history.smallDonorsSaid', {
          amount: amountGiven,
          share: share('within'),
        }),
      });
    }
  }
  const gifts = entry.gifts;
  const giftsCovered = text(gifts?.covered ?? null);
  if (gifts !== null && giftsCovered !== null) {
    figures.push(
      figure('gifts', t('funding:ui.history.gifts'), formatNumber(gifts.giftCount, ctx.locale), t),
      figure(
        'average',
        t('funding:ui.history.average'),
        formatMoney(gifts.averageCents, ctx.locale),
        t,
      ),
    );
  }
  const outside = presentOutsideKinds(
    entry.outside,
    t,
    ctx,
    // The days of a state's or a place's period are those of the money raised, so its spending is
    // named by the election.
    entry.level === 'federal' ? null : t('funding:ui.outside.year', { year: entry.cycle }),
  );
  dropped += outside.dropped;
  return {
    props: {
      ...head,
      shownAbove: null,
      office:
        entry.office === null
          ? null
          : {
              title: entry.office.title,
              href: `/office/${entry.office.slug}`,
              testID: `${testID}-office`,
            },
      lines: [
        ...(first === null ? [] : [first]),
        ...(amount !== null && entry.severalCampaigns === true
          ? [t('funding:ui.glance.someMissing')]
          : []),
      ],
      figures,
      covered: giftsCovered,
      outside: outside.kinds,
    },
    dropped,
  };
}

/**
 * Every period with something to say, in the order sent; null with none. The
 * entry of the period the page shows above, found by its scope and period, is its head alone where
 * its amount stands there.
 */
export function presentMoneyHistory(
  history: readonly HistoryEntryShape[] | undefined,
  t: FundingT,
  ctx: PresentCtx,
  above: ShownPeriod | null,
  testID: string,
): { props: MoneyHistoryProps | null; dropped: number } {
  if (history === undefined || history.length === 0) {
    return { props: null, dropped: 0 };
  }
  const isAbove = (entry: HistoryEntryShape): boolean =>
    above !== null &&
    entry.scope === above.scope &&
    entry.cycle === above.cycle &&
    entry.coverage === 'covered' &&
    entry.raisedCents !== null &&
    entry.raisedCents === above.cents;
  const presented = history.map((entry, index) => ({
    entry,
    ...presentEntry(entry, t, ctx, isAbove(entry), `${testID}-${String(index)}`),
  }));
  const dropped = presented.reduce((sum, each) => sum + each.dropped, 0);
  const shown = presented.filter(
    ({ props }) =>
      props.amount !== null ||
      props.lines.length > 0 ||
      props.figures.length > 0 ||
      props.outside.length > 0,
  );
  if (shown.length === 0) {
    return { props: null, dropped };
  }
  const entries = shown.map(({ props }) => props);
  const whole = shown.flatMap(({ entry }) => (isAbove(entry) ? [] : [entry]));
  return {
    props: {
      title: t('funding:ui.history.title'),
      // Each sentence stands only where a period has the figure it explains.
      notes: [
        ...(whole.some((entry) => entry.smallDonors !== null)
          ? [
              t('funding:ui.history.noteSmall', {
                limit: formatMoney(SMALL_DONOR_LIMIT_CENTS, ctx.locale),
              }),
            ]
          : []),
        ...(whole.some((entry) => entry.gifts !== null)
          ? [t('funding:ui.history.noteAverage')]
          : []),
        ...(whole.some((entry) => entry.outside.length > 0)
          ? [t('funding:ui.history.noteOutside')]
          : []),
      ],
      entries,
      showAll: t('funding:ui.history.showAll', { count: entries.length }),
      showFewer: t('funding:ui.showFewer'),
      toggleTestID: `${testID}-all`,
      testID,
    },
    dropped,
  };
}
