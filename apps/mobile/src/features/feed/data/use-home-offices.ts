import type { OfficeListPage } from '@citizenrun/shared';
import { useListOfficesInfinite } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { useCallback } from 'react';

import { querySource } from '@/lib/view-models/query';
import type { QuerySource } from '@/lib/view-models/query';

export type HomeOffices = {
  pages: readonly OfficeListPage[] | null; // null before the first page
  source: QuerySource;
  isFetchingNextPage: boolean;
  nextPageFailed: boolean;
  hasNextPage: boolean;
  fetchNext: () => void; // only when hasNextPage && !isFetching
  retryNext: () => void;
  refetch: () => void;
};

/**
 * E-EXP-01 with no parameters: the server lists the viewer's districts when it has them and the
 * nation otherwise. Every loaded page is kept.
 */
export function useHomeOffices(): HomeOffices {
  // Typed as the shared OfficeListPage, the response's schema: the generated model marks every
  // PersonSummary it holds as nullable, which the schema does not.
  const query = useListOfficesInfinite<InfiniteData<OfficeListPage, string | undefined>, Error>(
    undefined,
    {
      query: {
        initialPageParam: undefined,
        // undefined, never null, at the end: TanStack reads only undefined as "no next page".
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
    },
  );
  const {
    data,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
    refetch,
  } = query;
  // TanStack binds fetchNextPage and refetch once per observer, so these keep their identity
  // between renders while the paging state stands.
  const fetchNext = useCallback(() => {
    if (hasNextPage && !isFetching) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetching, fetchNextPage]);
  const retryNext = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);
  const refetchAll = useCallback(() => {
    void refetch();
  }, [refetch]);
  return {
    pages: data === undefined ? null : data.pages,
    source: querySource(query),
    isFetchingNextPage,
    nextPageFailed: isFetchNextPageError,
    hasNextPage,
    fetchNext,
    retryNext,
    refetch: refetchAll,
  };
}
