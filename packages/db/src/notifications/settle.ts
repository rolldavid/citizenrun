import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { emitEvent } from '../realtime.ts';
import { newChatKey, roomReplyGroup } from './storage.ts';

// Reading a chat reads the rows of Activity about it, never the other way round. Each of these marks
// what is still unread, and tells the person's open apps only when there was something.

async function settle(db: Db | Tx, userId: string, rows: SQL): Promise<void> {
  // index: notifications_one_dedupe, notifications_unread
  const settled = await db.execute<{ one: number }>(
    sql`update notifications set read_at = now()
        where user_id = ${userId}::uuid and read_at is null and ${rows}
        returning 1 as one`,
    'objects',
  );
  if (settled.length > 0) {
    await db.transaction((tx) => emitEvent(tx, { u: userId, t: 'notification' }));
  }
}

/** The person has read the conversation. */
export async function settleNewChat(
  db: Db | Tx,
  input: { userId: string; conversationId: string },
): Promise<void> {
  await settle(db, input.userId, sql`dedupe_key = ${newChatKey(input.conversationId)}`);
}

/** The person has read the room up to a place. */
export async function settleRoomReplies(
  db: Db | Tx,
  input: { userId: string; roomId: string; position: number },
): Promise<void> {
  await settle(
    db,
    input.userId,
    sql`type = 'room_reply' and group_key = ${roomReplyGroup(input.roomId)}
        and (target ->> 'position')::bigint <= ${input.position}::bigint`,
  );
}

/** The invitation is answered or taken back. */
export async function settleInvitation(
  db: Db | Tx,
  input: { userId: string; invitationId: string },
): Promise<void> {
  await settle(
    db,
    input.userId,
    sql`type = 'group_invited' and target ->> 'id' = ${input.invitationId}::text`,
  );
}
