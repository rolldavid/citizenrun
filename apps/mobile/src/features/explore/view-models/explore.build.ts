// SCR-explore: the pure parts of the Explore view-model.
import { illustrationFor } from '@citizenrun/cards';
import type {
  ExploreItem,
  Level,
  LngLatBounds,
  OfficeSummary,
  PersonSummary,
  SearchItem,
  SearchResult,
  UserSummary,
} from '@citizenrun/shared';
import type { ListExploreParams } from '@citizenrun/shared/api';

import type { OfficeToggles, RunOffice } from '@/features/office';
import { OPENING_LIST } from '@/lib/explore-opening';
import type { PendingAction } from '@/lib/pending-action';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';
import type { OfficeEntry, Paged, PersonEntry, UserEntry } from '@/lib/view-models/common.types';
import { personOfficeOf } from '@/lib/view-models/person-office';
import { runStateFor } from '@/lib/view-models/run-state';
import { buildUserEntry } from '@/lib/view-models/user-href';

import type { ExploreListParams } from '../data/use-zip-explore';
import type { MapCameraRequest, MapSelection, OfficeMapProps } from '../map/office-map.types';
import { PLACE_KINDS } from '../map/selection';

import { DEFAULT_EXPLORE_FILTERS } from './explore.types';
import type {
  ExploreCell,
  ExploreFilters,
  ExploreKind,
  ExploreMap,
  ExploreMapSheet,
  ExploreSearch,
  ExploreSort,
  FoundPerson,
  SearchKind,
} from './explore.types';

/** The filters on a fact of an office, which a candidate and a post do not have. */
const OFFICE_FILTERS = [
  'scope',
  'minPayCents',
  'fitsDayJob',
  'maxHours',
  'deadlineWithin',
  'openSeat',
  'voteWithin',
  'minImpact',
  'minEase',
  'level',
] as const satisfies readonly (keyof ExploreFilters)[];

export const EXPLORE_KINDS: readonly ExploreKind[] = ['office', 'candidate', 'post'];

function officeFiltersSet(filters: ExploreFilters): number {
  return OFFICE_FILTERS.filter((key) => filters[key] !== DEFAULT_EXPLORE_FILTERS[key]).length;
}

function showsEveryKind(filters: ExploreFilters): boolean {
  return EXPLORE_KINDS.every((kind) => filters.show[kind]);
}

/** Whether a filter or an order is set that only the office list has: the grid then holds offices alone. */
export function listsOfficesOnly(filters: ExploreFilters): boolean {
  return officeFiltersSet(filters) > 0 || filters.sort !== DEFAULT_EXPLORE_FILTERS.sort;
}

/** The filters that differ from the defaults. The sort is no filter: its own button says it. */
export function activeFilterCount(filters: ExploreFilters): number {
  return officeFiltersSet(filters) + (showsEveryKind(filters) ? 0 : 1);
}

/** The mixed grid with no filter and the default sort; the office list otherwise, and for offices alone. */
export function gridSourceOf(filters: ExploreFilters): 'mix' | 'offices' {
  const others = filters.show.candidate || filters.show.post;
  return !listsOfficesOnly(filters) && others ? 'mix' : 'offices';
}

/**
 * The filters as they are kept: a filter or an order on offices brings the offices back where the
 * grid was set to leave them out.
 */
export function settledFilters(filters: ExploreFilters): ExploreFilters {
  return listsOfficesOnly(filters) && !filters.show.office
    ? { ...filters, show: DEFAULT_EXPLORE_FILTERS.show }
    : filters;
}

/** The groups the orders are offered in: what fits the person, what an office pays, and its dates. */
export type SortGroup = 'match' | 'pay' | 'dates';

const SORT_GROUPS: readonly { id: SortGroup; sorts: readonly ExploreSort[] }[] = [
  { id: 'match', sorts: ['opportunity', 'overall', 'ease', 'impact'] },
  { id: 'pay', sorts: ['pay', 'pay_term', 'pay_hourly'] },
  { id: 'dates', sorts: ['deadline'] },
];

