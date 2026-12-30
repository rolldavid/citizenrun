import { readMemberStanding, readRoomAtDoor, readRoomRevision } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// Who may be told that a room changed. The same rule as for reading it: an active membership of a room
// that is neither hidden nor about a person who was taken down.

/** The room's revision for an active member; null for anybody else. */
export async function watchableRevision(
  db: Db,
  input: { roomId: string; userId: string; now: Date },
): Promise<number | null> {
  const room = await readRoomAtDoor(db, input.roomId, input.userId);
  if (room === null || room.state === 'hidden' || room.member?.status !== 'active') {
    return null;
  }
  if (room.kind === 'discussion') {
    const standing = await readMemberStanding(db, room, input.now);
    if (standing === null || standing.record.standing === 'gone') {
      return null;
    }
  }
  return readRoomRevision(db, input.roomId);
}

/** Those of the people who may still be told about the room. */
export async function stillWatching(
  db: Db,
  input: { roomId: string; userIds: readonly string[]; now: Date },
): Promise<Set<string>> {
  const { roomId, userIds, now } = input;
  const [someone] = userIds;
  if (someone === undefined) {
    return new Set();
  }
  // index: room_members_pkey
  const members = await db.execute<{ userId: string }>(
    sql`select user_id as "userId" from room_members
        where room_id = ${roomId}::uuid and status = 'active'
          and user_id = any(${sql.param([...userIds])}::uuid[])`,
    'objects',
  );
  const [first] = members;
  // The room itself is judged once for all of its members.
  if (first === undefined || (await watchableRevision(db, { roomId, now, ...first })) === null) {
    return new Set();
  }
  return new Set(members.map((member) => member.userId));
}

/** Everybody active in a group: at most as many as a group holds. */
export async function groupMemberIds(db: Db, roomId: string): Promise<string[]> {
  // index: room_members_room
  const rows = await db.execute<{ userId: string }>(
    sql`select m.user_id as "userId" from room_members m
        join rooms r on r.id = m.room_id and r.kind = 'group' and r.state <> 'hidden'
        where m.room_id = ${roomId}::uuid and m.status = 'active'`,
    'objects',
  );
  return rows.map((row) => row.userId);
}
