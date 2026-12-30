import { useCallback } from 'react';

import type { Paged } from '@/lib/view-models/common.types';

import { pagedStatus } from '../view-models/own-profile.build';

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
export function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/** The fields of a generated infinite query that the paging controls read. */
export type PagesQuery = {
  data: { pages: readonly unknown[] } | undefined;
  isError: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
  fetchNextPage: () => Promise<unknown>;
  refetch: () => Promise<unknown>;
};

/** A paged list's callbacks; the next page is asked only when one exists and nothing is in flight. */
export function usePagedControls(
  query: PagesQuery,
): Pick<Paged<never>, 'status' | 'onEndReached' | 'onRetryMore'> {
  const { data, isError, isFetching, isFetchingNextPage, isFetchNextPageError, hasNextPage } =
    query;
  const { fetchNextPage, refetch } = query;
  const hasData = data !== undefined;
  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);
  // A failed first page has nothing to continue from: it is asked again.
  const onRetryMore = useCallback(() => {
    if (hasData) void fetchNextPage();
    else void refetch();
  }, [hasData, fetchNextPage, refetch]);
  const status = pagedStatus({
    hasData,
    isError,
    isFetchingNextPage,
    isFetchNextPageError,
    hasNextPage,
  });
  return { status, onEndReached, onRetryMore };
}
