import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { emitRoomChange } from './live.ts';
import { lockRoom } from './send.ts';

// Whether the others see what an account wrote depends on the account, not on its messages: they go and
// come back without a change of their own. So each room it wrote in is read again.

/** The rooms after one id where something this account wrote can be read, a page of them by id. */
export async function selectRoomsWrittenIn(
  db: Db | Tx,
  input: { userId: string; after: string | null; limit: number },
): Promise<string[]> {
  // index: room_messages_sender, rooms_pkey
  const rows = await db.execute<{ roomId: string }>(
    sql`select distinct m.room_id as "roomId"
        from room_messages m join rooms r on r.id = m.room_id
        where m.sender_id = ${input.userId}::uuid
          and (${input.after}::uuid is null or m.room_id > ${input.after}::uuid)
          and m.status = 'sent' and m.deleted_at is null and r.state <> 'hidden'
        order by m.room_id limit ${input.limit}`,
    'objects',
  );
  return rows.map(({ roomId }) => roomId);
}

/** Has everybody who read this room read it again. It says neither why nor because of whom. */
export async function resetRoom(tx: Tx, roomId: string): Promise<void> {
  if (!(await lockRoom(tx, roomId))) {
    return;
  }
  // index: rooms_pkey
  await tx.execute<never>(
    sql`update rooms set revision = revision + 1, reset_revision = revision + 1
        where id = ${roomId}::uuid`,
  );
  await emitRoomChange(tx, roomId, { reset: true });
}