/**
 * The orders a person is offered, in their groups. "Most impact" and "Best overall" weigh an office by
 * the person's own issues, so they are offered to a person who has some, which a visitor never does:
 * for anyone else a tile would have no number of theirs to show. The order in force is always listed.
 */
export function sortsFor(viewer: {
  hasIssues: boolean;
  chosen: ExploreSort;
}): readonly { id: SortGroup; sorts: readonly ExploreSort[] }[] {
  const isOffered = (sort: ExploreSort): boolean =>
    sort === viewer.chosen || viewer.hasIssues || (sort !== 'impact' && sort !== 'overall');
  return SORT_GROUPS.map(({ id, sorts }) => ({ id, sorts: sorts.filter(isOffered) }));
}

/** The tiles wanted on screen before the mixed grid stops looking for more of a chosen kind. */
const KIND_CELLS_MIN = 12;
/** The pages in a row that may hold none of the chosen kinds before the list is taken to have no more. */
const KIND_PAGES_WITHOUT = 3;

/**
 * The mixed grid with some kinds left out. The API mixes the kinds and takes no filter on them, so a
 * page is read on until enough tiles are found, or until some pages in a row hold none.
 */
export function mixOfKinds(input: {
  cells: readonly ExploreCell[];
  /** The kinds of the items of each page read, in order. */
  pages: readonly (readonly string[])[];
  filters: ExploreFilters;
  hasNextPage: boolean;
}): { cells: ExploreCell[]; ended: boolean; needsMore: boolean } {
  const { cells, pages, filters, hasNextPage } = input;
  if (showsEveryKind(filters)) {
    return { cells: [...cells], ended: false, needsMore: false };
  }
  const isWanted = (kind: string): boolean =>
    EXPLORE_KINDS.some((each) => each === kind && filters.show[each]);
  const kept = cells.filter((cell) => filters.show[cell.kind]);
  const last = pages.slice(-KIND_PAGES_WITHOUT);
  const ended = last.length === KIND_PAGES_WITHOUT && last.every((kinds) => !kinds.some(isWanted));
  return {
    cells: kept,
    ended,
    needsMore: !ended && hasNextPage && pages.length > 0 && kept.length < KIND_CELLS_MIN,
  };
}

function itemKeyOf(item: ExploreItem): string {
  switch (item.kind) {
    case 'office':
      return `office:${item.office.id}`;
    case 'post':
      return `post:${item.post.id}`;
    case 'candidate':
      return `candidate:${item.candidacy.id}`;
    default:
      return 'unknown';
  }
}

/** The most pages in a row that may bring only what was read before. */
const REPEATED_PAGES_MAX = 3;

/**
 * Whether the last page brought nothing that was not read before, so another one is wanted: a visitor's
 * list that began again after a scoring run repeats its first offices. Not without end.
 */
export function repeatsOnly(pages: readonly (readonly ExploreItem[])[]): boolean {
  const seen = new Set<string>();
  const brought = pages.map((items) => {
    const before = seen.size;
    for (const item of items) seen.add(itemKeyOf(item));
    return items.length > 0 && seen.size === before;
  });
  return (
    brought.at(-1) === true &&
    !(brought.length >= REPEATED_PAGES_MAX && brought.slice(-REPEATED_PAGES_MAX).every(Boolean))
  );
}

/** E-EXP-01's query: lists as one comma-separated value; never `near` or `bbox`. */
export function officeListParams(
  filters: ExploreFilters,
  selectedIssueId: string | null,
  limit: number,
): ExploreListParams {
  const params: ExploreListParams = { sort: filters.sort };
  if (filters.scope !== null) params.scope = filters.scope;
  // The chosen issue alone. What a person likes orders a list and never narrows it.
  if (selectedIssueId !== null) params.issue = selectedIssueId;
  if (filters.minPayCents !== null) params.minPay = filters.minPayCents;
  // false is no filter, so it is left out.
  if (filters.fitsDayJob) params.fitsDayJob = 'true';
  if (filters.maxHours !== null) params.maxHours = filters.maxHours;
  if (filters.deadlineWithin !== null) params.deadlineWithin = filters.deadlineWithin;
  if (filters.openSeat) params.openSeat = 'true';
  if (filters.voteWithin !== null) params.voteWithin = filters.voteWithin;
  if (filters.minImpact !== null) params.minImpact = filters.minImpact;
  if (filters.minEase !== null) params.minEase = filters.minEase;
  if (filters.level !== null) params.level = filters.level;
  params.limit = limit;
  return params;
}

