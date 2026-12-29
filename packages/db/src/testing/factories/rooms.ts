import { DISCUSSION_MEMBER_LIMIT, GROUP_MEMBER_LIMIT, newId } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../client.ts';
import { roomMembers, roomMessages, rooms, roomSeats } from '../../schema/rooms.ts';
import type { RoomMessageRow, RoomRow } from '../../schema/rooms.ts';
import { idAt } from '../ids.ts';
import { insertOffice } from './civic.ts';

// The rooms with their members and messages, written row by row, so that a test can start from any
// state. A place in the room and a revision are given out as the sending path gives them.

export type RoomFixtureOverrides = {
  id?: string;
  /** Default 'discussion', of a new office. */
  kind?: 'discussion' | 'group';
  subject?: { kind: 'office' | 'person'; id: string };
  name?: string;
  state?: 'open' | 'read_only' | 'archived' | 'hidden';
  updatedAt?: Date;
  /** Active members; the first one of a group owns it. */
  members?: readonly string[];
};

/** Makes a room with its seats and members. */
export async function insertRoom(db: Db, overrides: RoomFixtureOverrides = {}): Promise<RoomRow> {
  const { kind = 'discussion', members = [], updatedAt, state = 'open' } = overrides;
  const group = kind === 'group';
  const subject =
    overrides.subject ??
    (group ? null : { kind: 'office' as const, id: (await insertOffice(db)).id });
  const [room] = await db
    .insert(rooms)
    .values({
      id: overrides.id ?? newId(),
      kind,
      subjectKind: subject?.kind ?? null,
      subjectId: subject?.id ?? null,
      name: group ? (overrides.name ?? `Group ${marker()}`) : null,
      state,
      ...(updatedAt === undefined ? {} : { updatedAt, createdAt: updatedAt }),
    })
    .returning();
  if (room === undefined) {
    throw new Error('The room was not stored.');
  }
  await db.insert(roomSeats).values({
    roomId: room.id,
    memberLimit: group ? GROUP_MEMBER_LIMIT : DISCUSSION_MEMBER_LIMIT,
    activeCount: members.length,
  });
  for (const [index, userId] of members.entries()) {
    await db.insert(roomMembers).values({
      roomId: room.id,
      userId,
      role: group && index === 0 ? 'owner' : 'member',
      entry: group ? (index === 0 ? 'created' : 'invite') : 'discuss',
    });
  }
  return room;
}

export type RoomMessageFixtureOverrides = Partial<
  Pick<
    RoomMessageRow,
    'id' | 'body' | 'replyToId' | 'status' | 'createdAt' | 'deletedAt' | 'removedBy' | 'purgedAt'
  >
> & { roomId: string; senderId: string | null };

/** Stores one message at the next place of a room; `sent` and marked in its text by default. */
export async function insertRoomMessageRow(
  db: Db,
  overrides: RoomMessageFixtureOverrides,
): Promise<RoomMessageRow> {
  const { roomId, status = 'sent', createdAt = new Date(), ...rest } = overrides;
  const placed = status === 'sent' || status === 'held';
  const [room] = await db
    .update(rooms)
    .set({
      revision: sql`${rooms.revision} + 1`,
      ...(placed ? { headPosition: sql`${rooms.headPosition} + 1` } : {}),
    })
    .where(eq(rooms.id, roomId))
    .returning();
  if (room === undefined) {
    throw new Error('There is no such room.');
  }
  const position = placed ? room.headPosition : null;
  const [message] = await db
    .insert(roomMessages)
    .values({
      id: overrides.id ?? idAt(createdAt),
      body: `Message ${marker()}`,
      ...rest,
      roomId,
      status,
      createdAt,
      position,
      revision: room.revision,
      sentRevision: status === 'sent' ? room.revision : null,
      sendKey: newId(),
      postedAt: placed ? createdAt : null,
    })
    .returning();
  if (message === undefined) {
    throw new Error('The message was not stored.');
  }
  if (status === 'sent' && message.deletedAt === null) {
    await db
      .update(rooms)
      .set({
        lastMessageId: message.id,
        lastPosition: position,
        lastMessageAt: createdAt,
        lastSenderId: message.senderId,
      })
      .where(eq(rooms.id, roomId));
  }
  return message;
}
