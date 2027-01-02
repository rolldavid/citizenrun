import type { UserSummary } from '@citizenrun/shared';

import { outgoingOf } from '@/features/sealed';

import type { ChatThread } from '../data/chat-types';
import type { ChatOnScreen, ChatView, ProtectedContent } from '@/lib/protected-chats';
import { dmPath } from '@/lib/chat-paths';
import type { GroupView } from '@/lib/private-groups';
import { chatOfRoom, groupOfChat, outOf } from '@/lib/private-groups-here';

import { chatPath } from './chat-paths';
import type { ChatEntry } from './inbox.types';
import { wordsOf } from './sealed-thread.build';

// SCR-messages with private chats: the server says who a chat is with and in which order, and this
// device what stands in it. No React, no clock, no wording.

/**
 * Each private group by the name that is signed in it, and not by what the server calls it. One whose name
 * this device does not know for sure is called a group.
 */
export function byOwnNames(
  rows: readonly ChatEntry[],
  chats: readonly ChatView[],
): readonly ChatEntry[] {
  return rows.map((row) =>
    row.thread.kind !== 'group'
      ? row
      : {
          ...row,
          thread: {
            ...row.thread,
            title: groupOfChat(chatOfRoom(chats, row.thread.id))?.name ?? '',
          },
        },
  );
}

/** What a row needs of a chat; how a page names it is no part of that. */
type ListedChat = Omit<ChatView, 'onScreen' | 'group'> & { group?: GroupView | null };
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

function previewOf({ isOwn, content }: Last, author: string | null): ChatThread['preview'] {
  return {
    author,
    own: isOwn,
    text: saidIn(content),
    attachment: kindOf(content),
    shared: isShared(content),
  };
}

/** The words of the last message, over what the server says of the chat. */
function withLast(
  thread: ChatThread,
  { last, unread }: ListedChat,
  author: string | null = null,
): ChatThread {
  if (last === null) return thread;
  const at = isoOf(last.time);
  return {
    ...thread,
    preview: previewOf(last, author),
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
  {
    takesDms,
    hasGroups = false,
    takesGroups = false,
    personOf,
  }: {
    takesDms: boolean;
    /** Groups are private too. */
    hasGroups?: boolean;
    /** Groups this person is out of stand here too, with what was written up to then. */
    takesGroups?: boolean;
    personOf: (id: string) => UserSummary | null;
  },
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
  const ofRoom = new Map(
    chats.flatMap((chat) =>
      hasGroups && chat.kind === 'group' && chat.room !== null ? [[chat.room, chat] as const] : [],
    ),
  );
  const withGroup = (row: ChatEntry, chat: ListedChat | undefined): ChatEntry => {
    if (chat === undefined) return row;
    const { last } = chat;
    const writer = last === null || last.isOwn ? null : personOf(last.from);
    const isBare = last === null;
    return {
      ...row,
      thread: withLast(row.thread, chat, writer === null ? null : (writer.name ?? writer.handle)),
      ...(isBare && chat.isNotOpened ? { isNotOpened: true } : {}),
      ...(isBare && chat.isTooOld ? { isTooOld: true } : {}),
      ...unsentOf(chat),
    };
  };
  const named = new Set(rows.map(({ thread }) => thread.personId));
  const merged = rows.map((row) => {
    if (row.thread.kind === 'group') return withGroup(row, ofRoom.get(row.thread.id));
    const chat = chatOf(row.thread);
    // Which conversation a chat belongs to is the server's word: the person has to be the same as well.
    const isTheirs =
      chat !== undefined && chat.other !== null && chat.other === row.thread.personId;
    if (!isTheirs) return row;
    // The words of before, where there are any, say more than that the rest cannot be read.
    const isNotOpened = chat.isNotOpened && chat.last === null;
    const isTooOld = chat.isTooOld && chat.last === null;
    return {
      ...row,
      thread: withLast(row.thread, chat),
      ...(isNotOpened ? { isNotOpened } : {}),
      ...(isTooOld ? { isTooOld } : {}),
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
  const listed = new Set(rows.map(({ thread }) => thread.id));
  const left = !takesGroups
    ? []
    : [...ofRoom].flatMap(([room, chat]): ChatEntry[] => {
        const stand = chat.group?.stand ?? null;
        // On its way out counts as out: the server has forgotten them, and this device hears it next.
        const out = stand?.is === 'leaving' ? 'left' : outOf(stand);
        if (out === null || chat.last === null || listed.has(room)) return [];
        const thread: ChatThread = {
          kind: 'group',
          id: room,
          title: chat.group?.name ?? '',
          subtitle: null,
          photo: null,
          activityAt: isoOf(chat.last.time),
          preview: null,
          unread: false,
          muted: false,
          subject: null,
          personId: null,
        };
        return [
          {
            ...withGroup({ thread, href: chatPath('group', room) }, chat),
            out,
          },
        ];
      });
  return [...begun, ...left, ...merged].sort(byActivity);
}

/** The chats with somebody whom the server does not name yet, nor this app since it was opened. */
export function unnamedIn(
  chats: readonly Pick<ChatView, 'kind' | 'conversation' | 'last' | 'other' | 'onScreen'>[],
  personOf: (id: string) => UserSummary | null,
): ChatOnScreen[] {
  return chats.flatMap(({ kind, conversation, last, other, onScreen }) => {
    // Who wrote last in a group stands in its row.
    if (kind === 'group') {
      return last === null || last.isOwn || personOf(last.from) !== null ? [] : [onScreen];
    }
    return conversation === null && last !== null && other !== null
      ? personOf(other) === null
        ? [onScreen]
        : []
      : [];
  });
}

function isWordless({ thread }: ChatEntry, hasGroups: boolean): boolean {
  const isPrivate = thread.kind === 'dm' || (hasGroups && thread.kind === 'group');
  return isPrivate && thread.preview === null;
}

/**
 * A device that has no word of a private chat, or has not read it yet. The server knows none either, so
 * the row says neither that there are none nor that one was taken back.
 */
export function asSilent(rows: readonly ChatEntry[], hasGroups = false): readonly ChatEntry[] {
  return rows.map((row) => (isWordless(row, hasGroups) ? { ...row, isSilent: true } : row));
}
