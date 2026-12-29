import type { Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

// What a room tells the notifications, by ids only and in the transaction of the change. Whoever
// writes a notice looks at membership, block and message again. A discussion never tells its members.

/** Seconds in which a group says once that something is going on in it. */
const GROUP_ACTIVE_EVERY_SECONDS = 600;

export async function tellInvited(deps: Deps, tx: Tx, invitationId: string): Promise<void> {
  await enqueueOf(deps)('notify.event', { event: 'group_invited', invitationId }, { tx });
}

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
  deps: Deps,
  tx: Tx,
  message: { roomId: string; messageId: string; kind: 'group' | 'discussion'; isReply: boolean },
): Promise<void> {
  const { roomId, messageId, kind, isReply } = message;
  if (isReply && (await reachesAuthor(tx, messageId))) {
    await enqueueOf(deps)('notify.event', { event: 'room_reply', messageId }, { tx });
  }
  if (kind === 'group') {
    await enqueueOf(deps)(
      'notify.event',
      { event: 'group_active', roomId },
      {
        tx,
        throttle: { seconds: GROUP_ACTIVE_EVERY_SECONDS, key: `group_active:${roomId}` },
      },
    );
  }
}
