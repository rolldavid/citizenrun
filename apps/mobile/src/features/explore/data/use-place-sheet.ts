import type { OfficeListPage } from '@citizenrun/shared';
import { useListOfficesInfinite } from '@citizenrun/shared/api';
import type { ListOfficesParams } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

import type { ExploreFilters } from '../view-models/explore.types';

const SHEET_PAGE = 20;
const NO_DISTRICT = '';

function nextCursorOf(page: OfficeListPage): string | undefined {
  return page.nextCursor ?? undefined;
}

/**
 * E-EXP-01 for a selected district or place: the offices that pass the filters (placeFilterParams),
 * in the order the filters sort by. Not retried: a 422 area_too_large answers the same each time.
 */
export function usePlaceSheet(
  districtId: string | null,
  sort: ExploreFilters['sort'],
  filters: Omit<ListOfficesParams, 'district' | 'sort' | 'limit'> = {},
): UseInfiniteQueryResult<InfiniteData<OfficeListPage, string | undefined>> {
  // With no district nothing is read, and the key still names one: without it, it would be the key of
  // the grid sorted the same way, and the sheet would hold and read on the grid's own list.
  const params: ListOfficesParams = {
    ...filters,
    district: districtId ?? NO_DISTRICT,
    sort,
    limit: SHEET_PAGE,
  };
  return useListOfficesInfinite<InfiniteData<OfficeListPage, string | undefined>, Error>(params, {
    query: {
      enabled: districtId !== null,
      retry: false,
      initialPageParam: undefined,
      getNextPageParam: nextCursorOf,
    },
  });
}
