import {
  CONVERSATION_REPORT_CONTEXT,
  REPORT_CONTEXT_AFTER,
  REPORT_CONTEXT_BEFORE,
  RoomReportContextSchema,
} from '@citizenrun/shared';
import type { RoomReportContext } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from './client.ts';
import { isoInstant } from './room-body.ts';

// The part of the room-body module that the platform's review reads: the messages copied into a report,
// and a message that waits to be looked at. A reader of the app never comes here. Every statement is a
// parameterised template; nothing here logs.

type ContextRow = {
  id: string;
  position: string;
  senderId: string | null;
  body: string | null;
  sharedType: 'office' | 'person' | null;
  sharedId: string | null;
  status: 'sent' | 'held';
  removedBy: 'author' | 'group_admin' | 'platform' | null;
  createdAt: string;
  attachment: RoomReportContext['messages'][number]['attachment'];
};

// index: room_messages_position, chat_attachments_room_message_id_key
const CONTEXT_ROWS = sql`select m.id, m.position, m.sender_id as "senderId", m.body,
         m.shared_type as "sharedType", m.shared_id as "sharedId", m.status,
         m.removed_by as "removedBy", ${isoInstant(sql`m.created_at`)} as "createdAt",
         case when a.id is not null then jsonb_build_object('kind', a.kind, 'name', a.name,
           'object_key', a.object_key, 'thumb_key', a.thumb_key, 'poster_key', a.poster_key)
         end as attachment
       from room_messages m
       left join chat_attachments a
         on a.room_message_id = m.id and a.state = 'ready' and a.object_deleted_at is null`;

/**
 * Copies the messages around the reported one into a report stored in this transaction, or the newest
 * of the room when the report is on the room. The caller holds the row of the room, so nothing is
 * cleared meanwhile. Only what others could read at some time from `floor` on is copied; one its author
 * took back is, until its text is gone.
 */
export async function attachRoomReportContext(
  tx: Tx,
  input: { reportId: string; roomId: string; floor: number; anchor: { position: number } | null },
): Promise<void> {
  const { reportId, roomId, floor, anchor } = input;
  const read = (which: SQL, limit: number): Promise<ContextRow[]> =>
    tx.execute<ContextRow>(
      sql`${CONTEXT_ROWS}
          where m.room_id = ${roomId}::uuid and m.position > ${floor}
            and m.sent_revision is not null and m.purged_at is null and ${which}
          limit ${limit}`,
      'objects',
    );
  const before = await read(
    anchor === null
      ? sql`true order by m.position desc`
      : sql`m.position <= ${anchor.position} order by m.position desc`,
    anchor === null ? CONVERSATION_REPORT_CONTEXT : REPORT_CONTEXT_BEFORE + 1,
  );
  const after =
    anchor === null
      ? []
      : await read(
          sql`m.position > ${anchor.position} order by m.position asc`,
          REPORT_CONTEXT_AFTER,
        );
  const reported = anchor === null ? null : before[0];
  if (reported !== null && Number(reported?.position) !== anchor?.position) {
    throw new Error('The reported message cannot be copied.');
  }
  const context = RoomReportContextSchema.parse({
    room_id: roomId,
    messages: [...before.reverse(), ...after].map((row) => ({
      id: row.id,
      position: Number(row.position),
      sender_id: row.senderId,
      body: row.body,
      shared: row.sharedId === null ? null : { type: row.sharedType, id: row.sharedId },
      attachment: row.attachment,
      status: row.status,
      removed_by: row.removedBy,
      created_at: row.createdAt,
    })),
    reported_message_id: reported?.id ?? null,
  });
  // index: reports_pkey
  const written = await tx.execute<never>(
    sql`update reports set context = ${JSON.stringify(context)}::jsonb
        where id = ${reportId}::uuid and context is null
          and target_type in ('room_message', 'room')`,
  );
  if ((written.rowCount ?? 0) === 0) {
    throw new Error('The report is not ready for its messages.');
  }
}

