import { readDataEngine } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { restartMissingRuns } from '../account/next-run.ts';
import {
  REPORT_HOLD_CHECK_SECONDS,
  REPORT_HOLD_MAX_DAYS,
  emptiedUser,
  reportKeepsContent,
} from '../account/report-hold.ts';
import { recordDigestCounts } from '../records/digest-counts.ts';
import { engineValues } from '../data-ops/engine-line.ts';
import type { JobDefinition } from '../types.ts';

// J-reports.sla: the moderation clocks' hourly alerts, the restart of a deletion that lost its next
// run, and the daily count digest. It writes no row; every alert goes through J-notify.event or J-ops.alert, whose dedupe keys and throttles
// absorb a repeated run. Every "now" is the job clock's.

const DAY_MS = 24 * 60 * 60 * 1000;
// A removal request due within this window gets its first reminder (CTL-69).
const REMOVAL_DUE_WINDOW_MS = 12 * 60 * 60 * 1000; // J-reports.sla step 2
// The second reminder's window; J-notify.event derives the same suffix from the request.
const REMOVAL_DUE_SHORT_MS = 2 * 60 * 60 * 1000; // J-reports.sla step 2
// One digest a day, whatever the schedule's catch-up does.
const DIGEST_THROTTLE_SECONDS = 72_000; // J-ops.alert: moderation_digest
// A report open this long alerts, ahead of the 24-hour decision target (D-352).
const REPORT_SLA_MS = 20 * 60 * 60 * 1000; // J-reports.sla step 1
// An unfiled CyberTipline report this old alerts once a day.
const CYBERTIP_TASK_MS = 24 * 60 * 60 * 1000; // J-reports.sla step 3
// An account deleting for longer than this is stuck, unless an open report keeps its content.
const STUCK_DELETION_MS = 24 * 60 * 60 * 1000; // J-reports.sla step 4
// At most one stuck-deletion email in six hours.
const STUCK_THROTTLE_SECONDS = 21_600; // J-ops.alert: stuck_items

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

type Id = { id: string };

// Step 1: open reports past 20 hours, one `report_sla` alert each. index: reports_queue
async function reportClock(ctx: JobContext, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - REPORT_SLA_MS);
  const reports = await ctx.db.execute<Id>(
    sql`select id from reports
        where status = 'open' and created_at < ${cutoff.toISOString()}::timestamptz
        order by id`,
    'objects',
  );
  for (const report of reports) {
    await ctx.enqueue('notify.event', {
      event: 'admin_alert',
      kind: 'report_sla',
      subjectType: 'report',
      subjectId: report.id,
    });
  }
  return reports.length;
}

// Step 3: active CyberTipline holds with no report filed after 24 hours, one `cybertip_task`
// alert each; J-notify.event dates the dedupe key, so each admin gets one a day. The active holds
// are few. index: legal_holds_expires
async function cybertipClock(ctx: JobContext, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - CYBERTIP_TASK_MS);
  const holds = await ctx.db.execute<Id>(
    sql`select id from legal_holds
        where reason = 'ncmec_report' and status = 'active' and reported_at is null
          and created_at < ${cutoff.toISOString()}::timestamptz
        order by id`,
    'objects',
  );
  for (const hold of holds) {
    await ctx.enqueue('notify.event', {
      event: 'admin_alert',
      kind: 'cybertip_task',
      subjectType: 'legal_hold',
      subjectId: hold.id,
    });
  }
  return holds.length;
}

// Step 4: accounts deleting for more than 24 hours that J-account.delete has not finished: one it
// never emptied, one no report keeps anything of, and one past the 30 days a report may keep
// its content; one `stuck_items` alert in six hours when there are any. index: users_not_active
async function stuckDeletions(ctx: JobContext, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - STUCK_DELETION_MS);
  // A decision is seen at the job's next look; two of them before it counts as missed.
  const seenBy = new Date(now.getTime() - 2 * REPORT_HOLD_CHECK_SECONDS * 1000);
  const holdCutoff = new Date(now.getTime() - REPORT_HOLD_MAX_DAYS * DAY_MS);
  const [row] = await ctx.db.execute<{ count: number }>(
    sql`select count(*)::int as count from users u
        where u.status = 'deleting'
          and u.deletion_requested_at < ${cutoff.toISOString()}::timestamptz
          and (u.deletion_requested_at <= ${holdCutoff.toISOString()}::timestamptz
            or not ${emptiedUser()}
            or not ${reportKeepsContent(sql`u.id`, seenBy, now)})`,
    'objects',
  );
  const count = row?.count ?? 0;
  if (count > 0) {
    await ctx.enqueue(
      'ops.alert',
      { kind: 'stuck_items', values: { what: 'deletion', count } },
      { throttle: { seconds: STUCK_THROTTLE_SECONDS, key: 'stuck_items:deletion' } },
    );
  }
  return count;
}

type DigestCounts = {
  reports: number;
  held_media: number;
  held_text: number;
  claims: number;
  filings: number;
  field_reports: number;
  removals: number;
  links: number;
};

// The daily digest: counts only, each under its placeholder name in opsAlert.moderationDigest.
// `reports` is every open report, all reasons together; the held counts are the admin queue's
// held-media and held-text tabs, where a chat message is text only when the word list holds it;
// `claims` is the pending claims, as the admin queue counts them.
async function digest(ctx: JobContext, now: Date): Promise<void> {
  // index: reports_queue, moderation_flags_open, claims_queue, unmatched_filings_open,
  // field_reports_queue, removal_requests_queue, people_pending_links
  const [counts] = await ctx.db.execute<DigestCounts>(
    sql`select
          (select count(*)::int from reports where status = 'open') as reports,
          (select count(*)::int from moderation_flags
            where resolved_at is null and verdict = 'hold' and source <> 'reports'
              and (target_type = 'post_media' or field in ('avatar', 'photo')
                or (target_type = 'room_message' and source <> 'keyword'))) as held_media,
          (select count(*)::int from moderation_flags
            where resolved_at is null and verdict = 'hold' and source <> 'reports'
              and (target_type in ('post', 'comment') or field in ('bio', 'name', 'handle')
                or (target_type = 'room_message' and source = 'keyword')))
            as held_text,
          (select count(*)::int from claims where status = 'pending') as claims,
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
        ...engineValues(await readDataEngine(ctx.db)),
        reports: counts?.reports ?? 0,
        heldMedia: counts?.held_media ?? 0,
        heldText: counts?.held_text ?? 0,
        claims: counts?.claims ?? 0,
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
    reports: counts?.reports ?? 0,
    removals: counts?.removals ?? 0,
    recordReports: record.recordReports,
  });
}

/**
 * J-reports.sla: `hourly` raises the open reports' clock, the removal requests' due and overdue
 * alerts, the unfiled CyberTipline reports' daily task and the stuck deletions' alert, and
 * restarts each deletion whose next run is missing or overdue; `digest`
 * sends the day's moderation counts. Logs counts only.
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
    const reports = await reportClock(ctx, now);
    const removals = await removalClock(ctx, now);
    const cybertip = await cybertipClock(ctx, now);
    const stuck = await stuckDeletions(ctx, now);
    const restarted = await restartMissingRuns(ctx);
    ctx.log.info('reports.sla.hourly', { reports, ...removals, cybertip, stuck, restarted });
  },
};
