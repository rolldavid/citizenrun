import { noteRoomMoved } from '@citizenrun/messaging/server/protected';
import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { emitEvent } from '../realtime.ts';

/**
 * Somebody came into a room, went out of it or has another role: `who`. Where its chat is encrypted, the room
 * gets a new number, and its people who are connected get the frame of a new text with the place the chat
 * stands at already. The devices of those who run the group look at who is in it then, and let people in or
 * take them out of the keys. Goes out with the commit; a room without such a chat tells nobody anything.
 */
export async function noteMembersMoved(
  tx: Tx,
  roomId: string,
  who: readonly string[],
): Promise<void> {
  await noteRoomMoved(tx, roomId, [...who]);
  // index: chat_queues_room
  const chats = await tx.execute<{ id: string; head: string }>(
    sql`select id, head_place as head from chat_queues where room_id = ${roomId}::uuid order by id`,
    'objects',
  );
  for (const { id, head } of chats) {
    await emitEvent(tx, { u: null, t: 'chat_queue', q: id, h: Number(head) });
  }
}
