import type { OfficeListPage } from '@citizenrun/shared';
import { useListOfficesInfinite } from '@citizenrun/shared/api';
import type { ListOfficesParams } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

import type { ExploreFilters } from '../view-models/explore.types';

const SHEET_PAGE = 20;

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
  const params: ListOfficesParams =
    districtId === null
      ? { sort, limit: SHEET_PAGE }
      : { ...filters, district: districtId, sort, limit: SHEET_PAGE };
  return useListOfficesInfinite<InfiniteData<OfficeListPage, string | undefined>, Error>(params, {
    query: {
      enabled: districtId !== null,
      retry: false,
      initialPageParam: undefined,
      getNextPageParam: nextCursorOf,
    },
  });
}
