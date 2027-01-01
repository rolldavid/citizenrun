import {
  ReportTargetGoneError,
  attachReportContext,
  attachReportedProfile,
  lockItem,
} from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { ModeratedTextKind, ReportInput, ReportReason } from '@citizenrun/shared';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { checkDailyLimit, countInTurn } from '../limits/daily-limits.ts';
import { resolveMessageReportTarget } from '../messages/report-context.ts';
import { normalizeSocialText } from '../moderation/normalize-text.ts';
import { applyReportHide } from './report-hide.ts';
import { createRoomReport } from './report-room.ts';
import { enqueueUrgentAlert, existingReport, insertReportRow } from './report-row.ts';
import type { ReportResult, Reporter } from './report-row.ts';
import type { ResolvedTarget } from './report-target.ts';
import { resolveReportTarget } from './report-target.ts';

// E-SAFE-01: one report per reporter and target, with the counting flag and the address hash
// (L-report-hide), the hold its reports may tip, one screen of reported public text per item per
// 24 hours (CTL-58), and the immediate admin alerts (D-352). A message or conversation report is
// stored against a message with a copy of the messages around it (L-report-context), hides nothing
// and is never screened. A report on a profile is stored with a copy of what the reporter is shown of
// it. A report on a room or its message is report-room.ts's. The note, the copies and the address hash
// are never logged, and the hash is never returned.

// CTL-58: reports on one item enqueue at most one screen in this window.
const SCREEN_THROTTLE_SECONDS = 86_400;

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

/**
 * E-SAFE-01 for a message or conversation (L-report-context): the resolution, the repeat check,
 * the daily limit, the insert and the copy of the messages, all in one transaction, so a
 * concurrent clear cannot move the window between the check and the copy. Nothing is hidden and
 * nothing is screened; only the urgent alert is enqueued. 404 when the chat went meanwhile.
 */
async function createMessageReport(
  deps: Deps,
  viewer: Reporter,
  body: ReportInput & { targetType: 'message' | 'conversation' },
  addrHash: string | null,
  now: Date,
): Promise<ReportResult> {
  const note = normalizeSocialText(body.note);
  const made = deps.db.transaction(async (tx) => {
    await countInTurn(tx, viewer.userId);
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
  return made.catch((error: unknown) => {
    throw error instanceof ReportTargetGoneError ? new ApiError('not_found') : error;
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
  if (targetType === 'room_message' || targetType === 'room') {
    return createRoomReport(deps, viewer, { ...body, targetType }, addrHash, now);
  }
  const target = await resolveReportTarget(deps.db, viewer.userId, {
    targetType,
    targetId: body.targetId,
  });

  const said = { reason: body.reason, note: normalizeSocialText(body.note) };
  return storeReport(deps, viewer, { target, said, addrHash, now });
}

/** The report on an item or an account that the reporter was found to be shown. */
export async function storeReport(
  deps: Deps,
  viewer: Reporter,
  input: {
    target: ResolvedTarget;
    said: { reason: ReportReason; note: string | null };
    addrHash: string | null;
    now: Date;
  },
): Promise<ReportResult> {
  const { target, said, addrHash, now } = input;
  const existing = await existingReport(deps.db, viewer.userId, target);
  if (existing !== null) {
    return { created: false, id: existing };
  }

  const enqueue = enqueueOf(deps);
  const made = deps.db.transaction(async (tx) => {
    // The person before the item, as a deletion takes them.
    await countInTurn(tx, viewer.userId);
    if ((await existingReport(tx, viewer.userId, target)) !== null) {
      return null;
    }
    const allowed = await checkDailyLimit(tx, 'reports', viewer, now);
    if (!allowed.ok) {
      throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
    }
    // No deletion takes the item away from under the report.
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
      ...said,
      addrHash,
      now,
    });
    if (reportId === null) {
      // A concurrent report of the same target won the race.
      return null;
    }
    if (target.type === 'user') {
      await attachReportedProfile(tx, { reportId, userId: target.id });
    }

    let hidden = false;
    if (target.type === 'post' || target.type === 'comment') {
      hidden = await applyReportHide(tx, deps, {
        targetType: target.type,
        targetId: target.id,
        reason: said.reason,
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

    await enqueueUrgentAlert(deps, tx, said.reason, reportId);
    return reportId;
  });
  const id = await made.catch((error: unknown) => {
    throw error instanceof ReportTargetGoneError ? new ApiError('not_found') : error;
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
