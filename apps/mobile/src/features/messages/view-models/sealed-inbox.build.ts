import type { UserSummary } from '@citizenrun/shared';

import { outgoingOf } from '@/features/sealed';

import type { ChatThread } from '../data/chat-types';
import type { ChatOnScreen, ChatView, ProtectedContent } from '@/lib/protected-chats';
import { dmPath } from '@/lib/chat-paths';

import type { ChatEntry, ConversationEntry } from './inbox.types';
import { wordsOf } from './sealed-thread.build';

// SCR-messages with private chats: the server says who a chat is with and in which order, and this
// device what stands in it. No React, no clock, no wording.

/** What a row needs of a chat; how a page names it is no part of that. */
type ListedChat = Omit<ChatView, 'onScreen'>;
type Last = NonNullable<ChatView['last']>;

function isoOf(seconds: number): string {
  return new Date(seconds * 1_000).toISOString();
}

function isShared(content: ProtectedContent | null): boolean {
  return content?.t === 'shared';
}

type FileKind = 'photo' | 'video' | 'file';
/** What a message carries besides its words, by the encrypted text itself: the server knows of none. */
function kindOf(content: ProtectedContent | null): FileKind | null {
  return content?.t === 'text' ? (content.files[0]?.kind ?? null) : null;
}
/** Its words, also beside a file; null where the row has to name what it is. */
function saidIn(content: ProtectedContent | null): string | null {
  return content?.t === 'text' && content.body !== '' ? content.body : wordsOf(content);
}

function previewOf({ isOwn, content }: Last): ChatThread['preview'] {
  return {
    author: null,
    own: isOwn,
    text: saidIn(content),
    attachment: kindOf(content),
    shared: isShared(content),
  };
}

/** The words of the last message, over what the server says of the chat. */
function withLast(thread: ChatThread, { last, unread }: ListedChat): ChatThread {
  if (last === null) return thread;
  const at = isoOf(last.time);
  return {
    ...thread,
    preview: previewOf(last),
    activityAt: at > thread.activityAt ? at : thread.activityAt,
    unread: unread > 0,
  };
}

/** Where the newest text is an own one that is still here, the row says so in place of its words. */
function unsentOf({ last }: ListedChat): Pick<ChatEntry, 'unsent'> {
  if (last?.isOwn !== true || last.state === null) return {};
  const { local, standing } = outgoingOf(last.state);
  if (local === 'failed') return { unsent: 'failed' };
  return standing === 'waiting' ? { unsent: 'waiting' } : {};
}

const byActivity = (a: ChatEntry, b: ChatEntry): number =>
  a.thread.activityAt === b.thread.activityAt
    ? 0
    : a.thread.activityAt < b.thread.activityAt
      ? 1
      : -1;

/**
 * The rows of the inbox with the texts of this device in them. A chat whose first text has not left yet
 * is not known to the server: it stands here by the person it was written to.
 */
