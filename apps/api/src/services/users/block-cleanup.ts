import type { Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// L-block-cleanup: what a block removes between the pair, in the block's transaction (R-139).
// Step 1 ends the follows each way, of the user and of the person each owns; step 2 removes the
// tags each put on the other, or on the other's person, on their own posts. Steps 3 and 4 arrive
// with conversations and help offers. Nothing removed here comes back on unblock.

type OwnerRow = { id: string; claimedBy: string };

/** L-block-cleanup steps 1 and 2 for the pair, inside the block's transaction; steps 3 and 4 join the end later. */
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
}
