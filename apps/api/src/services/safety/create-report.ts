import { reports } from '@citizenrun/db';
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
import { normalizeSocialText } from '../moderation/normalize-text.ts';
import { applyReportHide, reportCountsTowardHide } from './report-hide.ts';
import type { ResolvedTarget } from './report-target.ts';
import { resolveReportTarget } from './report-target.ts';

// E-SAFE-01: one report per reporter and target, with the counting flag and the address hash
// (L-report-hide), the hold its reports may tip, one screen of reported public text per item per
// 24 hours (CTL-58), and the immediate admin alerts (D-352). The note and the address hash are
// never logged, and the hash is never returned.

/** The reporter and the account age the daily limit and the counting flag read. */
export type Reporter = { userId: string; createdAt: Date };

// CTL-58: reports on one item enqueue at most one screen in this window.
const SCREEN_THROTTLE_SECONDS = 86_400;

// D-352, R-133: the reasons that alert every admin at once, with the alert kind each raises.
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
      return target.caption !== null && !hidden ? { kind: 'caption', targetId: target.id } : null;
    case 'comment':
      return hidden ? null : { kind: 'comment', targetId: target.id };
    case 'user':
      return target.hasScreenableBio ? { kind: 'bio', targetId: target.id } : null;
    case 'person':
    case 'declaration':
      // No screened text.
      return null;
    default:
      return null;
  }
}

/** E-SAFE-01: stores the report, or answers the reporter's existing one for the same target. */
export async function createReport(
  deps: Deps,
  viewer: Reporter,
  body: ReportInput,
  addrHash: string | null,
): Promise<{ created: boolean; id: string }> {
  const now = deps.clock.now();
  const target = await resolveReportTarget(deps.db, viewer.userId, body);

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
    const counts = await reportCountsTowardHide(
      tx,
      { id: viewer.userId, createdAt: viewer.createdAt },
      now,
    );
    // index: reports_reporter_target_key
    const inserted = await tx.execute<{ id: string }>(
      sql`insert into reports (id, reporter_id, target_type, target_id, reason, note, context,
                               reporter_addr_hash, counts_toward_hide, status, created_at)
          values (${newId()}, ${viewer.userId}, ${target.type}, ${target.id}, ${body.reason},
                  ${note}, null, ${addrHash}, ${counts}, 'open', ${now}::timestamptz)
          on conflict on constraint reports_reporter_target_key do nothing
          returning id`,
      'objects',
    );
    const reportId = inserted[0]?.id;
    if (reportId === undefined) {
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

    const alert = URGENT_ALERTS[body.reason];
    if (alert !== undefined) {
      await enqueue(
        'notify.event',
        { event: 'admin_alert', kind: alert, subjectType: 'report', subjectId: reportId },
        { tx },
      );
    }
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
