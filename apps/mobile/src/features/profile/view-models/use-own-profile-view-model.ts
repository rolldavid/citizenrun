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
import { usePagedControls } from '../data/user-queries';
import { useUserProfileQuery } from '../data/use-user-profile';

import {
  bookmarkEntry,
  claimedFor,
  defaultTab,
  runningEntry,
  supporterRecipients,
  supportersFor,
} from './own-profile.build';
import type { OwnProfileTab, OwnProfileViewModel, RunningEntry } from './own-profile.types';
import { useFollowList } from './use-follow-list';

type ReadyData = Extract<OwnProfileViewModel, { status: 'ready' }>['data'];

// SCR-profile
export function useOwnProfileViewModel(
  input: { openFollowing: boolean } = { openFollowing: false },
): OwnProfileViewModel {
  const me = useMe();
  // E-USR-01 hides suspended users even from themselves. Settings and the viewer's private lists
  // remain available through the session.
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
  const tab = chosen ?? defaultTab(runningItems.length > 0);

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
  const supportersRefetch = supportersPage.refetch;
  const claimedRefetch = claimedSlug === null ? null : claimedPerson.refetch;
  const latest = useRef({
    loaded: false,
    runningRefetch,
    bookmarksRefetch,
    profileRefetch,
  });
  useEffect(() => {
    latest.current = {
      loaded: running.data !== undefined,
      runningRefetch,
      bookmarksRefetch,
      profileRefetch,
    };
  });

  // A bookmark or a Run made on another screen shows when the person comes back. Only a
  // change of focus after the first one refetches, and only once Running has loaded.
  const hadFocus = useRef(false);
  useEffect(() => {
    if (!focused) return;
    const now = latest.current;
    if (hadFocus.current && now.loaded) {
      void now.runningRefetch();
      void now.bookmarksRefetch();
      void now.profileRefetch?.();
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
  }, [
    meRefetch,
    runningRefetch,
    bookmarksRefetch,
    profileRefetch,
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
            tab,
            running: { items: runningItems, ...runningControls },
            supporters,
            claimed: claimedFor(own, claimedPerson.data ?? null, now),
            bookmarks: { items: bookmarkItems, ...bookmarkControls },
            followList: suspended ? null : lists.followList,
            editHref: '/settings/profile',
            settingsHref: '/settings',
            exploreHref: '/explore',
            onTabChange: setChosen,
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
