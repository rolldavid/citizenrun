import { noteRoomMoved } from '@citizenrun/messaging/server/protected';
import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { tellGroups } from '../realtime.ts';

/**
 * Somebody came into a room, went out of it or has another role: `who`. Where its chat is encrypted, the room
 * gets a new number, and its people hear of it with the commit.
 */
export async function noteMembersMoved(
  tx: Tx,
  roomId: string,
  who: readonly string[],
): Promise<void> {
  await noteRoomMoved(tx, roomId, [...who]);
  await tellGroups(tx, sql`${roomId}::uuid`);
}
