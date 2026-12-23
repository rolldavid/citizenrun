import type { Tx } from '@citizenrun/db';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { REPORT_HOLD_CHECK_SECONDS, holdSecondsLeft } from './report-hold.ts';

// The chain of J-account.delete runs of one account. Each run that leaves something queues the
// next one; J-reports.sla restarts a chain that a failure ended, so nothing held outlives its time.

/** Two runs a minute apart are one run. */
const SAME_RUN_SECONDS = 60;
/** A queued run this late is overdue: two checks missed. */
const OVERDUE_SECONDS = 2 * REPORT_HOLD_CHECK_SECONDS;
/** A chain that failed for good runs again this long after the failure. */
const FAILED_RESTART_SECONDS = 86_400; // J-reports.sla step 4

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

type MissingRun = {
  id: string;
  skip: boolean;
  requested_at: string | Date | null;
  failed_seconds: number | null;
};

// Seconds until the lost run of an account starts. One that failed for good waits a day from the
// failure, so an account that keeps failing raises one dead letter a day and not one an hour, but
// not past the time its reported content has to be gone.
function restartDelay(run: MissingRun, now: Date): number {
  if (run.failed_seconds === null) {
    return 0;
  }
  const wait = Math.max(0, FAILED_RESTART_SECONDS - run.failed_seconds);
  const requestedAt = run.requested_at === null ? null : new Date(run.requested_at);
  const holdLeft = holdSecondsLeft(requestedAt, now);
  return holdLeft === 0 ? wait : Math.min(wait, holdLeft);
}

/**
 * Queues a run for every account being deleted whose next run is missing or overdue, and returns
 * how many: at once, or a day after the failure when the last run failed for good. A chain with a
 * run queued, waiting for a retry or running gets none; an overdue one gets one, and no more until
 * it is served.
 *
 * An under-13 account's run stays one that keeps nothing (D-492). The queue's own runs say so, and
 * the restarted run carries it on before the failed one leaves the queue after a day; when none is
 * left, the admin's recorded finding does. The suspension reason `under_18` alone does not: it is
 * also a 13 to 17 year old's, whose reported content is kept.
 */
export async function restartMissingRuns(ctx: JobContext): Promise<number> {
  // index: users_not_active, admin_actions_target; the queue holds a day of finished runs and the
  // few to come
  const missing = await ctx.db.execute<MissingRun>(
    sql`select u.id::text as id,
               (coalesce(bool_or(j.data ->> 'skipDeferral' = 'true'), false)
                 or (u.suspended_reason is not distinct from 'under_18'
                   and exists (select 1 from admin_actions a
                     where a.target ->> 'type' = 'user' and a.target ->> 'id' = u.id::text
                       and a.action = 'user.suspend'
                       and a.target ->> 'under_13' = 'true'))) as skip,
               u.deletion_requested_at as requested_at,
               floor(extract(epoch from now()
                 - max(j.completed_on) filter (where j.state = 'failed')))::int as failed_seconds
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
  for (const run of missing) {
    const startAfter = restartDelay(run, ctx.now());
    await ctx.enqueue(
      'account.delete',
      { userId: run.id, skipDeferral: run.skip },
      startAfter === 0 ? {} : { startAfter },
    );
    await ctx.touch();
  }
  return missing.length;
}
