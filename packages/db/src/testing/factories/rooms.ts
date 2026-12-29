import { DISCUSSION_MEMBER_LIMIT, GROUP_MEMBER_LIMIT, newId } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../client.ts';
import {
  insertGroupRoom,
  insertInvitation,
  insertRoomMessage as sendRoomMessage,
} from '../../room-body.ts';
import { roomMembers, roomMessages, rooms, roomSeats } from '../../schema/rooms.ts';
import type { NewRoomMemberRow, RoomMessageRow, RoomRow } from '../../schema/rooms.ts';
import { idAt } from '../ids.ts';
import { insertOffice } from './civic.ts';
import { defaultFactoryContext } from './context.ts';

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

// Rooms with their members, messages and invitations as the paths of the app store them: names and texts
// are written through the room-body module.

const MEMBER_LIMIT = 1_000;
const INVITATION_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export type RoomFixture = { id: string; kind: 'group' | 'discussion' };

/** The discussion of an office or a person, with nobody in it. */
export async function insertDiscussion(
  db: Db,
  subject: { kind: 'office' | 'person'; id: string },
): Promise<RoomFixture> {
  const id = newId();
  await db
    .insert(rooms)
    .values({ id, kind: 'discussion', subjectKind: subject.kind, subjectId: subject.id });
  await db.insert(roomSeats).values({ roomId: id, memberLimit: MEMBER_LIMIT });
  return { id, kind: 'discussion' };
}

/** A group with nobody in it. */
export async function insertGroup(db: Db, name = 'Fixture group'): Promise<RoomFixture> {
  const id = newId();
  const { now } = defaultFactoryContext();
  await db.transaction((tx) => insertGroupRoom(tx, { roomId: id, name, now }));
  await db.insert(roomSeats).values({ roomId: id, memberLimit: MEMBER_LIMIT });
  return { id, kind: 'group' };
}

/** Puts a person into a room as an active member; `values` changes what is stored. */
export async function insertRoomMember(
  db: Db,
  roomId: string,
  userId: string,
  values: Partial<NewRoomMemberRow> = {},
): Promise<void> {
  await db.insert(roomMembers).values({ roomId, userId, entry: 'discuss', ...values });
}

/** A message at the next place of the room, by an active member; it answers `replyToId` when given. */
export async function insertRoomMessage(
  db: Db,
  input: {
    roomId: string;
    senderId: string;
    replyToId?: string;
    status?: 'sent' | 'held';
    at?: Date;
  },
): Promise<{ id: string; position: number }> {
  const id = newId();
  const { position } = await db.transaction((tx) =>
    sendRoomMessage(tx, {
      id,
      roomId: input.roomId,
      senderId: input.senderId,
      epoch: 1,
      sendKey: newId(),
      body: 'Fixture message in a room',
      replyToId: input.replyToId ?? null,
      shared: null,
      status: input.status ?? 'sent',
      now: input.at ?? defaultFactoryContext().now,
    }),
  );
  return { id, position };
}

/** An open invitation into a group, which runs out after 30 days. */
export async function insertRoomInvitation(
  db: Db,
  input: { roomId: string; inviterId: string; inviteeId: string; silent?: boolean },
): Promise<{ id: string }> {
  const id = newId();
  const { now } = defaultFactoryContext();
  await db.transaction((tx) =>
    insertInvitation(tx, {
      id,
      roomId: input.roomId,
      inviterId: input.inviterId,
      inviteeId: input.inviteeId,
      status: 'pending',
      silent: input.silent ?? false,
      now,
      expiresAt: new Date(now.getTime() + INVITATION_DAYS_MS),
    }),
  );
  return { id };
}

/** Changes what is stored of one member. */
export async function updateRoomMember(
  db: Db,
  roomId: string,
  userId: string,
  values: Partial<Pick<NewRoomMemberRow, 'status' | 'muted' | 'historyFloor' | 'endedAt'>>,
): Promise<void> {
  await db
    .update(roomMembers)
    .set(values)
    .where(sql`room_id = ${roomId}::uuid and user_id = ${userId}::uuid`);
}
