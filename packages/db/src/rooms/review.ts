import {
  DISCUSSION_MEMBER_LIMIT,
  GROUP_MEMBER_LIMIT,
  REPORTED_OBJECT_KEEP_DAYS,
} from '@citizenrun/shared';
import type { ReportReason, RoomReportContext } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { insertAdminAction } from '../admin-actions.ts';
import type { Db, Tx } from '../client.ts';
import { emitEvent } from '../realtime.ts';
import { readRoomReportContext, selectHeldRoomMessages } from '../room-body-review.ts';
import type { HeldRoomMessage } from '../room-body-review.ts';
import { isoInstant, readRoomNames } from '../room-body.ts';
import { emitRoomChange } from './live.ts';
import { shownByRoomReport } from './report-copies.ts';
import type { AdminCall } from './sanctions.ts';
import { changeRoomMessage, lockRoom, takeAwayRoomMessage } from './send.ts';
import { readDiscussionRecords, readRecordRooms, subjectKey, uuidArray } from './subjects.ts';
import type { DiscussionSubjectRef } from './subjects.ts';

// What the platform sees and does in the rooms, for the admin app alone. Text is opened only by a
// report, a held message or a legal hold, and each opening and each change writes its admin_actions row
// in the caller's transaction, by ids and never with a word of a message or the name of a group.

type RoomState = 'open' | 'read_only' | 'archived' | 'hidden';

/** The facts of a room, without any text of its members. */
export type FoundRoom = {
  id: string;
  kind: 'discussion' | 'group';
  /** The record of a discussion; null for a group. */
  subject: DiscussionSubjectRef | null;
  state: RoomState;
  slowModeSeconds: number;
  activeCount: number;
  memberLimit: number;
  createdAt: string;
  lastMessageAt: string | null;
  openReports: number;
  heldMessages: number;
};

export type RoomForReview = FoundRoom & {
  /** Of a group that a report, a held message or a legal hold leads to; null otherwise. */
  group: {
    name: string;
    members: { ref: string; userId: string; role: 'owner' | 'admin' | 'member' }[];
  } | null;
};

function at(date: Date): SQL {
  return sql`${date.toISOString()}::timestamptz`;
}

type FoundRow = Omit<FoundRoom, 'subject'> & {
  subjectKind: 'office' | 'person' | null;
  subjectId: string | null;
};

async function readRooms(db: Db | Tx, ids: readonly string[]): Promise<FoundRoom[]> {
  // An admin's rare read of at most a few rooms.
  // index: rooms_pkey, room_seats_pkey, reports_target, room_messages_held, room_messages_position
  const rows = await db.execute<FoundRow>(
    sql`select r.id, r.kind, r.subject_kind as "subjectKind", r.subject_id as "subjectId", r.state,
               r.slow_mode_seconds as "slowModeSeconds", s.active_count as "activeCount",
               s.member_limit as "memberLimit", ${isoInstant(sql`r.created_at`)} as "createdAt",
               ${isoInstant(sql`r.last_message_at`)} as "lastMessageAt",
               (select count(*)::int from reports p where p.status = 'open' and (
                  (p.target_type = 'room' and p.target_id = r.id)
                  or (p.target_type = 'room_message' and exists (
                        select 1 from room_messages x where x.id = p.target_id and x.room_id = r.id))))
                 as "openReports",
               (select count(*)::int from room_messages m
                where m.room_id = r.id and m.status = 'held' and m.deleted_at is null)
                 as "heldMessages"
        from unnest(${uuidArray(ids)}) with ordinality as w (id, place)
        join rooms r on r.id = w.id join room_seats s on s.room_id = r.id
        order by w.place`,
    'objects',
  );
  return rows.map(({ subjectKind, subjectId, ...row }) => ({
    ...row,
    subject:
      subjectKind === null || subjectId === null ? null : { kind: subjectKind, id: subjectId },
  }));
}

