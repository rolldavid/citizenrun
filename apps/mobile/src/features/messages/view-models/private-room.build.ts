import type { GroupMember, RoomView, UserSummary } from '@citizenrun/shared';

import type { LineView, PersonView, ProtectedContent } from '@/lib/protected-chats';

import type { RoomMessageView, RoomReply } from '../data/chat-types';
import type { pagedStatus } from './inbox.build';
import type { RoomEdge, RoomEntry } from './room.types';
import { wordsOf } from './sealed-thread.build';
import type { ThreadMessage } from './thread.types';

// The lines of a private group as the messages of a room. What they hold comes from this device, and who
// wrote them from the room. No React, no clock, no wording.

type TextLine = Extract<LineView, { type: 'text' }>;
type NameOf = (account: string) => UserSummary | null;

/**
 * Who the accounts of a group are: as the room names them, else as this device has heard of them before.
 * Somebody whom neither names stays without a name.
 */
export function namesIn(
  viewer: UserSummary,
  members: readonly GroupMember[],
  people: readonly PersonView[],
): NameOf {
  const named = new Map<string, UserSummary>();
  for (const { account, named: known } of people) {
    if (known === null) continue;
    const { handle, name } = known.now;
    named.set(account, {
      id: account,
      handle,
      name: name === '' ? null : name,
      avatar: null,
      claimedPerson: null,
      viewer: { following: false },
    });
  }
  for (const { user } of members) if (user !== null) named.set(user.id, user);
  named.set(viewer.id, viewer);
  return (account) => named.get(account) ?? null;
}

function firstWords(content: ProtectedContent | null): string | null {
  return content?.t === 'text' && content.body !== '' ? content.body : wordsOf(content);
}

/** What a text answers. One that is gone has no place: nothing leads to it. */
function replyOf(
  { replyTo }: TextLine,
  places: ReadonlyMap<string, number | null>,
  nameOf: NameOf,
): RoomReply | null {
  if (replyTo === null) return null;
  const { message, from, content } = replyTo;
  const isHere = content !== null;
  return {
    messageId: message,
    // One further up than what is read so far is read up to when somebody goes there.
    position: isHere ? (places.get(message) ?? 0) : null,
    author: isHere && from !== null ? nameOf(from) : null,
    text: firstWords(content),
    attachment: content?.t === 'text' ? (content.files[0]?.kind ?? null) : null,
  };
}

/** The messages `sealedLines` draws of a chat, as a room has them: each with the one who wrote it. */
export function privateEntries(
  messages: readonly ThreadMessage[],
  lines: readonly LineView[],
  nameOf: NameOf,
): RoomEntry[] {
  const texts = new Map(
    lines.flatMap((line) => (line.type === 'text' ? [[line.message, line] as const] : [])),
  );
  const places = new Map([...texts].map(([message, { place }]) => [message, place] as const));
  return messages.map((one): RoomEntry => {
    const { message, local, failureCode, enter, onRemove, onRetry, sharedPage, sharedHref } = one;
    const line = texts.get(message.id);
    const isGone = message.removed;
    const view: RoomMessageView = {
      id: message.id,
      position: line?.place ?? null,
      sendKey: null,
      author: line === undefined ? null : nameOf(line.from),
      own: message.isOwn,
      sentAt: message.createdAt,
      status: isGone ? 'removed' : 'sent',
      body: message.body,
      replyTo: line === undefined || isGone ? null : replyOf(line, places, nameOf),
      attachment: null,
      shared: null,
      canRemove: onRemove !== null,
    };
    return {
      key: message.id,
      message: view,
      ...(sharedPage === undefined ? {} : { sharedPage, sharedHref }),
      local:
        local === null
          ? null
          : {
              status: local,
              errorCode: failureCode,
              isReplyRefused: false,
              ...(local === 'failed' && onRetry === null ? { isBroken: true } : {}),
            },
      localAttachment: null,
      enter,
    };
  });
}

/** The same where this person is out of the group: their own texts cannot be taken back any more. */
export const withoutRemoval = (entries: readonly RoomEntry[]): RoomEntry[] =>
  entries.map((entry) => ({ ...entry, message: { ...entry.message, canRemove: false } }));

/**
 * The room of a group this person is out of. The server tells them nothing of it any more: what it said last
 * holds, and where this device has none of that, the name it was given alone.
 */
export function roomLeft(id: string, held: RoomView | null, title: string): RoomView {
  if (held !== null) return held;
  return {
    id,
    kind: 'group',
    title,
    subject: null,
    movedTo: null,
    audience: 'invited_members',
    epoch: 0,
    role: 'member',
    muted: false,
    lastReadPosition: 0,
    latestPosition: 0,
    revision: 0,
    send: { can: true, attachments: [], links: true, slowModeSeconds: 0, nextAt: null },
    memberCount: null,
  };
}

export function edgeFrom(status: ReturnType<typeof pagedStatus>): RoomEdge {
  switch (status) {
    case 'ready':
      return 'more';
    case 'loading':
    case 'loadingMore':
      return 'loading';
    case 'moreFailed':
      return 'failed';
    case 'end':
      return 'end';
  }
}

/** The place of the newest message. */
export function newestPlace(entries: readonly RoomEntry[]): number {
  return entries.reduce((most, { message }) => Math.max(most, message.position ?? 0), 0);
}
