import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { useScreenFocused } from '@/lib/navigation';
import type { OfficeEntry } from '@/lib/view-models/common.types';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';

import { useBookmarkActions } from '../data/bookmark-actions';
import { useMyBookmarkPages } from '../data/my-bookmarks';
import { useMyDeclarationPages } from '../data/my-declarations';
import { usePagedControls, useUserPostPages, useUserProfileQuery } from '../data/user-queries';

import { OWN_PROFILE_TABS, bookmarkEntry, defaultTab, runningEntry } from './own-profile.build';
import type { OwnProfileTab, OwnProfileViewModel, RunningEntry } from './own-profile.types';
import { useFollowList } from './use-follow-list';
import { postCells } from './user-profile.build';

type ReadyData = Extract<OwnProfileViewModel, { status: 'ready' }>['data'];

// SCR-profile
export function useOwnProfileViewModel(): OwnProfileViewModel {
  const me = useMe();
  const handle = me.me?.handle ?? '';
  const running = useMyDeclarationPages();
  const bookmarks = useMyBookmarkPages();
  const profile = useUserProfileQuery(handle);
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

  // The grid is read only while its tab is open, and only once Running has told which tab opens.
  const postsOpen = tab === 'posts' && running.data !== undefined;
  const posts = useUserPostPages(handle, postsOpen);
  const postItems = useMemo(() => postCells(posts.posts), [posts.posts]);

  const lists = useFollowList({ handle, isSelf: true, signedIn: me.me !== null });

  const runningControls = usePagedControls(running);
  const bookmarkControls = usePagedControls(bookmarks);

  const meRefetch = me.source.refetch;
  const { refetch: runningRefetch } = running;
  const { refetch: bookmarksRefetch } = bookmarks;
  const profileRefetch = profile.refetch;
  const postsRefetch = posts.source.refetch;
  const latest = useRef({
    loaded: false,
    postsOpen,
    runningRefetch,
    bookmarksRefetch,
    profileRefetch,
    postsRefetch,
  });
  useEffect(() => {
    latest.current = {
      loaded: running.data !== undefined,
      postsOpen,
      runningRefetch,
      bookmarksRefetch,
      profileRefetch,
      postsRefetch,
    };
  });

  // A bookmark, a Run or a post made on another screen shows when the person comes back. Only a
  // change of focus after the first one refetches, and only once Running has loaded.
  const hadFocus = useRef(false);
  useEffect(() => {
    if (!focused) return;
    const now = latest.current;
    if (hadFocus.current && now.loaded) {
      void now.runningRefetch();
      void now.bookmarksRefetch();
      void now.profileRefetch();
      if (now.postsOpen) void now.postsRefetch();
    }
    hadFocus.current = true;
  }, [focused]);

  const onRefresh = useCallback(() => {
    void meRefetch();
    void runningRefetch();
    void bookmarksRefetch();
    void profileRefetch();
    // A refetch asks even while its query is off: the grid is asked only while its tab is open.
    if (latest.current.postsOpen) void postsRefetch();
  }, [meRefetch, runningRefetch, bookmarksRefetch, profileRefetch, postsRefetch]);

  const viewer = me.me;
  const own = profile.data;
  const { onOpenFollowers, onOpenFollowing } = lists;
  const view = viewStateOf<ReadyData | null>(
    [me.source, querySource(running), profile],
    () =>
      // A session that has just ended leaves no Me, and no list, to show.
      viewer === null || own === undefined || onOpenFollowers === null || onOpenFollowing === null
        ? null
        : {
            me: viewer,
            profile: own,
            tabs: OWN_PROFILE_TABS,
            tab,
            posts:
              tab === 'posts'
                ? {
                    items: postItems,
                    status: posts.status,
                    onEndReached: posts.onEndReached,
                    onRetryMore: posts.onRetryMore,
                  }
                : null,
            running: { items: runningItems, ...runningControls },
            bookmarks: { items: bookmarkItems, ...bookmarkControls },
            followList: lists.followList,
            editHref: '/settings/profile',
            settingsHref: '/settings',
            exploreHref: '/explore',
            createHref: '/create',
            onTabChange,
            onOpenFollowers,
            onOpenFollowing,
            onRefresh,
          },
    online,
  );
  if (view.status !== 'ready') return view;
  if (view.data === null) return { status: 'loading' };
  return { ...view, data: view.data };
}
