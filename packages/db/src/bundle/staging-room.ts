import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db } from '../client.ts';

// The room of the staging tables of a full load (PIPE-loader). Deleted rows keep their place on the
// disk until a vacuum, and the file its size after it, so an edition staged behind a deleted one
// takes the room of both. A truncate gives the room back at once, but waits for every reader of the
// table, a dump of the database too: it is tried for a few seconds, and a vacuum stands in for it.

export type StagingTable = 'bundle_rows' | 'district_geometry';

/** How long one try waits for the lock: longer than Postgres takes to end an autovacuum in its way. */
const LOCK_WAIT = '2s';
const LOCK_TRIES = 3;
const LOCK_PAUSE_MS = 500;
/** An empty table no larger than this, its indexes with it, has no room to give back. */
const NO_ROOM_BYTES = 1_048_576;

/** Another session holds the table: lock_not_available and deadlock_detected. */
const LOCK_CONFLICTS: ReadonlySet<string> = new Set(['55P03', '40P01']);

const nameOf = (table: StagingTable): SQL => sql`staging.${sql.identifier(table)}`;

/** The SQLSTATE of a failed statement, which the query builder wraps; null for any other failure. */
function sqlStateOf(error: unknown): string | null {
  for (let at = error; at instanceof Error; at = at.cause) {
    if ('code' in at && typeof at.code === 'string') {
      return at.code;
    }
  }
  return null;
}

type Outcome = 'truncated' | 'rows_left' | 'not_truncated';

/** Truncates the table, with `onlyEmpty` when no row is left in it. A failure is an outcome. */
async function truncate(
  db: Db,
  table: StagingTable,
  onlyEmpty: boolean,
  log: Logger | undefined,
): Promise<Outcome> {
  const name = nameOf(table);
  let state: string | null = null;
  for (let attempt = 1; attempt <= LOCK_TRIES; attempt += 1) {
    if (attempt > 1) {
      await sleep(LOCK_PAUSE_MS);
    }
    try {
      return await db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('lock_timeout', ${LOCK_WAIT}, true)`);
        const [size] = await tx.execute<{ none: boolean }>(
          sql`select pg_relation_size(${`staging.${table}`}::regclass) = 0
                     and pg_total_relation_size(${`staging.${table}`}::regclass) < ${NO_ROOM_BYTES} as none`,
          'objects',
        );
        if (size?.none === true) {
          return 'truncated';
        }
        if (onlyEmpty) {
          // Keeps writers out while the table is read, and no reader and no dump.
          await tx.execute(sql`lock table ${name} in share row exclusive mode`);
          // no index: an empty table is read to its end
          const [row] = await tx.execute<{ left: boolean }>(
            sql`select exists (select 1 from ${name}) as left`,
            'objects',
          );
          if (row?.left !== false) {
            return 'rows_left';
          }
        }
        await tx.execute(sql`truncate ${name}`);
        return 'truncated';
      });
    } catch (error) {
      state = sqlStateOf(error);
      if (state === null || !LOCK_CONFLICTS.has(state)) {
        break;
      }
    }
  }
  log?.warn('bundle.staging_not_truncated', { table, sqlState: state });
  return 'not_truncated';
}

/** Makes the room of deleted rows free for new ones. It waits for no lock and never fails a load. */
async function vacuum(db: Db, table: StagingTable, log: Logger | undefined): Promise<void> {
  try {
    await db.execute(sql`vacuum (skip_locked) ${nameOf(table)}`);
  } catch (error) {
    log?.warn('bundle.staging_not_vacuumed', { table, sqlState: sqlStateOf(error) });
  }
}

/** Empties a staging table, every bundle's rows, and gives its room back to the disk. */
export async function emptyStaging(db: Db, table: StagingTable, log?: Logger): Promise<void> {
  if ((await truncate(db, table, false, log)) === 'not_truncated') {
    await db.execute(sql`delete from ${nameOf(table)}`);
    await vacuum(db, table, log);
  }
}

/**
 * Gives the room of a staging table back to the disk when no row is left in it. The rows of a bundle
 * whose match still waits stay, and so does the table.
 */
export async function releaseStaging(db: Db, table: StagingTable, log?: Logger): Promise<void> {
  if ((await truncate(db, table, true, log)) === 'not_truncated') {
    await vacuum(db, table, log);
  }
}
