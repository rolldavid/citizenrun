import {
  formatDate,
  formatMoney,
  formatNumber,
  formatPercent,
  parseSafeUrl,
  SOURCE_URL_MAX,
} from '@citizenrun/shared';
import { cycleLabel, SMALL_DONOR_LIMIT_CENTS } from '@citizenrun/shared/funding';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { SetFigure } from '@/ui/components/figure-set';
import type { GiftFiguresProps } from '@/ui/components/gift-figures';
import type { MoneyHistoryEntryProps, MoneyHistoryProps } from '@/ui/components/money-history';
import type { OutsideKind, OutsideTotalsProps } from '@/ui/components/outside-totals';
import type { RaceOutsidePerson, RaceOutsideProps } from '@/ui/components/race-outside';
import type { SourceLineProps } from '@/ui/components/source-line';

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
    thresholdUrl: string | null;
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
  coverageUrl: string | null;
  raisedCents: number | null;
  raisedNotKnown: RenderedLine | null;
  totalsConflict: boolean;
  smallDonors: { cents: number; shareBp: number | null } | null;
  gifts: { giftCount: number; averageCents: number; covered: RenderedLine } | null;
  outside: readonly Omit<OutsideTotalShape, 'line'>[];
  outsideNone: RenderedLine | null;
  sourceUrl: string | null;
};

/** What this presenter reads of a race's outside spending. The API's race is one. */
export type RaceOutsideShape = {
  status: 'known' | 'not_known' | 'off';
  candidates: readonly {
    personId: string;
    /** An older answer sends neither. */
    name?: string;
    slug?: string | null;
    totals: readonly OutsideTotalShape[];
    none: RenderedLine | null;
  }[];
  support: { cents: number; line: RenderedLine } | null;
  oppose: { cents: number; line: RenderedLine } | null;
  counted: RenderedLine | null;
};

const IE_UNCHECKED = 'money.ie_unchecked';
/** The order the sides of a kind stand in, everywhere. */
const SIDES: readonly string[] = ['support', 'oppose', 'none'];
/** How many people of a race stand before "Show all". */
const RACE_FIRST = 8;

/** A period's days as people write them; the server sends a calendar date. */
function day(date: string, ctx: PresentCtx): string {
  return formatDate(date, ctx.locale, 'medium');
}

/** The link to an official page, by its site; null for an address the app does not open. */
export function presentSourceLine(
  url: string | null | undefined,
  t: FundingT,
  testID: string,
  words: 'source' | 'rule' = 'source',
): SourceLineProps | null {
  if (url === null || url === undefined) {
    return null;
  }
  const parsed = parseSafeUrl(url, SOURCE_URL_MAX);
  if (parsed === null) {
    return null;
  }
  const host = parsed.domain;
  return {
    text:
      words === 'rule' ? t('funding:ui.gifts.rule', { host }) : t('funding:ui.source', { host }),
    url,
    testID,
  };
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
          figure:
            small.shareBp === null
              ? formatMoney(small.cents, ctx.locale)
              : formatPercent(small.shareBp, ctx.locale),
          share: small.shareBp === null ? null : small.shareBp / 10_000,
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
          rule: presentSourceLine(gifts.thresholdUrl, t, `${testID}-rule`, 'rule'),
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
  if (typeof year === 'number') {
    return t('funding:ui.outside.year', { year });
  }
  return typeof from === 'string' && typeof to === 'string'
    ? t('funding:ui.outside.span', { from: day(from, ctx), to: day(to, ctx) })
    : null;
}

/**
 * The totals by kind, each kind with the sides that were sent, for before against. Kinds stand in
 * the order sent. A side that was not sent is left out: its absence is not a "none".
 */
