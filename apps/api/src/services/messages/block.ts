import { emitEvent, endInvitationsBetween } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// L-block-conversations: a block deletes the pair's pending request; an active or declined
// conversation is kept and hidden by the visibility rule. Both a block and an unblock refresh both
// users' badges (E-11), whether or not a row changed.

/** In the caller's transaction: the block's or unblock's effect on the pair's conversation, and `unread` to both users. */
export async function applyBlockToConversations(
  tx: Tx,
  args: { blockerId: string; blockedId: string; kind: 'block' | 'unblock' },
): Promise<void> {
  if (args.kind === 'block') {
    // The pair is ordered by Postgres's uuid order, as conversations_pair_order_check is. The
    // request's members and messages go by cascade; a request holds text only.
    // index: conversations_pair_key
    await tx.execute(
      sql`delete from conversations
          where user_a = least(${args.blockerId}::uuid, ${args.blockedId}::uuid)
            and user_b = greatest(${args.blockerId}::uuid, ${args.blockedId}::uuid)
            and status = 'request'`,
    );
    await endInvitationsBetween(tx, { a: args.blockerId, b: args.blockedId });
  }
  await emitEvent(tx, { u: args.blockerId, t: 'unread' });
  await emitEvent(tx, { u: args.blockedId, t: 'unread' });
  // Rooms are kept, and each of the two now sees others of their messages. Only who blocks or unblocks
  // is told so: nothing else sends `rooms_reset`, so it would tell the other one that somebody did.
  // The other one's next read follows the block without it.
  await emitEvent(tx, { u: args.blockerId, t: 'rooms_reset' });
}