/**
 * The rooms of a public record, the one that stands for it first, or one room by its id. A group is
 * found by its id alone, and without its name.
 */
export async function findRooms(
  db: Db | Tx,
  by: { subject: DiscussionSubjectRef; now: Date } | { roomId: string },
): Promise<FoundRoom[]> {
  if ('roomId' in by) {
    return readRooms(db, [by.roomId]);
  }
  const { subject, now } = by;
  const record = (await readDiscussionRecords(db, [subject], now)).get(subjectKey(subject));
  if (record === undefined) {
    return [];
  }
  const rooms = (await readRecordRooms(db, [record])).get(subjectKey(record)) ?? [];
  return rooms.length === 0
    ? []
    : readRooms(
        db,
        rooms.map(({ id }) => id),
      );
}

/**
 * Whether a report, a held message or a legal hold leads to this room. A report does while it is open,
 * and for as long after its decision as what it is about is kept.
 */
async function isLedTo(tx: Tx, roomId: string, now: Date): Promise<boolean> {
  const counts = sql`(p.status = 'open'
    or p.decided_at > ${at(now)} - make_interval(days => ${REPORTED_OBJECT_KEEP_DAYS}))`;
  // index: reports_target, room_messages_held, legal_holds_target, room_messages_pkey
  const [row] = await tx.execute<{ led: boolean }>(
    sql`select exists (select 1 from reports p
                       where p.target_type = 'room' and p.target_id = ${roomId}::uuid and ${counts})
            or exists (select 1 from reports p join room_messages m on m.id = p.target_id
                       where p.target_type = 'room_message' and m.room_id = ${roomId}::uuid
                         and ${counts})
            or exists (select 1 from room_messages m
                       where m.room_id = ${roomId}::uuid and m.status = 'held'
                         and m.deleted_at is null)
            or exists (select 1 from legal_holds h
                       where h.status = 'active' and (
                         (h.target_type = 'room' and h.target_id = ${roomId}::uuid)
                         or (h.target_type = 'room_message' and exists (
                               select 1 from room_messages m
                               where m.id = h.target_id and m.room_id = ${roomId}::uuid)))) as led`,
    'objects',
  );
  return row?.led === true;
}

/** One room as a reviewer sees it. A discussion never lists its members, only how many there are. */
export async function roomForReview(
  tx: Tx,
  admin: Pick<AdminCall, 'adminId' | 'now'>,
  roomId: string,
): Promise<RoomForReview | null> {
  const [room] = await readRooms(tx, [roomId]);
  if (room === undefined) {
    return null;
  }
  if (room.kind === 'discussion' || !(await isLedTo(tx, roomId, admin.now))) {
    return { ...room, group: null };
  }
  const name = (await readRoomNames(tx, [roomId])).get(room.id) ?? '';
  // index: room_members_room
  const members = await tx.execute<{
    ref: string;
    userId: string;
    role: 'owner' | 'admin' | 'member';
  }>(
    sql`select ref, user_id as "userId", role from room_members
        where room_id = ${roomId}::uuid and status = 'active'
        order by role_since, user_id limit ${GROUP_MEMBER_LIMIT}`,
    'objects',
  );
  await insertAdminAction(tx, {
    adminId: admin.adminId,
    action: 'room.view',
    target: { type: 'room', id: room.id },
  });
  return { ...room, group: { name, members } };
}

/** The messages copied into a report on a room or on one of its messages; null when it has none. */
export async function roomReportContext(
  tx: Tx,
  admin: Pick<AdminCall, 'adminId'>,
  reportId: string,
): Promise<RoomReportContext | null> {
  const context = await readRoomReportContext(tx, reportId);
  if (context !== null) {
    await insertAdminAction(tx, {
      adminId: admin.adminId,
      action: 'report.view',
      target: { type: 'report', id: reportId },
    });
  }
  return context;
}

