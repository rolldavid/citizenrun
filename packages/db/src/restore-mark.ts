import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from './client.ts';
import { restoreMark } from './schema/ops.ts';

// Whether this database is the newest there was, or one that came back from a backup (D-1200). The worker
// counts a mark up here and beside the backups, where no restore reaches it: a database that was put back
// is behind it. Private chats are closed from every start of the database until the worker has compared the
// two, and after a restore until the reconciliation is through.

/**
 * This database since its last start. A restore never gives back the same: it starts a server, fills a new
 * database, or makes the table anew.
 */
const databaseStart = sql`(extract(epoch from pg_postmaster_start_time())::text || ' '
  || (select oid from pg_database where datname = current_database())::text || ' '
  || 'restore_mark'::regclass::oid::text)`;

/** Whether the mark was compared since the database started. */
export const isMarkCompared: SQL = sql`exists (select 1 from restore_mark where database_start = ${databaseStart})`;

/** Whether the database started within so many seconds. */
export const isDatabaseNew = (seconds: number): SQL =>
  sql`pg_postmaster_start_time() > now() - make_interval(secs => ${seconds})`;

/** The same as a question of its own, for a server that keeps what the switches said for a while. */
export async function hasComparedMark(db: Db | Tx): Promise<boolean> {
  // One row.
  const [row] = await db.execute<{ is: boolean }>(sql`select ${isMarkCompared} as "is"`, 'objects');
  return row?.is === true;
}

/** The mark of this database, null before the first; and whether anybody has a list of devices here. */
export async function readRestoreMark(
  db: Db | Tx,
): Promise<{ mark: number | null; hasLists: boolean }> {
  // One row; chat_device_lists is asked for any row at all.
  const [row] = await db.execute<{ mark: string | null; has: boolean }>(
    sql`select (select mark::text from restore_mark) as mark,
               exists (select 1 from chat_device_lists) as has`,
    'objects',
  );
  const mark = row?.mark ?? null;
  return { mark: mark === null ? null : Number(mark), hasLists: row?.has ?? false };
}

/**
 * When the mark was last counted, null before the first time. In a database that was put back that is before
 * the backup, for nothing counts there until it is accepted.
 */
export async function restoreMarkCountedAt(db: Db | Tx): Promise<Date | null> {
  // One row.
  const [row] = await db.select({ at: restoreMark.updatedAt }).from(restoreMark);
  return row?.at ?? null;
}

/**
 * When the mark was last counted, if the database has started again since and that was more than 15 minutes
 * ago: whoever counts was away, and would not know of a backup that was put back. Else null.
 */
export async function restoreMarkMissedStart(db: Db | Tx): Promise<Date | null> {
  // One row.
  const [row] = await db
    .select({ at: restoreMark.updatedAt })
    .from(restoreMark)
    .where(
      sql`${restoreMark.databaseStart} not in ('', ${databaseStart})
          and ${restoreMark.updatedAt} < now() - interval '15 minutes'`,
    );
  return row?.at ?? null;
}

/** Whether the mark was last counted more than 15 minutes ago, or never. By the clock of the database alone. */
export async function isRestoreMarkStuck(db: Db | Tx): Promise<boolean> {
  // One row.
  const [row] = await db.execute<{ is: boolean }>(
    sql`select not exists (
          select 1 from restore_mark where updated_at > now() - interval '15 minutes') as "is"`,
    'objects',
  );
  return row?.is === true;
}

/** The row with which the count begins, not compared yet. Does nothing where there is one. */
export async function beginRestoreMark(db: Db | Tx, mark: number): Promise<void> {
  await db.insert(restoreMark).values({ id: 1, mark, databaseStart: '' }).onConflictDoNothing();
}

/** Writes the mark, never a lower one, and that it was compared since this start of the database. */
export async function writeRestoreMark(db: Db | Tx, mark: number): Promise<void> {
  await db
    .insert(restoreMark)
    .values({ id: 1, mark, databaseStart })
    .onConflictDoUpdate({
      target: restoreMark.id,
      set: {
        mark: sql`greatest(${restoreMark.mark}, excluded.mark)`,
        databaseStart: sql`excluded.database_start`,
        updatedAt: sql`now()`,
      },
    });
}

/** Private chats are closed from here on, until the mark is written again. */
export async function forgetRestoreMarkCompared(db: Db | Tx): Promise<void> {
  // One row, or none.
  await db.execute<never>(sql`update restore_mark set database_start = ''`);
}
