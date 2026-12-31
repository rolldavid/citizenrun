import type { NotificationView, NotificationsPage } from '@citizenrun/shared';
import { useCallback, useMemo } from 'react';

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
} from './activity.build';
import type { ClaimLookup, ClaimPrompt } from './activity.build';
import type { ActivityViewModel } from './activity.types';
import { useReadOnOpen } from './use-read-on-open';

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

  const { isFresh, onOpened } = useReadOnOpen({
    pages: loadedPages,
    isFetching,
    refetch,
    isShown: device.known,
    isFocused: focused,
    isOnline: online,
    unreadCount: me?.unreadNotifications ?? 0,
  });
  const onOpen = useCallback(
    (n: NotificationView) => {
      // Read already, unless the opening of the page could not tell the server.
      if (online && !n.read) void markRead({ id: n.id });
      onOpened(n);
    },
    [online, markRead, onOpened],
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

  const rows = useMemo(
    () => buildActivity({ pages: loadedPages, isFresh, onOpen, onToggleFollow, claimAction }),
    [loadedPages, isFresh, onOpen, onToggleFollow, claimAction],
  );

  const { supported, permission, onEnable, onOpenSettings } = device;
  const state = viewStateOf(
    [querySource(pages)],
    () => ({
      rows,
      list: { status: listStatus, onEndReached, onRetryMore },
      push: { supported, permission, onEnable, onOpenSettings },
      exploreHref: '/explore',
      zone,
      onRefresh,
    }),
    online,
  );
  // The push notice must not flash before the permission is read.
  return device.known ? state : { status: 'loading' };
}
