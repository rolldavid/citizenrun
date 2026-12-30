import { REPORTED_OBJECT_KEEP_DAYS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { readRoomReportContext } from '../room-body-review.ts';

// What a report of child abuse on a whole chat keeps: the messages whose photo, video or file it has
// copied, as a report on such a message does, but at most REPORTED_OBJECT_KEEP_DAYS after they are taken
// away (D-1182). A report for another reason keeps none of them. Ids and times only; nothing here logs.

function at(instant: Date): SQL {
  return sql`${instant.toISOString()}::timestamptz`;
}

/** SQL: report `p` is one of child abuse on the whole room of `m`, and a message in its copy is so. */
function copyHas(p: SQL, m: SQL, message: SQL): SQL {
  // index: reports_target
  return sql`(${p}.target_type = 'room' and ${p}.target_id = ${m}.room_id
    and ${p}.reason = 'child_safety'
    and ${p}.context @> jsonb_build_object('messages', jsonb_build_array(${message})))`;
}

/**
 * SQL: report `p` is one of child abuse on the whole room of message `m` (these are their names in the
 * query), and has or had a copy of the message.
 */
export function shownByRoomReport(p: SQL, m: SQL): SQL {
  return copyHas(p, m, sql`jsonb_build_object('id', ${m}.id::text)`);
}

/** SQL: as shownByRoomReport, and a photo, video or file was copied with the message. */
export function copiedByRoomReport(p: SQL, m: SQL): SQL {
  return copyHas(p, m, sql`jsonb_build_object('id', ${m}.id::text, 'attachment', '{}'::jsonb)`);
}

/** SQL: message `m` stands, or was taken away so short ago that such a report still keeps it. */
export function withinCopyKeep(m: SQL, now: Date): SQL {
  return sql`(${m}.deleted_at is null
    or ${m}.deleted_at > ${at(now)} - make_interval(days => ${REPORTED_OBJECT_KEEP_DAYS}))`;
}

/** The photo, video or file of one message in the copy of a report. */
export type CopiedAttachment = {
  messageId: string;
  /** Whether it is still in the store. */
  stored: boolean;
  /**
   * When it goes although the report is still open, because its message was taken away or its author's
   * account is being deleted; null while nothing takes it. A report on the message itself, or a legal
   * hold, can keep it longer.
   */
  keptUntil: Date | null;
};

/**
 * What an open report of child abuse on a whole chat keeps, message by message in the order of its
 * copy, with the day it ends. Empty for every other report, which keeps none of it.
 */
export async function readCopiedAttachments(
  db: Db | Tx,
  reportId: string,
): Promise<CopiedAttachment[]> {
  // index: reports_pkey
  const [report] = await db.execute<{ keeps: boolean }>(
    sql`select target_type = 'room' and reason = 'child_safety' and status = 'open' as keeps
        from reports where id = ${reportId}::uuid`,
    'objects',
  );
  const context = report?.keeps === true ? await readRoomReportContext(db, reportId) : null;
  const ids = (context?.messages ?? [])
    .filter((message) => message.attachment !== null)
    .map(({ id }) => id);
  if (ids.length === 0) {
    return [];
  }
  const days = sql`make_interval(days => ${REPORTED_OBJECT_KEEP_DAYS})`;
  // index: room_messages_pkey, chat_attachments_room_message_id_key, users_pkey
  const rows = await db.execute<{ messageId: string; stored: boolean; keptUntil: string | null }>(
    sql`select w.id as "messageId",
               a.id is not null and a.object_deleted_at is null and m.purged_at is null as stored,
               (extract(epoch from least(m.deleted_at + ${days},
                 case when u.status = 'deleting' then u.deletion_requested_at + ${days} end))
                 * 1000)::bigint::text as "keptUntil"
        from unnest(${sql.param(ids)}::uuid[]) with ordinality as w (id, place)
        left join room_messages m on m.id = w.id
        left join chat_attachments a on a.room_message_id = m.id
        left join users u on u.id = m.sender_id
        order by w.place`,
    'objects',
  );
  return rows.map(({ messageId, stored, keptUntil }) => ({
    messageId,
    stored,
    keptUntil: stored && keptUntil !== null ? new Date(Number(keptUntil)) : null,
  }));
}
