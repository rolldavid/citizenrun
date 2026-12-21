import type { UnreadMessageCounts } from '@citizenrun/shared/api';

/** The Messages badge count: unread active conversations only; requests count on the Requests tab (PC6B-12). 0 while unknown. */
export function messagesBadgeCount(counts: UnreadMessageCounts | null): number {
  return counts?.messages ?? 0;
}
