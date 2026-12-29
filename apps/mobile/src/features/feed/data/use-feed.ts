import { ApiError, FEED_CONSTANTS } from '@citizenrun/shared';
import type { ErrorCode, FeedPage } from '@citizenrun/shared';
import { getFeed, useGetFeedInfinite } from '@citizenrun/shared/api';
import type { GetFeedParams } from '@citizenrun/shared/api';
import { hashKey, replaceEqualDeep, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { feedRestarts } from '@/lib/feed-restart';
import { feedQueryKey, reconcileFeedRead, startFeedReplacement } from '@/lib/optimistic-feed';
import type { FeedInfiniteData } from '@/lib/optimistic-feed';

import { firstPageOnly } from './feed-pages';

const HOUR_MS = 3_600_000;
const NO_PAGES: readonly FeedPage[] = [];

/** E-FEED-01's first page, typed as the shared FeedPage, the response's schema: the generated model marks media nullable. */
async function firstPage(signal: AbortSignal, params?: GetFeedParams): Promise<FeedPage> {
  return (await getFeed(params, { signal })) as FeedPage;
}

/** E-FEED-01 as an infinite query that refetches only when asked (D-179); nothing is asked while disabled. */
function useFeedInfiniteQuery(enabled: boolean) {
  const client = useQueryClient();
  return useGetFeedInfinite<FeedInfiniteData>(undefined, {
    query: {
      queryKey: feedQueryKey(),
      enabled,
      initialPageParam: undefined,
      // Merge at cache commit, before observers can see an unpatched initial or cursor page.
      structuralSharing: (previous, incoming) => {
        const query = client.getQueryCache().find({ queryKey: feedQueryKey() });
        if (!query || query.state.fetchStatus === 'idle') {
          return replaceEqualDeep(previous, incoming);
        }
        const append = query.state.fetchMeta?.fetchMore?.direction === 'forward';
        return replaceEqualDeep(
          previous,
          reconcileFeedRead(query, incoming as FeedInfiniteData, append),
        );
      },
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

/**
 * The one hook over E-FEED-01: the snapshot's pages, paging, pull-to-refresh and a first-page reload
 * (D-179, D-533). With `enabled` false it asks for no first page until it turns true.
 */
export function useFeed({ enabled = true }: { enabled?: boolean } = {}): FeedQuery {
  const client = useQueryClient();
  const query = useFeedInfiniteQuery(enabled);
  const [refreshing, setRefreshing] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [refreshErrorCode, setRefreshErrorCode] = useState<ErrorCode | null>(null);
  // Set before any re-render while a first page is asked for: a next page of the old snapshot must
  // not be asked for, nor land over the new one.
  const busyRef = useRef<AbortController | null>(null);
  const handledErrorAt = useRef(0);

  useEffect(() => () => busyRef.current?.abort(), [client]);

  const { data, fetchNextPage, hasNextPage, isFetching, isFetchingNextPage } = query;
  const pages = data?.pages ?? NO_PAGES;

  const loadFirstPage = useCallback(
    async (
      request: (signal: AbortSignal) => Promise<FeedPage>,
      setBusy: (busy: boolean) => void,
    ) => {
      if (busyRef.current) {
        return;
      }
      const cache = client.getQueryCache();
      const key = feedQueryKey();
      const original = cache.find({ queryKey: key });
      if (!original) return;
      const replace = startFeedReplacement(original);
      const controller = new AbortController();
      const restarts = feedRestarts(original);
      const current = () =>
        !controller.signal.aborted &&
        cache.get(original.queryHash) === original &&
        feedRestarts(original) === restarts;
      busyRef.current = controller;
      setBusy(true);
      try {
        await client.cancelQueries({ queryKey: key });
        if (!current()) return;
        const page = await request(controller.signal);
        if (!current()) return;
        // Another observer may have started a cursor while this request was in flight.
        if (original.state.fetchStatus !== 'idle') void original.cancel({ revert: true });
        client.setQueryData<FeedInfiniteData>(key, replace(firstPageOnly(page)));
        setRefreshErrorCode(null);
      } catch (caught) {
        if (current()) setRefreshErrorCode(caught instanceof ApiError ? caught.code : 'internal');
      } finally {
        busyRef.current = null;
        setBusy(false);
      }
    },
    [client],
  );

  // D-533: the only request that sends refresh=1.
  const pullRefresh = useCallback(() => {
    void loadFirstPage((signal) => firstPage(signal, { refresh: '1' }), setRefreshing);
  }, [loadFirstPage]);

  // A stale snapshot, the "New posts" control or a 409: a first page with no cursor and no refresh.
  const reload = useCallback(() => {
    void loadFirstPage(firstPage, setReloading);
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
    const cache = client.getQueryCache();
    let paging = false;
    let mounted = true;
    const unsubscribe = cache.subscribe((event) => {
      if (event.query.queryHash !== feedHash) return;
      if (event.type === 'removed') paging = false;
      if (event.type !== 'updated') return;
      const { state } = event.query;
      // A cancellation reverts synchronously, sometimes before React renders the fetch.
      if (event.action.type === 'fetch') {
        paging = state.fetchMeta?.fetchMore?.direction === 'forward';
      }
      if (state.fetchStatus !== 'idle') return;
      if (paging && event.action.type === 'setState' && !busyRef.current) {
        const original = event.query;
        queueMicrotask(() => {
          if (
            mounted &&
            !busyRef.current &&
            cache.get(feedHash) === original &&
            original.state.fetchStatus === 'idle'
          ) {
            void fetchNextPage({ cancelRefetch: false });
          }
        });
      }
      paging = false;
      if (event.action.type !== 'error') return;
      if (
        state.fetchMeta?.fetchMore?.direction === 'forward' &&
        state.errorUpdatedAt !== handledErrorAt.current &&
        state.error instanceof ApiError &&
        state.error.code === 'snapshot_expired'
      ) {
        handledErrorAt.current = state.errorUpdatedAt;
        reload();
      }
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [client, reload, fetchNextPage]);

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
