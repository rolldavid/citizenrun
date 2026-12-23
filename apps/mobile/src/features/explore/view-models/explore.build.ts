// SCR-explore: the pure parts of the Explore view-model.
import type {
  ExploreItem,
  LngLatBounds,
  OfficeSummary,
  PersonSummary,
  SearchItem,
  SearchResult,
  UserSummary,
} from '@citizenrun/shared';
import type { ListExploreParams } from '@citizenrun/shared/api';

import type { OfficeToggles, RunOffice } from '@/features/office';
import type { PendingAction } from '@/lib/pending-action';
import type { OfficeEntry, Paged, PersonEntry, UserEntry } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';
import { buildUserEntry } from '@/lib/view-models/user-href';

import type { ExploreListParams } from '../data/use-zip-explore';
import type { MapLevel } from '../map/layers';
import type { MapCameraRequest, MapSelection, OfficeMapProps } from '../map/office-map.types';

import { DEFAULT_EXPLORE_FILTERS } from './explore.types';
import type {
  ExploreCell,
  ExploreFilters,
  ExploreMapSheet,
  ExploreSearch,
  ExploreSortChip,
} from './explore.types';

const FILTER_KEYS = Object.keys(DEFAULT_EXPLORE_FILTERS) as readonly (keyof ExploreFilters)[];

/** The filters that differ from the defaults, the sort included. */
export function activeFilterCount(filters: ExploreFilters): number {
  return FILTER_KEYS.filter((key) => filters[key] !== DEFAULT_EXPLORE_FILTERS[key]).length;
}

/** The chip that shows the filters' sort: the sort when it is one of the three, else none. */
export function sortChipOf(filters: ExploreFilters): ExploreSortChip | null {
  switch (filters.sort) {
    case 'ease':
    case 'impact':
    case 'pay':
      return filters.sort;
    case 'opportunity':
    case 'deadline':
      return null;
  }
}

/**
 * The filters after a press on a sort chip: its sort, or the default order when it was already
 * chosen. The chips and the filter sheet's radios set this one sort.
 */
export function filtersForSortChip(filters: ExploreFilters, chip: ExploreSortChip): ExploreFilters {
  return {
    ...filters,
    sort: filters.sort === chip ? DEFAULT_EXPLORE_FILTERS.sort : chip,
  };
}

/** The mixed grid with no filter and the default sort; the office list otherwise. */
export function gridSourceOf(filters: ExploreFilters): 'mix' | 'offices' {
  return activeFilterCount(filters) === 0 ? 'mix' : 'offices';
}

/** E-EXP-01's query: lists as one comma-separated value; never `near` or `bbox`. */
export function officeListParams(
  filters: ExploreFilters,
  selectedIssueId: string | null,
  viewerIssueIds: readonly string[],
  limit: number,
): ExploreListParams {
  const params: ExploreListParams = { sort: filters.sort };
  if (filters.scope !== null) params.scope = filters.scope;
  // A chosen issue, else "My issues": the viewer's own.
  const issues = selectedIssueId === null ? viewerIssueIds : [selectedIssueId];
  if (issues.length > 0) params.issue = issues.join(',');
  if (filters.minPayCents !== null) params.minPay = filters.minPayCents;
  // false is no filter, so it is left out.
  if (filters.fitsDayJob) params.fitsDayJob = 'true';
  if (filters.maxHours !== null) params.maxHours = filters.maxHours;
  if (filters.deadlineWithin !== null) params.deadlineWithin = filters.deadlineWithin;
  if (filters.minImpact !== null) params.minImpact = filters.minImpact;
  if (filters.minEase !== null) params.minEase = filters.minEase;
  params.limit = limit;
  return params;
}

/** E-EXP-03's query: an absent issue means the viewer's issues. */
export function exploreParams(selectedIssueId: string | null): ListExploreParams {
  return selectedIssueId === null ? {} : { issue: selectedIssueId };
}

/**
 * One grid cell for an E-EXP-03 item; null for a kind this build does not know (00 section 1.7), and
 * for a post with no media, since a post cell draws its first media item's thumbnail.
 */
export function toExploreCell(
  item: ExploreItem,
  office: (o: OfficeSummary) => OfficeEntry,
): ExploreCell | null {
  // A kind this build does not know matches no case and gives null.
  switch (item.kind) {
    case 'office':
      return { kind: 'office', office: office(item.office) };
    case 'post':
      if (item.post.media.length === 0) return null;
      return { kind: 'post', post: item.post, href: `/p/${item.post.id}` };
    case 'candidate':
      return {
        kind: 'candidate',
        candidacy: item.candidacy,
        office: item.office,
        href: `/c/${item.candidacy.person.slug}`,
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
    // Explore is class session: the viewer is always signed in.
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
): Pick<ExploreSearch, 'offices' | 'people' | 'users'> {
  const offices: OfficeEntry[] = [];
  const people: PersonEntry[] = [];
  const users: UserEntry[] = [];
  for (const item of result.items) {
    // Each section keeps the API's order; a kind this build does not know is dropped. A person
    // item's office has no place in a PersonEntry and is not carried.
    switch (item.kind) {
      case 'office':
        offices.push(deps.office(item.office));
        break;
      case 'person':
        people.push(toPersonEntry(item.person, deps.onToggleFollowPerson));
        break;
      case 'user':
        users.push(deps.user(item.user));
        break;
      default:
        break;
    }
  }
  return { offices, people, users };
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

/** The first level of a visit: local with a home area, federal without (PC7B-13). */
export function initialLevel(home: LngLatBounds | null): MapLevel {
  return home === null ? 'federal' : 'local';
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
  loadedCount: number,
  hoveredIndex: number | null,
  filtered = false,
): ExploreMapSheet['place'] {
  // A pin under a filter counts the offices that pass it.
  const matching = selection.kind === 'place' ? selection.matchCount : null;
  // Under a filter the tile's own count is of every office: the list's total is the one that holds.
  const whole = filtered ? null : selection.officeCount;
  return {
    name: selection.kind === 'district' ? selection.name : null,
    officeCount: selection.officeCount,
    position: hoveredIndex === null ? 1 : hoveredIndex + 1,
    of: matching ?? whole ?? listTotal ?? loadedCount,
  };
}

/** One office with its link and its action row. */
/**
 * An office for a visitor: each action asks for an account, and is finished on Explore after it
 * (D-1088).
 */
export function visitorEntryOf(
  office: OfficeSummary,
  ask: (action: PendingAction) => void,
): OfficeEntry {
  const target = { officeId: office.id, slug: office.slug };
  return {
    office,
    href: `/office/${office.slug}`,
    itemKey: `office:${office.id}`,
    actions: {
      ...runStateFor(office, true),
      following: false,
      bookmarked: false,
      onRun: () => {
        ask({ kind: 'run', ...target });
      },
      onToggleFollow: () => {
        ask({ kind: 'follow_office', ...target });
      },
      onToggleBookmark: () => {
        ask({ kind: 'bookmark_office', ...target });
      },
    },
  };
}

/** A visitor with no ZIP code has no districts and no state, so those two scopes fall back to the nation. */
export function filtersForVisitor(filters: ExploreFilters, hasZip: boolean): ExploreFilters {
  return hasZip || filters.scope === null || filters.scope === 'nation'
    ? filters
    : { ...filters, scope: null };
}

const ZIP_IN_PROGRESS = /^[0-9]{1,5}(-[0-9]{0,4})?$/;

/** Whether a typed text is a ZIP code or the start of one, which never goes into a search (D-1088). */
export function isZipText(text: string): boolean {
  return ZIP_IN_PROGRESS.test(text);
}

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
