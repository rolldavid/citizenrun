import type { MapPlace, OfficeListPage } from '@citizenrun/shared';
import { listOffices, useGetMapPlace, useListOfficesInfinite } from '@citizenrun/shared/api';
import type { GetMapPlaceParams, ListOfficesParams } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult, UseQueryResult } from '@tanstack/react-query';

const COUNTS_STALE_MS = 60_000;

/** The offices of a chosen place counted by level, under the filters (placeFilterParams). */
export function useMapPlace(
  districtId: string | null,
  params: GetMapPlaceParams,
): UseQueryResult<MapPlace> {
  return useGetMapPlace<MapPlace, Error>(districtId ?? '', params, {
    query: { enabled: districtId !== null, staleTime: COUNTS_STALE_MS },
  });
}

/**
 * The rows of one level of a place (placeGroupListParams); null asks for nothing. The first request
 * reads `params.limit` rows, and each one after it `pageSize`.
 */
export function usePlaceGroup(
  params: ListOfficesParams | null,
  pageSize: number,
): UseInfiniteQueryResult<InfiniteData<OfficeListPage, string | undefined>> {
  return useListOfficesInfinite<InfiniteData<OfficeListPage, string | undefined>, Error>(
    params ?? undefined,
    {
      query: {
        enabled: params !== null,
        retry: false,
        queryFn: ({ pageParam, signal }) =>
          listOffices(
            typeof pageParam === 'string'
              ? { ...params, limit: pageSize, cursor: pageParam }
              : { ...params },
            { signal },
          ),
        initialPageParam: undefined,
        getNextPageParam: (page: OfficeListPage): string | undefined =>
          page.nextCursor ?? undefined,
      },
    },
  );
}
