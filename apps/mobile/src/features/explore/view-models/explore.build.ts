// SCR-explore: the pure parts of the Explore view-model.
import type { ExploreItem, LngLatBounds, OfficeSummary } from '@citizenrun/shared';
import type { ListExploreParams, ListOfficesParams } from '@citizenrun/shared/api';

import type { OfficeToggles } from '@/features/office';
import type { OfficeEntry, Paged } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';

import type { MapLevel } from '../map/layers';
import type { MapSelection, OfficeMapProps } from '../map/office-map.types';

import { DEFAULT_EXPLORE_FILTERS } from './explore.types';
import type { ExploreCell, ExploreFilters, ExploreMapSheet } from './explore.types';

/** Run is not built yet: its slot stays hidden (R-094). */
const MILESTONE_HAS_RUN = false;

const FILTER_KEYS = Object.keys(DEFAULT_EXPLORE_FILTERS) as readonly (keyof ExploreFilters)[];

/** The filters that differ from the defaults, the sort included. */
export function activeFilterCount(filters: ExploreFilters): number {
  return FILTER_KEYS.filter((key) => filters[key] !== DEFAULT_EXPLORE_FILTERS[key]).length;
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
): ListOfficesParams {
  const params: ListOfficesParams = { sort: filters.sort };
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

/** One cell per office item, in order; items of another kind and repeated offices are dropped. */
export function cellsOf(
  items: readonly ExploreItem[],
  toEntry: (office: OfficeSummary) => OfficeEntry,
): ExploreCell[] {
  return officeCellsOf(
    items.flatMap((item) => {
      // An item of a kind this build does not draw yet is dropped.
      const kind: string = item.kind;
      return kind === 'office' ? [item.office] : [];
    }),
    toEntry,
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

/** The district to highlight for an office; null for none and for a level with no layer. */
export function highlightOf(office: OfficeSummary | null): OfficeMapProps['highlight'] {
  if (office === null) return null;
  const { level, tileId } = office.district;
  switch (level) {
    case 'local':
    case 'county':
    case 'state':
    case 'federal':
      return { tileId, level };
    case 'special':
      return null;
  }
}

/** The sheet's head: the selection's name and the numbers the screen words. */
export function sheetPlaceOf(
  selection: MapSelection,
  issueMode: boolean,
  listTotal: number | null,
  loadedCount: number,
  hoveredIndex: number | null,
): ExploreMapSheet['place'] {
  const issueCount = issueMode && selection.kind === 'place' ? selection.issueOfficeCount : null;
  return {
    name: selection.kind === 'district' ? selection.name : null,
    officeCount: selection.officeCount,
    position: hoveredIndex === null ? 1 : hoveredIndex + 1,
    of: issueCount ?? selection.officeCount ?? listTotal ?? loadedCount,
  };
}

/** One office with its link and its action row. */
export function officeEntryOf(office: OfficeSummary, toggles: OfficeToggles): OfficeEntry {
  const run = runStateFor(office, MILESTONE_HAS_RUN);
  return {
    office,
    href: `/office/${office.slug}`,
    itemKey: `office:${office.id}`,
    actions: {
      ...run,
      following: office.viewer.following,
      bookmarked: office.viewer.bookmarked,
      onRun: doNothing,
      onToggleFollow: () => {
        toggles.setFollowing(office.id, !office.viewer.following);
      },
      onToggleBookmark: () => {
        toggles.setBookmarked(office.id, !office.viewer.bookmarked);
      },
    },
  };
}

function doNothing(): void {
  // Run is hidden
}
