import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { settleRoomReplies } from '../notifications/settle.ts';
import { isoInstant } from '../room-body.ts';
import { emitRoomChange } from './live.ts';

// What stands between a member and a message: the state of the room, a sanction, a pause between two
// messages. Read once before the room is locked, for a quick answer, and once under the lock, which
// every removal, sanction and closing of a room takes first.

export type WriteFacts = {
  kind: 'discussion' | 'group';
  state: 'open' | 'read_only' | 'archived' | 'hidden';
  slowModeSeconds: number;
  revision: number;
  /** What was read at an earlier revision than this one is out of date. */
  resetRevision: number;
  role: 'owner' | 'admin' | 'member';
  epoch: number;
  floor: number;
  lastSentAt: Date | null;
  /** A sanction in force, with its end if it has one. */
  restricted: { until: Date | null } | null;
  accountActive: boolean;
};

/** The room and the sender as they stand; null when they are not an active member. */
export async function readWriteFacts(
  db: Db | Tx,
  input: { roomId: string; userId: string; now: Date },
): Promise<WriteFacts | null> {
  const now = sql`${input.now.toISOString()}::timestamptz`;
  // index: rooms_pkey, room_members_pkey, users_pkey, room_sanctions_one
  const [row] = await db.execute<{
    kind: WriteFacts['kind'];
    state: WriteFacts['state'];
    slowModeSeconds: number;
    revision: string;
    resetRevision: string;
    role: WriteFacts['role'];
    epoch: number;
    floor: string;
    lastSentAt: string | null;
    accountActive: boolean;
    restricted: boolean;
    until: string | null;
  }>(
    sql`select r.kind, r.state, r.slow_mode_seconds as "slowModeSeconds", r.revision,
               r.reset_revision as "resetRevision", me.role, me.epoch,
               me.history_floor as floor, ${isoInstant(sql`me.last_sent_at`)} as "lastSentAt",
               u.status = 'active' as "accountActive", x.id is not null as restricted,
               ${isoInstant(sql`x.until`)} as until
        from rooms r
        join room_members me on me.room_id = r.id and me.user_id = ${input.userId}::uuid
        join users u on u.id = me.user_id
        left join lateral (
          select s.id, s.until from room_sanctions s
          where s.room_id = r.id and s.user_id = me.user_id and s.lifted_at is null
            and (s.until is null or s.until > ${now})
          order by s.until desc nulls first limit 1) x on true
        where r.id = ${input.roomId}::uuid and me.status = 'active'`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  const { restricted, until, floor, lastSentAt, revision, resetRevision, ...rest } = row;
  return {
    ...rest,
    revision: Number(revision),
    resetRevision: Number(resetRevision),
    floor: Number(floor),
    lastSentAt: lastSentAt === null ? null : new Date(lastSentAt),
    restricted: restricted ? { until: until === null ? null : new Date(until) } : null,
  };
}

/** Holds the room's row to the end of the transaction. False when there is no such room. */
export async function lockRoom(tx: Tx, roomId: string): Promise<boolean> {
  // index: rooms_pkey
  const [row] = await tx.execute<{ one: number }>(
    sql`select 1 as one from rooms where id = ${roomId}::uuid for no key update`,
    'objects',
  );
  return row !== undefined;
}

/** How many messages this person wrote in discussions since `since`, and when the first of them was. */
export async function countDiscussionMessages(
  db: Db | Tx,
  input: { userId: string; since: Date },
): Promise<{ count: number; oldest: Date | null }> {
  // index: room_messages_sender
  const [row] = await db.execute<{ count: number; oldest: string | null }>(
    sql`select count(*)::int as count, ${isoInstant(sql`min(m.created_at)`)} as oldest
        from room_messages m join rooms r on r.id = m.room_id and r.kind = 'discussion'
        where m.sender_id = ${input.userId}::uuid
          and m.created_at > ${input.since.toISOString()}::timestamptz`,
    'objects',
  );
  return {
    count: row?.count ?? 0,
    oldest: row?.oldest == null ? null : new Date(row.oldest),
  };
}

/**
 * Takes one message away for everybody and works out the newest one again. The room is locked first,
 * as for a send. Returns false when it was gone already.
 */
export async function removeRoomMessage(
  tx: Tx,
  input: {
    messageId: string;
    roomId: string;
    by: 'author' | 'group_admin' | 'platform';
    now: Date;
  },
): Promise<boolean> {
  await lockRoom(tx, input.roomId);
  const now = sql`${input.now.toISOString()}::timestamptz`;
  // index: room_messages_pkey, rooms_pkey
  const [changed] = await tx.execute<{ revision: string }>(
    sql`with gone as (
          update room_messages m set deleted_at = ${now}, removed_by = ${input.by},
                 revision = r.revision + 1
          from rooms r
          where r.id = m.room_id and m.id = ${input.messageId}::uuid
            and m.room_id = ${input.roomId}::uuid and m.deleted_at is null
          returning m.room_id
        )
        update rooms r set revision = r.revision + 1, updated_at = ${now}
        from gone where r.id = gone.room_id
        returning r.revision`,
    'objects',
  );
  if (changed === undefined) {
    return false;
  }
  await refreshLastMessage(tx, input.roomId);
  await emitRoomChange(tx, input.roomId);
  return true;
}

/** Sets the newest shown message of a locked room again, after one was taken away or came back. */
export async function refreshLastMessage(tx: Tx, roomId: string): Promise<void> {
  // index: room_messages_position
  await tx.execute<never>(
    sql`update rooms r
        set (last_message_id, last_position, last_message_at, last_sender_id) = (
          select m.id, m.position, m.posted_at, m.sender_id from room_messages m
          where m.room_id = r.id and m.position is not null and m.status = 'sent'
            and m.deleted_at is null
          order by m.position desc limit 1)
        where r.id = ${roomId}::uuid`,
  );
}

/** Moves a member's read mark on, never back and never past the newest message, and settles the rows in Activity. */
export async function moveReadMark(
  db: Db,
  input: { roomId: string; userId: string; epoch: number; position: number },
): Promise<{ position: number } | null> {
  // index: room_members_pkey, rooms_pkey
  const [row] = await db.execute<{ position: string }>(
    sql`update room_members me
        set last_read_position =
              greatest(me.last_read_position, least(${input.position}::bigint, coalesce(r.last_position, 0)))
        from rooms r
        where r.id = me.room_id and me.room_id = ${input.roomId}::uuid
          and me.user_id = ${input.userId}::uuid and me.status = 'active'
          and me.epoch = ${input.epoch}
        returning me.last_read_position as position`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  const position = Number(row.position);
  await settleRoomReplies(db, { userId: input.userId, roomId: input.roomId, position });
  return { position };
}

/** Turns the notices of a room off or on for one member. False when they are not one. */
export async function setRoomMuted(
  db: Db,
  input: { roomId: string; userId: string; muted: boolean },
): Promise<boolean> {
  // index: room_members_pkey
  const result = await db.execute<never>(
    sql`update room_members set muted = ${input.muted}
        where room_id = ${input.roomId}::uuid and user_id = ${input.userId}::uuid
          and status = 'active'`,
  );
  return (result.rowCount ?? 0) > 0;
}
