import type { NotificationView, NotificationsPage } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useUserFollowToggle } from '@/features/profile';
import { useMe } from '@/features/system';
import { navigateTo, requestClaimDialog, useScreenFocused } from '@/lib/navigation';
import { usePushDeviceState } from '@/lib/push-permission';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { push } from '@/platform/push';

import { useMarkRead } from '../data/mark-read';
import { useNotificationPages } from '../data/notification-pages';
import { usePersonClaimStates } from '../data/person-claims';

import {
  activityListStatus,
  buildActivity,
  claimActionOf,
  claimPromptPeople,
  loadedRows,
  newestId,
} from './activity.build';
import type { ClaimLookup, ClaimPrompt } from './activity.build';
import type { ActivityViewModel } from './activity.types';

const NO_PAGES: readonly NotificationsPage[] = [];

/** "This is me" (D-798): the person page opens its claim dialog on its first ready render. */
function openClaimDialog(personId: string, href: string): void {
  requestClaimDialog(personId);
  navigateTo(href);
}

// SCR-activity, PC6B-26, PC6B-27
export function useActivityViewModel(): ActivityViewModel {
  const zone = useMemo(() => push.deviceTimezone(), []);
  const pages = useNotificationPages();
  const focused = useScreenFocused();
  const markRead = useMarkRead();
  const { me } = useMe();
  const device = usePushDeviceState();
  const online = useIsOnline();
  // Follow back on a single new follower (E-USR-05), optimistic: the patch reaches the notification
  // cache, so the row's button flips at once.
  const { toggle: onToggleFollow } = useUserFollowToggle();

  const { data, hasNextPage, isFetching, isFetchingNextPage } = pages;
  const { isFetchNextPageError, fetchNextPage, refetch } = pages;
  const loadedPages = data?.pages ?? NO_PAGES;
  const loaded = data !== undefined;

  // The latest values for the effect of the focus, which outlives a render.
  const latest = useRef({ loaded, refetch });
  useEffect(() => {
    latest.current = { loaded, refetch };
  });

  // Refresh on focus: a tab is never unmounted, so a return to Activity sees new rows this way. Only
  // a change of focus after the first one refetches, and only once a page has loaded.
  const hadFocus = useRef(false);
  useEffect(() => {
    if (!focused) return;
    if (hadFocus.current && latest.current.loaded) {
      void latest.current.refetch();
    }
    hadFocus.current = true;
  }, [focused]);

  const onOpen = useCallback(
    (n: NotificationView) => {
      // A writing callback does nothing while offline.
      if (!online) return;
      // Once read, a pinned row leaves `pinned` and joins `items`.
      void markRead({ id: n.id }).then(() => {
        if (n.pinned) void refetch();
      });
    },
    [online, markRead, refetch],
  );

  // Up to the newest row on the screen: one that comes while the list is read stays unread.
  const [marking, setMarking] = useState(false);
  const rows = useMemo(() => loadedRows(loadedPages), [loadedPages]);
  const newest = newestId(rows);
  const unread = (me?.unreadNotifications ?? 0) > 0 || rows.some((row) => !row.read);
  const onMarkAllRead = useMemo(() => {
    if (!online || !unread || marking || newest === null) return null;
    return () => {
      setMarking(true);
      void markRead({ upTo: newest }).then(() => {
        setMarking(false);
        void refetch();
      });
    };
  }, [online, unread, marking, newest, markRead, refetch]);

  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);

  const onRetryMore = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);

  const onRefresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  const listStatus = activityListStatus({
    hasPages: loaded,
    isFetchingNextPage,
    isFetchNextPageError,
    hasNextPage,
  });

  // The claim state of the people the loaded claim prompts name (E-PPL-01), five at most.
  const claimPersonIds = useMemo(
    () => claimPromptPeople(loadedPages).map((person) => person.id),
    [loadedPages],
  );
  const claimStates = usePersonClaimStates(claimPersonIds);
  const claimAction = useCallback(
    (n: ClaimPrompt) => {
      const state = claimStates[claimPersonIds.indexOf(n.person.id)];
      // A person not looked up, or whose answer has not come, starts idle.
      const lookup: ClaimLookup = state === undefined || state === null ? 'unknown' : state;
      return claimActionOf(n, lookup, openClaimDialog);
    },
    [claimPersonIds, claimStates],
  );

  const grouped = useMemo(
    () => buildActivity({ pages: loadedPages, zone, onOpen, onToggleFollow, claimAction }),
    [loadedPages, zone, onOpen, onToggleFollow, claimAction],
  );

  const { supported, permission, onEnable, onOpenSettings } = device;
  const state = viewStateOf(
    [querySource(pages)],
    () => ({
      pinned: grouped.pinned,
      days: grouped.days,
      list: { status: listStatus, onEndReached, onRetryMore },
      push: { supported, permission, onEnable, onOpenSettings },
      exploreHref: '/explore',
      zone,
      onRefresh,
      onMarkAllRead,
    }),
    online,
  );
  // The push notice must not flash before the permission is read.
  return device.known ? state : { status: 'loading' };
}
