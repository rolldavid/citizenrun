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
  fresh: boolean; // new on this visit: drawn on the tint until it is opened or the page is left
  onOpen: () => void; // takes the tint off; the row's href navigates
};

// SCR-activity
export type ActivityViewModel = ViewState<{
  rows: readonly ActivityRow[]; // newest first, after a changed deadline that is new on this visit
  list: Pick<Paged<never>, 'status' | 'onEndReached' | 'onRetryMore'>;
  push: {
    supported: boolean;
    permission: 'granted' | 'limited' | 'undetermined' | 'denied' | 'blocked' | 'unsupported';
    onEnable: () => void;
    onOpenSettings: () => void;
  };
  exploreHref: Href;
  zone: string; // added: the device's IANA zone, for the day a row came
  onRefresh: () => void;
}>;
