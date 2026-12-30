import type { SharedItem, UserSummary } from '@citizenrun/shared';

import { CHATS_PATH, CHAT_REQUESTS_PATH } from '@/lib/chat-paths';
import type { Paged, UserEntry } from '@/lib/view-models/common.types';
import { userHref } from '@/lib/view-models/user-href';

import type { ChatsList } from '../data/chats-list';
import type { ConversationPage } from '../data/use-conversations';

import { chatOf, chatPath } from './chat-paths';
import type { ChatEntry, ConversationEntry, InboxRouteInput } from './inbox.types';

// SCR-messages, SCR-messages-requests: the pure rules of the inbox and Requests.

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

/** What the list says of groups and discussions. */
export function roomsOf(list: ChatsList | undefined): 'open' | 'soon' | 'paused' {
  if (list?.joinsOpen !== false) return 'open';
  return list.threads.some(({ kind }) => kind !== 'dm') ? 'paused' : 'soon';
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

/** What a share is of: the item's type and id; null when nothing or nothing left. */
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
