import type { ConversationLookup, ErrorCode, SharedItem, UserSummary } from '@citizenrun/shared';

import type { ShareTarget } from '@/lib/share-handoff';
import type { Href, Paged, UserEntry } from '@/lib/view-models/common.types';
import { userHref } from '@/lib/view-models/user-href';

import type { ChatsList } from '../data/chats-list';
import type { ConversationPage } from '../data/use-conversations';
import type { RecipientSearch } from '../data/use-recipient-search';

import { CHATS_PATH, CHAT_REQUESTS_PATH, chatOf, chatPath } from './chat-paths';
import type { ChatEntry, ConversationEntry, InboxRouteInput } from './inbox.types';

// SCR-messages, SCR-messages-requests: the pure rules of the inbox, Requests and the picker.

export const PICKER_DEBOUNCE_MS = 300; // PC6B-22
export const PICKER_MIN_CODE_POINTS = 2;
export const PICKER_QUERY_MAX = 200; // E-EXP-04 q: 1..200 characters
export const RECENT_MAX = 10; // the newest 10 active conversations

/** The route's box, the conversation open in the right pane, and whether ?share=1 asked for the picker. */
export function inboxRouteInputFor(
  pathname: string,
  params: { share?: string | string[] },
  lastBox: 'inbox' | 'requests',
): InboxRouteInput {
  const raw = params.share;
  const shareValue = Array.isArray(raw) ? raw[0] : raw;
  const share = shareValue === '1';

  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const none = { selectedId: null, selectedKind: null, share };
  if (path === CHATS_PATH) return { box: 'inbox', ...none };
  if (path === CHAT_REQUESTS_PATH) return { box: 'requests', ...none };
  // A pair with no conversation yet ('to-<user id>') is no row, so nothing is selected.
  const open = chatOf(path);
  if (open === null) return { box: lastBox, ...none };
  // A room is no request: beside one the list shows the chats.
  const box = open.kind === 'dm' ? lastBox : 'inbox';
  return { box, selectedId: open.id, selectedKind: open.kind, share };
}

/** The loaded conversations in page order, each once, with its thread's path. */
export function conversationEntries(
  pages: readonly ConversationPage[] | undefined,
): ConversationEntry[] {
  if (pages === undefined) return [];
  const seen = new Set<string>();
  const entries: ConversationEntry[] = [];
  for (const conversation of pages.flatMap((page) => page.items)) {
    if (seen.has(conversation.id)) continue;
    seen.add(conversation.id);
    entries.push({ conversation, href: chatPath('dm', conversation.id) });
  }
  return entries;
}

/** The rows of the inbox with their paths. */
export function chatEntries(list: ChatsList | undefined): ChatEntry[] {
  return (list?.threads ?? []).map((thread) => ({
    thread,
    href: chatPath(thread.kind, thread.id),
  }));
}

/** A paged list's status from its infinite query (the server sends nextCursor null on the last page). */
export function pagedStatus(q: {
  isPending: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
}): Paged<unknown>['status'] {
  if (q.isPending) return 'loading';
  if (q.isFetchingNextPage) return 'loadingMore';
  if (q.isFetchNextPageError) return 'moreFailed';
  if (!q.hasNextPage) return 'end';
  return 'ready';
}

/** A user as a row of the picker or the thread: no follow control there. */
export function userEntryFor(user: UserSummary): UserEntry {
  return { user, href: userHref(user), onToggleFollow: null };
}

/** The other members of the newest active conversations of the loaded inbox pages, each once. */
export function recentRecipients(
  inboxPages: readonly ConversationPage[] | undefined,
  viewerId: string,
): UserEntry[] {
  if (inboxPages === undefined) return [];
  const active = inboxPages
    .flatMap((page) => page.items)
    .filter((conversation) => conversation.state === 'active')
    .slice(0, RECENT_MAX);
  const seen = new Set<string>([viewerId]);
  const entries: UserEntry[] = [];
  for (const conversation of active) {
    const other = conversation.other;
    if (seen.has(other.id)) continue;
    seen.add(other.id);
    entries.push(userEntryFor(other));
  }
  return entries;
}

/** The search's accounts without the viewer, who cannot message themself. */
export function pickerResults(users: readonly UserSummary[], viewerId: string): UserEntry[] {
  return users.filter((user) => user.id !== viewerId).map(userEntryFor);
}

/** The text the picker searches with: trimmed, one leading '@' dropped; null below two code points. */
export function normalizePickerQuery(text: string): string | null {
  const trimmed = text.trim();
  const bare = (trimmed.startsWith('@') ? trimmed.slice(1) : trimmed).trim();
  if (Array.from(bare).length < PICKER_MIN_CODE_POINTS) return null;
  return bare.slice(0, PICKER_QUERY_MAX);
}

/** The picker's status; a failed search reads idle, because its error reaches the screen as a toast. */
export function pickerStatus(
  query: string | null,
  search: RecipientSearch['status'],
  resultCount: number,
): 'idle' | 'loading' | 'ready' | 'empty' {
  if (query === null) return 'idle';
  switch (search) {
    case 'loading':
      return 'loading';
    case 'error':
    case 'idle':
      return 'idle';
    case 'ready':
      return resultCount === 0 ? 'empty' : 'ready';
  }
}

/** What the picker says it is sharing: the item's type and id; null when nothing or nothing left. */
export function sharingRef(
  item: SharedItem | null,
): { type: 'post' | 'office' | 'person' | 'user'; id: string } | null {
  if (item === null) return null;
  switch (item.type) {
    case 'post':
      return item.post === null ? null : { type: 'post', id: item.post.id };
    case 'office':
      return item.office === null ? null : { type: 'office', id: item.office.id };
    case 'person':
      return item.person === null ? null : { type: 'person', id: item.person.id };
    case 'user':
      return item.user === null ? null : { type: 'user', id: item.user.id };
  }
}

export type PickOutcome =
  { kind: 'open'; href: Href; target: ShareTarget } | { kind: 'refuse'; code: ErrorCode };

/** Where a pick leads, from E-MSG-13's answer: the pair's thread, a new pair, or a refusal. */
export function pickOutcome(lookup: ConversationLookup, userId: string): PickOutcome {
  const { conversation, startMode } = lookup;
  if (conversation !== null) {
    return {
      kind: 'open',
      href: chatPath('dm', conversation.id),
      target: { conversationId: conversation.id },
    };
  }
  switch (startMode) {
    case 'not_allowed':
      return { kind: 'refuse', code: 'messages_not_allowed' };
    case 'active':
    case 'request':
      return { kind: 'open', href: `${CHATS_PATH}/to-${userId}`, target: { userId } };
    case null:
      return { kind: 'refuse', code: 'not_found' };
  }
}
