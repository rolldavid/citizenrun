import { sql } from 'drizzle-orm';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

// J-record-reports.sla: the dispute clock's alerts (CTL-105, OPS-alert-dispute-clock). It only
// enqueues: it never releases a hold and never decides a report (INV-82). Once per report and
// once a day hold through the notification's dedupe key; the singleton keys only spare
// duplicate jobs.

// A report due within this window gets its one due alert.
const DUE_WINDOW_MS = 24 * 60 * 60 * 1000; // J-record-reports.sla step 1

/**
 * Enqueues `record_report_due` for each open report due within 24 hours and
 * `record_report_overdue` for each open report at or past its due time. Logs the two counts.
 */
export const recordReportsSla: JobDefinition<'record-reports.sla'> = {
  name: 'record-reports.sla',
  queue: QUEUE_OPTIONS['record-reports.sla'].queue,
  work: QUEUE_OPTIONS['record-reports.sla'].work,
  async handle(_payload, ctx) {
    const now = ctx.now();
    const at = now.toISOString();
    const horizon = new Date(now.getTime() + DUE_WINDOW_MS).toISOString();
    const date = at.slice(0, 10);
    // index: record_reports_queue
    const due = await ctx.db.execute<{ id: string }>(
      sql`select id from record_reports
          where status = 'open' and due_at > ${at}::timestamptz
            and due_at <= ${horizon}::timestamptz
          order by id`,
      'objects',
    );
    for (const report of due) {
      await ctx.enqueue(
        'notify.event',
        {
          event: 'admin_alert',
          kind: 'record_report_due',
          subjectType: 'record_report',
          subjectId: report.id,
        },
        { singletonKey: `record_report_due:${report.id}` },
      );
    }
    // index: record_reports_queue
    const overdue = await ctx.db.execute<{ id: string }>(
      sql`select id from record_reports
          where status = 'open' and due_at <= ${at}::timestamptz
          order by id`,
      'objects',
    );
    for (const report of overdue) {
      await ctx.enqueue(
        'notify.event',
        {
          event: 'admin_alert',
          kind: 'record_report_overdue',
          subjectType: 'record_report',
          subjectId: report.id,
        },
        { singletonKey: `record_report_overdue:${report.id}:${date}` },
      );
    }
    ctx.log.info('record_reports.sla', { due: due.length, overdue: overdue.length });
  },
};
