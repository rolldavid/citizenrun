import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

/** The UTC midnight that starts the one-day window holding `now` (T-rate_limits). */
export function emailCapWindowStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** The per-user email cap key of one user (T-rate_limits). */
export function emailCapKey(userId: string): string {
  return `u:${userId}:email:1d`;
}

/**
 * Adds 1 to the user's email count for the UTC day of `now` and returns the new count
 * (D-246), for an email the cap never stops.
 */
export async function countUserEmail(db: Db, userId: string, now: Date): Promise<number> {
  const windowStart = emailCapWindowStart(now).toISOString();
  const rows = await db.execute<{ count: number }>(
    sql`insert into rate_limits (key, window_start, count)
        values (${emailCapKey(userId)}, ${windowStart}::timestamptz, 1)
        on conflict (key, window_start) do update set count = rate_limits.count + 1
        returning count`,
    'objects',
  );
  const count = rows[0]?.count;
  if (count === undefined) {
    throw new Error('The email cap upsert returned no row.');
  }
  return count;
}

/**
 * Counts one email of the user for the UTC day of `now` where the day's count is below `limit`, and
 * says whether it did. One statement: an email the cap stops never adds to the count, so it cannot
 * stop another email that is tried again at that moment.
 */
export async function countUserEmailBelow(
  db: Db,
  userId: string,
  now: Date,
  limit: number,
): Promise<boolean> {
  const rows = await db.execute<{ count: number }>(
    sql`insert into rate_limits (key, window_start, count)
        values (${emailCapKey(userId)}, ${emailCapWindowStart(now).toISOString()}::timestamptz, 1)
        on conflict (key, window_start) do update set count = rate_limits.count + 1
          where rate_limits.count < ${limit}
        returning count`,
    'objects',
  );
  return rows.length > 0;
}

/**
 * Takes back the count one of the two above added at `now`, for an email the provider did not take: the
 * job's next try counts it again, so one email uses one of the day's five however often it is tried.
 */
export async function uncountUserEmail(db: Db, userId: string, now: Date): Promise<void> {
  await db.execute(
    sql`update rate_limits set count = count - 1
        where key = ${emailCapKey(userId)}
          and window_start = ${emailCapWindowStart(now).toISOString()}::timestamptz and count > 0`,
  );
}
