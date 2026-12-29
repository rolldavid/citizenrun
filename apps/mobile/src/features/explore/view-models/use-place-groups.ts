// The offices of a chosen place by level of government (D-1087): the counts of every level, and
// the rows of each group that is open. A state, a county, a city or a township is such a place;
// any other selection keeps the flat list of its own district.
import type { Level, OfficeSummary, OfficeType } from '@citizenrun/shared';
import { useMemo, useState } from 'react';

import type { OfficeEntry } from '@/lib/view-models/common.types';
import { failureCode, readApiFailure } from '@/lib/view-models/query';

import { useMapPlace, usePlaceGroup } from '../data/use-map-place';
import { LEVEL_ORDER } from '../map/layer-ids';
import type { MapSelection } from '../map/office-map.types';
import { PLACE_KINDS } from '../map/selection';

import type { ExploreFilters, ExplorePlace, ExplorePlaceGroup } from './explore.types';
import {
  PLACE_PREVIEW_ROWS,
  buildPlaceOffices,
  placeFilterParams,
  placeGroupListParams,
} from './place-offices.build';

/**
 * The rows a group reads when it opens: those it shows and one more, so a group of one more than
 * that is whole. A place has up to five groups, and each row read is part of a visitor's day.
 */
export const PLACE_GROUP_FIRST = PLACE_PREVIEW_ROWS + 1;
/** How many of a place's levels stand open at first; each other level shows its name and count until it is opened. */
export const PLACE_OPEN_LEVELS = 2;
/** The rows each later request of a group reads, from "Show all" on. */
export const PLACE_GROUP_PAGE = 20;

/** The district of a selection whose offices are listed by level; null for a pin and any other district. */
export function groupedPlaceOf(selection: MapSelection | null): string | null {
  if (selection?.kind !== 'district' || selection.districtKind === null) return null;
  return PLACE_KINDS.includes(selection.districtKind) ? selection.districtId : null;
}

/**
 * The order of a place's groups: its own level first, then the levels inside it, then the levels
 * it lies in, nearest first. A county reads County, Local, Special, State, Federal.
 */
export function placeGroupOrder(own: Level): readonly Level[] {
  const at = LEVEL_ORDER.indexOf(own);
  if (at < 0) return LEVEL_ORDER;
  return [own, ...LEVEL_ORDER.slice(at + 1), ...LEVEL_ORDER.slice(0, at).reverse()];
}

type Choices = {
  districtId: string | null;
  /** The levels the person has opened (true) or closed (false); any other stands as it first did. */
  open: Readonly<Partial<Record<Level, boolean>>>;
  /** The levels whose every row was asked for. */
  all: readonly Level[];
};

function uniqueOffices(pages: readonly { items: readonly OfficeSummary[] }[]): OfficeSummary[] {
  const seen = new Set<string>();
  const out: OfficeSummary[] = [];
  for (const page of pages) {
    for (const office of page.items) {
      if (seen.has(office.id)) continue;
      seen.add(office.id);
      out.push(office);
    }
  }
  return out;
}

