import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

// What the notice about a removed message reads. It is about a room, never about the message: no word of
// it, no id of it and nothing about a report.

/** The newest message of a person that the platform removed in a room; null when there is none. */
export async function lastRemovedMessage(
  db: Db | Tx,
  input: { userId: string; roomId: string },
): Promise<string | null> {
  // index: room_messages_sender
  const [row] = await db.execute<{ id: string }>(
    sql`select id from room_messages
        where sender_id = ${input.userId}::uuid and room_id = ${input.roomId}::uuid
          and removed_by = 'platform'
        order by deleted_at desc, id desc
        limit 1`,
    'objects',
  );
  return row?.id ?? null;
}

/**
 * The rooms a notice may still name to a person: every discussion, and a group while the person is in
 * it. Who left does not hear what it is called now.
 */
export async function nameableRooms(
  db: Db | Tx,
  userId: string,
  roomIds: readonly string[],
): Promise<Set<string>> {
  if (roomIds.length === 0) {
    return new Set();
  }
  // index: rooms_pkey; room_members_pkey
  const rows = await db.execute<{ id: string }>(
    sql`select r.id from rooms r
        where r.id = any(${sql.param([...new Set(roomIds)])}::uuid[])
          and (r.kind = 'discussion'
               or exists (select 1 from room_members m
                          where m.room_id = r.id and m.user_id = ${userId}::uuid
                            and m.status = 'active'))`,
    'objects',
  );
  return new Set(rows.map(({ id }) => id));
}
