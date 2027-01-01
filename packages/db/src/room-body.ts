import { ROOM_REPLY_PREVIEW_MAX, previewText } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db, Tx } from './client.ts';
import { users } from './schema/accounts.ts';
import { roomMessages } from './schema/rooms.ts';
import { shownRoomMessage, visibleRoomMessage, visibleUser } from './sql/visibility.ts';

// The only code that reads or writes the text of rooms: room_messages.body, rooms.name,
// room_invitations.group_name and chat_attachments.name. A removed or held message has no text for
// anybody but its author. Every statement is a parameterised template; nothing here logs.

export type RoomMessageStatus = 'processing' | 'sent' | 'held' | 'blocked';
type SharedKind = 'office' | 'person';
export type AttachmentKind = 'photo' | 'video' | 'file';

const m = alias(roomMessages, 'm');
const au = alias(users, 'au');

/** A message as one viewer may see it: a removed one has neither text nor sender. */
export type ShownRoomMessage = {
  id: string;
  position: number | null;
  revision: number;
  senderId: string | null;
  own: boolean;
  /** Of the viewer's own only. */
  sendKey: string | null;
  body: string | null;
  replyToId: string | null;
  sharedType: SharedKind | null;
  sharedId: string | null;
  status: RoomMessageStatus;
  removed: boolean;
  at: string;
};

type RoomMessageDbRow = Omit<ShownRoomMessage, 'position' | 'revision'> & {
  position: string | number | null;
  revision: string | number;
};