export function usePlaceGroups(input: {
  /** groupedPlaceOf(selection). */
  districtId: string | null;
  filters: ExploreFilters;
  selectedIssueId: string | null;
  officeTypes: readonly OfficeType[];
  toEntry: (office: OfficeSummary) => OfficeEntry;
}): ExplorePlace | null {
  const { districtId, filters, selectedIssueId, officeTypes, toEntry } = input;
  // What the person opened and closed belongs to one place: another place starts as it is drawn.
  const [stored, setChoices] = useState<Choices>({ districtId, open: {}, all: [] });
  const choices: Choices =
    stored.districtId === districtId ? stored : { districtId, open: {}, all: [] };

  const params = useMemo(
    () => placeFilterParams(filters, selectedIssueId),
    [filters, selectedIssueId],
  );
  const counts = useMapPlace(districtId, params);
  const place = useMemo(
    () => (counts.data === undefined ? null : buildPlaceOffices(counts.data, officeTypes)),
    [counts.data, officeTypes],
  );

  // `groups` holds only levels with an office, so no empty one takes a place here.
  const openAtFirst =
    place === null
      ? []
      : placeGroupOrder(place.level)
          .filter((level) => place.groups.some((group) => group.level === level))
          .slice(0, PLACE_OPEN_LEVELS);
  const isOpen = (level: Level): boolean => choices.open[level] ?? openAtFirst.includes(level);

  const rowsParams = (level: Level): Parameters<typeof usePlaceGroup>[0] => {
    if (districtId === null || place === null || !isOpen(level)) return null;
    if (!place.groups.some((group) => group.level === level)) return null;
    return placeGroupListParams(districtId, level, filters, selectedIssueId, PLACE_GROUP_FIRST);
  };
  // One query per level, always five, so the hooks keep their order.
  const rows: Readonly<Record<Level, ReturnType<typeof usePlaceGroup>>> = {
    federal: usePlaceGroup(rowsParams('federal'), PLACE_GROUP_PAGE),
    state: usePlaceGroup(rowsParams('state'), PLACE_GROUP_PAGE),
    county: usePlaceGroup(rowsParams('county'), PLACE_GROUP_PAGE),
    local: usePlaceGroup(rowsParams('local'), PLACE_GROUP_PAGE),
    special: usePlaceGroup(rowsParams('special'), PLACE_GROUP_PAGE),
  };

  if (districtId === null) return null;
  const onRetry = (): void => {
    void counts.refetch();
  };
  const unread = { level: null, total: 0, complete: false, groups: [], onRetry } as const;
  if (place === null) {
    // A second try shows the loading rows again, not the failure it is trying to leave.
    return counts.isError && !counts.isFetching
      ? { ...unread, status: 'error', errorCode: failureCode(readApiFailure(counts.error)) }
      : { ...unread, status: 'loading', errorCode: null };
  }

  const choose = (change: (base: Choices) => Partial<Choices>): void => {
    setChoices((before) => {
      const base: Choices =
        before.districtId === districtId ? before : { districtId, open: {}, all: [] };
      return { ...base, ...change(base) };
    });
  };

  const groups = placeGroupOrder(place.level).flatMap((level): ExplorePlaceGroup[] => {
    const group = place.groups.find((each) => each.level === level);
    if (group === undefined) return [];
    const query = rows[level];
    const read = query.data === undefined ? [] : uniqueOffices(query.data.pages);
    const open = isOpen(level);
    const showsAll = choices.all.includes(level);
    const shown = showsAll ? read : read.slice(0, PLACE_PREVIEW_ROWS);
    // The counts are asked for less often than the rows: they can be older, and lower.
    const count = Math.max(group.count, read.length);
    // What is read and what the server says is to come decide whether there is more, never the count.
    const further = read.length > shown.length || query.hasNextPage;
    // "Show all 7" only where the list itself has 7, and one press shows them.
    const listed = query.data?.pages[0]?.total ?? null;
    const oneFurther = query.hasNextPage ? PLACE_GROUP_PAGE : 0;
    const wholeCount = listed === count && listed <= read.length + oneFurther;
    const failed = query.data === undefined && query.isError && !query.isFetching;
    const moreFailed = showsAll && query.isFetchNextPageError && !query.isFetchingNextPage;
    return [
      {
        level,
        count,
        approximate: group.approximate,
        open,
        offices: shown.map(toEntry),
        loading: open && !failed && (query.data === undefined || query.isFetchingNextPage),
        failed,
        moreFailed,
        more:
          query.data === undefined || !further ? null : !showsAll && wholeCount ? 'all' : 'next',
        onToggle: () => {
          choose((base) => ({ open: { ...base.open, [level]: !open } }));
        },
        onMore: () => {
          if (!showsAll) choose((base) => ({ all: [...base.all, level] }));
          if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
        },
        onRetry: () => {
          // Rows that were read stay: only the page that failed is asked for again.
          if (query.data === undefined) void query.refetch();
          else if (!query.isFetchingNextPage) void query.fetchNextPage();
        },
      },
    ];
  });

  return {
    status: 'ready',
    errorCode: null,
    onRetry,
    level: place.level,
    total: place.total,
    complete: place.complete,
    groups,
  };
}
