import { sql } from 'drizzle-orm';
import type { Db, Tx } from './client.ts';

// Files of a chat whose check took long. A file can be made for that, and each holds up the files of
// everybody else, so an account that sends some has no more files looked at until the next day. A count
// in `rate_limits`, which ends with its day and goes with the account.

/** After so many in a day (UTC) the files of an account are refused without a look. */
export const SLOW_FILES_PER_DAY = 3;

const keyOf = (userId: string): string => `u:${userId}:slow_file:1d`;
const dayOf = (now: Date): string => `${now.toISOString().slice(0, 10)}T00:00:00Z`;

export async function countSlowFile(db: Db | Tx, userId: string, now: Date): Promise<void> {
  await db.execute(
    sql`insert into rate_limits (key, window_start, count)
        values (${keyOf(userId)}, ${dayOf(now)}::timestamptz, 1)
        on conflict (key, window_start) do update set count = rate_limits.count + 1`,
  );
}

/** Whether no more files of this account are looked at today. */
export async function areFilesStopped(db: Db | Tx, userId: string, now: Date): Promise<boolean> {
  // index: rate_limits_pkey
  const rows = await db.execute<{ count: number }>(
    sql`select count from rate_limits
        where key = ${keyOf(userId)} and window_start = ${dayOf(now)}::timestamptz`,
    'objects',
  );
  return (rows[0]?.count ?? 0) >= SLOW_FILES_PER_DAY;
}
