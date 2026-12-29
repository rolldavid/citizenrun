import type { SharedItem, UserSummary } from '@citizenrun/shared';

import { onSessionEnd } from '@/lib/session-generation';

// The share menu's "Send in a message" and the recipient picker hand an item and a person to a thread
// through this module. Memory only: nothing here reaches device storage, a log, an event or a URL,
// and a reload empties it.

/** Where a pending shared item is to be attached: the thread of a conversation, or a new pair. */
export type ShareTarget = { conversationId: string } | { userId: string };

let pendingItem: SharedItem | null = null;
let pendingTarget: ShareTarget | null = null;

/** Whether the item still holds its object; null means it is no longer available. */
function hasContent(item: SharedItem): boolean {
  switch (item.type) {
    case 'post':
      return item.post !== null;
    case 'office':
      return item.office !== null;
    case 'person':
      return item.person !== null;
    case 'user':
      return item.user !== null;
  }
}

function sameTarget(a: ShareTarget, b: ShareTarget): boolean {
  if ('conversationId' in a) return 'conversationId' in b && a.conversationId === b.conversationId;
  return 'userId' in b && a.userId === b.userId;
}

/** Holds the item "Send in a message" will attach. A later call replaces it. An item whose inner object is null is ignored. */
export function setPendingShare(item: SharedItem): void {
  if (!hasContent(item)) return;
  pendingItem = item;
  pendingTarget = null;
}

/** The pending item, unchanged; null when none. */
export function peekPendingShare(): SharedItem | null {
  return pendingItem;
}

/** Records the thread the picker opened for the pending item. Does nothing when no item is pending. */
export function addressPendingShare(target: ShareTarget): void {
  if (pendingItem === null) return;
  pendingTarget = target;
}

/** The pending item when it was addressed to this target (then cleared); null otherwise, leaving it in place. */
export function takePendingShare(target: ShareTarget): SharedItem | null {
  if (pendingItem === null || pendingTarget === null || !sameTarget(pendingTarget, target)) {
    return null;
  }
  const item = pendingItem;
  pendingItem = null;
  pendingTarget = null;
  return item;
}

/** Drops the pending item and its target. */
export function clearPendingShare(): void {
  pendingItem = null;
  pendingTarget = null;
}

/** The number of recipients remembered for new pairs. */
export const RECIPIENTS_KEPT = 20;

// Insertion order is age: the first key is the oldest.
const recipients = new Map<string, UserSummary>();

/** Remembers a user the viewer chose to message; the newest 20 are kept (re-remembering moves a user to newest). */
export function rememberRecipient(user: UserSummary): void {
  recipients.delete(user.id);
  recipients.set(user.id, user);
  while (recipients.size > RECIPIENTS_KEPT) {
    const oldest = recipients.keys().next();
    if (oldest.done === true) return;
    recipients.delete(oldest.value);
  }
}

/** The remembered user with this id, or null. */
export function recipientFor(userId: string): UserSummary | null {
  return recipients.get(userId) ?? null;
}

/** Empties the module, as a reload does: at the end of a session, and between tests. */
export function resetShareHandoff(): void {
  clearPendingShare();
  recipients.clear();
}
onSessionEnd(resetShareHandoff);
