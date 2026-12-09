import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { recordDigestCounts } from '../records/digest-counts.ts';
import type { JobDefinition } from '../types.ts';

// J-reports.sla: the moderation clocks' hourly alerts and the daily count digest. It writes no
// row; every alert goes through J-notify.event or J-ops.alert. Built ahead of the moderation queue
// (D-976): the steps over reports, legal holds and stuck deletions join with the tables they read.

// A removal request due within this window gets its first reminder (CTL-69).
const REMOVAL_DUE_WINDOW_MS = 12 * 60 * 60 * 1000; // J-reports.sla step 2
// The second reminder's window; J-notify.event derives the same suffix from the request.
const REMOVAL_DUE_SHORT_MS = 2 * 60 * 60 * 1000; // J-reports.sla step 2
// One digest a day, whatever the schedule's catch-up does.
const DIGEST_THROTTLE_SECONDS = 72_000; // J-ops.alert: moderation_digest

// The UTC calendar date of `now`, which the daily alerts carry.
function utcDateOf(now: Date): string {
  return now.toISOString().slice(0, 10);
}

type DueRequest = { id: string; due_at: string | Date };

// Step 2: open removal requests near or past their due time. Money and record requests are left
// out: their record reports have their own clock (J-record-reports.sla). index: removal_requests_queue
async function removalClock(ctx: JobContext, now: Date): Promise<{ due: number; overdue: number }> {
  const horizon = new Date(now.getTime() + REMOVAL_DUE_WINDOW_MS);
  const requests = await ctx.db.execute<DueRequest>(
    sql`select id, due_at from removal_requests
        where status = 'open' and kind not in ('money', 'record')
          and due_at <= ${horizon.toISOString()}::timestamptz
        order by due_at, id`,
    'objects',
  );
  let due = 0;
  let overdue = 0;
  const date = utcDateOf(now);
  for (const request of requests) {
    const left = new Date(request.due_at).getTime() - now.getTime();
    if (left <= 0) {
      overdue += 1;
      await ctx.enqueue(
        'notify.event',
        {
          event: 'admin_alert',
          kind: 'removal_overdue',
          subjectType: 'removal_request',
          subjectId: request.id,
        },
        { singletonKey: `removal_overdue:${request.id}:${date}` },
      );
      continue;
    }
    due += 1;
    const window = left <= REMOVAL_DUE_SHORT_MS ? '2h' : '12h';
    await ctx.enqueue(
      'notify.event',
      {
        event: 'admin_alert',
        kind: 'removal_due',
        subjectType: 'removal_request',
        subjectId: request.id,
      },
      { singletonKey: `removal_due:${request.id}:${window}` },
    );
  }
  return { due, overdue };
}

type DigestCounts = { filings: number; field_reports: number; removals: number; links: number };

// The daily digest: counts only, each under its placeholder name in opsAlert.moderationDigest.
// The report, held-media, held-text and claim queues have no rows before their tables exist, so
// they count 0 until the stages that add them extend this query.
async function digest(ctx: JobContext, now: Date): Promise<void> {
  const [counts] = await ctx.db.execute<DigestCounts>(
    sql`select
          (select count(*)::int from unmatched_filings where resolved_at is null) as filings,
          (select count(*)::int from field_reports where status = 'open') as field_reports,
          (select count(*)::int from removal_requests where status = 'open') as removals,
          (select count(*)::int from people where pending_links is not null) as links`,
    'objects',
  );
  const record = await recordDigestCounts(ctx.db, now);
  await ctx.enqueue(
    'ops.alert',
    {
      kind: 'moderation_digest',
      values: {
        reports: 0,
        heldMedia: 0,
        heldText: 0,
        claims: 0,
        filings: counts?.filings ?? 0,
        fieldReports: counts?.field_reports ?? 0,
        removals: counts?.removals ?? 0,
        links: counts?.links ?? 0,
        recordReports: record.recordReports,
        recordReportsOverdue: record.recordReportsOverdue,
        recordHolds: record.recordHolds,
      },
    },
    { throttle: { seconds: DIGEST_THROTTLE_SECONDS, key: 'moderation_digest' } },
  );
  ctx.log.info('reports.sla.digest', {
    removals: counts?.removals ?? 0,
    recordReports: record.recordReports,
  });
}

/**
 * J-reports.sla: `hourly` raises the removal requests' due and overdue alerts; `digest` sends the
 * day's moderation counts. Logs counts only.
 */
export const reportsSla: JobDefinition<'reports.sla'> = {
  name: 'reports.sla',
  queue: QUEUE_OPTIONS['reports.sla'].queue,
  work: QUEUE_OPTIONS['reports.sla'].work,
  async handle(payload, ctx) {
    const now = ctx.now();
    if (payload.scope === 'digest') {
      await digest(ctx, now);
      return;
    }
    const counts = await removalClock(ctx, now);
    ctx.log.info('reports.sla.hourly', counts);
  },
};
