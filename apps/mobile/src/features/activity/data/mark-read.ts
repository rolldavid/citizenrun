import type { Me, NotificationView, NotificationsPage } from '@citizenrun/shared';
import {
  getListNotificationsInfiniteQueryKey,
  markNotificationsRead,
} from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { meQueryKey, writeUnreadNotificationsToCache } from '@/features/system';
import { attempt } from '@/lib/view-models/query';

import { ACTIVITY_PAGE_SIZE } from './notification-pages';

/** One row with its group, or every row up to an id (E-NOTIF-02). */
export type ReadTarget = { id: string } | { upTo: string };

/** Sets the read mark of the rows that `matches` in the cached list; the ids that changed. */
function setRead(
  client: QueryClient,
  read: boolean,
  matches: (row: NotificationView) => boolean,
): ReadonlySet<string> {
  const changed = new Set<string>();
  const mark = (row: NotificationView): NotificationView => {
    if (row.read === read || !matches(row)) return row;
    changed.add(row.id);
    return { ...row, read };
  };
  client.setQueryData<InfiniteData<NotificationsPage>>(
    getListNotificationsInfiniteQueryKey({ limit: ACTIVITY_PAGE_SIZE }),
    (list) =>
      list && {
        ...list,
        pages: list.pages.map((page) => ({
          ...page,
          items: page.items.map(mark),
          pinned: page.pinned.map(mark),
        })),
      },
  );
  return changed;
}

/**
 * Marks as read, on the list and in the count of Me at once, and then on the server, whose count
 * goes into Me. A failure puts both back and shows nothing (D-435). True when the server has them.
 */
export async function markActivityRead(client: QueryClient, target: ReadTarget): Promise<boolean> {
  const marked = setRead(client, true, ({ id }) =>
    'upTo' in target ? id <= target.upTo : id === target.id,
  );
  const before = client.getQueryData<Me>(meQueryKey())?.unreadNotifications;
  if ('upTo' in target) writeUnreadNotificationsToCache(client, 0);
  const outcome = await attempt(() =>
    markNotificationsRead('upTo' in target ? { upTo: target.upTo } : { ids: [target.id] }),
  );
  if (outcome.ok) {
    writeUnreadNotificationsToCache(client, outcome.value.unread);
  } else {
    setRead(client, false, ({ id }) => marked.has(id));
    if ('upTo' in target && before !== undefined) writeUnreadNotificationsToCache(client, before);
  }
  return outcome.ok;
}

export function useMarkRead(): (target: ReadTarget) => Promise<boolean> {
  const client = useQueryClient();
  return useCallback((target) => markActivityRead(client, target), [client]);
}
