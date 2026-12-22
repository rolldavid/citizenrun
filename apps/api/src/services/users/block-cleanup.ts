import type { Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { applyBlockToConversations } from '../messages/block.ts';

// L-block-cleanup: what a block removes between the pair, in the block's transaction.
// Step 1 ends the follows each way, of the user and of the person each owns; step 2 removes the
// tags each put on the other, or on the other's person, on their own posts; step 3 deletes the
// pair's pending message request and refreshes both badges; step 4 deletes the help offers each
// way. Nothing removed here comes back on unblock.

type OwnerRow = { id: string; claimedBy: string };

/** L-block-cleanup steps 1 to 4 for the pair, where `a` blocks `b`, inside the block's transaction. */
export async function applyBlockCleanup(tx: Tx, pair: { a: string; b: string }): Promise<void> {
  const { a, b } = pair;
  // index: people_one_owner
  const owners = await tx.execute<OwnerRow>(
    sql`select id, claimed_by as "claimedBy" from people
        where claimed_by = any(array[${a}::uuid, ${b}::uuid])
          and retired_at is null and merged_into is null`,
    'objects',
  );
  // A null person matches nothing below.
  const pa = owners.find((row) => row.claimedBy === a)?.id ?? null;
  const pb = owners.find((row) => row.claimedBy === b)?.id ?? null;
  // 1. Follows both ways.
  // index: follows_pkey
  await tx.execute(
    sql`delete from follows
        where (follower_id = ${a}::uuid
               and ((target_type = 'user' and target_id = ${b}::uuid)
                 or (target_type = 'person' and target_id = ${pb}::uuid)))
           or (follower_id = ${b}::uuid
               and ((target_type = 'user' and target_id = ${a}::uuid)
                 or (target_type = 'person' and target_id = ${pa}::uuid)))`,
  );
  // 2. Tags of each other, or of each other's person, on each one's own posts.
  // index: post_tags_target, posts primary key
  await tx.execute(
    sql`delete from post_tags pt using posts p
        where pt.post_id = p.id
          and ((p.author_id = ${a}::uuid
                and ((pt.target_type = 'user' and pt.target_id = ${b}::uuid)
                  or (pt.target_type = 'person' and pt.target_id = ${pb}::uuid)))
            or (p.author_id = ${b}::uuid
                and ((pt.target_type = 'user' and pt.target_id = ${a}::uuid)
                  or (pt.target_type = 'person' and pt.target_id = ${pa}::uuid))))`,
  );
  // 3. The pair's pending request, and `unread` to both (L-block-conversations).
  await applyBlockToConversations(tx, { blockerId: a, blockedId: b, kind: 'block' });
  // 4. Help offers both ways, withdrawn or not.
  // index: help_offers_pkey
  await tx.execute(
    sql`delete from help_offers
        where (user_id = ${a}::uuid and candidate_user_id = ${b}::uuid)
           or (user_id = ${b}::uuid and candidate_user_id = ${a}::uuid)`,
  );
}
