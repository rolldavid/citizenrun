import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import { checkChatGrowth, pgChatSize } from './chat-growth.ts';
import { checkGroupsApart } from './groups-apart.ts';
import type { ChatSizeReader } from './chat-growth.ts';

/** The database volume in bytes: 100,000 MB read as decimal megabytes, so percentages err early. */
export const DB_VOLUME_BYTES = 100_000_000_000; // D-137
/** The size at which the hourly check alerts: 15 GB. */
export const DB_SIZE_ALERT_BYTES = 15_000_000_000; // D-137

/** The share of the volume at which feature logging is turned off. */
export const FEED_FEATURES_OFF_AT = 0.7; // J-db.size-check, D-402
/** The share of the volume at which event logging is turned off. */
export const FEED_EVENTS_OFF_AT = 0.85; // J-db.size-check

// One db_size_high email a day.
const DB_SIZE_HIGH_THROTTLE_SECONDS = 86_400;
// One db_logging_paused email a day per flag.
const LOGGING_PAUSED_THROTTLE_SECONDS = 86_400;

// The logging flags the job turns off, each at its share of the volume (D-402). Never back on.
const LOGGING_SWITCHES = [
  ['feed_features_on', FEED_FEATURES_OFF_AT],
  ['feed_events_on', FEED_EVENTS_OFF_AT],
] as const;

/** Reads the two parts of the database's size, in bytes. */
export type DbSizeReader = {
  /** Every database of the server. */
  databases(db: Db): Promise<number>;
  /** The write-ahead log. */
  wal(db: Db): Promise<number>;
};

/**
 * One size read in a transaction that first drops to the login role, a member of `pg_monitor`,
 * which `pg_ls_waldir()` needs (D-808). `set local` ends with the transaction, so the pooled session
 * never keeps the change. The sum is a bigint, read as text and converted with Number: sizes stay
 * far below 2^53.
 */
async function readBytes(db: Db, query: SQL): Promise<number> {
  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql`set local role none`);
    return tx.execute<{ bytes: string | null }>(query, 'objects');
  });
  const bytes = Number(rows[0]?.bytes ?? Number.NaN);
  if (!Number.isFinite(bytes) || bytes < 0) {
    throw new TypeError('the size read gave no byte count');
  }
  return bytes;
}

/** The size of every database plus the write-ahead log (PC9-21), as the server reports them. */
export const pgSizeReader: DbSizeReader = {
  databases: (db) =>
    readBytes(db, sql`select sum(pg_database_size(datname))::text as bytes from pg_database`),
  wal: (db) => readBytes(db, sql`select coalesce(sum(size), 0)::text as bytes from pg_ls_waldir()`),
};

/** The alert's values: gigabytes to one decimal, and the share of the volume as a whole percent. */
export function sizeAlertValues(size: number): { gb: number; pct: string } {
  return {
    gb: Math.round(size / 1e8) / 10,
    pct: new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 0 }).format(
      size / DB_VOLUME_BYTES,
    ),
  };
}

/**
 * J-db.size-check over `reader` (default pgSizeReader): the size is every database plus the
 * write-ahead log; at DB_SIZE_ALERT_BYTES or more it raises `db_size_high`, at most once a day. At
 * FEED_FEATURES_OFF_AT and FEED_EVENTS_OFF_AT of the volume it turns the matching logging flag off
 * and raises `db_logging_paused` in the same transaction, once per change; it never turns a flag on
 * (INV-34, CTL-56). Last it looks at how fast the tables of protected chats grow.
 */
export function createDbSizeCheckJob(
  reader: DbSizeReader = pgSizeReader,
  chatSize: ChatSizeReader = pgChatSize,
): JobDefinition<'db.size-check'> {
  return {
    name: 'db.size-check',
    queue: QUEUE_OPTIONS['db.size-check'].queue,
    work: QUEUE_OPTIONS['db.size-check'].work,
    async handle(_payload, ctx) {
      const size = (await reader.databases(ctx.db)) + (await reader.wal(ctx.db));
      const values = sizeAlertValues(size);
      if (size >= DB_SIZE_ALERT_BYTES) {
        await ctx.enqueue(
          'ops.alert',
          { kind: 'db_size_high', values },
          { throttle: { seconds: DB_SIZE_HIGH_THROTTLE_SECONDS, key: 'db_size_high' } },
        );
      }
      // Compared unrounded: a rounded share would pause logging early.
      const pct = size / DB_VOLUME_BYTES;
      for (const [flag, threshold] of LOGGING_SWITCHES) {
        if (pct < threshold) {
          continue;
        }
        // The `and enabled` guard leaves a flag already off (by this job or an admin) untouched, so
        // the alert goes out once per change; a failed send rolls the change back for the next run.
        const paused = await ctx.db.transaction(async (tx) => {
          const rows = await tx.execute<{ key: string }>(
            sql`update app_flags set enabled = false, updated_by = null, updated_at = now()
                where key = ${flag} and enabled
                returning key`,
            'objects',
          );
          if (rows.length === 0) {
            return false;
          }
          await ctx.enqueue(
            'ops.alert',
            { kind: 'db_logging_paused', values: { flag, pct: values.pct } },
            {
              tx,
              throttle: {
                seconds: LOGGING_PAUSED_THROTTLE_SECONDS,
                key: `db_logging_paused:${flag}`,
              },
            },
          );
          return true;
        });
        if (paused) {
          ctx.log.info('db.logging_paused', { flag, pct });
        }
      }
      ctx.log.info('db.size.checked', { bytes: size, pct });
      await checkChatGrowth(ctx, chatSize);
      await checkGroupsApart(ctx);
    },
  };
}

/** J-db.size-check with the real reader. */
export const dbSizeCheck: JobDefinition<'db.size-check'> = createDbSizeCheckJob(pgSizeReader);
