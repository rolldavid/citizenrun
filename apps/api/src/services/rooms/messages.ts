import {
  moveReadMark,
  removeRoomMessage,
  selectOwnPending,
  selectRoomChanges,
  selectRoomMessage,
  selectRoomPage,
} from '@citizenrun/db';
import type { Db, RoomPageRange } from '@citizenrun/db';
import {
  ApiError,
  DISCUSS_LOCK_MS,
  ROOM_CHANGES_BEHIND_MAX,
  ROOM_PENDING_MAX,
} from '@citizenrun/shared';
import type {
  ListRoomChangesQuery,
  ListRoomMessagesQuery,
  ReadRoomBody,
  ReadRoomResponse,
  RoomChanges,
  RoomMessagesPage,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { roomTransaction } from './enter.ts';
import { openAsMember } from './member.ts';
import type { OpenedRoom } from './member.ts';
import { buildRoomMessageViews } from './views.ts';

// Reading a room, catching up with it, the read mark and removing a message. Every one of them starts
// with the membership of the person who asks, never with an id they send.

type Asked = { viewerId: string; id: string; now: Date };

function readerOf(opened: OpenedRoom, viewerId: string, now: Date) {
  const { kind, role, floor } = opened.facts;
  return { roomId: opened.id, viewerId, kind, role, floor, now };
}

function rangeOf(query: ListRoomMessagesQuery): RoomPageRange {
  if (query.before !== undefined) {
    return { before: query.before };
  }
  if (query.after !== undefined) {
    return { after: query.after };
  }
  return query.around === undefined ? { newest: true } : { around: query.around };
}

/** One page of the messages the viewer may see. */
export async function listRoomMessages(
  deps: Deps,
  asked: Asked,
  query: ListRoomMessagesQuery,
): Promise<RoomMessagesPage> {
  // The revision is read before the messages: a change between the two comes again, never not at all.
  const opened = await openAsMember(deps, asked);
  const reader = readerOf(opened, asked.viewerId, asked.now);
  const range = rangeOf(query);
  const page = await selectRoomPage(deps.db, reader, range, query.limit);
  const own = 'newest' in range ? await selectOwnPending(deps.db, reader, ROOM_PENDING_MAX) : [];
  const views = await buildRoomMessageViews(deps, reader, [...page.rows, ...own]);
  return {
    messages: views.slice(0, page.rows.length),
    pending: views.slice(page.rows.length),
    hasBefore: page.hasBefore,
    hasAfter: page.hasAfter,
    before: page.hasBefore ? (page.rows.at(0)?.position ?? null) : null,
    after: page.hasAfter ? (page.rows.at(-1)?.position ?? null) : null,
    revision: opened.facts.revision,
  };
}

/** What changed since a revision, or that the newest page is to be read again. */
export async function listRoomChanges(
  deps: Deps,
  asked: Asked,
  query: ListRoomChangesQuery,
): Promise<RoomChanges> {
  const opened = await openAsMember(deps, asked);
  const { revision, resetRevision, epoch } = opened.facts;
  const { after } = query;
  if (
    after > revision ||
    after < resetRevision ||
    revision - after > ROOM_CHANGES_BEHIND_MAX ||
    (query.epoch !== undefined && query.epoch !== epoch)
  ) {
    return { changed: [], removedIds: [], revision, more: false, reset: true };
  }
  const reader = readerOf(opened, asked.viewerId, asked.now);
  const found = await selectRoomChanges(deps.db, reader, { after, upTo: revision }, query.limit);
  return {
    changed: await buildRoomMessageViews(deps, reader, found.rows),
    removedIds: found.gone,
    revision: found.upTo,
    more: found.more,
    reset: false,
  };
}

/** Moves the viewer's own read mark. It never goes back. */
export async function readRoom(
  deps: Deps,
  asked: Asked,
  body: ReadRoomBody,
): Promise<ReadRoomResponse> {
  const { id } = await openAsMember(deps, asked);
  const moved = await moveReadMark(deps.db, { roomId: id, userId: asked.viewerId, ...body });
  if (moved === null) {
    throw new ApiError('membership_changed');
  }
  return moved;
}

/** The room of a message, for who may not know that there is one; null without one. */
export async function roomOfMessage(db: Db, messageId: string): Promise<string | null> {
  // index: room_messages_pkey
  const [found] = await db.execute<{ roomId: string }>(
    sql`select room_id as "roomId" from room_messages where id = ${messageId}::uuid`,
    'objects',
  );
  return found?.roomId ?? null;
}

/** Takes a message away for everybody: its author can, and in a group those who run it. */
export async function removeMessageOfRoom(
  deps: Deps,
  input: { viewerId: string; messageId: string; now: Date },
): Promise<void> {
  const { viewerId, messageId, now } = input;
  const roomId = await roomOfMessage(deps.db, messageId);
  if (roomId === null) {
    throw new ApiError('not_found');
  }
  const opened = await openAsMember(deps, { viewerId, id: roomId, now });
  const reader = readerOf(opened, viewerId, now);
  const message = await selectRoomMessage(deps.db, reader, messageId);
  const runsGroup = reader.kind === 'group' && reader.role !== 'member';
  if (message === null || !(message.own || runsGroup)) {
    throw new ApiError('not_found');
  }
  if (message.removed) {
    return;
  }
  await roomTransaction(deps, DISCUSS_LOCK_MS, (tx) =>
    removeRoomMessage(tx, {
      messageId,
      roomId: opened.id,
      by: message.own ? 'author' : 'group_admin',
      now,
    }),
  );
}