/** The messages that wait to be looked at, the oldest first, of all rooms or of one. */
export async function listHeldRoomMessages(
  tx: Tx,
  admin: Pick<AdminCall, 'adminId'>,
  input: { roomId: string | null; after: string | null; limit: number },
): Promise<HeldRoomMessage[]> {
  const held = await selectHeldRoomMessages(tx, input);
  const [first] = held;
  if (first !== undefined) {
    await insertAdminAction(tx, {
      adminId: admin.adminId,
      action: 'room_message.view',
      target: { type: 'room_message', id: first.id, message_ids: held.map(({ id }) => id) },
    });
  }
  return held;
}

type MessageState = {
  roomId: string;
  status: 'processing' | 'sent' | 'held' | 'blocked';
  removedBy: 'author' | 'group_admin' | 'platform' | null;
  whole: boolean;
  wasShown: boolean;
  isReply: boolean;
};

/** Holds the room of a message and reads how the message stands. Null when there is none. */
async function lockMessage(tx: Tx, messageId: string): Promise<MessageState | null> {
  // index: room_messages_pkey
  const [where] = await tx.execute<{ roomId: string }>(
    sql`select room_id as "roomId" from room_messages where id = ${messageId}::uuid`,
    'objects',
  );
  if (where === undefined) {
    return null;
  }
  await lockRoom(tx, where.roomId);
  // index: room_messages_pkey, chat_attachments_room_message_id_key, legal_holds_target
  const [row] = await tx.execute<MessageState>(
    sql`select m.room_id as "roomId", m.status, m.removed_by as "removedBy",
               m.purged_at is null and m.sender_id is not null and not exists (
                 select 1 from chat_attachments a
                 where a.room_message_id = m.id and a.object_deleted_at is not null)
               and not exists (
                 select 1 from legal_holds h
                 where h.status = 'active' and h.target_type = 'room_message'
                   and h.target_id = m.id) as whole,
               m.sent_revision is not null as "wasShown", m.reply_to_id is not null as "isReply"
        from room_messages m where m.id = ${messageId}::uuid`,
    'objects',
  );
  return row ?? null;
}

/**
 * Of these reports the open ones on a message, dismissed: whoever made one hears what they hear of any
 * report that is dismissed, and only a report made after this counts again. One that is being decided
 * just now is left to that decision.
 */
async function dismissReports(
  tx: Tx,
  admin: AdminCall,
  messageId: string,
  reportIds: readonly string[],
): Promise<string[]> {
  // index: reports_pkey
  const dismissed = await tx.execute<{ id: string }>(
    sql`update reports
        set status = 'dismissed', decided_by = ${admin.adminId}::uuid, decided_at = ${at(admin.now)},
            reporter_addr_hash = null
        where id in (
          select id from reports
          where id = any(${uuidArray(reportIds)}) and target_type = 'room_message'
            and target_id = ${messageId}::uuid and status = 'open'
          for update skip locked)
        returning id`,
    'objects',
  );
  const ids = dismissed.map(({ id }) => id).sort();
  for (const reportId of ids) {
    await admin.enqueue('notify.event', { event: 'report_decided', reportId }, { tx });
  }
  return ids;
}

async function hasOpenReport(tx: Tx, messageId: string): Promise<boolean> {
  // index: reports_target
  const [row] = await tx.execute<{ open: boolean }>(
    sql`select exists (
          select 1 from reports
          where target_type = 'room_message' and target_id = ${messageId}::uuid and status = 'open')
          as open`,
    'objects',
  );
  return row?.open === true;
}

/**
 * Closes these reports on a held message, the ones the admin has seen, and shows the message to the
 * room at the place it was sent, with its flags settled. `still_reported`: another report on it is
 * open, such as one that came while the admin was looking. The named ones are closed all the same, and
 * the message stays held with its flags. `not_held` and `not_found` change nothing, reports included.
 */
