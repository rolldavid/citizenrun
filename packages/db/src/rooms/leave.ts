import { noteRoomMoved } from '@citizenrun/messaging/server/protected';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { emitEvent } from '../realtime.ts';
import { uuidArray } from './subjects.ts';

// The ways out of a room. A seat is freed exactly with the change from `active`, under the row of the
// room's seats, so a repeated request or job never frees one twice. No follow is read or written.

export type LeaveOutcome =
  | { outcome: 'left'; epoch: number }
  /** The membership is another one than the caller saw. */
  | { outcome: 'changed' }
  | { outcome: 'not_member' };

/**
 * Ends a person's own membership of a discussion; a group is left by its own rules. `epoch` is the entry
 * they saw when they asked. Their own open apps are told, and nobody else.
 */
export async function leaveDiscussion(
  tx: Tx,
  input: { roomId: string; userId: string; epoch: number; now: Date },
): Promise<LeaveOutcome> {
  const { roomId, userId, epoch, now } = input;
  // index: room_seats_pkey
  await tx.execute<never>(
    sql`select 1 from room_seats where room_id = ${roomId}::uuid for no key update`,
  );
  // index: room_members_pkey, rooms_pkey
  const [member] = await tx.execute<{ status: string; epoch: number }>(
    sql`select m.status, m.epoch from room_members m
        join rooms r on r.id = m.room_id and r.kind = 'discussion'
        where m.room_id = ${roomId}::uuid and m.user_id = ${userId}::uuid`,
    'objects',
  );
  if (member === undefined || member.status === 'removed') {
    return { outcome: 'not_member' };
  }
  if (member.epoch !== epoch) {
    return { outcome: 'changed' };
  }
  if (member.status === 'active') {
    await tx.execute<never>(
      sql`update room_members set status = 'left', ended_at = ${now.toISOString()}::timestamptz
          where room_id = ${roomId}::uuid and user_id = ${userId}::uuid`,
    );
    await tx.execute<never>(
      sql`update room_seats set active_count = active_count - 1 where room_id = ${roomId}::uuid`,
    );
    await emitEvent(tx, { u: userId, t: 'room_out', r: roomId });
  }
  return { outcome: 'left', epoch };
}

/**
 * Takes one batch of a going account out of its rooms: the rows go, active ones free their seats.
 * Returns how many rows went. A group they own stays until it is handed on, also one that somebody
 * handed to them a moment ago. The seats are locked in the order of the rooms' ids.
 */
export async function releaseMemberships(tx: Tx, userId: string, limit: number): Promise<number> {
  // index: room_members_user, room_members_ended
  const rooms = await tx.execute<{ roomId: string }>(
    sql`select room_id as "roomId" from room_members where user_id = ${userId}::uuid
        order by room_id limit ${limit}`,
    'objects',
  );
  if (rooms.length === 0) {
    return 0;
  }
  const ids = uuidArray(rooms.map((room) => room.roomId));
  // index: room_seats_pkey
  await tx.execute<never>(
    sql`select 1 from room_seats where room_id = any(${ids}) order by room_id for no key update`,
  );
  // index: room_members_pkey
  const gone = await tx.execute<never>(
    sql`with gone as (
          delete from room_members where user_id = ${userId}::uuid and room_id = any(${ids})
            and not (role = 'owner' and status = 'active')
          returning room_id, status
        ), freed as (
          update room_seats s set active_count = s.active_count - 1
          from gone where gone.room_id = s.room_id and gone.status = 'active'
        )
        select 1 from gone`,
  );
  // In the order in which every other change holds several chats.
  // index: chat_queues_room
  const chats = await tx.execute<{ roomId: string }>(
    sql`select room_id as "roomId" from chat_queues where room_id = any(${ids}) order by id`,
    'objects',
  );
  for (const { roomId } of chats) {
    await noteRoomMoved(tx, roomId, [userId]);
  }
  return gone.rowCount ?? 0;
}

/** Whether an account is or was in any room that still names it. */
export async function isInAnyRoom(db: Db | Tx, userId: string): Promise<boolean> {
  // index: room_members_user, room_members_ended
  const [row] = await db.execute<{ found: boolean }>(
    sql`select exists (select 1 from room_members where user_id = ${userId}::uuid) as found`,
    'objects',
  );
  return row?.found === true;
}

/**
 * Sets the count of each room that differs from its rows right again, one room to a transaction.
 * Returns how many were wrong. An account that a version without rooms deleted leaves such a room.
 */
export async function reconcileSeats(db: Db, signal?: AbortSignal): Promise<number> {
  // A nightly read of every active membership. index: room_members_room
  const wrong = await db.execute<{ roomId: string }>(
    sql`select s.room_id as "roomId" from room_seats s
        left join (select room_id, count(*) as n from room_members where status = 'active'
                   group by room_id) c on c.room_id = s.room_id
        where s.active_count <> coalesce(c.n, 0) order by s.room_id`,
    'objects',
  );
  let repaired = 0;
  for (const { roomId } of wrong) {
    if (signal?.aborted === true) {
      break;
    }
    repaired += await db.transaction(async (tx) => {
      await tx.execute<never>(
        sql`select 1 from room_seats where room_id = ${roomId}::uuid for no key update`,
      );
      const fixed = await tx.execute<never>(
        sql`update room_seats s set active_count = c.n
            from (select count(*)::int as n from room_members
                  where room_id = ${roomId}::uuid and status = 'active') c
            where s.room_id = ${roomId}::uuid and s.active_count <> c.n`,
      );
      return fixed.rowCount ?? 0;
    });
  }
  return repaired;
}