/** E-EXP-03's query: the chosen issue, or every issue, said outright. */
export function exploreParams(selectedIssueId: string | null): ListExploreParams {
  return selectedIssueId === null ? OPENING_LIST : { issue: selectedIssueId };
}

/**
 * One grid cell for an E-EXP-03 item; null for a kind this build does not know (00 section 1.7), and
 * for a post with no media, since a post cell draws its first media item's thumbnail.
 */
export function toExploreCell(
  item: ExploreItem,
  office: (o: OfficeSummary) => OfficeEntry,
): ExploreCell | null {
  const phase = item.phase === undefined ? {} : { phase: item.phase };
  // A kind this build does not know matches no case and gives null.
  switch (item.kind) {
    case 'office':
      return { kind: 'office', office: office(item.office), ...phase };
    case 'post':
      if (item.post.media.length === 0) return null;
      return { kind: 'post', post: item.post, href: `/p/${item.post.id}`, ...phase };
    case 'candidate':
      return {
        kind: 'candidate',
        candidacy: item.candidacy,
        office: item.office,
        href: `/c/${item.candidacy.person.slug}`,
        ...phase,
      };
    default:
      return null;
  }
}

/** The key that tells a repeated grid item from a new one. */
function cellKeyOf(cell: ExploreCell): string {
  switch (cell.kind) {
    case 'office':
      return `office:${cell.office.office.id}`;
    case 'post':
      return `post:${cell.post.id}`;
    case 'candidate':
      return `candidacy:${cell.candidacy.id}`;
  }
}

/**
 * One cell per item, in the API's order: an office, a candidate, or a post with a finished first
 * media item. A repeated item keeps its first place; an item of a kind this build does not draw,
 * and a post with no media, are dropped.
 */
export function cellsOf(
  items: readonly ExploreItem[],
  toEntry: (office: OfficeSummary) => OfficeEntry,
): ExploreCell[] {
  const seen = new Set<string>();
  const cells: ExploreCell[] = [];
  for (const item of items) {
    const cell = toExploreCell(item, toEntry);
    if (cell === null) continue;
    const key = cellKeyOf(cell);
    if (seen.has(key)) continue;
    seen.add(key);
    cells.push(cell);
  }
  return cells;
}

/** A People row: the person's page, unless the person is only on a roster. */
function toPersonEntry(
  person: PersonSummary,
  onToggleFollowPerson: (person: PersonSummary) => void,
): PersonEntry {
  return {
    person,
    href: person.rosterOnly ? null : `/c/${person.slug}`,
    // A visitor's press asks for an account.
    onToggleFollow: () => {
      onToggleFollowPerson(person);
    },
  };
}

/** The search sections from one E-EXP-04 answer, in display order. */
export function buildSearchSections(
  result: SearchResult,
  deps: {
    office: (o: OfficeSummary) => OfficeEntry;
    onToggleFollowPerson: (person: PersonSummary) => void;
    user: (u: UserSummary) => UserEntry;
  },
): Pick<ExploreSearch, 'offices' | 'people' | 'users' | 'order'> {
  const offices: OfficeEntry[] = [];
  const people: FoundPerson[] = [];
  const users: UserEntry[] = [];
  const order: SearchKind[] = [];
  for (const item of result.items) {
    // Each kind keeps the API's order; a kind this build does not know is dropped.
    switch (item.kind) {
      case 'office':
        offices.push(deps.office(item.office));
        order.push('offices');
        break;
      case 'person':
        people.push({
          ...toPersonEntry(item.person, deps.onToggleFollowPerson),
          office: personOfficeOf(item),
        });
        order.push('people');
        break;
      case 'user':
        users.push(deps.user(item.user));
        order.push('accounts');
        break;
      default:
        break;
    }
  }
  return { offices, people, users, order };
}

