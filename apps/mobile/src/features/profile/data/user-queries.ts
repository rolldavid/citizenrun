import type { Page, PostView, UserProfile } from '@citizenrun/shared';
import { useGetUser, useListUserPostsInfinite } from '@citizenrun/shared/api';
import type { getUser } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import type { Paged } from '@/lib/view-models/common.types';
import { failureCode, querySource, readApiFailure } from '@/lib/view-models/query';
import type { QuerySource } from '@/lib/view-models/query';

import { pagedStatus } from '../view-models/own-profile.build';

import type { UserPage } from './use-user-page-answer';

export const USER_POSTS_PAGE_SIZE = 24; // E-USR-02's default for a three-column grid (PC3C-48)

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

/** E-USR-01's answer as the generated client types it. */
type UserAnswer = Awaited<ReturnType<typeof getUser>>;

/**
 * E-USR-01 by handle. `notFound`: the read failed with `not_found` (no such user, not active, or a
 * block either way). A null or empty handle asks nothing. `page` is the page's own data (E-WEB-17),
 * the query's initial data as of the page's load time: it is not asked again on mount.
 */
export function useUserProfileQuery(
  handle: string | null,
  page: UserPage | null = null,
): QuerySource & { data: UserProfile | undefined; notFound: boolean } {
  const enabled = handle !== null && handle !== '';
  // The data is typed as the shared UserProfile, the response's schema; the page's data is the same
  // body E-USR-01 sends.
  const query = useGetUser<UserProfile, Error>(handle ?? '', {
    query:
      page === null
        ? { enabled }
        : {
            enabled,
            initialData: page.answer.data as unknown as UserAnswer,
            initialDataUpdatedAt: page.takenAt,
            // Data updated at the load time is stale at once: without this the query asks again on mount.
            refetchOnMount: false,
          },
  });
  const notFound = query.error !== null && failureCode(readApiFailure(query.error)) === 'not_found';
  return { ...querySource(query), data: query.data, notFound };
}

export type PostPages = {
  posts: readonly PostView[];
  status: Paged<never>['status'];
  onEndReached: () => void;
  onRetryMore: () => void;
  source: QuerySource;
};

/** E-USR-02, page by page: the user's posts, newest first; nothing is asked while not enabled. */
export function useUserPostPages(handle: string, enabled: boolean): PostPages {
  const query = useListUserPostsInfinite<InfiniteData<Page<PostView>, string | undefined>, Error>(
    handle,
    { limit: USER_POSTS_PAGE_SIZE },
    {
      query: {
        enabled: enabled && handle !== '',
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
      },
    },
  );
  const posts = useMemo<readonly PostView[]>(
    () => (query.data?.pages ?? []).flatMap((page) => page.items),
    [query.data],
  );
  const controls = usePagedControls(query);
  return { posts, ...controls, source: querySource(query) };
}
