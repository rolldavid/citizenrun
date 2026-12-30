import type { Db, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { readChangePage } from './status-changes.ts';

/** A load is read half an hour after its match, so that one taken back at once tells nobody. */
const SETTLE_MINUTES = 30;
/** After a pause, what a load changed longer ago than this is no news any more. */
const STALE_HOURS = 48;
/** The changes one run reads. */
const CHANGES_PER_RUN = 500;
/** With this many notices due, the reader waits for its next run. */
const NOTICES_WAITING_MAX = 1000;
/** Behind the notices of accounts and posts in the queue. */
const EVENT_PRIORITY = -1;

const MATCHED_AT = sql`(b.stats ->> 'matched_at')::timestamptz`;

/** A load whose filings were matched, and matched again after it was read when it was loaded again. */
function unread(): SQL {
  return sql`b.kind in ('full', 'filings') and b.status = 'loaded' and ${MATCHED_AT} is not null
    and (r.bundle_id is null or r.done_at is null or r.done_at < ${MATCHED_AT})`;
}

/** Marks loads as read up to their last change, and tells nothing of them. Returns how many. */
async function markRead(db: Db | Tx, which: SQL, now: Date): Promise<number> {
  // index: data_bundles_loaded, activity_reads_pkey, bundle_changes_bundle
  const rows = await db.execute<{ bundle_id: string }>(
    sql`insert into activity_reads (bundle_id, cursor, done_at)
        select b.id, coalesce((select max(c.id) from bundle_changes c
                               where c.bundle_id = b.id and c.table_name = 'candidacies'), 0),
               ${now.toISOString()}::timestamptz
        from data_bundles b left join activity_reads r on r.bundle_id = b.id
        where ${unread()} and ${which}
        on conflict (bundle_id) do update set cursor = excluded.cursor, done_at = excluded.done_at
        returning bundle_id`,
    'objects',
  );
  return rows.length;
}

async function noticesWait(db: Db): Promise<boolean> {
  const [row] = await db.execute<{ waiting: number }>(
    sql`select count(*)::int as waiting from (
          select 1 from pgboss.job
          where name in ('notify.event', 'notify.walk') and state in ('created', 'retry')
            and start_after <= now()
          limit ${NOTICES_WAITING_MAX}) due`,
    'objects',
  );
  return (row?.waiting ?? 0) >= NOTICES_WAITING_MAX;
}

type OpenLoad = { id: string; cursor: number };

/** The oldest load that is ready and not read to its end. */
async function nextLoad(db: Db, now: Date): Promise<OpenLoad | undefined> {
  // index: data_bundles_loaded, activity_reads_pkey
  const [row] = await db.execute<{ id: string; cursor: string }>(
    sql`select b.id, coalesce(r.cursor, 0)::text as cursor
        from data_bundles b left join activity_reads r on r.bundle_id = b.id
        where ${unread()}
          and ${MATCHED_AT} <= ${now.toISOString()}::timestamptz - ${SETTLE_MINUTES}::int * interval '1 minute'
        order by ${MATCHED_AT}, b.id
        limit 1`,
    'objects',
  );
  return row === undefined ? undefined : { id: row.id, cursor: Number(row.cursor) };
}

// Reads some changes of one load; its place and the events they gave are written together, so a run that
// breaks off repeats them and misses none.
async function readSome(
  ctx: JobContext,
  load: OpenLoad,
  limit: number,
): Promise<{ changes: number; events: number }> {
  const now = ctx.now();
  const page = await readChangePage(ctx.db, { bundleId: load.id, cursor: load.cursor, limit, now });
  if (page.cursor === null) {
    await ctx.db.transaction(async (tx) => {
      await sendEvents(ctx, tx, page.events);
      await markRead(tx, sql`b.id = ${load.id}::uuid`, now);
    });
  } else {
    const { cursor } = page;
    await ctx.db.transaction(async (tx) => {
      await sendEvents(ctx, tx, page.events);
      await tx.execute(
        sql`insert into activity_reads (bundle_id, cursor) values (${load.id}::uuid, ${cursor}::bigint)
            on conflict (bundle_id) do update set cursor = excluded.cursor, done_at = null`,
      );
    });
  }
  return { changes: page.changes, events: page.events.length };
}

async function sendEvents(
  ctx: JobContext,
  tx: Tx,
  events: Awaited<ReturnType<typeof readChangePage>>['events'],
): Promise<void> {
  for (const event of events) {
    await ctx.enqueue('notify.event', event, { tx, priority: EVENT_PRIORITY });
  }
}

/**
 * J-activity.read: finds what the loads changed in candidacies somebody follows, and sends an event for
 * each (D-1180). It reads the app's own tables only, after the match and without its lock, so no load
 * ever waits for it. The first run marks every load on file as read and tells nothing. Logs counts only.
 */
export const activityRead: JobDefinition<'activity.read'> = {
  name: 'activity.read',
  queue: QUEUE_OPTIONS['activity.read'].queue,
  work: QUEUE_OPTIONS['activity.read'].work,
  async handle(_payload, ctx) {
    if (!(await ctx.flags.isOn('activity_reader_on'))) {
      ctx.log.info('activity.read.off');
      return;
    }
    const now = ctx.now();
    const [known] = await ctx.db.execute<{ any: boolean }>(
      sql`select exists (select 1 from activity_reads) as any`,
      'objects',
    );
    if (known?.any !== true) {
      const passed = await markRead(ctx.db, sql`true`, now);
      ctx.log.info('activity.read.started', { loads: passed });
      return;
    }
    const stale = await markRead(
      ctx.db,
      sql`${MATCHED_AT} < ${now.toISOString()}::timestamptz - ${STALE_HOURS}::int * interval '1 hour'`,
      now,
    );
    const totals = { changes: 0, events: 0 };
    while (totals.changes < CHANGES_PER_RUN && !(await noticesWait(ctx.db))) {
      const load = await nextLoad(ctx.db, now);
      if (load === undefined) {
        break;
      }
      const read = await readSome(ctx, load, CHANGES_PER_RUN - totals.changes);
      totals.changes += read.changes;
      totals.events += read.events;
      await ctx.touch();
      if (ctx.signal.aborted) {
        throw new RetryableJobError('shutdown');
      }
    }
    ctx.log.info('activity.read.done', { stale, ...totals });
  },
};