export function presentOutsideKinds(
  totals: readonly (Omit<OutsideTotalShape, 'line'> & { line?: RenderedLine })[],
  t: FundingT,
  ctx: PresentCtx,
): { kinds: OutsideKind[]; dropped: number } {
  let dropped = 0;
  const kinds = new Map<KindId, { label: string; sides: OutsideKind['sides'][number][] }>();
  for (const total of totals) {
    const kind = kindOf(total.channel);
    const said = total.line === undefined ? undefined : presentLine(total.line, t);
    if (kind === null || said === null) {
      dropped += 1;
      continue;
    }
    const name = kindLabel(kind, t);
    const period = periodOf(total.line ?? null, t, ctx);
    const held = kinds.get(kind) ?? {
      label: period === null ? name : t('funding:ui.outside.period', { kind: name, period }),
      sides: [],
    };
    const side = sideLabel(total.position, t);
    const amount = formatMoney(total.cents, ctx.locale);
    held.sides.push({
      id: total.position ?? 'none',
      label: side,
      figure: amount,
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
  entry: { scope: string; level: 'federal' | 'state' | 'local'; scopeName?: string | null },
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

/** What the amount of a period is and the days it covers. A state's total is not "raised". */
function amountLine(entry: HistoryEntryShape, t: FundingT, ctx: PresentCtx): string {
  if (entry.level === 'federal') {
    return entry.through === null
      ? t('funding:ui.history.raised')
      : t('funding:ui.history.raisedThrough', { date: day(entry.through, ctx) });
  }
  return entry.from === null || entry.to === null
    ? t('funding:ui.history.contributions')
    : t('funding:ui.history.contributionsBetween', {
        from: day(entry.from, ctx),
        to: day(entry.to, ctx),
      });
}

function presentEntry(
  entry: HistoryEntryShape,
  t: FundingT,
  ctx: PresentCtx,
  testID: string,
): { props: MoneyHistoryEntryProps; dropped: number } {
  const covered = entry.coverage === 'covered';
  let dropped = 0;
  const text = (line: RenderedLine | null): string | null => {
    const rendered = line === null ? null : presentLine(line, t);
    dropped += line !== null && rendered === null ? 1 : 0;
    return rendered;
  };
  const first = covered
    ? entry.raisedCents === null
      ? text(entry.raisedNotKnown)
      : amountLine(entry, t, ctx)
    : text(entry.coverageLine);
  const figures: SetFigure[] = [];
  const small = entry.smallDonors;
  if (small !== null) {
    const label = t('funding:ui.history.smallDonors');
    if (small.shareBp === null) {
      figures.push(figure('small', label, formatMoney(small.cents, ctx.locale), t));
    } else {
      const share = formatPercent(small.shareBp, ctx.locale);
      figures.push({
        id: 'small',
        label,
        value: share,
        said: t('funding:ui.history.smallDonorsSaid', { share }),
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
  const outside = presentOutsideKinds(entry.outside, t, ctx);
  dropped += outside.dropped;
  return {
    props: {
      id: `${entry.scope}:${String(entry.cycle)}`,
      heading: t('funding:ui.history.heading', {
        period: cycleLabel(entry.cycle),
        place: placeOf(entry, t),
      }),
      hasAmount: covered,
      amount:
        covered && entry.raisedCents !== null ? formatMoney(entry.raisedCents, ctx.locale) : null,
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
        ...(covered && entry.totalsConflict ? [t('funding:ui.history.conflict')] : []),
      ],
      figures,
      covered: giftsCovered,
      outside: outside.kinds,
      outsideNone: outside.kinds.length > 0 ? null : text(entry.outsideNone),
      source: presentSourceLine(
        covered ? entry.sourceUrl : (entry.coverageUrl ?? entry.sourceUrl),
        t,
        `${testID}-source`,
      ),
      testID,
    },
    dropped,
  };
}

/** Every period on record, in the order sent; null with none, or from a server that sends none. */
export function presentMoneyHistory(
  history: readonly HistoryEntryShape[] | undefined,
  t: FundingT,
  ctx: PresentCtx,
  testID: string,
): { props: MoneyHistoryProps | null; dropped: number } {
  if (history === undefined || history.length === 0) {
    return { props: null, dropped: 0 };
  }
  const entries = history.map((entry, index) =>
    presentEntry(entry, t, ctx, `${testID}-${String(index)}`),
  );
  return {
    props: {
      title: t('funding:ui.history.title'),
      // Each sentence stands only where a period has the figure it explains.
      notes: [
        ...(history.some((entry) => entry.smallDonors !== null)
          ? [
              t('funding:ui.history.noteSmall', {
                limit: formatMoney(SMALL_DONOR_LIMIT_CENTS, ctx.locale),
              }),
            ]
          : []),
        ...(history.some((entry) => entry.gifts !== null)
          ? [t('funding:ui.history.noteAverage')]
          : []),
      ],
      entries: entries.map(({ props }) => props),
      showAll: t('funding:ui.history.showAll', { count: entries.length }),
      showFewer: t('funding:ui.showFewer'),
      toggleTestID: `${testID}-all`,
      testID,
    },
    dropped: entries.reduce((sum, each) => sum + each.dropped, 0),
  };
}

/** The name of a person of the race: as sent, or, from an older server, as their own lines say it. */
function nameOf(candidate: RaceOutsideShape['candidates'][number]): string | null {
  if (candidate.name !== undefined) {
    return candidate.name;
  }
  const said = [...candidate.totals.map((total) => total.line), candidate.none].map(
    (line) => line?.values['name'],
  );
  return said.find((name): name is string => typeof name === 'string' && name !== '') ?? null;
}

/**
 * Which people a long race lists first: those with spending, then those not known yet, as many as
 * fit. They are drawn in the order sent, so no one is moved.
 */
function firstOf(people: readonly { spent: boolean; unknown: boolean }[]): ReadonlySet<number> {
  if (people.length <= RACE_FIRST) {
    return new Set(people.keys());
  }
  const places = [...people.keys()];
  const spent = places.filter((at) => people[at]?.spent === true);
  const unknown = places.filter((at) => people[at]?.spent !== true && people[at]?.unknown === true);
  const rest = places.filter((at) => people[at]?.spent !== true && people[at]?.unknown !== true);
  return new Set([...spent, ...unknown, ...rest].slice(0, RACE_FIRST));
}

/**
 * Outside spending in a race: the total for and the total against, as sent and never added, how many
 * people they count, then every person of the race as the answer lists them. The people are the
 * answer's own and are not matched to any other list. Null when the race lists nobody.
 */
export function presentRaceOutside(
  race: RaceOutsideShape,
  t: FundingT,
  ctx: PresentCtx,
  testID: string,
): RaceOutsideProps | null {
  if (race.status === 'off' || race.candidates.length === 0) {
    return null;
  }
  const read = race.candidates.map((candidate) => {
    const { kinds } = presentOutsideKinds(candidate.totals, t, ctx);
    const none = kinds.length > 0 || candidate.none === null ? null : candidate.none;
    const said = none === null || none.template === IE_UNCHECKED ? null : presentLine(none, t);
    return {
      candidate,
      name: nameOf(candidate),
      kinds,
      line: said,
      spent: kinds.length > 0,
      // Nothing this build can say of the person is not a "none".
      unknown: kinds.length === 0 && said === null,
    };
  });
  const named = read.flatMap((each) => (each.name === null ? [] : [{ ...each, name: each.name }]));
  const unnamed = read.length - named.length;
  const first = firstOf(named);
  const nothingKnown = race.status === 'not_known' && read.every(({ unknown }) => unknown);
  const people: RaceOutsidePerson[] = named.map((each, index) => ({
    id: each.candidate.personId,
    name: each.name,
    href:
      each.candidate.slug === undefined || each.candidate.slug === null
        ? null
        : `/c/${each.candidate.slug}`,
    kinds: each.kinds,
    line: each.line,
    unknown: each.unknown,
    first: first.has(index),
    testID: `${testID}-${String(index)}`,
  }));
  const side = (
    id: 'support' | 'oppose',
    total: { cents: number; line: RenderedLine } | null,
  ): SetFigure[] => {
    const label = sideLabel(id, t);
    if (total === null) {
      // Unknown only while the race is; a known race with no total of a side says nothing of it.
      return race.status === 'known' ? [] : [{ id, label, value: null, said: null }];
    }
    const said = presentLine(total.line, t);
    return said === null ? [] : [{ id, label, value: formatMoney(total.cents, ctx.locale), said }];
  };
  const sides = [...side('support', race.support), ...side('oppose', race.oppose)];
  const counted = race.counted === null ? null : presentLine(race.counted, t);
  const total = race.support?.line ?? race.oppose?.line ?? null;
  const period = periodOf(total, t, ctx);
  // What a state's own filings give comes from the spenders identified so far, and says so.
  const label =
    total?.template.startsWith('money.race_outside_state') === true
      ? t('funding:ui.race.totalSoFar')
      : t('funding:ui.race.total');
  const year = total?.values['year'];
  // Without a count sent, a known race counts everyone in it.
  const coversAll = race.status === 'known' && race.counted === null && typeof year === 'number';
  const lines = coversAll
    ? [t('funding:ui.race.countedAll', { count: read.length, year })]
    : counted === null
      ? []
      : [counted];
  return {
    title: t('funding:ui.outside.title'),
    note: t('funding:ui.race.note'),
    notKnown: nothingKnown ? t('funding:ui.race.notKnown') : null,
    totals:
      sides.length === 0 && counted === null
        ? null
        : {
            label:
              period === null ? label : t('funding:ui.outside.period', { kind: label, period }),
            figures: sides,
            lines,
          },
    people,
    short:
      named.length > first.size
        ? t('funding:ui.race.short', { shown: first.size, listed: read.length })
        : null,
    unnamed: unnamed === 0 ? null : t('funding:ui.race.unnamed', { count: unnamed }),
    showAll: t('funding:ui.race.showAll', { count: named.length }),
    showFewer: t('funding:ui.showFewer'),
    toggleTestID: `${testID}-all`,
    testID,
  };
}
