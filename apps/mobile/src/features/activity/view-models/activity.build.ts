import { assertNever, localDateTimeIn, notificationDeepLink } from '@citizenrun/shared';
import type { NotificationView, NotificationsPage } from '@citizenrun/shared';

import type { Href, Paged } from '@/lib/view-models/common.types';

import type { ActivityRow } from './activity.types';

export const READ_DELAY_MS = 1000; // SCR-activity: one second after the list is on screen with focus

/** The kinds this build draws; an unknown kind is not drawn. */
export function isShownInActivity(n: NotificationView): boolean {
  switch (n.type) {
    case 'public_declaration':
      // A row whose declarer is no longer visible has nobody to name.
      return n.actors.length > 0;
    case 'deadline_reminder':
    case 'deadline_changed':
      return true;
    case 'account_notice':
      return n.notice === 'export_ready';
    case 'like':
    case 'comment':
    case 'reply':
    case 'repost':
    case 'follow':
    case 'tag':
    case 'help_offer':
    case 'new_filing':
    case 'claim_prompt':
    case 'claim_decision':
    case 'report_outcome':
      return false;
    default:
      return assertNever(n);
  }
}

/** The row's deep link. The Activity list is the viewer's own, so it never takes the generic form. */
export function activityHref(n: NotificationView): Href | null {
  if (!isShownInActivity(n)) return null;
  switch (n.type) {
    case 'public_declaration':
      return notificationDeepLink({ type: n.type, officeSlug: n.office.slug, generic: false });
    case 'deadline_reminder':
      return notificationDeepLink({
        type: n.type,
        officeSlug: n.office.slug,
        declared: n.declarationId !== null,
        generic: false,
      });
    case 'deadline_changed':
      return notificationDeepLink({ type: n.type, officeSlug: n.office.slug, generic: false });
    case 'account_notice':
      return n.notice === 'export_ready'
        ? notificationDeepLink({ type: 'account_notice', notice: 'export_ready', personSlug: null })
        : null;
    case 'like':
    case 'comment':
    case 'reply':
    case 'repost':
    case 'follow':
    case 'tag':
    case 'help_offer':
    case 'new_filing':
    case 'claim_prompt':
    case 'claim_decision':
    case 'report_outcome':
      return null;
    default:
      return assertNever(n);
  }
}

/** The calendar day ('YYYY-MM-DD') of an instant in the given zone, never the host's. */
export function localDayOf(iso: string, zone: string): string {
  return localDateTimeIn(zone, new Date(iso)).date;
}

function rowOf(n: NotificationView, onOpen: (n: NotificationView) => void): ActivityRow {
  return {
    notification: n,
    href: activityHref(n),
    action: null,
    onOpen: () => {
      onOpen(n);
    },
  };
}

/** The pinned rows of the first page apart; every page's items grouped by local day, newest day first. */
export function buildActivity(input: {
  pages: readonly NotificationsPage[];
  zone: string;
  onOpen: (n: NotificationView) => void;
}): { pinned: ActivityRow[]; days: { date: string; rows: ActivityRow[] }[] } {
  const first = input.pages[0];
  const pinned = (first?.pinned ?? []).filter(isShownInActivity).map((n) => rowOf(n, input.onOpen));
  const byDay = new Map<string, ActivityRow[]>();
  for (const page of input.pages) {
    for (const n of page.items) {
      if (!isShownInActivity(n)) continue;
      const date = localDayOf(n.createdAt, input.zone);
      const rows = byDay.get(date);
      if (rows === undefined) {
        byDay.set(date, [rowOf(n, input.onOpen)]);
      } else {
        rows.push(rowOf(n, input.onOpen));
      }
    }
  }
  const days = [...byDay.entries()]
    .map(([date, rows]) => ({ date, rows }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return { pinned, days };
}

/** The ids of the shown, unread, unpinned rows of every page's items not in `exclude`, in list order. */
export function unreadHeads(
  pages: readonly NotificationsPage[],
  exclude: ReadonlySet<string>,
): string[] {
  const ids: string[] = [];
  for (const page of pages) {
    for (const n of page.items) {
      if (isShownInActivity(n) && !n.read && !n.pinned && !exclude.has(n.id)) {
        ids.push(n.id);
      }
    }
  }
  return ids;
}

/** The list's status from its infinite query, the first rule that applies. */
export function activityListStatus(q: {
  hasPages: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
}): Paged<never>['status'] {
  if (!q.hasPages) return 'loading';
  if (q.isFetchingNextPage) return 'loadingMore';
  if (q.isFetchNextPageError) return 'moreFailed';
  if (!q.hasNextPage) return 'end';
  return 'ready';
}
