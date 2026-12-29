import { newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db } from '../../client.ts';
import {
  insertGroupRoom,
  insertInvitation,
  insertRoomMessage as insertRoomMessageRow,
} from '../../room-body.ts';
import { roomMembers, roomSeats, rooms } from '../../schema/rooms.ts';
import type { NewRoomMemberRow } from '../../schema/rooms.ts';
import { defaultFactoryContext } from './context.ts';

// Rooms with their members, messages and invitations, as they are stored. Names and texts are written
// only through the room-body module.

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
    insertRoomMessageRow(tx, {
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
