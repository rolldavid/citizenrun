import type { NotificationView } from '@citizenrun/shared';

import type { Href, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

// SCR-activity
export type ActivityRow = {
  notification: NotificationView; // an unknown `type` is dropped by the builder
  href: Href | null; // the deep link for the type, resolved from the row
  action:
    | null
    | { kind: 'claim'; status: 'idle' | 'sent'; onPress: () => void } // claim_prompt: opens the claim dialog on the person page (D-798)
    | { kind: 'follow'; following: boolean; onToggle: () => void }; // follow, when count is 1
  onOpen: () => void; // marks the group read (E-NOTIF-02 { ids }); the row's href navigates
};

// SCR-activity
export type ActivityViewModel = ViewState<{
  pinned: readonly ActivityRow[]; // NotificationsPage.pinned
  days: readonly { date: string; rows: readonly ActivityRow[] }[]; // grouped by the local calendar day of createdAt, newest first
  list: Pick<Paged<never>, 'status' | 'onEndReached' | 'onRetryMore'>;
  push: {
    supported: boolean;
    permission: 'granted' | 'limited' | 'undetermined' | 'denied' | 'blocked' | 'unsupported';
    onEnable: () => void;
    onOpenSettings: () => void;
  };
  exploreHref: Href;
  zone: string; // added: the device's IANA zone, for day headings and times
  onRefresh: () => void;
  onMarkAllRead: (() => void) | null; // null with nothing unread, and offline
}>;
