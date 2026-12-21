import type { Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// INV-30: a repost counts toward its original while it is live. The one statement that moves the
// original's counters for a repost, so the request, the jobs and every take-away apply the same
// account-age test (T-posts) to the repost row in SQL.

/** J-media.process's repost counter statement. Moves the original's repost_count by delta and
 *  ranked_repost_count by delta when the repost row passes the account-age test of T-posts. */
export async function moveRepostCounters(tx: Tx, repostId: string, delta: 1 | -1): Promise<void> {
  // The repost row must still exist: an office share (repost_of null) changes nothing.
  // index: posts primary key (twice); users primary key
  await tx.execute(
    sql`update posts o
        set repost_count = o.repost_count + ${delta},
            ranked_repost_count = o.ranked_repost_count + ${delta} * (r.created_at >= au.created_at + interval '7 days')::int
        from posts r join users au on au.id = r.author_id
        where r.id = ${repostId}::uuid and o.id = r.repost_of`,
  );
}
