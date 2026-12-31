import type { NotificationView, NotificationsPage } from '@citizenrun/shared';
import { getListNotificationsInfiniteQueryKey } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAppFocused } from '@/lib/app-activity';

import { useMarkRead } from '../data/mark-read';
import { ACTIVITY_PAGE_SIZE, notificationKey } from '../data/notification-pages';

import { loadedRows, newestId } from './activity.build';

const NONE: ReadonlySet<string> = new Set();

/**
 * Opening Activity reads it: everything up to the newest row, as soon as the list has settled, and
 * again for a row that comes while the page is in front. A return refreshes the list first, for a
 * tab is never unmounted. What was new is remembered until it is opened or the page is left, so the
 * reader still sees which rows those were.
 */
export function useReadOnOpen({
  pages,
  isFetching,
  refetch,
  isShown,
  isFocused,
  isOnline,
  unreadCount,
}: {
  pages: readonly NotificationsPage[];
  isFetching: boolean;
  refetch: () => Promise<unknown>;
  /** The rows are on the screen, not only loaded. */
  isShown: boolean;
  isFocused: boolean;
  isOnline: boolean;
  /** The count at the menu's Activity, which also holds rows of pages not loaded. */
  unreadCount: number;
}): { isFresh: (n: NotificationView) => boolean; onOpened: (n: NotificationView) => void } {
  const client = useQueryClient();
  const markRead = useMarkRead();
  const isInFront = useAppFocused() && isFocused && isOnline;
  // Up to where this visit has read. A failure is tried again on the next visit, never in a loop.
  const readUpTo = useRef<string | null>(null);

  useEffect(() => {
    if (!isInFront) readUpTo.current = null;
  }, [isInFront]);

  const rows = useMemo(() => loadedRows(pages), [pages]);
  // What this visit has found unread. The server's answer turns the rows read, and they stay here.
  const [fresh, setFresh] = useState(NONE);
  const found = isInFront
    ? rows.flatMap((row) => (row.read ? [] : [notificationKey(row)])).filter((k) => !fresh.has(k))
    : [];
  if (found.length > 0) setFresh(new Set([...fresh, ...found]));
  else if (!isFocused && fresh.size > 0) setFresh(NONE);

  const latest = useRef({ isLoaded: pages.length > 0, refetch });
  useEffect(() => {
    latest.current = { isLoaded: pages.length > 0, refetch };
  });
  const hadFocus = useRef(false);
  // Counted, for a refresh that changes no row draws nothing by itself.
  const [refreshes, setRefreshes] = useState(0);
  useEffect(() => {
    if (!isFocused) return;
    if (hadFocus.current && latest.current.isLoaded) {
      void latest.current.refetch().then(() => {
        setRefreshes((count) => count + 1);
      });
    }
    hadFocus.current = true;
  }, [isFocused]);

  useEffect(() => {
    const newest = newestId(rows);
    if (!isInFront || !isShown || newest === null || newest === readUpTo.current) return;
    // The refresh of a return has begun in this same moment: its rows are read with it.
    const key = getListNotificationsInfiniteQueryKey({ limit: ACTIVITY_PAGE_SIZE });
    if (isFetching || client.getQueryState(key)?.fetchStatus === 'fetching') return;
    if (unreadCount === 0 && rows.every((row) => row.read)) return;
    readUpTo.current = newest;
    void markRead({ upTo: newest });
  }, [rows, isInFront, isShown, isFetching, refreshes, unreadCount, client, markRead]);

  const isFresh = useCallback(
    (n: NotificationView) => !n.read || fresh.has(notificationKey(n)),
    [fresh],
  );
  const onOpened = useCallback((n: NotificationView) => {
    setFresh((known) => new Set([...known].filter((key) => key !== notificationKey(n))));
  }, []);
  return { isFresh, onOpened };
}
