import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';

// What a room tells the notifications, by ids only and, where it can, in the transaction of the change.
// The API and the worker both add followers and show messages, so it is written once. Whoever writes a
// notice looks at membership, block and message again. A discussion never tells its members.

/** Seconds in which a person who follows many offices is told of added discussions once. */
const ADDED_EVERY_SECONDS = 300;

/** Says that a follow brought a person into a discussion. `tx`: with the join, or after it. */
export async function tellAdded(
  enqueue: Enqueue,
  added: { userId: string; roomId: string },
  tx?: Tx,
): Promise<void> {
  await enqueue(
    'notify.event',
    { event: 'discussion_added', ...added },
    {
      ...(tx === undefined ? {} : { tx }),
      throttle: { seconds: ADDED_EVERY_SECONDS, key: `discussion_added:${added.userId}` },
    },
  );
}

/** Seconds in which a group says once that something is going on in it. */
const GROUP_ACTIVE_EVERY_SECONDS = 600;

/** True when the answered message is another active member's who has not muted the room. */
async function reachesAuthor(tx: Tx, messageId: string): Promise<boolean> {
  // index: room_messages_pkey, room_members_pkey
  const [row] = await tx.execute<{ reaches: boolean }>(
    sql`select exists (
          select 1 from room_messages m
          join room_messages original on original.id = m.reply_to_id
          join room_members author on author.room_id = m.room_id and author.user_id = original.sender_id
          where m.id = ${messageId}::uuid and original.sender_id <> m.sender_id
            and original.deleted_at is null and author.status = 'active' and not author.muted
        ) as reaches`,
    'objects',
  );
  return row?.reaches === true;
}

/** Tells of a message that is shown: the author it answers, and in a group that there is something. */
export async function tellMessage(
  enqueue: Enqueue,
  tx: Tx,
  message: { roomId: string; messageId: string; kind: 'group' | 'discussion'; isReply: boolean },
): Promise<void> {
  const { roomId, messageId, kind, isReply } = message;
  if (isReply && (await reachesAuthor(tx, messageId))) {
    await enqueue('notify.event', { event: 'room_reply', messageId }, { tx });
  }
  if (kind === 'group') {
    await enqueue(
      'notify.event',
      { event: 'group_active', roomId },
      {
        tx,
        throttle: { seconds: GROUP_ACTIVE_EVERY_SECONDS, key: `group_active:${roomId}` },
      },
    );
  }
}