/** The Accounts rows of a search, in the API's order; items of another kind are not accounts. */
export function usersOf(
  items: readonly SearchItem[],
  viewerId: string | null,
  onToggleFollow: (user: UserSummary) => void,
): UserEntry[] {
  return items.flatMap((item) =>
    item.kind === 'user' ? [buildUserEntry(item.user, { viewerId, onToggleFollow })] : [],
  );
}

/** One cell per office, in order; a repeated office keeps its first place. */
export function officeCellsOf(
  offices: readonly OfficeSummary[],
  toEntry: (office: OfficeSummary) => OfficeEntry,
): ExploreCell[] {
  const seen = new Set<string>();
  const cells: ExploreCell[] = [];
  for (const office of offices) {
    if (seen.has(office.id)) continue;
    seen.add(office.id);
    cells.push({ kind: 'office', office: toEntry(office) });
  }
  return cells;
}

/** A paged list's status from its infinite query. */
export function pagedStatusOf(q: {
  isPending: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
}): Paged<unknown>['status'] {
  if (q.isPending) return 'loading';
  if (q.isFetchingNextPage) return 'loadingMore';
  if (q.isFetchNextPageError) return 'moreFailed';
  if (!q.hasNextPage) return 'end';
  return 'ready';
}

/**
 * D-1142: whether the buttons of the level stand on a map in view. There they are the one control of
 * the level; anywhere else Filters offers it. A map has them from its first drawing on, also while it
 * loads and where it failed. `form`: a phone shows the grid or the map, a tablet the
 * map over the grid until search is open, a desktop always the map beside its list.
 */
export function levelIsOnMap(
  data: {
    mode: 'grid' | 'map';
    search: { active: boolean };
    map: { status: ExploreMap['status']; props: object | null };
  },
  form: 'compact' | 'medium' | 'expanded',
): boolean {
  if (data.map.props === null || data.map.status === 'unsupported') return false;
  if (form === 'expanded') return true;
  return !data.search.active && (form === 'medium' || data.mode === 'map');
}

/**
 * D-1142: whether what is selected stays when the level changes. A state, a county, a city or a
 * township has offices of every level, so its list narrows with the map. A pin, and a district of
 * one level, goes with a level that is not its own.
 */
export function staysSelected(selection: MapSelection | null, level: Level | null): boolean {
  if (selection?.kind !== 'district') return false;
  return (
    level === null ||
    selection.level === level ||
    (selection.districtKind !== null && PLACE_KINDS.includes(selection.districtKind))
  );
}

/**
 * MAP-first-open-sequence: whether this mount of the map is asked to play it. Only the session's
 * first open, only with a home area, and never when the map opens on an office's district or a place.
 */
export function firstOpenSequenceOf(input: {
  firstOpenOwed: boolean;
  homeBounds: LngLatBounds | null;
  selection: MapSelection | null;
  cameraRequest: MapCameraRequest | null;
}): boolean {
  return (
    input.firstOpenOwed &&
    input.homeBounds !== null &&
    input.selection === null &&
    input.cameraRequest === null
  );
}

/** The district to highlight for an office; null for none and for a level with no layer. */
export function highlightOf(office: OfficeSummary | null): OfficeMapProps['highlight'] {
  if (office === null) return null;
  const { level, tileId } = office.district;
  switch (level) {
    case 'local':
    case 'county':
    case 'state':
    case 'federal':
    case 'special':
      return { tileId, level };
  }
}