/** An instant as ISO 8601 text with milliseconds, so the driver's own text form is never parsed. */
export function isoInstant(column: SQL): SQL {
  return sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

function columnsFor(viewerId: string): SQL {
  const own = sql`(m.sender_id is not null and m.sender_id = ${viewerId}::uuid)`;
  const open = sql`m.deleted_at is null and m.purged_at is null`;
  return sql`m.id, m.position, m.revision, ${own} as own,
    case when m.deleted_at is null then m.sender_id end as "senderId",
    case when ${own} then m.send_key end as "sendKey",
    case when ${open} then m.body end as body,
    case when ${open} then m.reply_to_id end as "replyToId",
    case when ${open} then m.shared_type end as "sharedType",
    case when ${open} then m.shared_id end as "sharedId",
    m.status, m.deleted_at is not null as removed,
    ${isoInstant(sql`coalesce(m.posted_at, m.created_at)`)} as at`;
}

function rowOf(row: RoomMessageDbRow): ShownRoomMessage {
  return {
    ...row,
    position: row.position === null ? null : Number(row.position),
    revision: Number(row.revision),
  };
}

function idArray(ids: readonly string[]): SQL {
  return sql`${sql.param([...new Set(ids)])}::uuid[]`;
}

/** The message is stored under another membership than the one it was written under. */
export class RoomMemberChangedError extends Error {
  override readonly name = 'RoomMemberChangedError';

  constructor() {
    super('The membership changed while the message was written.');
  }
}

export type NewRoomMessage = {
  id: string;
  roomId: string;
  senderId: string;
  epoch: number;
  sendKey: string;
  body: string | null;
  replyToId: string | null;
  shared: { type: SharedKind; id: string } | null;
  /** `held`: stored with its place, shown to its author only until somebody has looked at it. */
  status: 'sent' | 'held';
  now: Date;
};

/** The room's row moved on by one message with the next place; `room` holds the new numbers. */
function nextPlace(
  input: Pick<NewRoomMessage, 'id' | 'roomId' | 'senderId' | 'status' | 'now'>,
): SQL {
  const sent = sql`${input.status === 'sent'}::boolean`;
  const now = sql`${input.now.toISOString()}::timestamptz`;
  return sql`room as (
          update rooms set head_position = head_position + 1, revision = revision + 1,
            last_message_id = case when ${sent} then ${input.id}::uuid else last_message_id end,
            last_position = case when ${sent} then head_position + 1 else last_position end,
            last_message_at = case when ${sent} then ${now} else last_message_at end,
            last_sender_id = case when ${sent} then ${input.senderId}::uuid else last_sender_id end,
            updated_at = ${now}
          where id = ${input.roomId}::uuid
          returning id, head_position, revision
        )`;
}

/**
 * Stores one message at the next place of its room and moves the sender's own read mark to it. The
 * caller holds the row of the room, so places become visible in order. Nothing is written for any
 * other member.
 */
export async function insertRoomMessage(
  tx: Tx,
  input: NewRoomMessage,
): Promise<{ position: number; revision: number }> {
  const sent = sql`${input.status === 'sent'}::boolean`;
  const now = sql`${input.now.toISOString()}::timestamptz`;
  const id = sql`${input.id}::uuid`;
  const sender = sql`${input.senderId}::uuid`;
  // index: rooms_pkey, room_members_pkey
  const [stored] = await tx.execute<{ position: string; revision: string }>(
    sql`with ${nextPlace(input)}, stored as (
          insert into room_messages
            (id, room_id, position, revision, sent_revision, sender_id, send_key, body, reply_to_id,
             shared_type, shared_id, status, created_at, posted_at)
          select ${id}, room.id, room.head_position, room.revision,
                 case when ${sent} then room.revision end, ${sender}, ${input.sendKey}::uuid,
                 ${input.body}::text, ${input.replyToId}::uuid, ${input.shared?.type ?? null}::text,
                 ${input.shared?.id ?? null}::uuid, ${input.status}, ${now}, ${now}
          from room
        )
        update room_members me
        set last_sent_at = ${now},
            last_read_position = greatest(me.last_read_position, room.head_position),
            last_visible_at = case when ${sent} then ${now} else me.last_visible_at end
        from room
        where me.room_id = room.id and me.user_id = ${sender} and me.status = 'active'
          and me.epoch = ${input.epoch}
        returning room.head_position as position, room.revision`,
    'objects',
  );
  if (stored === undefined) {
    throw new RoomMemberChangedError();
  }
  return { position: Number(stored.position), revision: Number(stored.revision) };
}

/**
 * Stores one message without a place: its photo, video or file is looked at first. The caller holds
 * the row of the room. Only its author sees it until it has its place.
 */
export async function insertWaitingRoomMessage(
  tx: Tx,
  input: Omit<NewRoomMessage, 'status'>,
): Promise<void> {
  const now = sql`${input.now.toISOString()}::timestamptz`;
  // index: rooms_pkey, room_members_pkey
  const stored = await tx.execute<{ one: number }>(
    sql`with me as (
          update room_members set last_sent_at = ${now}
          where room_id = ${input.roomId}::uuid and user_id = ${input.senderId}::uuid
            and status = 'active' and epoch = ${input.epoch}
          returning room_id
        )
        insert into room_messages
          (id, room_id, revision, sender_id, send_key, body, reply_to_id, status, created_at)
        select ${input.id}::uuid, r.id, r.revision, ${input.senderId}::uuid, ${input.sendKey}::uuid,
               ${input.body}::text, ${input.replyToId}::uuid, 'processing', ${now}
        from me join rooms r on r.id = me.room_id
        returning 1 as one`,
    'objects',
  );
  if (stored.length === 0) {
    throw new RoomMemberChangedError();
  }
}

/**
 * Gives a waiting message the next place of its room. The caller holds the row of the room and has
 * looked at the membership again. The sender's read mark follows only where nothing else is unread.
 * False when it was not waiting any more.
 */
export async function placeRoomMessage(
  tx: Tx,
  input: Pick<NewRoomMessage, 'id' | 'roomId' | 'senderId' | 'status' | 'now'>,
): Promise<boolean> {
  const sent = sql`${input.status === 'sent'}::boolean`;
  const now = sql`${input.now.toISOString()}::timestamptz`;
  // index: room_messages_pkey
  const waiting = await tx.execute<{ one: number }>(
    sql`select 1 as one from room_messages
        where id = ${input.id}::uuid and room_id = ${input.roomId}::uuid
          and status = 'processing' and deleted_at is null
        for update`,
    'objects',
  );
  if (waiting.length === 0) {
    return false;
  }
  // index: rooms_pkey, room_messages_pkey, room_members_pkey
  await tx.execute<never>(
    sql`with ${nextPlace(input)}, placed as (
          update room_messages m
          set position = room.head_position, revision = room.revision, status = ${input.status},
              sent_revision = case when ${sent} then room.revision end, posted_at = ${now}
          from room where m.id = ${input.id}::uuid
        )
        update room_members me
        set last_read_position = case when me.last_read_position >= room.head_position - 1
                                      then room.head_position else me.last_read_position end,
            last_visible_at = case when ${sent} then ${now} else me.last_visible_at end
        from room
        where me.room_id = room.id and me.user_id = ${input.senderId}::uuid
          and me.status = 'active'`,
  );
  return true;
}

/** Refuses a waiting message. Its author reads it among the changes. False when it was settled. */
export async function blockRoomMessage(
  tx: Tx,
  input: { id: string; roomId: string; now: Date },
): Promise<boolean> {
  // index: room_messages_pkey, rooms_pkey
  const result = await tx.execute<never>(
    sql`with blocked as (
          update room_messages m set status = 'blocked', revision = r.revision + 1
          from rooms r
          where r.id = m.room_id and m.id = ${input.id}::uuid and m.room_id = ${input.roomId}::uuid
            and m.status = 'processing'
          returning m.room_id
        )
        update rooms r set revision = r.revision + 1,
               updated_at = ${input.now.toISOString()}::timestamptz
        from blocked where r.id = blocked.room_id`,
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * The message this person already sent with that key, and whether it said the same. One whose text is
 * gone counts as the same.
 */
export async function findSentRoomMessage(
  db: Db | Tx,
  input: {
    roomId: string;
    senderId: string;
    sendKey: string;
    body: string | null;
    replyToId: string | null;
    shared: { type: SharedKind; id: string } | null;
    uploadId: string | null;
  },
): Promise<{ id: string; same: boolean } | null> {
  const upload = sql`${input.uploadId}::uuid`;
  // An upload that is long gone cannot be told from another any more.
  // index: room_messages_send, chat_attachments_room_message_id_key
  const [row] = await db.execute<{ id: string; same: boolean }>(
    sql`select m.id, (purged_at is not null or (
                 body is not distinct from ${input.body}::text
                 and reply_to_id is not distinct from ${input.replyToId}::uuid
                 and shared_type is not distinct from ${input.shared?.type ?? null}::text
                 and shared_id is not distinct from ${input.shared?.id ?? null}::uuid
                 and (a.id is null) = (${upload} is null)
                 and coalesce(a.upload_id = ${upload}, true))) as same
        from room_messages m left join chat_attachments a on a.room_message_id = m.id
        where room_id = ${input.roomId}::uuid and sender_id = ${input.senderId}::uuid
          and send_key = ${input.sendKey}::uuid`,
    'objects',
  );
  return row ?? null;
}

/** Who reads, and from where on: nothing at or below `floor` exists for them. */
export type RoomReader = { roomId: string; viewerId: string; floor: number };

/** Messages on one side of a position, the nearest first. */
async function selectSide(
  db: Db,
  reader: RoomReader,
  side: { before: number | null } | { after: number },
  limit: number,
): Promise<ShownRoomMessage[]> {
  const older = 'before' in side;
  const bound = older
    ? side.before === null
      ? sql`true`
      : sql`m.position < ${side.before}`
    : sql`m.position > ${side.after}`;
  // index: room_messages_position, users_pkey
  const rows = await db.execute<RoomMessageDbRow>(
    sql`select ${columnsFor(reader.viewerId)}
        from ${roomMessages} ${m} left join ${users} ${au} on au.id = m.sender_id
        where m.room_id = ${reader.roomId}::uuid and ${bound}
          and ${shownRoomMessage(reader.viewerId, m, au, reader.floor)}
        order by m.position ${older ? sql`desc` : sql`asc`}
        limit ${limit}`,
    'objects',
  );
  return rows.map(rowOf);
}

export type RoomPageRange =
  { before: number } | { after: number } | { around: number } | { newest: true };

/** One page of a room by rising position, and whether there is more on either side of it. */
export async function selectRoomPage(
  db: Db,
  reader: RoomReader,
  range: RoomPageRange,
  limit: number,
): Promise<{ rows: ShownRoomMessage[]; hasBefore: boolean; hasAfter: boolean }> {
  if ('after' in range) {
    const newer = await selectSide(db, reader, { after: range.after }, limit + 1);
    return {
      rows: newer.slice(0, limit),
      hasBefore: (await selectSide(db, reader, { before: range.after + 1 }, 1)).length > 0,
      hasAfter: newer.length > limit,
    };
  }
  if ('around' in range) {
    const half = Math.floor(limit / 2);
    const older = await selectSide(db, reader, { before: range.around + 1 }, limit - half + 1);
    const newer = await selectSide(db, reader, { after: range.around }, half + 1);
    return {
      rows: [...older.slice(0, limit - half).reverse(), ...newer.slice(0, half)],
      hasBefore: older.length > limit - half,
      hasAfter: newer.length > half,
    };
  }
  const before = 'before' in range ? range.before : null;
  const older = await selectSide(db, reader, { before }, limit + 1);
  return {
    rows: older.slice(0, limit).reverse(),
    hasBefore: older.length > limit,
    hasAfter:
      before !== null && (await selectSide(db, reader, { after: before - 1 }, 1)).length > 0,
  };
}

/** A message by its id for somebody who may see it, or its author. */
export async function selectRoomMessage(
  db: Db,
  reader: RoomReader,
  messageId: string,
): Promise<ShownRoomMessage | null> {
  // index: room_messages_pkey, users_pkey
  const [row] = await db.execute<RoomMessageDbRow>(
    sql`select ${columnsFor(reader.viewerId)}
        from ${roomMessages} ${m} left join ${users} ${au} on au.id = m.sender_id
        where m.id = ${messageId}::uuid and m.room_id = ${reader.roomId}::uuid
          and (m.sender_id = ${reader.viewerId}::uuid
               or ${shownRoomMessage(reader.viewerId, m, au, reader.floor)})`,
    'objects',
  );
  return row === undefined ? null : rowOf(row);
}

/** A message as it is stored, for nobody in particular; changesInLog says what a reader sees of it. */
export type StoredRoomMessage = Omit<ShownRoomMessage, 'own'> & {
  /** When it was first told to the others. */
  sentRevision: number | null;
  authorActive: boolean;
};

type StoredRoomMessageRow = Omit<StoredRoomMessage, 'position' | 'revision' | 'sentRevision'> & {
  position: string | null;
  revision: string;
  sentRevision: string | null;
};

/** The columns of a message for nobody in particular; a removed one has no text, for its author too. */
function storedColumns(): SQL {
  const open = sql`m.deleted_at is null and m.purged_at is null`;
  return sql`m.id, m.position, m.revision, m.sent_revision as "sentRevision",
    m.sender_id as "senderId", coalesce(au.status = 'active', false) as "authorActive",
    m.send_key as "sendKey",
    case when ${open} then m.body end as body,
    case when ${open} then m.reply_to_id end as "replyToId",
    case when ${open} then m.shared_type end as "sharedType",
    case when ${open} then m.shared_id end as "sharedId",
    m.status, m.deleted_at is not null as removed,
    ${isoInstant(sql`coalesce(m.posted_at, m.created_at)`)} as at`;
}

function storedOf(row: StoredRoomMessageRow): StoredRoomMessage {
  return {
    ...row,
    position: row.position === null ? null : Number(row.position),
    revision: Number(row.revision),
    sentRevision: row.sentRevision === null ? null : Number(row.sentRevision),
  };
}

/** What changed in a room after one revision and up to another, by revision, once for all its readers. */
export async function readRoomLog(
  db: Db,
  roomId: string,
  range: { after: number; upTo: number },
  limit: number,
): Promise<{ rows: StoredRoomMessage[]; upTo: number; cut: boolean }> {
  // index: room_messages_revision, users_pkey
  const rows = await db.execute<StoredRoomMessageRow>(
    sql`select ${storedColumns()}
        from room_messages m left join users au on au.id = m.sender_id
        where m.room_id = ${roomId}::uuid and m.revision > ${range.after}
          and m.revision <= ${range.upTo}
        order by m.revision limit ${limit + 1}`,
    'objects',
  );
  return {
    rows: rows.slice(0, limit).map(storedOf),
    upTo: range.upTo,
    cut: rows.length > limit,
  };
}

/** The newest messages of a room, the newest first, once for all its readers. */
export async function readNewestRoomMessages(
  db: Db,
  roomId: string,
  limit: number,
): Promise<{ rows: StoredRoomMessage[]; cut: boolean }> {
  // index: room_messages_position, users_pkey
  const rows = await db.execute<StoredRoomMessageRow>(
    sql`select ${storedColumns()}
        from room_messages m left join users au on au.id = m.sender_id
        where m.room_id = ${roomId}::uuid and m.position is not null
        order by m.position desc limit ${limit + 1}`,
    'objects',
  );
  return { rows: rows.slice(0, limit).map(storedOf), cut: rows.length > limit };
}

/**
 * The messages of each of these people that have no place in the room yet, or never got one, the
 * newest `limit` of each, the oldest first. They are shown to their author alone.
 */
export async function readWaitingRoomMessages(
  db: Db,
  roomId: string,
  senderIds: readonly string[],
  limit: number,
): Promise<StoredRoomMessage[]> {
  // index: room_messages_sender, users_pkey
  const rows = await db.execute<StoredRoomMessageRow>(
    sql`select w.* from unnest(${idArray(senderIds)}) as s (id)
        cross join lateral (
          select ${storedColumns()}
          from room_messages m left join users au on au.id = m.sender_id
          where m.sender_id = s.id and m.room_id = ${roomId}::uuid
            and m.position is null and m.deleted_at is null
          order by m.id desc limit ${limit}) as w
        order by w.id`,
    'objects',
  );
  return rows.map(storedOf);
}

/** The start of a message that an answer or a list repeats. */
export type RoomMessageExcerpt = {
  id: string;
  position: number;
  senderId: string | null;
  text: string | null;
  shared: boolean;
  attachment: AttachmentKind | null;
};

function excerptOf<T extends { position: string; text: string | null }>(
  row: T,
): Omit<T, 'position'> & { position: number } {
  return {
    ...row,
    position: Number(row.position),
    text: row.text === null ? null : previewText(row.text, ROOM_REPLY_PREVIEW_MAX, 'collapse'),
  };
}

/** The start of each message, of those the viewer may see; the others are left out. */
export async function selectRoomExcerpts(
  db: Db,
  viewerId: string,
  messages: readonly { id: string; floor: number }[],
): Promise<Map<string, RoomMessageExcerpt>> {
  if (messages.length === 0) {
    return new Map();
  }
  const floors = sql`${sql.param(messages.map(({ floor }) => String(floor)))}::bigint[]`;
  // index: room_messages_pkey, users_pkey, chat_attachments_room_message_id_key
  const rows = await db.execute<Omit<RoomMessageExcerpt, 'position'> & { position: string }>(
    sql`select m.id, m.position, m.sender_id as "senderId",
               left(m.body, ${ROOM_REPLY_PREVIEW_MAX}::int + 1) as text,
               m.shared_id is not null as shared, a.kind as attachment
        from unnest(${sql.param(messages.map(({ id }) => id))}::uuid[], ${floors}) as w (id, floor)
        join ${roomMessages} ${m} on m.id = w.id
        left join ${users} ${au} on au.id = m.sender_id
        left join chat_attachments a on a.room_message_id = m.id
        where m.deleted_at is null
          and ${visibleRoomMessage(viewerId, m, au, sql`w.floor`)}`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, excerptOf(row)]));
}

/** The start of a message with what decides who may see it. */
export type StoredRoomExcerpt = RoomMessageExcerpt &
  Pick<StoredRoomMessage, 'status' | 'authorActive'>;

/** The start of each message that is still there, once for all its readers. */
export async function readRoomExcerpts(
  db: Db,
  messageIds: readonly string[],
): Promise<Map<string, StoredRoomExcerpt>> {
  if (messageIds.length === 0) {
    return new Map();
  }
  // index: room_messages_pkey, users_pkey, chat_attachments_room_message_id_key
  const rows = await db.execute<Omit<StoredRoomExcerpt, 'position'> & { position: string }>(
    sql`select m.id, m.position, m.sender_id as "senderId", m.status,
               coalesce(au.status = 'active', false) as "authorActive",
               left(m.body, ${ROOM_REPLY_PREVIEW_MAX}::int + 1) as text,
               m.shared_id is not null as shared, a.kind as attachment
        from room_messages m
        left join users au on au.id = m.sender_id
        left join chat_attachments a on a.room_message_id = m.id
        where m.id = any(${idArray(messageIds)}) and m.deleted_at is null
          and m.position is not null`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, excerptOf(row)]));
}