export async function releaseRoomMessage(
  tx: Tx,
  admin: AdminCall,
  input: { messageId: string; reportIds: readonly string[] },
): Promise<'released' | 'still_reported' | 'not_held' | 'not_found'> {
  const { adminId, now, enqueue } = admin;
  const { messageId } = input;
  // The reports before the room, as a decision on one of them takes them. index: reports_target
  await tx.execute<never>(
    sql`select 1 from reports
        where target_type = 'room_message' and target_id = ${messageId}::uuid and status = 'open'
        order by id for update`,
  );
  const message = await lockMessage(tx, messageId);
  if (message === null) {
    return 'not_found';
  }
  const { roomId } = message;
  if (message.status !== 'held' || message.removedBy !== null) {
    return 'not_held';
  }
  const reportIds = await dismissReports(tx, admin, messageId, input.reportIds);
  // A report is stored under the lock of the room, so none comes in after this.
  if (await hasOpenReport(tx, messageId)) {
    const [first] = reportIds;
    if (first !== undefined) {
      await insertAdminAction(tx, {
        adminId,
        action: 'report.decide',
        target: {
          type: 'report',
          id: first,
          target_type: 'room_message',
          target_id: messageId,
          report_ids: reportIds,
          outcome: 'dismiss',
        },
      });
    }
    return 'still_reported';
  }
  await changeRoomMessage(tx, {
    messageId,
    roomId,
    set: sql`status = 'sent', sent_revision = coalesce(m.sent_revision, r.revision + 1)`,
    when: sql`m.status = 'held' and m.deleted_at is null`,
    now,
  });
  // index: moderation_flags_target
  await tx.execute<never>(
    sql`update moderation_flags
        set resolved_at = ${at(now)}, resolved_by = ${adminId}::uuid, resolution = 'released'
        where target_type = 'room_message' and target_id = ${messageId}::uuid
          and resolved_at is null`,
  );
  // index: room_members_pkey, room_messages_pkey
  await tx.execute<never>(
    sql`update room_members me set last_visible_at = greatest(me.last_visible_at, m.posted_at)
        from room_messages m
        where m.id = ${messageId}::uuid and me.room_id = m.room_id and me.user_id = m.sender_id`,
  );
  await insertAdminAction(tx, {
    adminId,
    action: 'room_message.release',
    target: { type: 'room_message', id: messageId, room_id: roomId, report_ids: reportIds },
  });
  if (!message.wasShown && message.isReply) {
    await enqueue('notify.event', { event: 'room_reply', messageId }, { tx });
  }
  return 'released';
}

/** Takes a message away for the whole room. Whoever decides it tells the author, or keeps silent. */
export async function removeRoomMessage(
  tx: Tx,
  admin: AdminCall,
  input: { messageId: string; reason: ReportReason; note?: string | null },
): Promise<'removed' | 'already_removed' | 'not_found'> {
  const { adminId, now, enqueue } = admin;
  const { messageId, reason, note = null } = input;
  const message = await lockMessage(tx, messageId);
  if (message === null) {
    return 'not_found';
  }
  const { roomId } = message;
  if (!(await takeAwayRoomMessage(tx, { messageId, roomId, by: 'platform', adminId, now }))) {
    return 'already_removed';
  }
  const adminActionId = await insertAdminAction(tx, {
    adminId,
    action: 'room_message.remove',
    target: { type: 'room_message', id: messageId, room_id: roomId, reason, note },
  });
  await enqueue(
    'replay.log',
    { kind: 'room_message_removed', targetId: messageId, adminActionId, reason: null },
    { tx },
  );
  return 'removed';
}

