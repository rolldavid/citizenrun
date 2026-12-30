// SCR-explore: the words and the component props the Explore screen draws from its view-model.
// Pure: every function takes the translate function and, where a date is worded, the clock.
import {
  ThumbnailCanvas,
  buildOfficeThumb,
  filedVoteText,
  nextVoteText,
  openSeatText,
  orderValueText,
  runAgainstAltText,
} from '@citizenrun/cards';
import type { CanvasColors, CardContext, RunAgainstData } from '@citizenrun/cards';
import { STATE_CODES, assertNever, formatNumber, openSeatCertainty } from '@citizenrun/shared';
import type { ExplorePhase, OfficeSummary, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';

import type { OfficeEntry } from '@/lib/view-models/common.types';
import type { MapSheetProps } from '@/ui/components/map-sheet';
import type { MediaGridProps } from '@/ui/components/media-grid';
import { issueShortName } from '@/ui/present/issue-short-name';
import { presentMapPlaceOffice } from '@/ui/present/present-map-place-office';
import { presentMapSheetOffice } from '@/ui/present/present-map-sheet-office';
import { presentRowCard } from '@/ui/present/present-row-card';

import { levelOffices, levelWord } from '../map/level-words';
import { EXPLORE_KINDS } from '../view-models/explore.build';
import type { SortGroup } from '../view-models/explore.build';
import { PLACE_PREVIEW_ROWS } from '../view-models/place-offices.build';
import type {
  ExploreFilters,
  ExploreMap,
  ExploreMapSheet,
  ExploreKind,
  ExploreReadyData,
  ExploreSort,
} from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { errorSentence } from './use-explore-t';

export type ExploreScope = NonNullable<ExploreFilters['scope']>;
export type ExploreGridCell = Extract<MediaGridProps['cells'][number], { kind: 'canvas' }>;

const KNOWN_STATES: ReadonlySet<string> = new Set(STATE_CODES);

/** The chosen issue as a sentence names it; null for all issues and for an issue nobody can name. */
function chosenIssueLabel(data: ExploreReadyData, t: TFunction): string | null {
  const id = data.selectedIssueId;
  if (id === null) {
    return null;
  }
  return issueShortName(id, t) ?? data.issues.find((each) => each.id === id)?.name ?? null;
}

/**
 * The name of the state the grid's list is of, as the answer names it or as its first office does; null
 * when none is known.
 */
function stateName(data: ExploreReadyData, t: TFunction): string | null {
  const first = data.grid.items.find((cell) => cell.kind === 'office');
  const code =
    data.grid.state ?? (first?.kind === 'office' ? first.office.office.state : undefined);
  if (code === undefined || !KNOWN_STATES.has(code)) {
    return null;
  }
  return t(`common:state.${code.toLowerCase()}`);
}

/**
 * The scope the list begins with: the chosen one, else the viewer's districts, or the first part of the
 * list that has something where they have nothing, else the whole country.
 */
function scopeOf(data: ExploreReadyData): ExploreScope {
  const { filters, grid, hasLocation } = data;
  if (filters.scope !== null) return filters.scope;
  // What the list holds says it: the account may still be without the location, or already without it.
  const begins = grid.isStandIn ? 'nation' : grid.items[0]?.phase;
  return begins ?? (hasLocation ? 'mine' : 'nation');
}

/** What stands between a heading and its count. */
const BETWEEN = ' · ';
/** Before a count, which stays on the line of the word it counts. */
const BEFORE_COUNT = '\u00a0·\u00a0';

/** A kind of tile as the filters and the heading name it. */
export function presentKind(kind: ExploreKind, t: TFunction): string {
  switch (kind) {
    case 'office':
      return t('explore:filters.showOffices');
    case 'candidate':
      return t('explore:filters.showCandidates');
    case 'post':
      return t('explore:filters.showPosts');
    default:
      return assertNever(kind);
  }
}

/** Where the offices of a part of the grid are, and the issue they touch when one is chosen. */
function scopeWords(scope: ExploreScope, data: ExploreReadyData, t: TFunction): string {
  const issue = chosenIssueLabel(data, t);
  switch (scope) {
    case 'mine': {
      const code = data.visitor?.zip.code ?? null;
      // A ZIP code stands for no one's own districts: the offices are near it.
      if (data.visitor !== null && code !== null) return t('explore:results.zip', { zip: code });
      return issue === null ? t('explore:results.mine') : t('explore:results.mineIssue', { issue });
    }
    case 'state': {
      const state = stateName(data, t);
      if (state === null) {
        // No office names the state yet: the scope is said as the filter says it.
        return t('explore:filterOption.whereState');
      }
      return issue === null
        ? t('explore:results.state', { state })
        : t('explore:results.stateIssue', { state, issue });
    }
    case 'nation':
      return issue === null
        ? t('explore:results.nation')
        : t('explore:results.nationIssue', { issue });
    default:
      return assertNever(scope);
  }
}

/**
 * The heading of the results: where the offices are, and how many there are when that was counted;
 * no count is ever estimated. While a place is chosen on the map it names the place, whose own panel
 * carries the count; with the offices left out it names the kinds that are shown. `reading` is the part of
 * the list whose heading has gone up under this one: it then says that part's words.
 */
export function presentResultsHead(
  data: ExploreReadyData,
  t: TFunction,
  locale: string,
  place: string | null = null,
  reading: ExplorePhase | null = null,
): { title: string; count: string | null } {
  if (place !== null) {
    return { title: t('explore:results.place', { place }), count: null };
  }
  const { show } = data.filters;
  if (data.grid.source === 'mix' && !show.office) {
    const kinds = EXPLORE_KINDS.filter((kind) => show[kind]).map((kind) => presentKind(kind, t));
    return { title: kinds.join(BETWEEN), count: null };
  }
  const scope = scopeOf(data);
  // Of a list that has been read again since, only a part it still holds.
  if (
    reading !== null &&
    reading !== scope &&
    data.grid.items.some(({ phase }) => phase === reading)
  ) {
    return { title: phaseHeading(reading, data, t), count: null };
  }
  // The offices of the person's own districts are what is counted when no scope is chosen.
  const counted = data.filters.scope !== null || data.grid.source === 'offices' || scope === 'mine';
  return {
    title: scopeWords(scope, data, t),
    count:
      data.total === null || !counted ? null : `${BEFORE_COUNT}${formatNumber(data.total, locale)}`,
  };
}

/** The heading over the part of the list that follows another one. */
function phaseHeading(phase: ExplorePhase, data: ExploreReadyData, t: TFunction): string {
  const state = phase === 'state' ? stateName(data, t) : null;
  if (state === null) return scopeWords(phase, data, t);
  const issue = chosenIssueLabel(data, t);
  return issue === null
    ? t('explore:results.moreState', { state })
    : t('explore:results.moreStateIssue', { state, issue });
}

/**
 * The heading that stands before each cell of the grid where one part of the list ends and the next
 * begins; null before every other cell. The heading over the list names its first part. A list without
 * offices is of kinds and says no place.
 */
export function presentPhaseHeadings(
  data: ExploreReadyData,
  t: TFunction,
): readonly (string | null)[] {
  let current: ExplorePhase = scopeOf(data);
  return data.grid.items.map(({ phase }) => {
    if (phase === undefined || phase === current || !data.filters.show.office) return null;
    current = phase;
    return phaseHeading(phase, data, t);
  });
}

/**
 * An order as the sort menu names it. "Most impact on my issues" is said to a person who has some;
 * to one who has none it is the impact of an issue alone.
 */
export function presentSortOption(sort: ExploreSort, hasIssues: boolean, t: TFunction): string {
  switch (sort) {
    case 'opportunity':
      return t('explore:sort.opportunity');
    case 'overall':
      return t('explore:sort.overall');
    case 'impact':
      return hasIssues ? t('explore:sort.impact') : t('explore:sort.impactSingle');
    case 'ease':
      return t('explore:sort.ease');
    case 'pay':
      return t('explore:sort.pay');
    case 'pay_term':
      return t('explore:sort.payTerm');
    case 'pay_hourly':
      return t('explore:sort.payHourly');
    case 'deadline':
      return t('explore:sort.deadline');
    default:
      return assertNever(sort);
  }
}

/** The order in force in a word, for a button with no room for its name; null for the order a list starts in. */
export function presentSortShort(sort: ExploreSort, t: TFunction): string | null {
  switch (sort) {
    case 'opportunity':
      return null;
    case 'overall':
      return t('explore:sort.short.overall');
    case 'impact':
      return t('explore:sort.short.impact');
    case 'ease':
      return t('explore:sort.short.ease');
    case 'pay':
      return t('explore:sort.short.pay');
    case 'pay_term':
      return t('explore:sort.short.payTerm');
    case 'pay_hourly':
      return t('explore:sort.short.payHourly');
    case 'deadline':
      return t('explore:sort.short.deadline');
    default:
      return assertNever(sort);
  }
}

/** What an order goes by, for the ones a name alone does not explain; null for the others. */
export function presentSortHelp(sort: ExploreSort, t: TFunction): string | null {
  switch (sort) {
    case 'overall':
      return t('explore:sort.overallHelp');
    case 'pay_term':
      return t('explore:sort.payTermHelp');
    case 'pay_hourly':
      return t('explore:sort.payHourlyHelp');
    case 'opportunity':
    case 'ease':
    case 'impact':
    case 'pay':
    case 'deadline':
      return null;
    default:
      return assertNever(sort);
  }
}

export function presentSortGroup(group: SortGroup, t: TFunction): string {
  switch (group) {
    case 'match':
      return t('explore:sort.groupMatch');
    case 'pay':
      return t('explore:sort.groupPay');
    case 'dates':
      return t('explore:sort.groupDates');
    default:
      return assertNever(group);
  }
}

/** The value of the order in force. A row says the pay a year itself, known or not. */
function rowOrderValue(
  office: OfficeSummary,
  sort: ExploreSort,
  t: TFunction,
  ctx: CardContext,
): string | null {
  return sort === 'pay' ? null : orderValueText(office, sort, t, ctx);
}

/**
 * What a row says besides its pay and its dates: the day of its vote in a list of the votes to come, that
 * its seat is open, and the value of the order in force.
 */
function rowFacts(
  office: OfficeSummary,
  sort: ExploreSort,
  byVote: boolean,
  t: TFunction,
  ctx: CardContext,
): string[] {
  return [
    byVote ? nextVoteText(office, t, ctx) : null,
    openSeatText(office, t),
    rowOrderValue(office, sort, t, ctx),
  ].filter((part) => part !== null);
}

/** The office with no word of a seat that is only likely to be open: the cell's name says facts alone. */
function withoutGuess(office: OfficeSummary): OfficeSummary {
  return office.openSeat === null || openSeatCertainty(office.openSeat) === 'certain'
    ? office
    : { ...office, openSeat: null };
}

/**
 * An office as a cell of the grid, in both of its forms: the thumbnail, which the grid sizes, and
 * the row card it draws where a cell is too narrow for a canvas (D-521). The link is named by the
 * card's alt text.
 */
export function presentExploreCell(
  entry: OfficeEntry,
  t: TFunction,
  ctx: CardContext,
  colors: CanvasColors,
  /** The order the grid is in: the cell shows the value it goes by. */
  sort: ExploreSort = 'opportunity',
  /** The grid is of the votes to come: the cell says the day of its vote. */
  byVote = false,
): ExploreGridCell {
  const office = withoutGuess(entry.office);
  // An office that comes from a list has no stage result with it.
  const data: RunAgainstData = {
    office,
    featuredPerson: office.featuredOfficeholder,
    lastResult: null,
  };
  const value = rowOrderValue(office, sort, t, ctx);
  const alt = runAgainstAltText(data, t, ctx);
  const row = presentRowCard(office, t, ctx, byVote ? filedVoteText(office, t, ctx) : null);
  const facts = rowFacts(office, sort, byVote, t, ctx);
  const vote = byVote ? nextVoteText(office, t, ctx) : null;
  return {
    kind: 'canvas',
    id: office.id,
    // The grid gives the thumbnail its cell's width.
    canvas: createElement(ThumbnailCanvas, {
      model: buildOfficeThumb(data, t, ctx, sort, byVote ? 'vote' : 'filing'),
      colors,
      width: 0,
    }),
    altText: [
      alt,
      ...(vote === null ? [] : [`${vote}.`]),
      ...(value === null ? [] : [t('explore:sort.value', { value })]),
    ].join(' '),
    href: entry.href,
    row: {
      ...row,
      lines: facts.length === 0 ? row.lines : [...row.lines, facts.join(BETWEEN)],
      href: entry.href,
      testID: EXPLORE_TEST_IDS.grid,
    },
  };
}

/**
 * `presentExploreCell` for one language, day, theme and order, keeping each office's cell: an office that
 * is handed in again lays no text out again (D-178).
 */
export function exploreCellPresenter(
  t: TFunction,
  ctx: CardContext,
  colors: CanvasColors,
  sort: ExploreSort = 'opportunity',
  byVote = false,
): (entry: OfficeEntry) => ExploreGridCell {
  const kept = new Map<string, { entry: OfficeEntry; cell: ExploreGridCell }>();
  return (entry) => {
    const { office } = entry;
    const before = kept.get(office.id);
    if (
      before !== undefined &&
      before.entry.office === office &&
      before.entry.href === entry.href
    ) {
      return before.cell;
    }
    const cell = presentExploreCell(entry, t, ctx, colors, sort, byVote);
    kept.set(office.id, { entry, cell });
    return cell;
  };
}

/**
 * The button that shows what the filters leave: counted when the filters could be counted. With the
 * offices left out there is nothing it could count.
 */
export function presentApplyLabel(
  pendingTotal: number | null,
  showsOffices: boolean,
  t: TFunction,
): string {
  if (!showsOffices) return t('common:done');
  return pendingTotal === null
    ? t('explore:filters.apply')
    : t('explore:filters.applyCount', { count: pendingTotal });
}

/** The filter button's name: with the number of filters in force when there are any. */
export function presentFilterButtonLabel(count: number, t: TFunction): string {
  return count > 0 ? t('explore:filters.buttonCount', { count }) : t('explore:filters.button');
}

/**
 * The selected place as C-MapSheet draws it. A place with no name takes its first office's title.
 * A state, a county, a city or a township lists its offices by level of government, the place's
 * own level first; anything else lists its own offices, each with its level's mark. A row carries
 * its lead issue only where the map is colored by one. What could not be read says so in the failure's own
 * sentence, with a button that reads it again; an area that is too large gets the zoom-in sentence.
 */
export function presentSheet(
  sheet: ExploreMapSheet,
  colorBy: { issueId: string | null },
  t: TFunction,
  ctx: CardContext,
  focusHeading = false,
): Omit<MapSheetProps, 'onCoveredHeightChange' | 'testID'> {
  const { offices, errorCode, byLevel } = sheet;
  const shared = {
    onSwipePlace: sheet.onSwipePlace,
    onHoverOffice: sheet.onHoverOffice,
    closeLabel: t('explore:map.showWholeMap'),
    onClose: sheet.onClose,
    focusHeading,
  };
  const retryLabel = t('explore:map.retry');
  const moreFailed = { label: retryLabel, failed: t('explore:map.placeMoreFailed') };
  const emptyWords = sheet.filtered
    ? t('explore:map.placeNoMatch')
    : sheet.level === null
      ? t('explore:map.sheetEmpty')
      : t('explore:map.placeNoLevel', { offices: levelOffices(sheet.level, t) });
  // With one level chosen, every level is the way out of an empty place.
  const everyLevel =
    sheet.level === null
      ? null
      : { label: t('explore:map.showAllLevels'), onPress: sheet.onShowAllLevels };

  if (byLevel !== null) {
    const title = sheet.place?.name ?? null;
    const ready = byLevel.status === 'ready';
    const groups = byLevel.groups.map((group) => ({
      level: group.level,
      heading: t('explore:map.placeGroup', {
        level: levelWord(group.level, t),
        count: group.count,
      }),
      open: group.open,
      onToggle: group.onToggle,
      // The group's head says the level: a row needs no mark and no issue tile of its own.
      offices: group.offices.map((entry) =>
        presentMapPlaceOffice(
          entry.office,
          title,
          t,
          ctx,
          rowFacts(entry.office, sheet.sort, sheet.byVote, t, ctx),
          sheet.byVote ? filedVoteText(entry.office, t, ctx) : null,
        ),
      ),
      loading: group.loading,
      expected: Math.min(group.count, PLACE_PREVIEW_ROWS),
      failed: group.failed
        ? {
            text: t('explore:map.placeGroupFailed'),
            retry: { label: retryLabel, onPress: group.onRetry },
          }
        : null,
      more:
        group.more === null
          ? null
          : group.moreFailed
            ? { ...moreFailed, onPress: group.onRetry }
            : {
                label:
                  group.more === 'all'
                    ? t('explore:map.placeShowAll', { count: group.count })
                    : t('explore:map.placeShowMore'),
                onPress: group.onMore,
              },
    }));
    return {
      ...shared,
      // The map knows the place's name before its offices are counted.
      place:
        title === null
          ? null
          : {
              title,
              countLabel: !ready
                ? null
                : byLevel.complete
                  ? t('explore:map.placeCount', { count: byLevel.total })
                  : t('explore:map.placeCountPartial', { count: byLevel.total }),
            },
      offices: [],
      groups,
      status:
        byLevel.status === 'loading'
          ? 'loading'
          : byLevel.status === 'error' || groups.length === 0
            ? 'empty'
            : 'ready',
      emptyText: byLevel.errorCode === null ? emptyWords : errorSentence(byLevel.errorCode, t),
      retry:
        byLevel.status === 'error' ? { label: retryLabel, onPress: byLevel.onRetry } : everyLevel,
    };
  }

  const rows = offices.items.map((entry) => {
    const plain = presentMapSheetOffice(
      entry.office,
      t,
      ctx,
      sheet.byVote ? filedVoteText(entry.office, t, ctx) : null,
    );
    const facts = rowFacts(entry.office, sheet.sort, sheet.byVote, t, ctx);
    const row = { ...plain, line: [plain.line, ...facts].join(BETWEEN) };
    const level = { id: entry.office.level, label: levelWord(entry.office.level, t) };
    return colorBy.issueId === null
      ? { ...row, level }
      : { ...row, level, issueId: null, issueName: null };
  });
  const title = sheet.place === null ? null : (sheet.place.name ?? rows[0]?.title ?? null);
  const place =
    sheet.place === null || title === null
      ? null
      : {
          title,
          countLabel:
            sheet.place.of === null
              ? null
              : t('explore:map.sheetCount', {
                  position: sheet.place.position,
                  count: sheet.place.of,
                }),
        };

  let status: MapSheetProps['status'] = 'ready';
  if (errorCode !== null || (offices.status === 'end' && rows.length === 0)) {
    status = 'empty';
  } else if (offices.status === 'loading') {
    status = 'loading';
  }

  let emptyText = emptyWords;
  if (errorCode === 'area_too_large') {
    emptyText = t('explore:map.zoomInNotice');
  } else if (errorCode !== null) {
    emptyText = errorSentence(errorCode, t);
  }

  // A smaller area is the only way out of one that is too large: the same request fails again.
  const retry =
    errorCode === null
      ? everyLevel
      : errorCode === 'area_too_large'
        ? null
        : { label: retryLabel, onPress: sheet.onRetry };

  const { listTotal = null } = sheet;
  const shown =
    listTotal === null
      ? null
      : t('explore:map.placeShown', { shown: rows.length, count: listTotal });
  const busy = offices.status === 'loadingMore';
  const more: MapSheetProps['more'] =
    status !== 'ready' || offices.status === 'end'
      ? null
      : offices.status === 'moreFailed'
        ? { ...moreFailed, shown, busy, onPress: offices.onRetryMore }
        : { label: t('explore:map.placeShowMore'), shown, busy, onPress: offices.onEndReached };

  return { ...shared, place, offices: rows, more, status, emptyText, retry };
}

/** Why "Near me" did not move the map. */
export function presentNearMeFailure(
  failure: NonNullable<ExploreMap['nearMe']['failure']>,
  t: TFunction,
): string {
  switch (failure) {
    case 'denied':
      return t('common:device.location.denied');
    case 'blocked':
      return t('common:device.location.blocked');
    case 'services_off':
      return t('common:device.location.servicesOff');
    case 'failed':
      return t('common:device.location.failed');
    case 'outside_us':
      return t('explore:map.nearMeOutside');
    case 'not_covered':
      return t('explore:map.nearMeNotCovered');
    default:
      return assertNever(failure);
  }
}