/** The photo, video or file of a message as it is stored, without where it lies. */
export type StoredAttachment = {
  id: string;
  kind: AttachmentKind;
  state: 'processing' | 'ready' | 'blocked';
  name: string | null;
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  blurhash: string | null;
};

/** Stores what a message carries. Exactly one message has it, and an upload is in one message. */
export async function insertAttachment(
  tx: Tx,
  input: {
    id: string;
    message: { roomMessageId: string } | { messageId: string };
    uploadId: string;
    kind: AttachmentKind;
    keys: { object: string; thumb: string | null; poster: string | null };
    name: string | null;
    contentType: string;
    sizeBytes: number;
    now: Date;
  },
): Promise<void> {
  const { message, keys } = input;
  await tx.execute<never>(
    sql`insert into chat_attachments
          (id, room_message_id, message_id, upload_id, kind, object_key, thumb_key, poster_key, name,
           content_type, size_bytes, created_at)
        values (${input.id}::uuid,
          ${'roomMessageId' in message ? message.roomMessageId : null}::uuid,
          ${'messageId' in message ? message.messageId : null}::uuid,
          ${input.uploadId}::uuid, ${input.kind}, ${keys.object}, ${keys.thumb}::text,
          ${keys.poster}::text, ${input.name}::text, ${input.contentType}, ${input.sizeBytes},
          ${input.now.toISOString()}::timestamptz)`,
  );
}

