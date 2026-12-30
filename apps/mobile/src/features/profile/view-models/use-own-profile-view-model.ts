import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { clearProfileListParam, useScreenFocused } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { rememberRecipient } from '@/lib/share-handoff';
import type { OfficeEntry } from '@/lib/view-models/common.types';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';

import { useBookmarkActions } from '../data/bookmark-actions';
import { useMyBookmarkPages } from '../data/my-bookmarks';
import { useMyDeclarationPages } from '../data/my-declarations';
import { useSupportersPage } from '../data/use-supporters';
import { usePerson } from '../data/use-person';
import { usePagedControls, useUserPostPages } from '../data/user-queries';
import { useUserProfileQuery } from '../data/use-user-profile';

import {
  OWN_PROFILE_TABS,
  bookmarkEntry,
  claimedFor,
  defaultTab,
  runningEntry,
  supporterRecipients,
  supportersFor,
} from './own-profile.build';
import type { OwnProfileTab, OwnProfileViewModel, RunningEntry } from './own-profile.types';
import { useFollowList } from './use-follow-list';
import { postCells } from './user-profile.build';

type ReadyData = Extract<OwnProfileViewModel, { status: 'ready' }>['data'];

const PRIVATE_TABS: readonly OwnProfileTab[] = ['running', 'bookmarks'];

// SCR-profile
export function useOwnProfileViewModel(
  input: { openFollowing: boolean } = { openFollowing: false },
): OwnProfileViewModel {
  const me = useMe();
  // E-USR-01 and E-USR-02 hide suspended users even from themselves. Settings and
  // the viewer's private lists remain available through the session.
  const suspended = me.me?.status === 'suspended';
  const handle = suspended ? '' : (me.me?.handle ?? '');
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
  const tabs = suspended ? PRIVATE_TABS : OWN_PROFILE_TABS;
  const tab =
    chosen !== null && tabs.includes(chosen) ? chosen : defaultTab(tabs, runningItems.length > 0);
  const onTabChange = useCallback(
    (next: OwnProfileTab) => {
      if (tabs.includes(next)) setChosen(next);
    },
    [tabs],
  );

  // The grid is read only while its tab is open, and only once Running has told which tab opens.
  const postsOpen = tab === 'posts' && running.data !== undefined;
  const posts = useUserPostPages(handle, postsOpen);
  const postItems = useMemo(() => postCells(posts.posts), [posts.posts]);

  const lists = useFollowList({ handle, isSelf: true, signedIn: me.me !== null });
  // The parameter that asked for the list goes at once, so a reload does not open it again.
  const openAsked = input.openFollowing ? lists.onOpenFollowing : null;
  useEffect(() => {
    if (openAsked === null) return;
    clearProfileListParam();
    openAsked();
  }, [openAsked]);

  // "People who offered to help": E-HELP-03's first page, once Me has loaded.
  const supportersPage = useSupportersPage(me.me !== null);
  const dmsOpen = me.me?.flags.dmsOpen.enabled ?? false;
  const supporterPage = supportersPage.data;
  const supporters = useMemo(
    () => (supporterPage === undefined ? null : supportersFor(supporterPage, dmsOpen)),
    [supporterPage, dmsOpen],
  );
  // A new pair's thread reads the offerer from memory: remembered after the render.
  useEffect(() => {
    for (const user of supporterRecipients(supporters)) rememberRecipient(user);
  }, [supporters]);

  // The claimed state: the person the viewer owns, for the status of its race.
  const now = useNow();
  const claimedSlug = suspended ? null : (profile.data?.claimedPerson?.slug ?? null);
  const claimedPerson = usePerson(claimedSlug);

  const runningControls = usePagedControls(running);
  const bookmarkControls = usePagedControls(bookmarks);

  const meRefetch = me.source.refetch;
  const { refetch: runningRefetch } = running;
  const { refetch: bookmarksRefetch } = bookmarks;
  const profileRefetch = handle === '' ? null : profile.refetch;
  const postsRefetch = posts.source.refetch;
  const supportersRefetch = supportersPage.refetch;
  const claimedRefetch = claimedSlug === null ? null : claimedPerson.refetch;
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
      void now.profileRefetch?.();
      if (now.postsOpen) void now.postsRefetch();
    }
    hadFocus.current = true;
  }, [focused]);

  const onRefresh = useCallback(() => {
    void meRefetch();
    void runningRefetch();
    void bookmarksRefetch();
    void profileRefetch?.();
    void supportersRefetch();
    void claimedRefetch?.();
    // A refetch asks even while its query is off: the grid is asked only while its tab is open.
    if (latest.current.postsOpen) void postsRefetch();
  }, [
    meRefetch,
    runningRefetch,
    bookmarksRefetch,
    profileRefetch,
    postsRefetch,
    supportersRefetch,
    claimedRefetch,
  ]);

  const viewer = me.me;
  const own = suspended ? null : profile.data;
  const { onOpenFollowers, onOpenFollowing } = lists;
  const view = viewStateOf<ReadyData | null>(
    suspended ? [me.source, querySource(running)] : [me.source, querySource(running), profile],
    () =>
      // A session that has just ended leaves no Me, and no list, to show.
      viewer === null || own === undefined || onOpenFollowers === null || onOpenFollowing === null
        ? null
        : {
            me: viewer,
            profile: own,
            tabs,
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
            supporters,
            claimed: claimedFor(own, claimedPerson.data ?? null, now),
            bookmarks: { items: bookmarkItems, ...bookmarkControls },
            followList: suspended ? null : lists.followList,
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
