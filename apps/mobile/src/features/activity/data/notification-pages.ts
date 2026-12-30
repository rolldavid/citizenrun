import type { NotificationView, NotificationsPage } from '@citizenrun/shared';
import { listNotifications, useListNotificationsInfinite } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

import type { ListRules } from '@/lib/realtime/list-pages';
import { pagesFn } from '@/lib/realtime/page-reads-loader';

export const ACTIVITY_PAGE_SIZE = 20; // E-NOTIF-01's default

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/** What the rows of one day are grouped under (L-notification-groups); null for a row of its own. */
function groupOf(row: NotificationView): string | null {
  switch (row.type) {
    case 'like':
    case 'comment':
    case 'repost':
      return row.post.id;
    case 'reply':
      return row.parentCommentId;
    case 'follow':
    case 'tag':
    case 'help_offer':
      return '';
    case 'new_vote':
      // A follower of two holders of one office has a row for each.
      return `${row.office.id}:${row.person.id}:${row.voteDate}`;
    case 'new_money':
      return row.office.id;
    case 'account_notice':
    case 'claim_decision':
    case 'candidacy_changed':
    case 'claim_prompt':
    case 'deadline_changed':
    case 'deadline_reminder':
    case 'deadline_unsettled':
    case 'government_ends':
    case 'holder_changed':
    case 'new_filing':
    case 'new_registration':
    case 'public_declaration':
    case 'report_outcome':
    case 'result_certified':
    case 'new_chat':
    case 'group_invited':
    case 'discussion_added':
      return null;
    case 'room_reply':
      return row.room.id;
  }
}

const DAY_MS = 86_400_000;

/** The same for a group before and after a row joins it, which gives it a new head and so a new id. */
export function notificationKey(row: NotificationView): string {
  const group = groupOf(row);
  if (group === null) return row.id;
  // The UTC day of the id's time, a version 7 uuid's first 48 bits.
  const day = Math.floor(parseInt(row.id.replace(/-/g, '').slice(0, 12), 16) / DAY_MS);
  return `${row.type}:${group}:${String(day)}`;
}

const rules: ListRules<NotificationView, NotificationsPage> = {
  read: async (cursor, signal) => {
    const page = await listNotifications(
      { limit: ACTIVITY_PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) },
      { signal },
    );
    return page as NotificationsPage; // the response's schema; see below
  },
  keyOf: notificationKey,
  rankOf: (row) => row.id,
};
const notificationPageFn = pagesFn(rules.read, (parts) => parts.listPageFn(rules));

/**
 * E-NOTIF-01, page by page. Typed as the shared schema's page: the generated model marks every
 * PersonSummary it holds as nullable, which the schema does not.
 */
export function useNotificationPages(): UseInfiniteQueryResult<
  InfiniteData<NotificationsPage, string | undefined>
> {
  return useListNotificationsInfinite<InfiniteData<NotificationsPage, string | undefined>, Error>(
    { limit: ACTIVITY_PAGE_SIZE },
    {
      query: {
        queryFn: notificationPageFn,
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
      },
    },
  );
}
