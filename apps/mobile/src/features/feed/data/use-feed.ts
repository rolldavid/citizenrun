import { ApiError, FEED_CONSTANTS } from '@citizenrun/shared';
import type { ErrorCode, FeedPage } from '@citizenrun/shared';
import { getFeed, useGetFeedInfinite } from '@citizenrun/shared/api';
import type { GetFeedParams } from '@citizenrun/shared/api';
import { hashKey, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { feedQueryKey } from '@/lib/optimistic-feed';
import type { FeedInfiniteData } from '@/lib/optimistic-feed';

import { firstPageOnly } from './feed-pages';

const HOUR_MS = 3_600_000;
const NO_PAGES: readonly FeedPage[] = [];

/** E-FEED-01's first page, typed as the shared FeedPage, the response's schema: the generated model marks media nullable. */
async function firstPage(params?: GetFeedParams): Promise<FeedPage> {
  return (await getFeed(params)) as FeedPage;
}

/** E-FEED-01 as an infinite query that refetches only when asked (D-179). */
function useFeedInfiniteQuery() {
  return useGetFeedInfinite<FeedInfiniteData>(undefined, {
    query: {
      queryKey: feedQueryKey(),
      initialPageParam: undefined,
      // undefined, never null, at the end: TanStack reads only undefined as "no next page".
      getNextPageParam: (last) => last.nextCursor ?? undefined,
      staleTime: FEED_CONSTANTS.snapshotReuseHours * HOUR_MS,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchOnMount: false,
    },
  });
}

export type FeedQuery = {
  query: ReturnType<typeof useFeedInfiniteQuery>;
  pages: readonly FeedPage[]; // query.data?.pages ?? []
  refreshing: boolean; // pullRefresh in flight
  reloading: boolean; // reload in flight
  refreshErrorCode: ErrorCode | null; // the last pullRefresh or reload failure; cleared by the next success
  fetchNext: () => void;
  retryNext: () => void;
  pullRefresh: () => void;
  reload: () => void;
};

/** The one hook over E-FEED-01: the snapshot's pages, paging, pull-to-refresh and a first-page reload (D-179, D-533). */
export function useFeed(): FeedQuery {
  const client = useQueryClient();
  const query = useFeedInfiniteQuery();
  const [refreshing, setRefreshing] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [refreshErrorCode, setRefreshErrorCode] = useState<ErrorCode | null>(null);
  // Set before any re-render while a first page is asked for: a next page of the old snapshot must
  // not be asked for, nor land over the new one.
  const busyRef = useRef(false);
  const handledErrorAt = useRef(0);
  const nextStartedWith = useRef<number | null>(null);

  const { data, fetchNextPage, hasNextPage, isFetching, isFetchingNextPage, isFetchNextPageError } =
    query;
  const pages = data?.pages ?? NO_PAGES;

  const loadFirstPage = useCallback(
    async (request: () => Promise<FeedPage>, setBusy: (busy: boolean) => void) => {
      if (busyRef.current) {
        return;
      }
      busyRef.current = true;
      setBusy(true);
      try {
        await client.cancelQueries({ queryKey: feedQueryKey() });
        const page = await request();
        client.setQueryData<FeedInfiniteData>(feedQueryKey(), firstPageOnly(page));
        setRefreshErrorCode(null);
      } catch (caught) {
        setRefreshErrorCode(caught instanceof ApiError ? caught.code : 'internal');
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [client],
  );

  // R-050, D-533: the only request that sends refresh=1.
  const pullRefresh = useCallback(() => {
    void loadFirstPage(() => firstPage({ refresh: '1' }), setRefreshing);
  }, [loadFirstPage]);

  // A stale snapshot, the "New posts" control or a 409: a first page with no cursor and no refresh.
  const reload = useCallback(() => {
    void loadFirstPage(() => firstPage(), setReloading);
  }, [loadFirstPage]);

  const fetchNext = useCallback(() => {
    if (busyRef.current || !hasNextPage || isFetching) {
      return;
    }
    // A second call before the next render joins the page already asked for.
    void fetchNextPage({ cancelRefetch: false });
  }, [hasNextPage, isFetching, fetchNextPage]);

  const retryNext = useCallback(() => {
    if (busyRef.current || isFetchingNextPage) {
      return;
    }
    void fetchNextPage();
  }, [isFetchingNextPage, fetchNextPage]);

  // E-FEED-01: a later page refused with snapshot_expired is answered by a first-page reload, once
  // per failure, whoever asked for the page. Read from the query cache's own notice of the failure.
  useEffect(() => {
    const feedHash = hashKey(feedQueryKey());
    return client.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'error') {
        return;
      }
      const { queryHash, state } = event.query;
      if (
        queryHash === feedHash &&
        state.fetchMeta?.fetchMore?.direction === 'forward' &&
        state.errorUpdatedAt !== handledErrorAt.current &&
        state.error instanceof ApiError &&
        state.error.code === 'snapshot_expired'
      ) {
        handledErrorAt.current = state.errorUpdatedAt;
        reload();
      }
    });
  }, [client, reload]);

  // A next page cancelled by an optimistic toggle reverts with no error and no new page: ask again.
  useEffect(() => {
    if (isFetchingNextPage) {
      nextStartedWith.current ??= pages.length;
      return;
    }
    const startedWith = nextStartedWith.current;
    if (startedWith === null) {
      return;
    }
    nextStartedWith.current = null;
    if (!isFetchNextPageError && pages.length === startedWith && !busyRef.current) {
      fetchNext();
    }
  }, [isFetchingNextPage, isFetchNextPageError, pages.length, fetchNext]);

  return {
    query,
    pages,
    refreshing,
    reloading,
    refreshErrorCode,
    fetchNext,
    retryNext,
    pullRefresh,
    reload,
  };
}
