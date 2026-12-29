import type { ExploreItemPage, OfficeListPage } from '@citizenrun/shared';
import { useListExploreInfinite, useListOfficesInfinite } from '@citizenrun/shared/api';
import type { ListExploreParams, ListOfficesParams } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

// The pages are typed as the shared schemas: the generated models mark every PersonSummary they hold
// as nullable, which the schemas do not.

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/**
 * E-EXP-03: the mixed grid. While it is `held` nothing but the person's press reads it again: its order
 * has changed since, and would move under them when they come back to the app.
 */
export function useExploreMix(
  params: ListExploreParams,
  enabled: boolean,
  held = false,
): UseInfiniteQueryResult<InfiniteData<ExploreItemPage, string | undefined>> {
  return useListExploreInfinite<InfiniteData<ExploreItemPage, string | undefined>, Error>(params, {
    query: {
      enabled,
      initialPageParam: undefined,
      getNextPageParam: nextCursorOf,
      refetchOnWindowFocus: !held,
      refetchOnReconnect: !held,
    },
  });
}

/** E-EXP-01: the filtered grid of offices. */
export function useOfficeGrid(
  params: ListOfficesParams,
  enabled: boolean,
): UseInfiniteQueryResult<InfiniteData<OfficeListPage, string | undefined>> {
  return useListOfficesInfinite<InfiniteData<OfficeListPage, string | undefined>, Error>(params, {
    query: { enabled, initialPageParam: undefined, getNextPageParam: nextCursorOf },
  });
}
