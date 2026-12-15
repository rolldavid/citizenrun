import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

/** The month-partitioned tables this job keeps ahead (D-237). */
export const PARTITIONED_TABLES = ['feed_events', 'feed_features', 'app_events'] as const;
/** Monthly partitions kept ahead of the current month (D-237). */
export const PARTITION_MONTHS_AHEAD = 2; // D-237

type PartitionedTable = (typeof PARTITIONED_TABLES)[number];

/** What creates the partitions; the default returns the function's integer result. */
export type PartitionSeam = { ensure(db: Db, table: PartitionedTable): Promise<number> };

// One partition_missing email a day per table.
const PARTITION_MISSING_THROTTLE_SECONDS = 86_400;

// The default `ensure`: the database function's count of partitions it created.
async function ensureWithFunction(db: Db, table: PartitionedTable): Promise<number> {
  const rows = await db.execute<{ made: number }>(
    sql`select os_ensure_month_partitions(${table}::regclass, ${PARTITION_MONTHS_AHEAD}::int) as made`,
    'objects',
  );
  return rows[0]?.made ?? 0;
}

// True when next month's partition of `table` exists, in UTC.
async function nextMonthExists(db: Db, table: PartitionedTable): Promise<boolean> {
  const rows = await db.execute<{ reg: string | null }>(
    sql`select to_regclass(${table}::text || '_' || to_char(date_trunc('month', now() at time zone 'utc') + interval '1 month', 'YYYYMM'))::text as reg`,
    'objects',
  );
  return rows[0]?.reg !== null && rows[0]?.reg !== undefined;
}

/**
 * J-partitions.ensure over `seam` (default: `os_ensure_month_partitions`): keeps this month and
 * the next two partitions of each table, then raises `partition_missing`, at most once a day per
 * table, for a table whose next-month partition still does not exist.
 */
export function createPartitionsEnsureJob(
  seam: Partial<PartitionSeam> = {},
): JobDefinition<'partitions.ensure'> {
  return {
    name: 'partitions.ensure',
    queue: QUEUE_OPTIONS['partitions.ensure'].queue,
    work: QUEUE_OPTIONS['partitions.ensure'].work,
    async handle(_payload, ctx) {
      let created = 0;
      for (const table of PARTITIONED_TABLES) {
        created +=
          seam.ensure === undefined
            ? await ensureWithFunction(ctx.db, table)
            : await seam.ensure(ctx.db, table);
      }
      for (const table of PARTITIONED_TABLES) {
        if (!(await nextMonthExists(ctx.db, table))) {
          await ctx.enqueue(
            'ops.alert',
            { kind: 'partition_missing', values: { table } },
            {
              throttle: {
                seconds: PARTITION_MISSING_THROTTLE_SECONDS,
                key: `partition_missing:${table}`,
              },
            },
          );
          ctx.log.error('partitions.missing', { table });
        }
      }
      ctx.log.info('partitions.ensure.done', { created });
    },
  };
}

/** J-partitions.ensure with the database function, the one the registry holds. */
export const partitionsEnsureJob: JobDefinition<'partitions.ensure'> = createPartitionsEnsureJob();
