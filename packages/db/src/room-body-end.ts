import { REPORTED_OBJECT_KEEP_DAYS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from './client.ts';
import { isoInstant } from './room-body.ts';
import { emitRoomChange } from './rooms/live.ts';
import { copiedByRoomReport, withinCopyKeep } from './rooms/report-copies.ts';
import { lockRoom, refreshLastMessage } from './rooms/send.ts';

// The part of the room-body module that ends a text: with the account that wrote it, some days after
// it was taken away, and with a group that nobody is in; and the copy of their own texts a person asks
// for. The objects of an attachment go before the row that names them. Every statement is a
// parameterised template; nothing here logs.

function uuids(ids: readonly string[]): SQL {
  return sql`${sql.param([...ids])}::uuid[]`;
}

function at(instant: Date): SQL {
  return sql`${instant.toISOString()}::timestamptz`;
}

/** A message whose content is to go, with the objects of its attachment. */
export type EndingRoomMessage = {
  id: string;
  /** The objects of the attachment, and its original while that is still there. */
  objectKeys: string[];
  /** The upload of that original. */
  uploadIds: string[];
};

type EndingRow = {
  id: string;
  roomId: string;
  objectKey: string | null;
  thumbKey: string | null;
  posterKey: string | null;
  uploadId: string | null;
  uploadKey: string | null;
};

const ATTACHED = sql`a.object_key as "objectKey", a.thumb_key as "thumbKey", a.poster_key as "posterKey",
  up.id as "uploadId", up.key as "uploadKey"`;

// index: chat_attachments_room_message_id_key, uploads_pkey
const WITH_ATTACHMENT = sql`left join chat_attachments a on a.room_message_id = m.id
  left join uploads up on up.id = a.upload_id and up.object_deleted_at is null`;

function endingOf(row: EndingRow): EndingRoomMessage {
  return {
    id: row.id,
    objectKeys: [row.objectKey, row.thumbKey, row.posterKey, row.uploadKey].filter(
      (key) => key !== null,
    ),
    uploadIds: row.uploadId === null ? [] : [row.uploadId],
  };
}

async function deleteAttachmentRows(tx: Tx, ids: readonly string[]): Promise<void> {
  // index: chat_attachments_room_message_id_key
  await tx.execute<never>(
    sql`delete from chat_attachments where room_message_id = any(${uuids(ids)})`,
  );
}

async function deleteFlags(tx: Tx, ids: readonly string[]): Promise<void> {
  // index: moderation_flags_target
  await tx.execute<never>(
    sql`delete from moderation_flags
        where target_type = 'room_message' and target_id = any(${uuids(ids)})`,
  );
}

/** The next messages of an account, all of one room, but those a report keeps; null when none is left. */
export async function selectOwnRoomMessages(
  db: Db,
  input: { userId: string; keep: readonly string[]; limit: number },
): Promise<{ roomId: string; messages: EndingRoomMessage[] } | null> {
  const mine = sql`m.sender_id = ${input.userId}::uuid and m.id <> all(${uuids(input.keep)})`;
  // index: room_messages_sender, chat_attachments_room_message_id_key
  const rows = await db.execute<EndingRow>(
    sql`select m.id, m.room_id as "roomId", ${ATTACHED}
        from room_messages m ${WITH_ATTACHMENT}
        where ${mine}
          and m.room_id = (select m.room_id from room_messages m where ${mine}
                           order by m.room_id limit 1)
        order by m.id limit ${input.limit}`,
    'objects',
  );
  const [first] = rows;
  return first === undefined ? null : { roomId: first.roomId, messages: rows.map(endingOf) };
}

/**
 * Leaves an empty place without an author of each of these messages of an account that is going, each at
 * a revision of its own, and deletes what the checks said of them. The second time changes nothing.
 */
export async function endOwnRoomMessages(
  tx: Tx,
  input: { userId: string; roomId: string; messageIds: readonly string[]; now: Date },
): Promise<number> {
  const { userId, roomId, messageIds, now } = input;
  await lockRoom(tx, roomId);
  await deleteAttachmentRows(tx, messageIds);
  await deleteFlags(tx, messageIds);
  // The age of a closed group is not touched. index: room_messages_pkey, rooms_pkey
  const [ended] = await tx.execute<{ n: number }>(
    sql`with mine as (
          select m.id, row_number() over (order by m.id) as step from room_messages m
          where m.id = any(${uuids(messageIds)}) and m.room_id = ${roomId}::uuid
            and m.sender_id = ${userId}::uuid
        ), ended as (
          update room_messages m
          set body = null, reply_to_id = null, shared_type = null, shared_id = null,
              sender_id = null, revision = r.revision + mine.step,
              deleted_at = coalesce(m.deleted_at, ${at(now)}),
              removed_by = coalesce(m.removed_by, 'author'),
              purged_at = coalesce(m.purged_at, ${at(now)})
          from mine, rooms r
          where m.id = mine.id and r.id = m.room_id
          returning m.id
        ), counted as (
          select count(*)::int as n from ended
        ), raised as (
          update rooms r set revision = r.revision + counted.n
          from counted where r.id = ${roomId}::uuid and counted.n > 0
        )
        select n from counted`,
    'objects',
  );
  const count = ended?.n ?? 0;
  if (count > 0) {
    await refreshLastMessage(tx, roomId);
    await emitRoomChange(tx, roomId);
  }
  return count;
}

/** A message of a going account that an open report keeps for its review. */
export type ReportedRoomMessage = { id: string; reportId: string; reason: string };

/**
 * What the open reports on messages of an account keep, and those of child abuse on a whole chat of the
 * photos, videos and files they copied; one whose text is gone keeps nothing.
 */
export async function selectReportedRoomMessages(
  db: Db | Tx,
  userId: string,
  now: Date,
): Promise<ReportedRoomMessage[]> {
  // index: room_messages_sender, reports_target
  return db.execute<ReportedRoomMessage>(
    sql`select m.id, r.id as "reportId", r.reason
        from room_messages m
        join reports r on r.target_type = 'room_message' and r.target_id = m.id
          and r.status = 'open'
        where m.sender_id = ${userId}::uuid and m.purged_at is null
        union
        select m.id, r.id, r.reason
        from room_messages m
        join reports r on ${copiedByRoomReport(sql`r`, sql`m`)} and r.status = 'open'
        where m.sender_id = ${userId}::uuid and m.purged_at is null
          and ${withinCopyKeep(sql`m`, now)}
        order by 2, 1`,
    'objects',
  );
}

/**
 * Takes the messages a report keeps from everybody in their rooms, for good: neither a decision nor an
 * admin brings back what somebody wrote who has left. Their author is hidden already, so whoever has
 * read them is told to read the room anew. Returns how many were still there to be taken.
 */
export async function withdrawKeptRoomMessages(
  db: Db,
  input: { messageIds: readonly string[]; now: Date },
): Promise<number> {
  // index: room_messages_pkey
  const rooms = await db.execute<{ roomId: string }>(
    sql`select distinct room_id as "roomId" from room_messages
        where id = any(${uuids(input.messageIds)}) and removed_by is distinct from 'author'
        order by room_id`,
    'objects',
  );
  let withdrawn = 0;
  for (const { roomId } of rooms) {
    withdrawn += await db.transaction(async (tx) => {
      await lockRoom(tx, roomId);
      // index: room_messages_pkey, rooms_pkey
      const taken = await tx.execute<never>(
        sql`with taken as (
              update room_messages m
              set deleted_at = coalesce(m.deleted_at, ${at(input.now)}), removed_by = 'author',
                  revision = r.revision + 1
              from rooms r
              where r.id = m.room_id and m.room_id = ${roomId}::uuid
                and m.id = any(${uuids(input.messageIds)}) and m.removed_by is distinct from 'author'
              returning m.id
            ), raised as (
              update rooms r set revision = r.revision + 1, reset_revision = r.revision + 1
              where r.id = ${roomId}::uuid and exists (select 1 from taken)
            )
            select 1 from taken`,
      );
      if ((taken.rowCount ?? 0) > 0) {
        await refreshLastMessage(tx, roomId);
        await emitRoomChange(tx, roomId, { reset: true });
      }
      return taken.rowCount ?? 0;
    });
  }
  return withdrawn;
}

/**
 * SQL: a report on message `m`, or one of child abuse on its chat that copied what it carries, is open,
 * or was decided so short ago that it is still looked at.
 */
function reportHolds(now: Date): SQL {
  const counts = sql`(p.status = 'open'
    or p.decided_at > ${at(now)} - make_interval(days => ${REPORTED_OBJECT_KEEP_DAYS}))`;
  // index: reports_target
  return sql`(exists (select 1 from reports p
      where p.target_type = 'room_message' and p.target_id = m.id and ${counts})
    or (${withinCopyKeep(sql`m`, now)} and exists (select 1 from reports p
      where ${copiedByRoomReport(sql`p`, sql`m`)} and ${counts})))`;
}

/** SQL: message `m`, or the whole room it is in, is kept for a court. */
const HELD = sql`exists (select 1 from legal_holds h
  where h.status = 'active'
    and ((h.target_type = 'room_message' and h.target_id = m.id)
      or (h.target_type = 'room' and h.target_id = m.room_id)))`;

/** SQL: message `m` was taken away before `removedBefore`, and nothing keeps its content. */
function purgeable(input: { removedBefore: Date; now: Date; held: readonly string[] }): SQL {
  const held = uuids(input.held);
  return sql`m.deleted_at is not null and m.purged_at is null
    and m.deleted_at < ${at(input.removedBefore)}
    and m.id <> all(${held}) and m.room_id <> all(${held})
    and not ${reportHolds(input.now)} and not ${HELD}`;
}

type PurgeInput = {
  removedBefore: Date;
  now: Date;
  /** Messages and rooms of which a copy is being made. */
  held: readonly string[];
};

/** Removed messages whose content may go now, by room, the one removed first at the front. */
export async function selectPurgeableRoomMessages(
  db: Db,
  input: PurgeInput & { limit: number },
): Promise<{ roomId: string; messages: EndingRoomMessage[] }[]> {
  // index: room_messages_purge, chat_attachments_room_message_id_key
  const rows = await db.execute<EndingRow>(
    sql`select m.id, m.room_id as "roomId", ${ATTACHED}
        from room_messages m ${WITH_ATTACHMENT}
        where ${purgeable(input)}
        order by m.deleted_at limit ${input.limit}`,
    'objects',
  );
  const byRoom = new Map<string, EndingRoomMessage[]>();
  for (const row of rows) {
    byRoom.set(row.roomId, [...(byRoom.get(row.roomId) ?? []), endingOf(row)]);
  }
  return [...byRoom].map(([roomId, messages]) => ({ roomId, messages }));
}

/** Of these messages of one room those whose content may still go, asked right before it does. */
export async function selectStillPurgeable(
  db: Db,
  input: PurgeInput & { messageIds: readonly string[] },
): Promise<Set<string>> {
  // index: room_messages_pkey
  const rows = await db.execute<{ id: string }>(
    sql`select m.id from room_messages m
        where m.id = any(${uuids(input.messageIds)}) and ${purgeable(input)}`,
    'objects',
  );
  return new Set(rows.map(({ id }) => id));
}

/**
 * Clears the content of removed messages of one room, but of one that a report has come to keep since
 * they were read. Nobody sees a difference, so the room does not change.
 */
export async function purgeRoomMessages(
  tx: Tx,
  input: PurgeInput & { roomId: string; messageIds: readonly string[] },
): Promise<number> {
  // A report is stored under the same lock.
  await lockRoom(tx, input.roomId);
  // index: room_messages_pkey
  const purged = await tx.execute<{ id: string }>(
    sql`update room_messages m
        set body = null, reply_to_id = null, shared_type = null, shared_id = null,
            purged_at = ${at(input.now)}
        where m.id = any(${uuids(input.messageIds)}) and m.room_id = ${input.roomId}::uuid
          and ${purgeable(input)}
        returning m.id`,
    'objects',
  );
  await deleteAttachmentRows(
    tx,
    purged.map(({ id }) => id),
  );
  return purged.length;
}

/** SQL: nobody has been in the closed group `r` since `closedBefore`, and nothing keeps it. */
function endedGroup(input: { closedBefore: Date; now: Date; held: readonly string[] }): SQL {
  const held = uuids(input.held);
  // index: room_members_room, legal_holds_target, reports_target, room_messages_position
  return sql`r.kind = 'group' and r.state = 'archived' and r.updated_at < ${at(input.closedBefore)}
    and r.id <> all(${held})
    and not exists (select 1 from room_members x where x.room_id = r.id and x.status = 'active')
    and not exists (select 1 from legal_holds h
      where h.status = 'active' and h.target_type = 'room' and h.target_id = r.id)
    and not exists (select 1 from reports p
      where p.target_type = 'room' and p.target_id = r.id
        and (p.status = 'open'
             or p.decided_at > ${at(input.now)} - make_interval(days => ${REPORTED_OBJECT_KEEP_DAYS})))
    and not exists (select 1 from room_messages m
      where m.room_id = r.id
        and (m.id = any(${held}) or ${reportHolds(input.now)}
             or exists (select 1 from legal_holds h
               where h.status = 'active' and h.target_type = 'room_message' and h.target_id = m.id)))`;
}

type EndGroupInput = { closedBefore: Date; now: Date; held: readonly string[] };

/** The closed groups after one id whose messages go now, and the group with them. */
export async function selectEndedGroups(
  db: Db,
  input: EndGroupInput & { after: string; limit: number },
): Promise<string[]> {
  // Read once a night over the closed groups alone. index: rooms_pkey
  const rows = await db.execute<{ id: string }>(
    sql`select r.id from rooms r
        where r.id > ${input.after}::uuid and ${endedGroup(input)}
        order by r.id limit ${input.limit}`,
    'objects',
  );
  return rows.map(({ id }) => id);
}

/** The next messages of a group that is to go; null when something has come to keep it. */
export async function selectGroupMessages(
  db: Db,
  input: EndGroupInput & { roomId: string; limit: number },
): Promise<EndingRoomMessage[] | null> {
  const { roomId, limit } = input;
  // index: rooms_pkey
  const [group] = await db.execute<{ ended: boolean }>(
    sql`select ${endedGroup(input)} as ended from rooms r where r.id = ${roomId}::uuid`,
    'objects',
  );
  if (group?.ended !== true) {
    return null;
  }
  // index: room_messages_revision, chat_attachments_room_message_id_key
  const rows = await db.execute<EndingRow>(
    sql`select m.id, m.room_id as "roomId", ${ATTACHED}
        from room_messages m ${WITH_ATTACHMENT}
        where m.room_id = ${roomId}::uuid
        order by m.revision limit ${limit}`,
    'objects',
  );
  return rows.map(endingOf);
}

/**
 * Deletes these messages of a closed group, and the group with the last of them. `kept`: it is no
 * longer one that goes, and nothing changed.
 */
export async function endGroupMessages(
  tx: Tx,
  input: EndGroupInput & { roomId: string; messageIds: readonly string[] },
): Promise<'kept' | 'more' | 'gone'> {
  const { roomId, messageIds } = input;
  await lockRoom(tx, roomId);
  // index: rooms_pkey
  const [group] = await tx.execute<{ ended: boolean }>(
    sql`select ${endedGroup(input)} as ended from rooms r where r.id = ${roomId}::uuid`,
    'objects',
  );
  if (group?.ended !== true) {
    return 'kept';
  }
  await deleteFlags(tx, messageIds);
  // The attachments go with their message. index: room_messages_pkey
  await tx.execute<never>(
    sql`delete from room_messages where id = any(${uuids(messageIds)}) and room_id = ${roomId}::uuid`,
  );
  // index: rooms_pkey, room_messages_revision
  const gone = await tx.execute<never>(
    sql`delete from rooms r where r.id = ${roomId}::uuid
          and not exists (select 1 from room_messages m where m.room_id = r.id)`,
  );
  return (gone.rowCount ?? 0) > 0 ? 'gone' : 'more';
}

/** One message of a person's own, for the file with their data. */
export type OwnRoomMessage = {
  id: string;
  roomId: string;
  body: string | null;
  shared: { type: 'office' | 'person'; id: string } | null;
  /** The name of a file, as they sent it. */
  attachment: { kind: 'photo' | 'video' | 'file'; name: string | null } | null;
  reply: boolean;
  at: string;
};

/**
 * One page of what a person wrote in rooms and has not taken back, by room and time, whether they are
 * still in the room or not. Of the message they answered only that there was one.
 */
export async function selectRoomMessagesWritten(
  db: Db,
  input: { userId: string; after: { roomId: string; id: string } | null; limit: number },
): Promise<OwnRoomMessage[]> {
  const { after } = input;
  // index: room_messages_sender, chat_attachments_room_message_id_key
  const rows = await db.execute<
    Omit<OwnRoomMessage, 'shared' | 'attachment'> & {
      kind: 'photo' | 'video' | 'file' | null;
      name: string | null;
      sharedType: 'office' | 'person' | null;
      sharedId: string | null;
    }
  >(
    sql`select m.id, m.room_id as "roomId", m.body, m.shared_type as "sharedType",
               m.shared_id as "sharedId", a.kind, a.name, m.reply_to_id is not null as reply,
               ${isoInstant(sql`coalesce(m.posted_at, m.created_at)`)} as at
        from room_messages m left join chat_attachments a on a.room_message_id = m.id
        where m.sender_id = ${input.userId}::uuid and m.deleted_at is null
          and ${after === null ? sql`true` : sql`(m.room_id, m.id) > (${after.roomId}::uuid, ${after.id}::uuid)`}
        order by m.room_id, m.id limit ${input.limit}`,
    'objects',
  );
  return rows.map(({ sharedType, sharedId, kind, name, ...row }) => ({
    ...row,
    attachment: kind === null ? null : { kind, name },
    shared: sharedType === null || sharedId === null ? null : { type: sharedType, id: sharedId },
  }));
}
