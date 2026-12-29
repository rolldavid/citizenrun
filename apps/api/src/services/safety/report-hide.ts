import { holdReportedRoomMessage, moderationFlags, reports } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { ReportReasonSchema, autoHide, countsTowardHide, newId } from '@citizenrun/shared';
import type { OpenReport, ReportReason } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { rankedDelta } from '../limits/ranked.ts';

// L-report-hide: whether a report counts, decided once at insert, and the hold of a post, a comment
// or a message of a room that its open reports tip, decided by L-auto-hide (D-484). This file keeps no threshold
// of its own.

/** Step 1: whether a new report counts toward hiding, decided once at insert. */
export async function reportCountsTowardHide(
  tx: Tx,
  reporter: { id: string; createdAt: Date },
  now: Date,
): Promise<boolean> {
  // index: reports_reporter_target_key (reporter prefix)
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(reports)
    .where(
      and(
        eq(reports.reporterId, reporter.id),
        eq(reports.status, 'dismissed'),
        sql`${reports.decidedAt} > ${now}::timestamptz - interval '30 days'`,
      ),
    );
  return countsTowardHide(reporter.createdAt, row?.n ?? 0, now);
}

async function openReportsOf(
  tx: Tx,
  targetType: 'post' | 'comment' | 'room_message',
  targetId: string,
): Promise<OpenReport[]> {
  // index: reports_target
  const rows = await tx
    .select({
      reason: reports.reason,
      countsTowardHide: reports.countsTowardHide,
      reporterAddrHash: reports.reporterAddrHash,
    })
    .from(reports)
    .where(
      and(
        eq(reports.targetType, targetType),
        eq(reports.targetId, targetId),
        eq(reports.status, 'open'),
      ),
    );
  return rows.map((row) => ({ ...row, reason: ReportReasonSchema.parse(row.reason) }));
}

/** Holds a live post; a held repost lowers its original's repost counters. False when it was not live. */
async function holdPost(tx: Tx, postId: string): Promise<boolean> {
  // index: posts primary key
  const held = await tx.execute<{
    repost_of: string | null;
    author_id: string;
    created_at: string;
  }>(
    sql`update posts set status = 'held' where id = ${postId} and status = 'live'
        returning repost_of, author_id, created_at::text as created_at`,
    'objects',
  );
  const row = held[0];
  if (row === undefined) {
    return false;
  }
  if (row.repost_of !== null) {
    // 02 T-posts: the original's repost counters count live reposts.
    // index: posts primary key; users_pkey
    await tx.execute(
      sql`update posts o
          set repost_count = o.repost_count - 1,
              ranked_repost_count = o.ranked_repost_count
                - ${rankedDelta(sql`${row.created_at}::timestamptz`, sql`u.created_at`)}
          from users u
          where o.id = ${row.repost_of} and u.id = ${row.author_id}`,
    );
  }
  return true;
}

/** Holds a live comment and lowers its post's comment counters. False when it was not live. */
async function holdComment(tx: Tx, commentId: string): Promise<boolean> {
  // index: comments primary key; posts primary key
  const held = await tx.execute<{ id: string }>(
    sql`with h as (
          update comments set status = 'held' where id = ${commentId} and status = 'live'
          returning post_id, author_id, created_at
        )
        update posts p
        set comment_count = p.comment_count - 1,
            ranked_comment_count = p.ranked_comment_count
              - ${rankedDelta(sql`h.created_at`, sql`u.created_at`)}
        from h join users u on u.id = h.author_id
        where p.id = h.post_id
        returning p.id`,
    'objects',
  );
  return held.length > 0;
}

/** Step 3 for a post or comment target, after the report row is inserted. True when the item was held now. */
export async function applyReportHide(
  tx: Tx,
  deps: Deps,
  input: {
    targetType: 'post' | 'comment';
    targetId: string;
    reason: ReportReason;
    hasMedia: boolean;
    now: Date;
  },
): Promise<boolean> {
  const { targetType, targetId, reason, now } = input;
  const openReports = await openReportsOf(tx, targetType, targetId);
  const hasMedia = targetType === 'post' && input.hasMedia;
  if (!autoHide({ type: targetType, hasMedia }, openReports).hide) {
    return false;
  }
  const held =
    targetType === 'post' ? await holdPost(tx, targetId) : await holdComment(tx, targetId);
  if (!held) {
    return false;
  }
  await tx.insert(moderationFlags).values({
    id: newId(),
    targetType,
    targetId,
    field: targetType === 'post' ? 'caption' : null,
    source: 'reports',
    // The reason of the report whose insert tipped the hold.
    label: reason,
    verdict: 'hold',
    createdAt: now,
  });
  await enqueueOf(deps)(
    'notify.event',
    { event: 'admin_alert', kind: 'auto_hidden', subjectType: targetType, subjectId: targetId },
    { tx },
  );
  return true;
}

/** Step 3 for a message of a room: held for the review, with one alert that names the report. */
export async function applyRoomMessageHide(
  tx: Tx,
  deps: Deps,
  input: {
    messageId: string;
    roomId: string;
    reportId: string;
    reason: ReportReason;
    hasMedia: boolean;
    now: Date;
  },
): Promise<void> {
  const { messageId, roomId, reportId, reason, hasMedia, now } = input;
  const openReports = await openReportsOf(tx, 'room_message', messageId);
  if (
    autoHide({ type: 'room_message', hasMedia }, openReports).hide &&
    (await holdReportedRoomMessage(tx, { messageId, roomId, reason, now }))
  ) {
    await enqueueOf(deps)(
      'notify.event',
      { event: 'admin_alert', kind: 'auto_hidden', subjectType: 'report', subjectId: reportId },
      { tx },
    );
  }
}
