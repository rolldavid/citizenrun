import { reports } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import type { AdminAlertKind, ReportReason } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { reportCountsTowardHide } from './report-hide.ts';

// The row of a report, whatever it is about: one per reporter and target, and the alert of an urgent
// one. The note and the address hash are never logged.

/** The reporter and the account age the daily limit and the counting flag read. */
export type Reporter = { userId: string; createdAt: Date };

export type ReportResult = { created: boolean; id: string };

// D-352: the reasons that alert every admin at once, with the alert kind each raises.
const URGENT_ALERTS: Partial<Record<ReportReason, AdminAlertKind>> = {
  child_safety: 'child_safety_report',
  intimate_image: 'intimate_image_report',
  threat: 'threat_report',
};

/** The report this person already made on that target. */
export async function existingReport(
  db: Db | Tx,
  reporterId: string,
  target: { type: string; id: string },
): Promise<string | null> {
  // index: reports_reporter_target_key
  const [row] = await db
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(
        eq(reports.reporterId, reporterId),
        eq(reports.targetType, target.type),
        eq(reports.targetId, target.id),
      ),
    );
  return row?.id ?? null;
}

/** The admin alert of an urgent reason, at once and with the report id only (D-352). */
export async function enqueueUrgentAlert(
  deps: Deps,
  tx: Tx,
  reason: ReportReason,
  reportId: string,
): Promise<void> {
  const alert = URGENT_ALERTS[reason];
  if (alert !== undefined) {
    await enqueueOf(deps)(
      'notify.event',
      { event: 'admin_alert', kind: alert, subjectType: 'report', subjectId: reportId },
      { tx },
    );
  }
}

/** The report row with `context` null and status open; null when a concurrent report of the same target won. */
export async function insertReportRow(
  tx: Tx,
  row: {
    reporter: Reporter;
    targetType: string;
    targetId: string;
    reason: ReportReason;
    note: string | null;
    addrHash: string | null;
    now: Date;
  },
): Promise<string | null> {
  const counts = await reportCountsTowardHide(
    tx,
    { id: row.reporter.userId, createdAt: row.reporter.createdAt },
    row.now,
  );
  // index: reports_reporter_target_key
  const inserted = await tx.execute<{ id: string }>(
    sql`insert into reports (id, reporter_id, target_type, target_id, reason, note,
                             reporter_addr_hash, counts_toward_hide, status, created_at)
        values (${newId()}, ${row.reporter.userId}, ${row.targetType}, ${row.targetId},
                ${row.reason}, ${row.note}, ${row.addrHash}, ${counts}, 'open',
                ${row.now}::timestamptz)
        on conflict on constraint reports_reporter_target_key do nothing
        returning id`,
    'objects',
  );
  return inserted[0]?.id ?? null;
}
