import type { Tx } from '@citizenrun/db';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { REPORT_HOLD_CHECK_SECONDS } from './report-hold.ts';

// The chain of J-account.delete runs of one account. Each run that leaves something queues the
// next one; J-reports.sla restarts a chain that a failure ended, so nothing held outlives its time.

/** Two runs a minute apart are one run. */
const SAME_RUN_SECONDS = 60;
/** A queued run this late is overdue: two checks missed. */
const OVERDUE_SECONDS = 2 * REPORT_HOLD_CHECK_SECONDS;

/**
 * Queues the account's next run in the caller's transaction, unless another one is queued for that
 * time or earlier, so a retried run and a restarted chain never make two chains of one.
 */
export async function enqueueNextRun(
  ctx: JobContext,
  tx: Tx,
  payload: JobPayload<'account.delete'>,
  startAfter: number,
): Promise<void> {
  const [row] = await tx.execute<{ queued: boolean }>(
    sql`select exists (
          select 1 from pgboss.job j
          where j.name = 'account.delete' and j.state in ('created', 'retry')
            and j.id <> ${ctx.job.id}::uuid
            and j.data ->> 'userId' = ${payload.userId}
            and (not ${payload.skipDeferral}::boolean or j.data ->> 'skipDeferral' = 'true')
            and j.start_after
              <= now() + make_interval(secs => ${startAfter + SAME_RUN_SECONDS}::int)) as queued`,
    'objects',
  );
  if (row?.queued !== true) {
    await ctx.enqueue('account.delete', payload, { tx, startAfter });
  }
}

/**
 * Queues a run now for every account being deleted whose next run is missing (the last one failed
 * for good) or overdue, and returns how many. A chain with a run queued, waiting for a retry or
 * running gets none; an overdue one gets one, and no more until it is served. An under-13 account's
 * run stays one that keeps nothing (D-492), read from the runs the queue still holds.
 */
export async function restartMissingRuns(ctx: JobContext): Promise<number> {
  // index: users_not_active; the queue holds a day of finished runs and the few to come
  const missing = await ctx.db.execute<{ id: string; skip: boolean }>(
    sql`select u.id::text as id,
               coalesce(bool_or(j.data ->> 'skipDeferral' = 'true'), false) as skip
        from users u
        left join pgboss.job j on j.name = 'account.delete' and j.data ->> 'userId' = u.id::text
        where u.status = 'deleting'
        group by u.id
        having count(*) filter (where j.state in ('created', 'retry', 'active')) = 0
          or (count(*) filter (where j.state in ('created', 'retry', 'active')) = 1
              and count(*) filter (
                where j.state = 'created'
                  and j.start_after < now() - make_interval(secs => ${OVERDUE_SECONDS}::int)) = 1)
        order by u.id`,
    'objects',
  );
  for (const { id, skip } of missing) {
    await ctx.enqueue('account.delete', { userId: id, skipDeferral: skip });
    await ctx.touch();
  }
  return missing.length;
}
