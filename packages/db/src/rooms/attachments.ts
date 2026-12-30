import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db, Tx } from '../client.ts';
import type { AttachmentKind } from '../room-body.ts';
import { users } from '../schema/accounts.ts';
import { conversations } from '../schema/messages.ts';
import { roomMessages } from '../schema/rooms.ts';
import { shownRoomMessage, visibleConversation } from '../sql/visibility.ts';
import { readDiscussionRecords, subjectKey } from './subjects.ts';
import type { DiscussionSubjectRef } from './subjects.ts';

// The photo, video or file of a chat message: who may open it, and what becomes of it once it has
// been looked at. Its name is the room-body module's.

const m = alias(roomMessages, 'm');
const au = alias(users, 'au');
const c = alias(conversations, 'c');
const o = alias(users, 'o');

/** Where one attachment lies, for somebody who may open it. */
export type OpenAttachment = {
  id: string;
  kind: AttachmentKind;
  objectKey: string;
  thumbKey: string | null;
  posterKey: string | null;
};

type RoomRow = OpenAttachment & {
  subjectKind: DiscussionSubjectRef['kind'] | null;
  subjectId: string | null;
};

/**
 * Of the given attachments those this person may open now: their message is shown to them as in the
 * chat itself. A fixed number of statements. The others are left out without a reason.
 */
export async function readOpenAttachments(
  db: Db,
  input: { viewerId: string; ids: readonly string[]; now: Date },
): Promise<Map<string, OpenAttachment>> {
  const { viewerId, now } = input;
  const ids = sql`${sql.param([...new Set(input.ids)])}::uuid[]`;
  const viewer = sql`${viewerId}::uuid`;
  const columns = sql`a.id, a.kind, a.object_key as "objectKey", a.thumb_key as "thumbKey",
                      a.poster_key as "posterKey"`;
  const ready = sql`a.id = any(${ids}) and a.state = 'ready' and a.object_deleted_at is null`;
  // index: chat_attachments_pkey, room_messages_pkey, room_members_pkey, rooms_pkey, users_pkey
  const inRooms = await db.execute<RoomRow>(
    sql`select ${columns}, r.subject_kind as "subjectKind", r.subject_id as "subjectId"
        from chat_attachments a
        join ${roomMessages} ${m} on m.id = a.room_message_id
        join rooms r on r.id = m.room_id and r.state <> 'hidden'
        join room_members me on me.room_id = r.id and me.user_id = ${viewer}
          and me.status = 'active'
        left join ${users} ${au} on au.id = m.sender_id
        where ${ready} and m.deleted_at is null
          and ${shownRoomMessage(viewerId, m, au, sql`me.history_floor`)}`,
    'objects',
  );
  const subjectOf = (row: RoomRow): DiscussionSubjectRef | null =>
    row.subjectKind === null || row.subjectId === null
      ? null
      : { kind: row.subjectKind, id: row.subjectId };
  const records = await readDiscussionRecords(
    db,
    inRooms.flatMap((row) => subjectOf(row) ?? []),
    now,
  );
  // index: chat_attachments_pkey, messages_pkey, conversations_pkey, conversation_members_pkey
  const direct = await db.execute<OpenAttachment>(
    sql`select ${columns}
        from chat_attachments a
        join messages dm on dm.id = a.message_id and dm.deleted_at is null and dm.status = 'sent'
        join ${conversations} ${c} on c.id = dm.conversation_id
        join conversation_members me on me.conversation_id = c.id and me.user_id = ${viewer}
        join ${users} ${o} on o.id = case when c.user_a = ${viewer} then c.user_b else c.user_a end
        where ${ready} and dm.created_at > coalesce(me.cleared_at, '-infinity'::timestamptz)
          and ${visibleConversation(viewerId, c, o)}
          and not (c.status = 'declined' and c.requested_by <> ${viewer})`,
    'objects',
  );
  const open = inRooms.filter((row) => {
    const subject = subjectOf(row);
    const record = subject === null ? undefined : records.get(subjectKey(subject));
    return subject === null || (record !== undefined && record.standing !== 'gone');
  });
  return new Map(
    [...open, ...direct].map(({ id, kind, objectKey, thumbKey, posterKey }) => [
      id,
      { id, kind, objectKey, thumbKey, posterKey },
    ]),
  );
}

/** An attachment as the job that looks at it finds it. */
export type AttachmentTarget = {
  id: string;
  kind: AttachmentKind;
  state: 'processing' | 'ready' | 'blocked';
  message: { id: string; roomId: string } | { id: string; conversationId: string };
  senderId: string | null;
  /** Taken away by its author before it was ready. */
  removed: boolean;
  /** Whether its message still waits for it. */
  waiting: boolean;
  createdAt: Date;
  keys: { object: string; thumb: string | null; poster: string | null };
  upload: {
    id: string;
    userId: string;
    key: string;
    kind: string;
    purpose: string;
    platform: 'ios' | 'android' | 'web';
    contentType: string;
    maxBytes: number;
    objectDeletedAt: Date | null;
  } | null;
};

