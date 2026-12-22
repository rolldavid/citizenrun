import type { NotificationView, NotificationsPage } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useUserFollowToggle } from '@/features/profile';
import { navigateTo, requestClaimDialog, useScreenFocused } from '@/lib/navigation';
import { usePushDeviceState } from '@/lib/push-permission';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { push } from '@/platform/push';

import { useMarkRead } from '../data/mark-read';
import { useNotificationPages } from '../data/notification-pages';
import { usePersonClaimStates } from '../data/person-claims';

import {
  READ_DELAY_MS,
  activityListStatus,
  buildActivity,
  claimActionOf,
  claimPromptPeople,
  unreadHeads,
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
  const { markIds } = useMarkRead();
  const device = usePushDeviceState();
  const online = useIsOnline();
  // Follow back on a single new follower (E-USR-05), optimistic: the patch reaches the notification
  // cache, so the row's button flips at once.
  const { toggle: onToggleFollow } = useUserFollowToggle();

  const { data, dataUpdatedAt, hasNextPage, isFetching, isFetchingNextPage } = pages;
  const { isFetchNextPageError, fetchNextPage, refetch } = pages;
  const loadedPages = data?.pages ?? NO_PAGES;
  const loaded = data !== undefined;

  // The latest values for the callbacks and the timer, which outlive a render.
  const latest = useRef({ pages: loadedPages, loaded, refetch });
  useEffect(() => {
    latest.current = { pages: loadedPages, loaded, refetch };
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
      // A pinned row is marked read only here; once read it leaves `pinned` and joins `items`.
      void markIds([n.id]).then(() => {
        if (n.pinned) void refetch();
      });
    },
    [online, markIds, refetch],
  );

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
    }),
    online,
  );
  // The push notice must not flash before the permission is read.
  const vm: ActivityViewModel = device.known ? state : { status: 'loading' };

  // The read rule: the unread unpinned heads of the loaded pages, once each, one second after the
  // list is on screen with focus. The dots stay for this visit; only the badge changes now.
  const sent = useRef(new Set<string>());
  const readable = focused && vm.status === 'ready' && !vm.stale;
  useEffect(() => {
    if (!readable) return undefined;
    const timer = setTimeout(() => {
      const ids = unreadHeads(latest.current.pages, sent.current);
      if (ids.length === 0) return;
      for (const id of ids) sent.current.add(id);
      void markIds(ids).then((failed) => {
        for (const id of failed) sent.current.delete(id);
      });
    }, READ_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [readable, dataUpdatedAt, markIds]);

  return vm;
}
