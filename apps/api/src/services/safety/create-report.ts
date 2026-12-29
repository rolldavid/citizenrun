import { attachReportContext, lockItem, reports } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, newId } from '@citizenrun/shared';
import type {
  AdminAlertKind,
  ModeratedTextKind,
  ReportInput,
  ReportReason,
} from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { checkDailyLimit } from '../limits/daily-limits.ts';
import { resolveMessageReportTarget } from '../messages/report-context.ts';
import { normalizeSocialText } from '../moderation/normalize-text.ts';
import { applyReportHide, reportCountsTowardHide } from './report-hide.ts';
import type { ResolvedTarget } from './report-target.ts';
import { resolveReportTarget } from './report-target.ts';

// E-SAFE-01: one report per reporter and target, with the counting flag and the address hash
// (L-report-hide), the hold its reports may tip, one screen of reported public text per item per
// 24 hours (CTL-58), and the immediate admin alerts (D-352). A message or conversation report is
// stored against a message with a copy of the messages around it (L-report-context), hides nothing
// and is never screened. The note, the copied messages and the address hash are never logged, and
// the hash is never returned.

/** The reporter and the account age the daily limit and the counting flag read. */
export type Reporter = { userId: string; createdAt: Date };

// CTL-58: reports on one item enqueue at most one screen in this window.
const SCREEN_THROTTLE_SECONDS = 86_400;

// D-352: the reasons that alert every admin at once, with the alert kind each raises.
const URGENT_ALERTS: Partial<Record<ReportReason, AdminAlertKind>> = {
  child_safety: 'child_safety_report',
  intimate_image: 'intimate_image_report',
  threat: 'threat_report',
};

async function existingReport(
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

/** The screen of reported public text, when the item is still live and holds text. */
function screenOf(
  target: ResolvedTarget,
  hidden: boolean,
): { kind: ModeratedTextKind; targetId: string } | null {
  switch (target.type) {
    case 'post':
      // The words of its slides are read with the caption (D-1084).
      return (target.caption !== null || target.hasSlides) && !hidden
        ? { kind: 'caption', targetId: target.id }
        : null;
    case 'comment':
      return hidden ? null : { kind: 'comment', targetId: target.id };
    case 'user':
      return target.hasScreenableBio ? { kind: 'bio', targetId: target.id } : null;
    case 'person':
    case 'declaration':
    case 'candidacy':
      // No screened text.
      return null;
    default:
      return null;
  }
}

type ReportResult = { created: boolean; id: string };

/** The admin alert of an urgent reason, at once and with the report id only (D-352). */
async function enqueueUrgentAlert(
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
async function insertReportRow(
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

/**
 * E-SAFE-01 for a message or conversation (L-report-context): the resolution, the repeat check,
 * the daily limit, the insert and the copy of the messages, all in one transaction, so a
 * concurrent clear cannot move the window between the check and the copy. Nothing is hidden and
 * nothing is screened; only the urgent alert is enqueued.
 */
async function createMessageReport(
  deps: Deps,
  viewer: Reporter,
  body: ReportInput & { targetType: 'message' | 'conversation' },
  addrHash: string | null,
  now: Date,
): Promise<ReportResult> {
  const note = normalizeSocialText(body.note);
  return deps.db.transaction(async (tx) => {
    const target = await resolveMessageReportTarget(tx, {
      reporterId: viewer.userId,
      targetType: body.targetType,
      targetId: body.targetId,
    });
    // The repeat check uses the stored target: a conversation report is stored against a message.
    const stored = { type: body.targetType, id: target.storedTargetId };
    const existing = await existingReport(tx, viewer.userId, stored);
    if (existing !== null) {
      return { created: false, id: existing };
    }
    const allowed = await checkDailyLimit(tx, 'reports', viewer, now);
    if (!allowed.ok) {
      throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
    }
    const reportId = await insertReportRow(tx, {
      reporter: viewer,
      targetType: stored.type,
      targetId: stored.id,
      reason: body.reason,
      note,
      addrHash,
      now,
    });
    if (reportId === null) {
      // A concurrent report of the same target won the race; it is committed, so it is read here.
      const raced = await existingReport(tx, viewer.userId, stored);
      if (raced === null) {
        throw new Error('A report insert conflicted with no stored report.');
      }
      return { created: false, id: raced };
    }
    await attachReportContext(tx, {
      reportId,
      reporterId: viewer.userId,
      conversationId: target.conversationId,
      anchorMessageId: target.storedTargetId,
      kind: target.kind,
    });
    await enqueueUrgentAlert(deps, tx, body.reason, reportId);
    return { created: true, id: reportId };
  });
}

/** E-SAFE-01: stores the report, or answers the reporter's existing one for the same target. */
export async function createReport(
  deps: Deps,
  viewer: Reporter,
  body: ReportInput,
  addrHash: string | null,
): Promise<ReportResult> {
  const now = deps.clock.now();
  const { targetType } = body;
  if (targetType === 'message' || targetType === 'conversation') {
    return createMessageReport(deps, viewer, { ...body, targetType }, addrHash, now);
  }
  const target = await resolveReportTarget(deps.db, viewer.userId, {
    targetType,
    targetId: body.targetId,
  });

  const existing = await existingReport(deps.db, viewer.userId, target);
  if (existing !== null) {
    return { created: false, id: existing };
  }

  const note = normalizeSocialText(body.note);
  const allowed = await checkDailyLimit(deps.db, 'reports', viewer, now);
  if (!allowed.ok) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
  }

  const enqueue = enqueueOf(deps);
  const id = await deps.db.transaction(async (tx) => {
    // The item first, so that no deletion takes it away from under the report.
    if (
      (target.type === 'post' || target.type === 'comment') &&
      !(await lockItem(tx, { type: target.type, id: target.id }))
    ) {
      throw new ApiError('not_found');
    }
    const reportId = await insertReportRow(tx, {
      reporter: viewer,
      targetType: target.type,
      targetId: target.id,
      reason: body.reason,
      note,
      addrHash,
      now,
    });
    if (reportId === null) {
      // A concurrent report of the same target won the race.
      return null;
    }

    let hidden = false;
    if (target.type === 'post' || target.type === 'comment') {
      hidden = await applyReportHide(tx, deps, {
        targetType: target.type,
        targetId: target.id,
        reason: body.reason,
        hasMedia: target.type === 'post' && target.hasMedia,
        now,
      });
    }

    const screen = screenOf(target, hidden);
    if (screen !== null) {
      await enqueue(
        'moderate.text',
        { ...screen, reason: 'report' },
        {
          tx,
          throttle: {
            seconds: SCREEN_THROTTLE_SECONDS,
            key: `moderate.text:report:${screen.kind}:${screen.targetId}`,
          },
        },
      );
    }

    await enqueueUrgentAlert(deps, tx, body.reason, reportId);
    return reportId;
  });

  if (id === null) {
    const raced = await existingReport(deps.db, viewer.userId, target);
    if (raced === null) {
      throw new Error('A report insert conflicted with no stored report.');
    }
    return { created: false, id: raced };
  }
  return { created: true, id };
}
