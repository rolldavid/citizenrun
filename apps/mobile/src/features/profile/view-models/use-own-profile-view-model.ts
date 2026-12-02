import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { useScreenFocused } from '@/lib/navigation';
import type { OfficeEntry, Paged } from '@/lib/view-models/common.types';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';

import { useBookmarkActions } from '../data/bookmark-actions';
import { useMyBookmarkPages } from '../data/my-bookmarks';
import { useMyDeclarationPages } from '../data/my-declarations';

import {
  OWN_PROFILE_TABS,
  bookmarkEntry,
  defaultTab,
  pagedStatus,
  runningEntry,
} from './own-profile.build';
import type { OwnProfileTab, OwnProfileViewModel, RunningEntry } from './own-profile.types';

type PagesQuery = {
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
function usePagedControls(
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

// SCR-profile
export function useOwnProfileViewModel(): OwnProfileViewModel {
  const me = useMe();
  const running = useMyDeclarationPages();
  const bookmarks = useMyBookmarkPages();
  const actionsFor = useBookmarkActions();
  const focused = useScreenFocused();
  const online = useIsOnline();

  const runningItems = useMemo<readonly RunningEntry[]>(
    () => (running.data?.pages ?? []).flatMap((page) => page.items).map(runningEntry),
    [running.data],
  );
  const bookmarkItems = useMemo<readonly OfficeEntry[]>(
    () =>
      (bookmarks.data?.pages ?? [])
        .flatMap((page) => page.items)
        .map((office) => bookmarkEntry(office, actionsFor(office))),
    [bookmarks.data, actionsFor],
  );

  // The person's pick lasts while the tab is mounted; tabs never unmount.
  const [chosen, setChosen] = useState<OwnProfileTab | null>(null);
  const tab = chosen ?? defaultTab(OWN_PROFILE_TABS, runningItems.length > 0);
  const onTabChange = useCallback((next: OwnProfileTab) => {
    if (OWN_PROFILE_TABS.includes(next)) setChosen(next);
  }, []);

  const runningControls = usePagedControls(running);
  const bookmarkControls = usePagedControls(bookmarks);

  const meRefetch = me.source.refetch;
  const { refetch: runningRefetch } = running;
  const { refetch: bookmarksRefetch } = bookmarks;
  const latest = useRef({ loaded: false, runningRefetch, bookmarksRefetch });
  useEffect(() => {
    latest.current = { loaded: running.data !== undefined, runningRefetch, bookmarksRefetch };
  });

  // A bookmark or a Run made on another screen shows when the person comes back. Only a change of
  // focus after the first one refetches, and only once Running has loaded.
  const hadFocus = useRef(false);
  useEffect(() => {
    if (!focused) return;
    if (hadFocus.current && latest.current.loaded) {
      void latest.current.runningRefetch();
      void latest.current.bookmarksRefetch();
    }
    hadFocus.current = true;
  }, [focused]);

  const onRefresh = useCallback(() => {
    void meRefetch();
    void runningRefetch();
    void bookmarksRefetch();
  }, [meRefetch, runningRefetch, bookmarksRefetch]);

  const viewer = me.me;
  const view = viewStateOf(
    [me.source, querySource(running)],
    () =>
      viewer === null
        ? null
        : {
            me: viewer,
            tabs: OWN_PROFILE_TABS,
            tab,
            running: { items: runningItems, ...runningControls },
            bookmarks: { items: bookmarkItems, ...bookmarkControls },
            editHref: '/settings/profile',
            settingsHref: '/settings',
            exploreHref: '/explore',
            onTabChange,
            onRefresh,
          },
    online,
  );
  if (view.status !== 'ready') return view;
  // A session that has just ended leaves no Me to show.
  if (view.data === null) return { status: 'loading' };
  return { ...view, data: view.data };
}