/** What the given messages carry, by message. The caller shows none of a removed message. */
export async function selectAttachments(
  db: Db | Tx,
  of: 'room' | 'direct',
  messageIds: readonly string[],
): Promise<Map<string, StoredAttachment>> {
  if (messageIds.length === 0) {
    return new Map();
  }
  const column = of === 'room' ? sql`a.room_message_id` : sql`a.message_id`;
  // index: chat_attachments_room_message_id_key, chat_attachments_message_id_key
  const rows = await db.execute<
    Omit<StoredAttachment, 'sizeBytes'> & { sizeBytes: string; ofMessage: string }
  >(
    sql`select a.id, ${column} as "ofMessage", a.kind, a.state, a.name,
               a.content_type as "contentType", a.size_bytes as "sizeBytes", a.width, a.height,
               a.duration_ms as "durationMs", a.blurhash
        from chat_attachments a where ${column} = any(${idArray(messageIds)})`,
    'objects',
  );
  return new Map(
    rows.map(({ ofMessage, ...row }) => [ofMessage, { ...row, sizeBytes: Number(row.sizeBytes) }]),
  );
}

/** The name a file is saved under, for one whose link has been allowed. */
export async function readAttachmentNames(
  db: Db,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: chat_attachments_pkey
  const rows = await db.execute<{ id: string; name: string }>(
    sql`select id, name from chat_attachments
        where id = any(${idArray(ids)}) and name is not null`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** What a held message carries, as stored: its objects, its original and the name of a file. */
export async function readHeldAttachment(
  tx: Tx,
  of: { roomMessageId: string } | { messageId: string },
): Promise<{ keys: string[]; uploadId: string | null; name: string | null } | null> {
  const wanted =
    'roomMessageId' in of
      ? sql`room_message_id = ${of.roomMessageId}::uuid`
      : sql`message_id = ${of.messageId}::uuid`;
  // index: chat_attachments_room_message_id_key, chat_attachments_message_id_key
  const [row] = await tx.execute<{ keys: string[]; uploadId: string | null; name: string | null }>(
    sql`select array_remove(array[object_key, thumb_key, poster_key], null) as keys,
               upload_id as "uploadId", name
        from chat_attachments where ${wanted}`,
    'objects',
  );
  return row ?? null;
}

/**
 * A message of a room for a legal hold: its stored text whatever became of it, before it is removed.
 * The account that wrote it is locked first and then the room, as when somebody writes or reports.
 */
export async function readRoomMessageForLegalHold(
  tx: Tx,
  messageId: string,
): Promise<{ roomId: string; senderId: string | null; body: string | null } | null> {
  // index: room_messages_pkey, users_pkey
  await tx.execute<never>(
    sql`select 1 from users
        where id = (select sender_id from room_messages where id = ${messageId}::uuid)
        for no key update`,
  );
  // index: room_messages_pkey, rooms_pkey
  await tx.execute<never>(
    sql`select 1 from rooms
        where id = (select room_id from room_messages where id = ${messageId}::uuid)
        for no key update`,
  );
  const [row] = await tx.execute<{ roomId: string; senderId: string | null; body: string | null }>(
    sql`select room_id as "roomId", sender_id as "senderId", body from room_messages
        where id = ${messageId}::uuid for update`,
    'objects',
  );
  return row ?? null;
}

/** The names of groups by room. A discussion has none and is left out. */
export async function readRoomNames(
  db: Db | Tx,
  roomIds: readonly string[],
): Promise<Map<string, string>> {
  if (roomIds.length === 0) {
    return new Map();
  }
  // index: rooms_pkey
  const rows = await db.execute<{ id: string; name: string }>(
    sql`select id, name from rooms where id = any(${idArray(roomIds)}) and name is not null`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** Makes the row of a new group. False when the id is taken, which is a repeated request. */
export async function insertGroupRoom(
  tx: Tx,
  input: { roomId: string; name: string; now: Date },
): Promise<boolean> {
  const now = sql`${input.now.toISOString()}::timestamptz`;
  // index: rooms_pkey
  const result = await tx.execute<never>(
    sql`insert into rooms (id, kind, name, created_at, updated_at)
        values (${input.roomId}::uuid, 'group', ${input.name}, ${now}, ${now})
        on conflict (id) do nothing`,
  );
  return (result.rowCount ?? 0) > 0;
}

/** Gives a group another name. The caller holds the row of the room. */
export async function renameGroupRoom(
  tx: Tx,
  input: { roomId: string; name: string; now: Date },
): Promise<void> {
  // index: rooms_pkey
  await tx.execute<never>(
    sql`update rooms set name = ${input.name}, revision = revision + 1,
          updated_at = ${input.now.toISOString()}::timestamptz
        where id = ${input.roomId}::uuid and kind = 'group'`,
  );
}

/** Stores an invitation with the name the group has now. */
export async function insertInvitation(
  tx: Tx,
  input: {
    id: string;
    roomId: string;
    inviterId: string;
    inviteeId: string;
    /** `declined`: it reaches nobody, and who sent it is told nothing. */
    status: 'pending' | 'declined';
    silent: boolean;
    now: Date;
    expiresAt: Date;
  },
): Promise<void> {
  const now = sql`${input.now.toISOString()}::timestamptz`;
  // index: rooms_pkey, room_invitations_pending
  await tx.execute<never>(
    sql`insert into room_invitations
          (id, room_id, inviter_id, invitee_id, group_name, status, silent, created_at, decided_at,
           expires_at)
        select ${input.id}::uuid, r.id, ${input.inviterId}::uuid, ${input.inviteeId}::uuid, r.name,
               ${input.status}, ${input.silent}, ${now},
               case when ${input.status} = 'declined' then ${now} end,
               ${input.expiresAt.toISOString()}::timestamptz
        from rooms r where r.id = ${input.roomId}::uuid and r.kind = 'group'`,
  );
}

/** An open invitation as the invited person may see it. */
export type OpenInvitation = {
  id: string;
  roomId: string;
  inviterId: string;
  groupName: string;
  /** How many are in the group now, whoever of them the invited person sees. */
  people: number;
  isFull: boolean;
  /** With microseconds, for the cursor. */
  createdAt: string;
  expiresAt: string;
};

/** One page of the open invitations of a person, the newest first. */
export async function selectOpenInvitations(
  db: Db | Tx,
  input: {
    inviteeId: string;
    now: Date;
    before: { at: string; id: string } | null;
    limit: number;
  },
): Promise<OpenInvitation[]> {
  const { before } = input;
  // index: room_invitations_invitee, rooms_pkey, room_seats_pkey, users_pkey
  return db.execute<OpenInvitation>(
    sql`select i.id, i.room_id as "roomId", i.inviter_id as "inviterId", i.group_name as "groupName",
               s.active_count as people, s.active_count >= s.member_limit as "isFull",
               to_char(i.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
               ${isoInstant(sql`i.expires_at`)} as "expiresAt"
        from room_invitations i
        join rooms r on r.id = i.room_id and r.state in ('open', 'read_only')
        join room_seats s on s.room_id = r.id
        join ${users} ${au} on au.id = i.inviter_id
        where i.invitee_id = ${input.inviteeId}::uuid and i.status = 'pending'
          and i.expires_at > ${input.now.toISOString()}::timestamptz
          and ${visibleUser(input.inviteeId, au)}
          and (${before?.at ?? null}::timestamptz is null
               or (i.created_at, i.id) < (${before?.at ?? null}::timestamptz, ${before?.id ?? null}::uuid))
        order by i.created_at desc, i.id desc limit ${input.limit}`,
    'objects',
  );
}

/** The name each group had when the invitation was sent, by invitation. */
export async function readInvitationNames(
  db: Db | Tx,
  invitationIds: readonly string[],
): Promise<Map<string, string>> {
  if (invitationIds.length === 0) {
    return new Map();
  }
  // index: room_invitations_pkey
  const rows = await db.execute<{ id: string; name: string }>(
    sql`select id, group_name as name from room_invitations
        where id = any(${idArray(invitationIds)})`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row.name]));
}