/** The sheet's head: the selection's name and the numbers the screen words. */
export function sheetPlaceOf(
  selection: MapSelection,
  listTotal: number | null,
  /** The offices read; null while the list has more. */
  loadedCount: number | null,
  hoveredIndex: number | null,
  filtered = false,
): ExploreMapSheet['place'] {
  // A pin under a filter counts the offices that pass it.
  const matching = selection.kind === 'place' ? selection.matchCount : null;
  // Under a filter the list's total holds: a tile may be older than the list, and its own count is of
  // every office.
  const counted = filtered ? (listTotal ?? matching) : (matching ?? selection.officeCount);
  return {
    name: selection.kind === 'district' ? selection.name : null,
    officeCount: selection.officeCount,
    position: hoveredIndex === null ? 1 : hoveredIndex + 1,
    of: counted ?? listTotal ?? loadedCount,
  };
}

/**
 * An office for a visitor: each action asks for an account, and is finished on Explore after it
 * (D-1088).
 */
export function visitorEntryOf(
  office: OfficeSummary,
  ask: (action: PendingAction, subject: SignUpSubject) => void,
  detailOf: (office: OfficeSummary) => string | null,
): OfficeEntry {
  const target = { officeId: office.id, slug: office.slug };
  // Read when the press is made: most offices of a list are never pressed.
  const subject = (): SignUpSubject => ({
    kind: 'office',
    title: office.title,
    detail: detailOf(office),
    illustration: illustrationFor(office.officeTypeId),
  });
  return {
    office,
    href: `/office/${office.slug}`,
    itemKey: `office:${office.id}`,
    actions: {
      ...runStateFor(office, true),
      following: false,
      bookmarked: false,
      onRun: () => {
        ask({ kind: 'run', ...target }, subject());
      },
      onToggleFollow: () => {
        ask({ kind: 'follow_office', ...target }, subject());
      },
      onToggleBookmark: () => {
        ask({ kind: 'bookmark_office', ...target }, subject());
      },
    },
  };
}

/** A person as the sign-up prompt shows them. */
export function personSubjectOf(person: PersonSummary): SignUpSubject {
  return { kind: 'person', title: person.name, detail: null, image: person.photo };
}

/**
 * A visitor's filters. With no ZIP code there are no districts and no state, so those two scopes
 * fall back to the nation; an order by the person's own issues falls back to the default one.
 */
export function filtersForVisitor(filters: ExploreFilters, hasZip: boolean): ExploreFilters {
  const homeless = !hasZip && (filters.scope === 'mine' || filters.scope === 'state');
  const personal = filters.sort === 'impact' || filters.sort === 'overall';
  if (!homeless && !personal) return filters;
  return {
    ...filters,
    scope: homeless ? null : filters.scope,
    sort: personal ? DEFAULT_EXPLORE_FILTERS.sort : filters.sort,
  };
}

const ZIP_IN_PROGRESS = /^[0-9]{1,5}(-[0-9]{0,4})?$/;

/** Whether a typed text is a ZIP code or the start of one, which never goes into a search (D-1088). */
export function isZipText(text: string): boolean {
  return ZIP_IN_PROGRESS.test(text);
}

const SEARCH_MIN_CHARS = 2;

/** Whether a search is asked for the text: never for one letter, nor for a visitor's ZIP code. */
export function isSearched(text: string, isVisitor: boolean): boolean {
  const trimmed = text.trim();
  return trimmed.length >= SEARCH_MIN_CHARS && !(isVisitor && isZipText(trimmed));
}

/** One office with its link and its action row. */
export function officeEntryOf(
  office: OfficeSummary,
  toggles: OfficeToggles,
  runOffice: RunOffice['run'],
): OfficeEntry {
  const run = runStateFor(office, true);
  return {
    office,
    href: `/office/${office.slug}`,
    itemKey: `office:${office.id}`,
    actions: {
      ...run,
      following: office.viewer.following,
      bookmarked: office.viewer.bookmarked,
      onRun: () => {
        runOffice(office, { openPlan: true });
      },
      onToggleFollow: () => {
        toggles.setFollowing(office, !office.viewer.following);
      },
      onToggleBookmark: () => {
        toggles.setBookmarked(office.id, !office.viewer.bookmarked);
      },
    },
  };
}
