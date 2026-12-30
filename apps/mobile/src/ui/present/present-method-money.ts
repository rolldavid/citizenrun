import { formatDate, formatShare, parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import type { MoneyMethod, MoneyPlace, TFunction as PlainT } from '@citizenrun/shared';
import { cycleLabel } from '@citizenrun/shared/funding';
import { formatList } from '@citizenrun/shared/pages/words';
import type { TFunction } from 'i18next';

import type { PresentCtx } from './present-funding';

/** The translate function these presenters read the catalogs with; the app's own `t` is one. */
export type MethodMoneyT = TFunction<readonly ['common', 'method', 'funding']>;

type Categories = NonNullable<MoneyMethod['donorCategories']>;
type SplitEntry = Categories['split'][number];

/** A name that opens an official page, and what is known of it in a line under it. */
export type LinkedFact = {
  name: string;
  /** The official page; null where none is known or the app does not open it. */
  url: string | null;
  words: string;
};

const FEDERAL = 'federal';
const DISTRICT = 'DC';

/** The typed t accepts catalog keys only; the shared formatters pass each key as a plain string. */
const plainOf = (t: MethodMoneyT): PlainT => t as unknown as PlainT;

/** A list in the reader's language. */
function listOf(items: readonly string[], t: MethodMoneyT): string {
  return formatList(items, plainOf(t));
}

/** The page an address opens and its site; null for an address the app does not open. */
function siteOf(url: string | null): { url: string; host: string } | null {
  const parsed = url === null ? null : parseSafeUrl(url, SOURCE_URL_MAX);
  return url === null || parsed === null ? null : { url, host: parsed.domain };
}

/** True once the last day of the period that ends with the year `cycle` has passed, in UTC. */
export function cycleEnded(cycle: number, now: Date): boolean {
  return now.getTime() >= Date.UTC(cycle + 1, 0, 1);
}

/**
 * The period a table opens on: the newest that has ended, so the first days of a new period never
 * open an almost empty table. While none has ended, the newest there is; null for no period.
 */
export function newestEndedCycle(cycles: readonly number[], now: Date): number | null {
  const ended = cycles.filter((cycle) => cycleEnded(cycle, now));
  const among = ended.length === 0 ? cycles : ended;
  return among.length === 0 ? null : Math.max(...among);
}

/** A two-year period's name, saying so while it is not over. */
export function presentPeriod(cycle: number, t: MethodMoneyT, ctx: PresentCtx): string {
  const period = cycleLabel(cycle);
  return cycleEnded(cycle, ctx.now) ? period : t('funding:ui.period.soFar', { period });
}

/** A place by its name: its stored one, a local place's by who publishes its filings. */
function nameOf(place: Pick<MoneyPlace, 'scope' | 'level' | 'name' | 'system'>, t: MethodMoneyT) {
  switch (place.level) {
    case 'federal':
      return t('funding:ui.level.federal');
    case 'state':
      return (
        place.name ?? t(`common:state.${place.scope.toLowerCase()}`, { defaultValue: place.scope })
      );
    case 'local':
      return place.name ?? place.system ?? place.scope;
  }
}

/** The periods of a place: two-year periods at the federal level, else the years they end in. */
function periodsOf(place: MoneyPlace, t: MethodMoneyT): string | null {
  const count = place.cycles.length;
  if (count === 0) {
    return null;
  }
  const nameOfCycle = place.level === 'federal' ? cycleLabel : String;
  const from = nameOfCycle(Math.min(...place.cycles));
  const to = nameOfCycle(Math.max(...place.cycles));
  const span = from === to ? from : t('method:places.span', { from, to });
  return place.level === 'federal'
    ? t('method:places.periods', { count, span })
    : t('method:places.endings', { count, span });
}

function placeRow(place: MoneyPlace, t: MethodMoneyT, ctx: PresentCtx): LinkedFact {
  const site = siteOf(place.siteUrl);
  const checkedDay = place.checkedAt?.slice(0, 10) ?? null;
  const known =
    place.status === 'loaded'
      ? [
          periodsOf(place, t),
          place.through === null
            ? t('method:places.throughUnknown')
            : t('method:places.through', { date: formatDate(place.through, ctx.locale, 'medium') }),
          checkedDay === null
            ? null
            : t('method:places.checked', { date: formatDate(checkedDay, ctx.locale, 'medium') }),
          place.linked === false ? t('method:places.nobody') : null,
        ]
      : [place.status === 'not_shown' ? t('method:places.rowHeld') : t('method:places.rowUnknown')];
  const words = [...known, site === null ? null : t('method:places.site', { host: site.host })];
  return {
    name: nameOf(place, t),
    url: site?.url ?? null,
    words: words.filter((each) => each !== null).join(' '),
  };
}

/** Places counted in words: the federal level, so many states, the District, so many local places. */
function counted(places: readonly MoneyPlace[], t: MethodMoneyT): string {
  const states = places.filter((p) => p.level === 'state' && p.scope !== DISTRICT).length;
  const locals = places.filter((p) => p.level === 'local').length;
  const parts = [
    ...(places.some((p) => p.level === 'federal') ? [t('method:places.federal')] : []),
    ...(states === 0 ? [] : [t('method:places.states', { count: states })]),
    ...(places.some((p) => p.scope === DISTRICT) ? [t('method:places.district')] : []),
    ...(locals === 0 ? [] : [t('method:places.locals', { count: locals })]),
  ];
  return listOf(parts, t);
}

/**
 * Where campaign money is loaded and where it is not: the sentences that say how much of the
 * country is covered, a row for each loaded place and one for each state without it, in the order
 * sent. A place held back by a decision is named and is never called unknown.
 */
export function presentPlaces(
  places: readonly MoneyPlace[],
  t: MethodMoneyT,
  ctx: PresentCtx,
): { lead: string[]; loaded: LinkedFact[]; missing: LinkedFact[] } {
  const loaded = places.filter((place) => place.status === 'loaded');
  const unknown = places.filter((place) => place.status === 'not_known');
  const held = places.filter((place) => place.status === 'not_shown');
  return {
    lead: [
      loaded.length === 0
        ? t('method:places.noneLoaded')
        : t('method:places.loaded', { places: counted(loaded, t) }),
      ...(unknown.length === 0
        ? []
        : [t('method:places.unknown', { places: counted(unknown, t) })]),
      ...(held.length === 0
        ? []
        : [
            t('method:places.held', {
              places: listOf(
                held.map((place) => nameOf(place, t)),
                t,
              ),
            }),
          ]),
    ],
    loaded: loaded.map((place) => placeRow(place, t, ctx)),
    missing: places
      .filter((place) => place.status !== 'loaded')
      .map((place) => placeRow(place, t, ctx)),
  };
}

/** The published donor groups in the order sent, each with its kind and its official basis. */
export function presentDonorGroups(
  categories: readonly Categories['categories'][number][],
  t: MethodMoneyT,
): LinkedFact[] {
  const kinds = {
    industry: t('method:sources.industry'),
    interest_group: t('method:sources.interestGroup'),
    status: t('method:sources.workStatus'),
  };
  return categories.map((category) => {
    const site = siteOf(category.basisUrl);
    const code = category.basisCode;
    const basis =
      site === null
        ? t('method:sources.basisNoLink', { code })
        : t('method:sources.basis', { code, host: site.host });
    return {
      name: category.name,
      url: site?.url ?? null,
      words: `${kinds[category.kind]} ${basis}`,
    };
  });
}

/**
 * The ways money is sorted, in the order they are tried, and the kind of giver each is used for. Only
 * a committee that files with the FEC has a code of its own, so that way is of the federal level.
 */
const WAYS = [
  { bp: 'filedCodeBp', of: 'committees', federal: true },
  { bp: 'ruleBp', of: 'individuals', federal: false },
  { bp: 'modelBp', of: 'individuals', federal: false },
  { bp: 'reviewBp', of: 'committees', federal: false },
] as const;

export type SortedTable = {
  givers: SplitEntry['givers'];
  caption: string;
  rows: { label: string; share: string }[];
};
/** How much of the money in one place was sorted, in one period. */
export type SortedShares = { scope: string; title: string; tables: SortedTable[] };

function sortedTable(entry: SplitEntry, t: MethodMoneyT, ctx: PresentCtx): SortedTable {
  const labels = {
    filedCodeBp: t('method:sources.filedCode'),
    ruleBp: t('method:sources.rule'),
    modelBp: t('method:sources.model'),
    reviewBp: t('method:sources.review'),
  };
  const share = (bp: number): string => formatShare(bp, ctx.locale, plainOf(t), 'start');
  return {
    givers: entry.givers,
    caption:
      entry.givers === 'individuals'
        ? t('method:sources.byIndividuals')
        : t('method:sources.byCommittees'),
    rows: [
      // A way that is never used for these givers stands only where it was, so the shares add up.
      ...WAYS.filter(
        (way) =>
          entry[way.bp] > 0 ||
          (way.of === entry.givers && (!way.federal || entry.scope === FEDERAL)),
      ).map((way) => ({
        label: labels[way.bp],
        share: share(entry[way.bp]),
      })),
      { label: t('method:sources.notClassified'), share: share(entry.notClassifiedBp) },
    ],
  };
}

/**
 * How much of the money was sorted into groups, and how: for each place its newest period that has
 * ended, individuals before committees; the federal level first, then the places in the order sent.
 */
export function presentSplits(
  split: readonly SplitEntry[],
  places: readonly MoneyPlace[],
  t: MethodMoneyT,
  ctx: PresentCtx,
): SortedShares[] {
  const scopes = [...new Set(split.map((entry) => entry.scope))].sort(
    (a, b) => Number(b === FEDERAL) - Number(a === FEDERAL),
  );
  return scopes.flatMap((scope) => {
    const own = split.filter((entry) => entry.scope === scope);
    const cycle = newestEndedCycle(
      own.map((entry) => entry.cycle),
      ctx.now,
    );
    if (cycle === null) {
      return [];
    }
    const tables = (['individuals', 'committees'] as const).flatMap((givers) => {
      const entry = own.find((each) => each.cycle === cycle && each.givers === givers);
      return entry === undefined ? [] : [sortedTable(entry, t, ctx)];
    });
    const place = places.find((each) => each.scope === scope);
    const title =
      scope === FEDERAL
        ? t('method:sources.sorted', { period: presentPeriod(cycle, t, ctx) })
        : t('method:sources.sortedIn', {
            place: nameOf(
              place ?? {
                scope,
                level: scope.includes('-') ? 'local' : 'state',
                name: null,
                system: null,
              },
              t,
            ),
            period: String(cycle),
          });
    return [{ scope, title, tables }];
  });
}