export async function readAttachmentTarget(
  db: Db | Tx,
  id: string,
): Promise<AttachmentTarget | null> {
  // index: chat_attachments_pkey, room_messages_pkey, messages_pkey, uploads_pkey
  const [row] = await db.execute<{
    id: string;
    kind: AttachmentKind;
    state: AttachmentTarget['state'];
    messageId: string;
    roomId: string | null;
    conversationId: string | null;
    senderId: string | null;
    removed: boolean;
    waiting: boolean;
    createdMs: number;
    objectKey: string;
    thumbKey: string | null;
    posterKey: string | null;
    uploadId: string | null;
    uploadUser: string;
    uploadKey: string;
    uploadKind: string;
    purpose: string;
    platform: 'ios' | 'android' | 'web';
    contentType: string;
    maxBytes: string;
    uploadGone: boolean;
  }>(
    sql`select a.id, a.kind, a.state, coalesce(a.room_message_id, a.message_id) as "messageId",
               rm.room_id as "roomId", dm.conversation_id as "conversationId",
               coalesce(rm.sender_id, dm.sender_id) as "senderId",
               coalesce(rm.deleted_at, dm.deleted_at) is not null as removed,
               coalesce(rm.status, dm.status) = 'processing' as waiting,
               (extract(epoch from a.created_at) * 1000)::float8 as "createdMs",
               a.object_key as "objectKey", a.thumb_key as "thumbKey", a.poster_key as "posterKey",
               u.id as "uploadId", u.user_id as "uploadUser", u.key as "uploadKey",
               u.kind as "uploadKind", u.purpose, u.platform, u.content_type as "contentType",
               u.max_bytes as "maxBytes", u.object_deleted_at is not null as "uploadGone"
        from chat_attachments a
        left join room_messages rm on rm.id = a.room_message_id
        left join messages dm on dm.id = a.message_id
        left join uploads u on u.id = a.upload_id
        where a.id = ${id}::uuid`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  const { messageId, roomId, conversationId } = row;
  if (roomId === null && conversationId === null) {
    throw new Error('An attachment has no message.');
  }
  return {
    id: row.id,
    kind: row.kind,
    state: row.state,
    message:
      roomId === null
        ? { id: messageId, conversationId: conversationId ?? '' }
        : { id: messageId, roomId },
    senderId: row.senderId,
    removed: row.removed,
    waiting: row.waiting,
    createdAt: new Date(row.createdMs),
    keys: { object: row.objectKey, thumb: row.thumbKey, poster: row.posterKey },
    upload:
      row.uploadId === null
        ? null
        : {
            id: row.uploadId,
            userId: row.uploadUser,
            key: row.uploadKey,
            kind: row.uploadKind,
            purpose: row.purpose,
            platform: row.platform,
            contentType: row.contentType,
            maxBytes: Number(row.maxBytes),
            objectDeletedAt: row.uploadGone ? new Date(row.createdMs) : null,
          },
  };
}

/** What looking at an attachment found out about the object that others get. */
export type ReadyAttachment = {
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  blurhash: string | null;
  sha256: string;
  dhash: bigint | null;
};

export async function markAttachmentReady(
  tx: Tx,
  id: string,
  ready: ReadyAttachment,
): Promise<void> {
  // index: chat_attachments_pkey
  await tx.execute<never>(
    sql`update chat_attachments
        set state = 'ready', content_type = ${ready.contentType}, size_bytes = ${ready.sizeBytes},
            width = ${ready.width}::int, height = ${ready.height}::int,
            duration_ms = ${ready.durationMs}::int, blurhash = ${ready.blurhash}::text,
            sha256 = ${ready.sha256}, dhash = ${ready.dhash?.toString() ?? null}::bigint
        where id = ${id}::uuid and state = 'processing'`,
  );
}

export async function markAttachmentBlocked(tx: Tx, id: string): Promise<void> {
  // index: chat_attachments_pkey
  await tx.execute<never>(
    sql`update chat_attachments set state = 'blocked' where id = ${id}::uuid and state = 'processing'`,
  );
}

/** Whether the author of a waiting message may still write there, under the lock of the room. */
export async function mayStillSend(
  tx: Tx,
  input: { messageId: string; roomId: string; now: Date },
): Promise<{ kind: 'discussion' | 'group'; senderId: string; isReply: boolean } | null> {
  const now = sql`${input.now.toISOString()}::timestamptz`;
  // Somebody who left and came back is another member than the one who sent it.
  // index: room_messages_pkey, rooms_pkey, room_members_pkey, users_pkey, room_sanctions_one
  const [row] = await tx.execute<{
    kind: 'discussion' | 'group';
    senderId: string;
    isReply: boolean;
  }>(
    sql`select r.kind, m.sender_id as "senderId", m.reply_to_id is not null as "isReply"
        from room_messages m
        join rooms r on r.id = m.room_id and r.state = 'open'
        join room_members me on me.room_id = r.id and me.user_id = m.sender_id
          and me.status = 'active' and me.joined_at <= m.created_at
        join users u on u.id = m.sender_id and u.status = 'active'
        where m.id = ${input.messageId}::uuid and m.room_id = ${input.roomId}::uuid
          and not exists (
            select 1 from room_sanctions s
            where s.room_id = r.id and s.user_id = m.sender_id and s.lifted_at is null
              and (s.until is null or s.until > ${now}))`,
    'objects',
  );
  return row ?? null;
}
