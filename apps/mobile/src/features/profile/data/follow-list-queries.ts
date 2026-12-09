import type { FollowListItem, Page, UserSummary } from '@citizenrun/shared';
import { useListUserFollowersInfinite, useListUserFollowingInfinite } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { Paged } from '@/lib/view-models/common.types';

import { nextCursorOf, usePagedControls } from './user-queries';

export const FOLLOW_PAGE_SIZE = 50; // E-USR-03 and E-USR-04 (R-112)
export const FOLLOW_LIST_CAP = 1000; // the entries a non-owner may page through (R-112)

export type FollowPages<T> = {
  items: readonly T[];
  status: Paged<never>['status'];
  onEndReached: () => void;
  onRetryMore: () => void;
  nextCursor: string | null; // the last page's; null before the first page and at the end
};

function lastCursor(data: { pages: readonly Page<unknown>[] } | undefined): string | null {
  const pages = data?.pages ?? [];
  return pages[pages.length - 1]?.nextCursor ?? null;
}

/**
 * E-USR-03, page by page. Only enabled while the list is open and a session exists: a visitor is
 * answered 401 (R-112).
 */
export function useFollowerPages(handle: string, enabled: boolean): FollowPages<UserSummary> {
  const query = useListUserFollowersInfinite<
    InfiniteData<Page<UserSummary>, string | undefined>,
    Error
  >(
    handle,
    { limit: FOLLOW_PAGE_SIZE },
    {
      query: {
        enabled: enabled && handle !== '',
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
      },
    },
  );
  const items = useMemo<readonly UserSummary[]>(
    () => (query.data?.pages ?? []).flatMap((page) => page.items),
    [query.data],
  );
  const controls = usePagedControls(query);
  return { items, ...controls, nextCursor: lastCursor(query.data) };
}

/** E-USR-04, page by page, under the same rule as the followers. */
export function useFollowingPages(handle: string, enabled: boolean): FollowPages<FollowListItem> {
  const query = useListUserFollowingInfinite<
    InfiniteData<Page<FollowListItem>, string | undefined>,
    Error
  >(
    handle,
    { limit: FOLLOW_PAGE_SIZE },
    {
      query: {
        enabled: enabled && handle !== '',
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
      },
    },
  );
  const items = useMemo<readonly FollowListItem[]>(
    () => (query.data?.pages ?? []).flatMap((page) => page.items),
    [query.data],
  );
  const controls = usePagedControls(query);
  return { items, ...controls, nextCursor: lastCursor(query.data) };
}
