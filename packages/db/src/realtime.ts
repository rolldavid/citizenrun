import type { OsEvent } from '@citizenrun/shared';
import { OS_EVENTS_CHANNEL, OsEventSchema } from '@citizenrun/shared';
import { noteAccountMoved } from '@citizenrun/messaging/server/protected';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from './client.ts';
import type { Enqueue } from './queue/enqueue.ts';

// L-emit-event and L-counterpart-unread. The only code outside tests that calls pg_notify. Nothing
// here logs.

/** Sends one live event when tx commits; nothing is sent if it rolls back (D-234). */
export async function emitEvent(tx: Tx, event: OsEvent): Promise<void> {
  const payload = JSON.stringify(OsEventSchema.parse(event));
  await tx.execute(sql`select pg_notify(${OS_EVENTS_CHANNEL}, ${payload})`);
}

/**
 * Tells the open apps of private groups that other people are in them now, or may take part: `rooms` is a list
 * or a query of their ids. It is the frame of a new text, with the place the chat stands at already, to everybody
 * in the group who is connected. Whoever does not lead the group makes no request for it: one of 1,000 would
 * otherwise ask 1,000 times for each person who joins. The devices of those who lead look at who is in it then,
 * and let people in or take them out of the keys. A room without an encrypted chat tells nobody anything.
 */
export async function tellGroups(tx: Tx, rooms: SQL): Promise<void> {
  // index: chat_queues_room
  const chats = await tx.execute<{ id: string; head: string }>(
    sql`select id, head_place as head from chat_queues where room_id in (${rooms}) order by id`,
    'objects',
  );
  for (const { id, head } of chats) {
    await emitEvent(tx, { u: null, t: 'chat_queue', q: id, h: Number(head) });
  }
}

/**
 * Tells the others that an account was suspended, restored or marked for deletion: `unread` to every
 * user who shares a conversation with it (D-467), and a job for the rooms it has written in. Its devices
 * get nothing more of protected chats from here on, or get what comes from here on, and its groups hear of it:
 * after a suspension somebody who leads a group lets it in again (D-1273).
 */
export async function notifyCounterparts(tx: Tx, userId: string, enqueue: Enqueue): Promise<void> {
  // index: conversation_members_user
  const rows = await tx.execute<{ other: string }>(
    sql`select distinct case when c.user_a = ${userId}::uuid then c.user_b else c.user_a end as other
        from conversation_members cm
        join conversations c on c.id = cm.conversation_id
        where cm.user_id = ${userId}::uuid
        order by other`,
    'objects',
  );
  for (const row of rows) {
    await emitEvent(tx, { u: row.other, t: 'unread' });
  }
  await noteAccountMoved(tx, userId);
  // index: room_members_user
  await tellGroups(
    tx,
    sql`select room_id from room_members where user_id = ${userId}::uuid and status = 'active'`,
  );
  // index: room_messages_sender
  const [author] = await tx.execute<{ wrote: boolean }>(
    sql`select exists (select 1 from room_messages where sender_id = ${userId}::uuid) as wrote`,
    'objects',
  );
  if (author?.wrote === true) {
    await enqueue('rooms.refresh-author', { userId }, { tx });
  }
}
