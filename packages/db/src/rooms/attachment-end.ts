import { REPORTED_OBJECT_KEEP_DAYS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { copiedByRoomReport, withinCopyKeep } from './report-copies.ts';

// What becomes of the objects of an attachment that is not shown, by the keys on its row: one that was
// refused or whose job was lost, those of a conversation that goes, and an object without a row. And
// what the attachments of an account take up. Ids, keys and sizes only; nothing here logs.

function uuids(ids: readonly string[]): SQL {
  return sql`${sql.param([...ids])}::uuid[]`;
}

function at(instant: Date): SQL {
  return sql`${instant.toISOString()}::timestamptz`;
}

const KEYS = sql`array_remove(array[a.object_key, a.thumb_key, a.poster_key], null)`;

/** An attachment nobody is shown, with every object it may have. */
export type UnsettledAttachment = {
  id: string;
  waiting: boolean;
  /** Its own objects, and the original while that is still there. */
  objectKeys: string[];
  /** The upload of that original. */
  uploadId: string | null;
};

/**
 * Attachments that were refused, or still wait, since before `createdBefore`, the oldest first, but
 * those a legal hold keeps.
 */
export async function selectUnsettledAttachments(
  db: Db,
  input: {
    createdBefore: Date;
    /** Messages, rooms and accounts of which a copy is being made. */
    held: readonly string[];
    limit: number;
  },
): Promise<UnsettledAttachment[]> {
  const held = uuids(input.held);
  // index: chat_attachments_unsettled, room_messages_pkey, uploads_pkey, legal_holds_target
  const rows = await db.execute<{
    id: string;
    waiting: boolean;
    keys: string[];
    uploadId: string | null;
    uploadKey: string | null;
  }>(
    sql`select a.id, a.state = 'processing' as waiting, ${KEYS} as keys,
               u.id as "uploadId", u.key as "uploadKey"
        from chat_attachments a
        left join room_messages rm on rm.id = a.room_message_id
        left join uploads u on u.id = a.upload_id and u.object_deleted_at is null
        where a.state <> 'ready' and a.object_deleted_at is null
          and a.created_at < ${at(input.createdBefore)}
          and coalesce(a.room_message_id, a.message_id) <> all(${held})
          and (rm.room_id is null or rm.room_id <> all(${held}))
          and (u.user_id is null or u.user_id <> all(${held}))
          and not exists (
            select 1 from legal_holds h
            where h.status = 'active'
              and ((h.target_type = 'room_message' and h.target_id = a.room_message_id)
                or (h.target_type = 'message' and h.target_id = a.message_id)
                or (h.target_type = 'room' and h.target_id = rm.room_id)))
        order by a.created_at limit ${input.limit}`,
    'objects',
  );
  return rows.map(({ id, waiting, keys, uploadId, uploadKey }) => ({
    id,
    waiting,
    objectKeys: uploadKey === null ? keys : [...keys, uploadKey],
    uploadId,
  }));
}

/** Notes that the objects of these refused attachments are gone. Returns how many it noted. */
export async function markAttachmentObjectsDeleted(
  tx: Tx,
  input: { ids: readonly string[]; now: Date },
): Promise<number> {
  // index: chat_attachments_pkey
  const marked = await tx.execute<never>(
    sql`update chat_attachments set object_deleted_at = ${at(input.now)}
        where id = any(${uuids(input.ids)}) and state = 'blocked' and object_deleted_at is null`,
  );
  return marked.rowCount ?? 0;
}

/**
 * Refuses what still waits in these conversations, so that a job that is looking at it shows nothing
 * and deletes what it has written. For conversations that are about to go.
 */
export async function refuseWaitingInConversations(
  tx: Tx,
  input: { conversationIds: readonly string[]; keep: readonly string[] },
): Promise<void> {
  // The message first, as the job locks it. index: messages_thread, chat_attachments_message_id_key
  const waiting = await tx.execute<{ id: string }>(
    sql`select m.id from messages m
        where m.conversation_id = any(${uuids(input.conversationIds)})
          and m.id <> all(${uuids(input.keep)}) and m.status = 'processing'
          and exists (select 1 from chat_attachments a where a.message_id = m.id)
        order by m.id for update of m`,
    'objects',
  );
  if (waiting.length === 0) {
    return;
  }
  const ids = uuids(waiting.map(({ id }) => id));
  await tx.execute<never>(
    sql`update chat_attachments set state = 'blocked'
        where message_id = any(${ids}) and state = 'processing'`,
  );
  await tx.execute<never>(
    sql`update messages set status = 'blocked' where id = any(${ids}) and status = 'processing'`,
  );
}

/** Every object of the attachments in these conversations, whoever sent them. */
export async function readConversationAttachmentKeys(
  db: Db,
  conversationIds: readonly string[],
): Promise<string[]> {
  // index: messages_thread, chat_attachments_message_id_key
  const rows = await db.execute<{ keys: string[] }>(
    sql`select ${KEYS} as keys
        from messages m join chat_attachments a on a.message_id = m.id
        where m.conversation_id = any(${uuids(conversationIds)})
        order by a.id`,
    'objects',
  );
  return rows.flatMap(({ keys }) => keys);
}

/** The originals of what these direct messages carried that are still in the store. */
export async function readMessageOriginals(
  db: Db,
  messageIds: readonly string[],
): Promise<{ uploadId: string; key: string }[]> {
  // index: messages_pkey, uploads_pkey
  return db.execute<{ uploadId: string; key: string }>(
    sql`select u.id as "uploadId", u.key
        from messages m join uploads u on u.id = m.upload_id and u.object_deleted_at is null
        where m.id = any(${uuids(messageIds)})
        order by u.id`,
    'objects',
  );
}

/** Of these object keys those no attachment has, or only one whose objects are gone. */
export async function selectOrphanedChatKeys(db: Db, keys: readonly string[]): Promise<string[]> {
  // Once a week, for many keys at a time: one read of the whole table. index: none
  const rows = await db.execute<{ key: string }>(
    sql`select k.key from unnest(${sql.param([...keys])}::text[]) as k(key)
        where not exists (
          select 1 from (
            select object_key as key from chat_attachments where object_deleted_at is null
            union all select thumb_key from chat_attachments where object_deleted_at is null
            union all select poster_key from chat_attachments where object_deleted_at is null
          ) used where used.key = k.key)`,
    'objects',
  );
  return rows.map(({ key }) => key);
}

/** An original nothing needs any more. */
export type LeftOriginal = {
  key: string;
  /** Null when its upload is gone, or says that the object is. */
  uploadId: string | null;
  /** Whether it leaves no copy in the trash. */
  noCopy: boolean;
};

/**
 * Of these keys of originals those that nothing needs: not a post, a photo of a profile or a message
 * that waits or is held, nor one that was removed and may still be restored, nor a report that is open
 * or was decided a short while ago, nor a legal hold. One that was never used is not among them: it
 * goes by the hour, with what was made of it early.
 */
export async function selectLeftOriginals(
  db: Db,
  input: {
    keys: readonly string[];
    now: Date;
    /** What a copy is being made of. */
    held: readonly string[];
    /** So long the original of a removed post stays for a restore. */
    removedKeepDays: number;
  },
): Promise<LeftOriginal[]> {
  const held = uuids(input.held);
  const counts = sql`(p.status = 'open'
    or p.decided_at > ${at(input.now)} - make_interval(days => ${REPORTED_OBJECT_KEEP_DAYS}))`;
  const reported = (types: SQL, id: SQL): SQL => sql`exists (
    select 1 from reports p
    where p.target_type in (${types}) and p.target_id = ${id} and ${counts})`;
  const copied = sql`(${withinCopyKeep(sql`rm`, input.now)} and exists (
    select 1 from reports p where ${copiedByRoomReport(sql`p`, sql`rm`)} and ${counts}))`;
  const kept = (types: SQL, id: SQL): SQL => sql`(${id} = any(${held}) or exists (
    select 1 from legal_holds h
    where h.status = 'active' and h.target_type in (${types}) and h.target_id = ${id}))`;
  // Once a week. index: uploads_key_key, post_media_upload, posts_pkey, users_pkey, reports_target,
  // legal_holds_target, chat_attachments_upload_id_key
  const rows = await db.execute<{ key: string; uploadId: string | null; noCopy: boolean }>(
    sql`select k.key, u.id as "uploadId",
               u.id is null or u.purpose in ('chat', 'message')
                 or exists (select 1 from media_hash_blocklist b where b.sha256 = u.sha256) as "noCopy"
        from unnest(${sql.param([...input.keys])}::text[]) as k(key)
        left join uploads u on u.key = k.key and u.object_deleted_at is null
        where u.id is null or not (
          u.consumed_at is null
          or ${kept(sql`'user'`, sql`u.user_id`)} or ${reported(sql`'user'`, sql`u.user_id`)}
          or exists (select 1 from users usr
                     where usr.id = u.user_id
                       and starts_with(usr.avatar_pending_key, 'avatars/' || u.user_id || '/' || u.id || '/'))
          or (u.purpose = 'person_photo' and exists (
                select 1 from people pe where strpos(pe.photo_pending_key, '/' || u.id || '/') > 0))
          or exists (select 1 from post_media pm join posts po on po.id = pm.post_id
                     where pm.upload_id = u.id
                       and (po.status in ('processing', 'held')
                         or (po.status = 'removed'
                             and po.removed_at > ${at(input.now)} - make_interval(days => ${input.removedKeepDays}))
                         or ${reported(sql`'post'`, sql`po.id`)}
                         or ${kept(sql`'post'`, sql`po.id`)}
                         or ${kept(sql`'post_media'`, sql`pm.id`)}))
          or exists (select 1 from chat_attachments a join room_messages rm on rm.id = a.room_message_id
                     where a.upload_id = u.id
                       and (a.state = 'processing'
                         or ${reported(sql`'room_message'`, sql`rm.id`)} or ${copied}
                         or ${kept(sql`'room_message'`, sql`rm.id`)}
                         or ${kept(sql`'room'`, sql`rm.room_id`)}))
          or (u.purpose in ('chat', 'message') and exists (
                select 1 from messages dm
                where dm.upload_id = u.id
                  and (dm.status = 'processing'
                    or ${kept(sql`'message'`, sql`dm.id`)}
                    or exists (select 1 from messages other
                               where other.conversation_id = dm.conversation_id
                                 and ${reported(sql`'message', 'conversation'`, sql`other.id`)})))))`,
    'objects',
  );
  return [...rows];
}

/** The bytes of every attachment that is stored, of every encrypted file of a protected chat, and of the copies. */
export async function sumAttachmentBytes(db: Db): Promise<number> {
  // Once a day. index: none
  const [row] = await db.execute<{ bytes: string }>(
    sql`select (select coalesce(sum(size_bytes), 0) from chat_attachments
                where object_deleted_at is null)::bigint
             + (select coalesce(sum(sealed_bytes), 0) from chat_sealed_files)::bigint
             + (select coalesce(sum(bytes), 0) from chat_copy_pieces
                where object_key is not null)::bigint as bytes`,
    'objects',
  );
  return Number(row?.bytes ?? 0);
}

/** The account whose attachments take the most, and how many accounts take more than `over` bytes. */
export async function readLargestAttachmentAccount(
  db: Db,
  over: number,
): Promise<{ userId: string; bytes: number; accountsOver: number } | null> {
  // Once a day. index: room_messages_pkey, messages_pkey
  const [row] = await db.execute<{ userId: string; bytes: string; accountsOver: number }>(
    sql`with taken as (
          select coalesce(rm.sender_id, dm.sender_id) as user_id, sum(a.size_bytes) as bytes
          from chat_attachments a
          left join room_messages rm on rm.id = a.room_message_id
          left join messages dm on dm.id = a.message_id
          where a.object_deleted_at is null
          group by 1
        )
        select user_id as "userId", bytes::bigint as bytes,
               (select count(*)::int from taken where user_id is not null and bytes > ${over}::bigint)
                 as "accountsOver"
        from taken where user_id is not null
        order by bytes desc, user_id limit 1`,
    'objects',
  );
  return row === undefined ? null : { ...row, bytes: Number(row.bytes) };
}
