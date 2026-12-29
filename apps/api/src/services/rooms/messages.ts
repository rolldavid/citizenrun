import { selectRoomMessage, selectRoomPage, takeAwayRoomMessage } from '@citizenrun/db';
import type { Db, RoomPageRange } from '@citizenrun/db';
import { ApiError, DISCUSS_LOCK_MS } from '@citizenrun/shared';
import type { ListRoomMessagesQuery, RoomMessagesPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { atRoom, roomTransaction } from './enter.ts';
import { readerLine } from './gate.ts';
import { openAsMember } from './member.ts';
import type { OpenedRoom } from './member.ts';
import { readNewestPage } from './reads.ts';
import { buildRoomMessageViews } from './views.ts';

// Reading a room by pages, and removing a message. Both start with the membership of the person who
// asks, never with an id they send.

type Asked = { viewerId: string; id: string; now: Date };

function readerOf(opened: OpenedRoom, viewerId: string, now: Date) {
  const { kind, role, floor } = opened.facts;
  return { roomId: opened.id, viewerId, kind, role, floor, now };
}

function rangeOf(query: ListRoomMessagesQuery): Exclude<RoomPageRange, { newest: true }> | null {
  if (query.before !== undefined) {
    return { before: query.before };
  }
  if (query.after !== undefined) {
    return { after: query.after };
  }
  return query.around === undefined ? null : { around: query.around };
}

/** One page of the messages the viewer may see. The newest is read once for all who ask for it. */
export function listRoomMessages(
  deps: Deps,
  asked: Asked,
  query: ListRoomMessagesQuery,
): Promise<RoomMessagesPage> {
  const range = rangeOf(query);
  return range === null
    ? readNewestPage(deps, asked, query.limit)
    : atRoom(deps, 'other', readerLine(asked.viewerId), () =>
        readOlderPage(deps, asked, range, query.limit),
      );
}

async function readOlderPage(
  deps: Deps,
  asked: Asked,
  range: RoomPageRange,
  limit: number,
): Promise<RoomMessagesPage> {
  // The revision is read before the messages: a change between the two comes again, never not at all.
  const opened = await openAsMember(deps, asked);
  const reader = readerOf(opened, asked.viewerId, asked.now);
  const { rows, hasBefore, hasAfter } = await selectRoomPage(deps.db, reader, range, limit);
  return {
    messages: await buildRoomMessageViews(deps, reader, rows),
    pending: [],
    hasBefore,
    hasAfter,
    before: hasBefore ? (rows.at(0)?.position ?? null) : null,
    after: hasAfter ? (rows.at(-1)?.position ?? null) : null,
    revision: opened.facts.revision,
  };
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
  await roomTransaction(deps, DISCUSS_LOCK_MS, (tx) =>
    takeAwayRoomMessage(tx, {
      messageId,
      roomId: opened.id,
      by: message.own ? 'author' : 'group_admin',
      now,
    }),
  );
}
