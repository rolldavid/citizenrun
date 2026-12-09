import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// T-posts ranked counters: a like, comment or repost counts toward them when it was made by an
// account that was at least 7 days old at the row's created_at (L-account-age, NEW_ACCOUNT_DAYS).
// Every statement that moves a ranked counter uses this expression for the add and for the
// take-away, so the two can never disagree.

/** 1 when the acting row counts in the ranked counters (its created_at is at least its author's created_at + 7 days), else 0, as a SQL integer expression. */
export function rankedDelta(rowCreatedAt: SQL, actorCreatedAt: SQL): SQL {
  return sql`(case when ${rowCreatedAt} >= ${actorCreatedAt} + interval '7 days' then 1 else 0 end)`;
}
