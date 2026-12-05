import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// The record counts of the moderation digest. This file alone reads the feature's tables for
// J-reports.sla, so the reports jobs import no feature schema (CTL-109).

/** Open record reports, those of them at or past their due date at `now`, and active record holds. */
export async function recordDigestCounts(
  db: Db,
  now: Date,
): Promise<{ recordReports: number; recordReportsOverdue: number; recordHolds: number }> {
  // index: record_reports_queue
  const [reports] = await db.execute<{ open: number; overdue: number }>(
    sql`select count(*)::int as open,
               count(*) filter (where due_at <= ${now.toISOString()}::timestamptz)::int as overdue
        from record_reports where status = 'open'`,
    'objects',
  );
  // index: record_holds_one_target
  const [holds] = await db.execute<{ active: number }>(
    sql`select count(*)::int as active from record_holds where status = 'active'`,
    'objects',
  );
  return {
    recordReports: reports?.open ?? 0,
    recordReportsOverdue: reports?.overdue ?? 0,
    recordHolds: holds?.active ?? 0,
  };
}
