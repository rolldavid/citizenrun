import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { emitEvent } from '../realtime.ts';

// What the servers tell each other about a room: that it changed, and to what number. One notice for a
// change, whatever the number of members, and never a word of a message or who wrote it.

/**
 * Tells every server that the room stands at a new revision. `reset`: what was read is out of date.
 * `answered`: the one person whom a new message answers; they hear of it at once.
 */
export async function emitRoomChange(
  tx: Tx,
  roomId: string,
  { reset = false, answered = null }: { reset?: boolean; answered?: string | null } = {},
): Promise<void> {
  // index: rooms_pkey
  const [room] = await tx.execute<{ revision: string; kind: string }>(
    sql`select revision, kind from rooms where id = ${roomId}::uuid`,
    'objects',
  );
  if (room === undefined) {
    return;
  }
  await emitEvent(tx, {
    t: 'room',
    r: roomId,
    v: Number(room.revision),
    ...(room.kind === 'group' ? { g: 1 as const } : {}),
    ...(reset ? { z: 1 as const } : {}),
  });
  if (answered !== null) {
    await emitEvent(tx, { u: answered, t: 'room_reply', r: roomId, v: Number(room.revision) });
  }
}

/** The revision a room stands at now; null when there is none. */
export async function readRoomRevision(db: Db | Tx, roomId: string): Promise<number | null> {
  // index: rooms_pkey
  const [room] = await db.execute<{ revision: string }>(
    sql`select revision from rooms where id = ${roomId}::uuid`,
    'objects',
  );
  return room === undefined ? null : Number(room.revision);
}