/** The messages copied into a report on a room; null when there are none or they are cleared by now. */
export async function readRoomReportContext(
  db: Db | Tx,
  reportId: string,
): Promise<RoomReportContext | null> {
  // index: reports_pkey
  const [row] = await db.execute<{ context: unknown }>(
    sql`select context from reports
        where id = ${reportId}::uuid and target_type in ('room_message', 'room')
          and context_cleared_at is null`,
    'objects',
  );
  return row == null || row.context === null ? null : RoomReportContextSchema.parse(row.context);
}

/** A message that waits for somebody to look at it, with why. */
export type HeldRoomMessage = {
  id: string;
  roomId: string;
  roomKind: 'discussion' | 'group';
  /** The record of a discussion; null for a group. */
  subject: { kind: 'office' | 'person'; id: string } | null;
  position: number;
  senderId: string | null;
  body: string | null;
  shared: { type: 'office' | 'person'; id: string } | null;
  attachment: RoomReportContext['messages'][number]['attachment'];
  createdAt: string;
  /** False for one that nobody but its author ever saw. */
  wasShown: boolean;
  /** The word list, the reason of the report or the check that holds it, the first one first. */
  flags: { source: string; label: string | null; at: string }[];
  openReports: number;
};

type HeldRow = Omit<HeldRoomMessage, 'position' | 'subject' | 'shared'> & {
  position: string;
  subjectKind: 'office' | 'person' | null;
  subjectId: string | null;
  sharedType: 'office' | 'person' | null;
  sharedId: string | null;
};

/** The held messages after one id, the oldest first. */
export async function selectHeldRoomMessages(
  db: Db | Tx,
  input: { roomId: string | null; after: string | null; limit: number },
): Promise<HeldRoomMessage[]> {
  const { roomId, after, limit } = input;
  // index: room_messages_held, rooms_pkey, chat_attachments_room_message_id_key,
  // moderation_flags_target, reports_target
  const rows = await db.execute<HeldRow>(
    sql`select m.id, m.room_id as "roomId", r.kind as "roomKind", r.subject_kind as "subjectKind",
               r.subject_id as "subjectId", m.position, m.sender_id as "senderId", m.body,
               m.shared_type as "sharedType", m.shared_id as "sharedId",
               ${isoInstant(sql`m.created_at`)} as "createdAt",
               m.sent_revision is not null as "wasShown",
               case when a.id is not null then jsonb_build_object('kind', a.kind, 'name', a.name,
                 'object_key', a.object_key, 'thumb_key', a.thumb_key, 'poster_key', a.poster_key)
               end as attachment,
               coalesce((select jsonb_agg(jsonb_build_object('source', f.source, 'label', f.label,
                           'at', ${isoInstant(sql`f.created_at`)}) order by f.created_at, f.id)
                         from moderation_flags f
                         where f.target_type = 'room_message' and f.target_id = m.id
                           and f.resolved_at is null and f.verdict = 'hold'), '[]'::jsonb) as flags,
               (select count(*)::int from reports p
                where p.target_type = 'room_message' and p.target_id = m.id
                  and p.status = 'open') as "openReports"
        from room_messages m
        join rooms r on r.id = m.room_id
        left join chat_attachments a
          on a.room_message_id = m.id and a.state = 'ready' and a.object_deleted_at is null
        where m.status = 'held' and m.deleted_at is null
          and (${roomId}::uuid is null or m.room_id = ${roomId}::uuid)
          and (${after}::uuid is null or m.id > ${after}::uuid)
        order by m.id limit ${limit}`,
    'objects',
  );
  return rows.map(({ subjectKind, subjectId, sharedType, sharedId, position, ...row }) => ({
    ...row,
    position: Number(position),
    subject:
      subjectKind === null || subjectId === null ? null : { kind: subjectKind, id: subjectId },
    shared: sharedType === null || sharedId === null ? null : { type: sharedType, id: sharedId },
  }));
}
