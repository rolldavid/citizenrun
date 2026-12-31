import type { ConversationView, SharedItem, UserSummary } from '@citizenrun/shared';

import type { Paged, UserEntry } from '@/lib/view-models/common.types';
import { userHref } from '@/lib/view-models/user-href';

import type { ChatThread } from '../data/chat-types';
import type { ChatsList } from '../data/chats-list';
import type { ConversationPage } from '../data/use-conversations';

import { chatOf, chatPath } from './chat-paths';
import type { ChatEntry, InboxRouteInput } from './inbox.types';

// SCR-messages: the pure rules of the inbox.

/** A handle as it is written. */
const AT = '@';

/** The conversation open in the right pane, and whether ?share=1 asked for the picker. */
export function inboxRouteInputFor(
  pathname: string,
  params: { share?: string | string[] },
): InboxRouteInput {
  const raw = params.share;
  const shareValue = Array.isArray(raw) ? raw[0] : raw;
  const share = shareValue === '1';

  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  // A pair with no conversation yet ('to-<user id>') is no row, so nothing is selected.
  const open = chatOf(path);
  return { selectedId: open?.id ?? null, selectedKind: open?.kind ?? null, share };
}

function previewOf(last: ConversationView['lastMessage']): ChatThread['preview'] {
  if (last === null) return null;
  const { attachment, isOwn, kind, preview, removed } = last;
  return {
    author: null,
    own: isOwn,
    text: removed ? null : preview,
    attachment: removed ? null : (attachment ?? (kind === 'photo' ? 'photo' : null)),
    shared: kind === 'shared' && !removed,
  };
}

/**
 * The people who have written for the first time and wait for an answer, each once. They stand in the
 * list like everybody else; the server names them apart from the chats this person has said yes to.
 */
export function askingEntries(pages: readonly ConversationPage[] | undefined): {
  rows: readonly ChatEntry[];
  askers: readonly UserSummary[];
} {
  const all = new Map(
    (pages ?? []).flatMap((page) => page.items).map((asking) => [asking.id, asking] as const),
  );
  const rows = [...all.values()].map((asking): ChatEntry => {
    const { id, other, lastMessage: last, createdAt, unread, muted } = asking;
    return {
      thread: {
        kind: 'dm',
        id,
        title: other.name ?? AT + other.handle,
        subtitle: null,
        photo: other.avatar,
        activityAt: last?.createdAt ?? createdAt,
        preview: previewOf(last),
        unread,
        muted,
        subject: null,
        personId: other.id,
      },
      href: chatPath('dm', id),
      ...(last?.hidden === true && !last.removed ? { isHidden: true } : {}),
    };
  });
  return { rows, askers: [...all.values()].map(({ other }) => other) };
}

/**
 * The chats with those who ask among them, by when each last moved. While older chats are still to be
 * read, whoever asked before the oldest one read waits for them, so no row comes in over another.
 */
export function withAsking(
  chats: readonly ChatEntry[],
  asking: readonly ChatEntry[],
  hasOlderChats: boolean,
): readonly ChatEntry[] {
  const known = new Set(chats.map(({ thread }) => thread.id));
  const oldest = chats.at(-1)?.thread.activityAt ?? '';
  const more = asking.filter(
    ({ thread }) => !known.has(thread.id) && (!hasOlderChats || thread.activityAt >= oldest),
  );
  if (more.length === 0) return chats;
  return [...more, ...chats].sort((a, b) =>
    a.thread.activityAt === b.thread.activityAt
      ? 0
      : a.thread.activityAt < b.thread.activityAt
        ? 1
        : -1,
  );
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
