import {
  attachRoomReportContext,
  lockRoom,
  readDiscussionRecords,
  readRecordRooms,
  subjectKey,
} from '@citizenrun/db';
import type { DiscussionSubjectRef, Tx } from '@citizenrun/db';
import { ApiError, DISCUSS_LOCK_MS } from '@citizenrun/shared';
import type { ReportDiscussionBody, ReportInput, ReportReason } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { checkDailyLimit, countInTurn } from '../limits/daily-limits.ts';
import { normalizeSocialText } from '../moderation/normalize-text.ts';
import { roomIdOf } from '../rooms/doors.ts';
import { atRoom, roomTransaction } from '../rooms/enter.ts';
import { roomGateOf } from '../rooms/gate.ts';
import { openAsMember } from '../rooms/member.ts';
import { roomOfMessage } from '../rooms/messages.ts';
import { discussionSubject } from '../rooms/subjects.ts';
import { applyRoomMessageHide } from './report-hide.ts';
import { enqueueUrgentAlert, existingReport, insertReportRow } from './report-row.ts';
import type { ReportResult, Reporter } from './report-row.ts';

// Reports on a room and on its messages. A member reports what they can read, with a copy of the
// messages around it. Anybody signed in reports the discussion of a public record from its page and
// learns nothing about it: not whether there is a room, nor what became of it.

type Report = { reason: ReportReason; note: string | null; addrHash: string | null; now: Date };

/** The row of a new report under the reporter's daily limit, or the one they made before. It is their turn. */
export async function storeRoomReport(
  tx: Tx,
  reporter: Reporter,
  target: { type: 'room_message' | 'room'; id: string },
  report: Report,
): Promise<ReportResult> {
  const before = await existingReport(tx, reporter.userId, target);
  if (before !== null) {
    return { created: false, id: before };
  }
  const allowed = await checkDailyLimit(tx, 'reports', reporter, report.now);
  if (!allowed.ok) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
  }
  const { type: targetType, id: targetId } = target;
  const id = await insertReportRow(tx, { reporter, targetType, targetId, ...report });
  if (id !== null) {
    return { created: true, id };
  }
  // The same person's other request was first; it is committed, so it is read here.
  const raced = await existingReport(tx, reporter.userId, target);
  if (raced === null) {
    throw new Error('A report insert conflicted with no stored report.');
  }
  return { created: false, id: raced };
}

/**
 * The reported message as it stands under the lock of its room: one that others could read at some time
 * and whose text is still there. One held or taken back since then can be reported too.
 */
async function reportedMessage(
  tx: Tx,
  input: { messageId: string; roomId: string; reporterId: string; floor: number },
): Promise<{ position: number; hasMedia: boolean }> {
  // index: room_messages_pkey, chat_attachments_room_message_id_key
  const [row] = await tx.execute<{ position: string; own: boolean; hasMedia: boolean }>(
    sql`select m.position, m.sender_id = ${input.reporterId}::uuid as own,
               exists (select 1 from chat_attachments a
                       where a.room_message_id = m.id and a.state = 'ready') as "hasMedia"
        from room_messages m
        where m.id = ${input.messageId}::uuid and m.room_id = ${input.roomId}::uuid
          and m.position > ${input.floor} and m.sender_id is not null
          and (m.sent_revision is not null or m.sender_id = ${input.reporterId}::uuid)
          and m.purged_at is null`,
    'objects',
  );
  if (row === undefined) {
    throw new ApiError('not_found');
  }
  if (row.own) {
    throw new ApiError('cannot_report_self');
  }
  return { position: Number(row.position), hasMedia: row.hasMedia };
}

/** E-SAFE-01 for a message of a room, or the room itself, by one of its members. */
export async function createRoomReport(
  deps: Deps,
  reporter: Reporter,
  body: ReportInput & { targetType: 'room_message' | 'room' },
  addrHash: string | null,
  now: Date,
): Promise<ReportResult> {
  const { targetType, targetId, reason } = body;
  const reporterId = reporter.userId;
  const ofMessage = targetType === 'room_message';
  const named = ofMessage ? await roomOfMessage(deps.db, targetId) : targetId;
  if (named === null) {
    throw new ApiError('not_found');
  }
  const report: Report = { reason, note: normalizeSocialText(body.note), addrHash, now };
  // Like every other change of a room, in the line of the room.
  return atRoom(deps, 'other', roomGateOf(deps.db).ofRoom(named), async () => {
    const { id: roomId, facts } = await openAsMember(deps, {
      viewerId: reporterId,
      id: named,
      now,
    });
    const { floor } = facts;
    return roomTransaction(deps, DISCUSS_LOCK_MS, async (tx) => {
      await countInTurn(tx, reporterId);
      await lockRoom(tx, roomId);
      const message = ofMessage
        ? await reportedMessage(tx, { messageId: targetId, roomId, reporterId, floor })
        : null;
      const target = { type: targetType, id: ofMessage ? targetId : roomId };
      const stored = await storeRoomReport(tx, reporter, target, report);
      if (!stored.created) {
        return stored;
      }
      const reportId = stored.id;
      await attachRoomReportContext(tx, { reportId, roomId, floor, anchor: message });
      if (message !== null) {
        const { hasMedia } = message;
        await applyRoomMessageHide(tx, deps, {
          messageId: targetId,
          roomId,
          reportId,
          reason,
          hasMedia,
          now,
        });
      }
      await enqueueUrgentAlert(deps, tx, reason, reportId);
      return stored;
    });
  });
}

/**
 * A report on the discussion of a public record, from outside of it. Without a room it is stored under
 * the id of the record, so that it counts on the daily limit as any other and nothing tells the two
 * apart. 404 only for a record without a public page.
 */
export async function reportDiscussion(
  deps: Deps,
  reporter: Reporter,
  input: { subject: DiscussionSubjectRef; body: ReportDiscussionBody; addrHash: string | null },
): Promise<void> {
  const { subject, body, addrHash } = input;
  const now = deps.clock.now();
  const record = (await readDiscussionRecords(deps.db, [subject], now)).get(subjectKey(subject));
  if (record === undefined || (await discussionSubject(deps, record)) === null) {
    throw new ApiError('not_found');
  }
  const [room] = (await readRecordRooms(deps.db, [record])).get(subjectKey(record)) ?? [];
  const id = roomIdOf(room?.id ?? record.id);
  const { reason } = body;
  const report: Report = { reason, note: normalizeSocialText(body.note), addrHash, now };
  await deps.db.transaction(async (tx) => {
    await countInTurn(tx, reporter.userId);
    const stored = await storeRoomReport(tx, reporter, { type: 'room', id }, report);
    if (stored.created) {
      await enqueueUrgentAlert(deps, tx, reason, stored.id);
    }
  });
}