/** Whether a report of child abuse is open on a message, or on its whole chat with a copy of it. */
async function isChildSafetyOpen(tx: Tx, messageId: string): Promise<boolean> {
  // index: room_messages_pkey, reports_target
  const [row] = await tx.execute<{ open: boolean }>(
    sql`select exists (
              select 1 from reports p
              where p.target_type = 'room_message' and p.target_id = m.id
                and p.reason = 'child_safety' and p.status = 'open')
            or exists (
              select 1 from reports p
              where ${shownByRoomReport(sql`p`, sql`m`)} and p.status = 'open') as open
        from room_messages m where m.id = ${messageId}::uuid`,
    'objects',
  );
  return row?.open === true;
}

/**
 * Shows a message again that the platform took away, as long as nothing of it was deleted. A decision
 * of an admin is refused while a report of child abuse shows it; one made before a restore is not.
 */
export async function bringBackRoomMessage(
  tx: Tx,
  input: { messageId: string; now: Date; decided: 'now' | 'before' },
): Promise<
  { roomId: string } | 'not_removed' | 'taken_back' | 'gone' | 'still_reported' | 'not_found'
> {
  const { messageId, now, decided } = input;
  const message = await lockMessage(tx, messageId);
  if (message === null) {
    return 'not_found';
  }
  const { roomId, removedBy, whole, status } = message;
  if (removedBy === null) {
    return 'not_removed';
  }
  if (removedBy !== 'platform') {
    return 'taken_back';
  }
  if (!whole || status === 'processing' || status === 'blocked') {
    return 'gone';
  }
  // A report is stored under the lock of the room, so none comes in after this.
  if (decided === 'now' && (await isChildSafetyOpen(tx, messageId))) {
    return 'still_reported';
  }
  await changeRoomMessage(tx, {
    messageId,
    roomId,
    set: sql`deleted_at = null, removed_by = null, status = 'sent',
             sent_revision = coalesce(m.sent_revision, r.revision + 1)`,
    when: sql`m.removed_by = 'platform'`,
    now,
  });
  return { roomId };
}

/**
 * Undoes a removal by the platform. `taken_back`: its author or an admin of the group took it away as
 * well, and that stands. `gone`: its text or its file is deleted, or a legal hold took it.
 * `still_reported`: a report of child abuse on it, or on the whole chat with a copy of it, is open.
 */
export async function restoreRoomMessage(
  tx: Tx,
  admin: AdminCall,
  messageId: string,
): Promise<'restored' | 'not_removed' | 'taken_back' | 'gone' | 'still_reported' | 'not_found'> {
  const { adminId, now, enqueue } = admin;
  const outcome = await bringBackRoomMessage(tx, { messageId, now, decided: 'now' });
  if (typeof outcome === 'string') {
    return outcome;
  }
  const adminActionId = await insertAdminAction(tx, {
    adminId,
    action: 'room_message.restore',
    target: { type: 'room_message', id: messageId, room_id: outcome.roomId },
  });
  await enqueue(
    'replay.log',
    { kind: 'room_message_restored', targetId: messageId, adminActionId, reason: null },
    { tx },
  );
  return 'restored';
}

/** Sets the state of a room. A room that was hidden is read anew by everybody once it is shown. */
export async function applyRoomState(
  tx: Tx,
  input: { roomId: string; state: RoomState; now: Date },
): Promise<{ from: RoomState } | 'unchanged' | 'no_owner' | 'not_found'> {
  const { roomId, state, now } = input;
  await lockRoom(tx, roomId);
  // index: rooms_pkey, room_members_owner
  const [room] = await tx.execute<{ state: RoomState; ownerless: boolean }>(
    sql`select r.state, r.kind = 'group' and not exists (
                 select 1 from room_members m
                 where m.room_id = r.id and m.role = 'owner' and m.status = 'active') as ownerless
        from rooms r where r.id = ${roomId}::uuid`,
    'objects',
  );
  if (room === undefined) {
    return 'not_found';
  }
  if (room.state === state) {
    return 'unchanged';
  }
  if (room.ownerless && (state === 'open' || state === 'read_only')) {
    return 'no_owner';
  }
  const reset = room.state === 'hidden';
  await tx.execute<never>(
    sql`update rooms set state = ${state}, revision = revision + 1, updated_at = ${at(now)},
          reset_revision = case when ${reset}::boolean then revision + 1 else reset_revision end
        where id = ${roomId}::uuid`,
  );
  if (state === 'hidden') {
    await emitEvent(tx, { t: 'room_shut', r: roomId });
  } else {
    await emitRoomChange(tx, roomId, { reset });
  }
  return { from: room.state };
}