export function withSealedRows(
  rows: readonly ChatEntry[],
  chats: readonly ListedChat[],
  { takesDms, personOf }: { takesDms: boolean; personOf: (id: string) => UserSummary | null },
): readonly ChatEntry[] {
  const known = new Map(
    chats.flatMap((chat) =>
      chat.conversation === null ? [] : [[chat.conversation, chat] as const],
    ),
  );
  // The device may hear only later which conversation the server made of one it has begun.
  const unheard = new Map(
    chats.flatMap((chat) =>
      chat.kind === 'dm' && chat.conversation === null && chat.other !== null
        ? [[chat.other, chat] as const]
        : [],
    ),
  );
  const chatOf = ({ kind, id, personId }: ChatThread): ListedChat | undefined => {
    if (kind !== 'dm') return undefined;
    return known.get(id) ?? (personId === null ? undefined : unheard.get(personId));
  };
  const named = new Set(rows.map(({ thread }) => thread.personId));
  const merged = rows.map((row) => {
    const chat = chatOf(row.thread);
    // Which conversation a chat belongs to is the server's word: the person has to be the same as well.
    const isTheirs =
      chat !== undefined && chat.other !== null && chat.other === row.thread.personId;
    if (!isTheirs) return row;
    // The words of before, where there are any, say more than that the rest cannot be read.
    const isNotOpened = chat.isNotOpened && chat.last === null;
    return {
      ...row,
      thread: withLast(row.thread, chat),
      ...(isNotOpened ? { isNotOpened } : {}),
      ...unsentOf(chat),
    };
  });
  const begun = !takesDms
    ? []
    : chats.flatMap((chat): ChatEntry[] => {
        if (chat.kind !== 'dm' || chat.conversation !== null || chat.last === null) return [];
        // Everybody stands here once: whom the server names has a row already.
        if (chat.other === null || named.has(chat.other)) return [];
        const person = personOf(chat.other);
        if (person === null) return [];
        const thread: ChatThread = {
          kind: 'dm',
          id: chat.chat,
          title: person.name ?? person.handle,
          subtitle: null,
          photo: person.avatar,
          activityAt: isoOf(chat.last.time),
          preview: null,
          unread: false,
          muted: false,
          subject: null,
          personId: person.id,
        };
        return [
          {
            thread: withLast(thread, chat),
            href: dmPath(`to-${person.id}`),
            ...unsentOf(chat),
          },
        ];
      });
  return [...begun, ...merged].sort(byActivity);
}

/** The chats with somebody whom the server does not name yet, nor this app since it was opened. */
export function unnamedIn(
  chats: readonly Pick<ChatView, 'kind' | 'conversation' | 'last' | 'other' | 'onScreen'>[],
  personOf: (id: string) => UserSummary | null,
): ChatOnScreen[] {
  return chats.flatMap(({ kind, conversation, last, other, onScreen }) =>
    kind === 'dm' && conversation === null && last !== null && other !== null
      ? personOf(other) === null
        ? [onScreen]
        : []
      : [],
  );
}

type Entry = ChatEntry | ConversationEntry;

function isWordless(row: Entry): boolean {
  return 'thread' in row
    ? row.thread.kind === 'dm' && row.thread.preview === null
    : row.conversation.lastMessage === null;
}

/** A device without the private chats: of theirs the server names the person and never a word. */
export function asElsewhere<Row extends Entry>(rows: readonly Row[]): Row[] {
  return rows.map((row) => (isWordless(row) ? { ...row, isElsewhere: true } : row));
}

/**
 * A device with the private chats that has no word of one, or has not read it yet. The server knows no
 * words either, so the row says neither that there are none nor that one was taken back.
 */
export function asSilent<Row extends Entry>(rows: readonly Row[]): readonly Row[] {
  return rows.map((row) => (isWordless(row) ? { ...row, isSilent: true } : row));
}

/** The first words of a request, and whether they were looked at, which only this device knows. */
export function withSealedRequests(
  rows: readonly ConversationEntry[],
  chats: readonly ListedChat[],
): readonly ConversationEntry[] {
  return rows.map((row) => {
    const chat = chats.find(
      ({ conversation, other }) =>
        conversation === row.conversation.id && other === row.conversation.other.id,
    );
    if (chat === undefined) return row;
    const { last } = chat;
    if (last === null) return chat.isNotOpened ? { ...row, isNotOpened: true } : row;
    return {
      ...row,
      conversation: {
        ...row.conversation,
        unread: chat.unread > 0,
        lastMessage: {
          id: last.message,
          isOwn: last.isOwn,
          kind: isShared(last.content) ? 'shared' : 'text',
          sharedType: last.content?.t === 'shared' ? last.content.kind : null,
          preview: wordsOf(last.content),
          hidden: false,
          removed: last.content === null,
          createdAt: isoOf(last.time),
        },
      },
    };
  });
}