/** Opens a room, lets it only be read, closes it, or hides it from everybody. */
export async function setRoomState(
  tx: Tx,
  admin: AdminCall,
  input: { roomId: string; state: RoomState; reason?: string | null },
): Promise<'set' | 'unchanged' | 'no_owner' | 'not_found'> {
  const { adminId, now, enqueue } = admin;
  const { roomId, state, reason = null } = input;
  const outcome = await applyRoomState(tx, { roomId, state, now });
  if (typeof outcome === 'string') {
    return outcome;
  }
  const adminActionId = await insertAdminAction(tx, {
    adminId,
    action: 'room.set_state',
    target: { type: 'room', id: roomId, state, from: outcome.from, reason },
  });
  await enqueue(
    'replay.log',
    { kind: 'room_state_set', targetId: roomId, adminActionId, reason: null },
    { tx },
  );
  return 'set';
}

/** Sets the pause between two messages of one person in a room, from none to an hour. */
export async function setSlowMode(
  tx: Tx,
  admin: Pick<AdminCall, 'adminId' | 'now'>,
  input: { roomId: string; seconds: number },
): Promise<'set' | 'unchanged' | 'not_found'> {
  const { roomId, seconds } = input;
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 3600) {
    throw new RangeError('The pause is from 0 to 3600 seconds.');
  }
  if (!(await lockRoom(tx, roomId))) {
    return 'not_found';
  }
  // index: rooms_pkey
  const set = await tx.execute<never>(
    sql`update rooms set slow_mode_seconds = ${seconds}, revision = revision + 1,
          updated_at = ${at(admin.now)}
        where id = ${roomId}::uuid and slow_mode_seconds <> ${seconds}`,
  );
  if ((set.rowCount ?? 0) === 0) {
    return 'unchanged';
  }
  await emitRoomChange(tx, roomId);
  await insertAdminAction(tx, {
    adminId: admin.adminId,
    action: 'room.set_slow_mode',
    target: { type: 'room', id: roomId, seconds },
  });
  return 'set';
}

/**
 * Sets how many a room holds, up to the most of its kind. Fewer than are in it takes nobody out; it
 * takes nobody new until there is room again.
 */
export async function setMemberLimit(
  tx: Tx,
  admin: Pick<AdminCall, 'adminId'>,
  input: { roomId: string; limit: number },
): Promise<'set' | 'unchanged' | 'not_found'> {
  const { roomId, limit } = input;
  // index: rooms_pkey, room_seats_pkey
  const [room] = await tx.execute<{ kind: 'discussion' | 'group'; limit: number }>(
    sql`select r.kind, s.member_limit as "limit" from room_seats s join rooms r on r.id = s.room_id
        where s.room_id = ${roomId}::uuid for no key update of s`,
    'objects',
  );
  if (room === undefined) {
    return 'not_found';
  }
  const most = room.kind === 'group' ? GROUP_MEMBER_LIMIT : DISCUSSION_MEMBER_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > most) {
    throw new RangeError('That many do not fit into a room of this kind.');
  }
  if (room.limit === limit) {
    return 'unchanged';
  }
  await tx.execute<never>(
    sql`update room_seats set member_limit = ${limit} where room_id = ${roomId}::uuid`,
  );
  await insertAdminAction(tx, {
    adminId: admin.adminId,
    action: 'room.set_member_limit',
    target: { type: 'room', id: roomId, limit, from: room.limit },
  });
  return 'set';
}
