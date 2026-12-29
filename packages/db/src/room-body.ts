import { ROOM_REPLY_PREVIEW_MAX, previewText } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db, Tx } from './client.ts';
import { users } from './schema/accounts.ts';
import { roomMessages } from './schema/rooms.ts';
import {
  roomAuthorShown,
  shownRoomMessage,
  visibleRoomMessage,
  visibleUser,
} from './sql/visibility.ts';

// The only code that reads or writes the text of rooms: room_messages.body, rooms.name,
// room_invitations.group_name and chat_attachments.name. A removed or held message has no text for
// anybody but its author. Every statement is a parameterised template; nothing here logs.

export type RoomMessageStatus = 'processing' | 'sent' | 'held' | 'blocked';
type SharedKind = 'office' | 'person';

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
    sql`with room as (
          update rooms set head_position = head_position + 1, revision = revision + 1,
            last_message_id = case when ${sent} then ${id} else last_message_id end,
            last_position = case when ${sent} then head_position + 1 else last_position end,
            last_message_at = case when ${sent} then ${now} else last_message_at end,
            last_sender_id = case when ${sent} then ${sender} else last_sender_id end,
            updated_at = ${now}
          where id = ${input.roomId}::uuid
          returning id, head_position, revision
        ), stored as (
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
  },
): Promise<{ id: string; same: boolean } | null> {
  // index: room_messages_send
  const [row] = await db.execute<{ id: string; same: boolean }>(
    sql`select id, (purged_at is not null or (
                 body is not distinct from ${input.body}::text
                 and reply_to_id is not distinct from ${input.replyToId}::uuid
                 and shared_type is not distinct from ${input.shared?.type ?? null}::text
                 and shared_id is not distinct from ${input.shared?.id ?? null}::uuid)) as same
        from room_messages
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

/** The viewer's own messages that have no place in the room yet, or never got one. */
export async function selectOwnPending(
  db: Db,
  reader: Pick<RoomReader, 'roomId' | 'viewerId'>,
  limit: number,
): Promise<ShownRoomMessage[]> {
  // index: room_messages_sender
  const rows = await db.execute<RoomMessageDbRow>(
    sql`select ${columnsFor(reader.viewerId)} from room_messages m
        where m.sender_id = ${reader.viewerId}::uuid and m.room_id = ${reader.roomId}::uuid
          and m.position is null and m.deleted_at is null
        order by m.id desc limit ${limit}`,
    'objects',
  );
  return rows.map(rowOf).reverse();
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

/**
 * What changed in a room after one revision and up to another, by revision. `gone` holds a message
 * the viewer could see at `after` and may not see now; one they never saw is in neither list.
 */
export async function selectRoomChanges(
  db: Db,
  reader: RoomReader,
  range: { after: number; upTo: number },
  limit: number,
): Promise<{ rows: ShownRoomMessage[]; gone: string[]; upTo: number; more: boolean }> {
  const viewer = sql`${reader.viewerId}::uuid`;
  // index: room_messages_revision, users_pkey
  const found = await db.execute<RoomMessageDbRow & { shown: boolean; seen: boolean }>(
    sql`select ${columnsFor(reader.viewerId)},
               ${shownRoomMessage(reader.viewerId, m, au, reader.floor)} is true as shown,
               (m.sent_revision <= ${range.after} and m.position > ${reader.floor}
                 and m.sender_id is distinct from ${viewer} and m.status = 'held'
                 and ${roomAuthorShown(reader.viewerId, m.senderId, au)}) is true as seen
        from ${roomMessages} ${m} left join ${users} ${au} on au.id = m.sender_id
        where m.room_id = ${reader.roomId}::uuid and m.revision > ${range.after}
          and m.revision <= ${range.upTo}
        order by m.revision limit ${limit + 1}`,
    'objects',
  );
  const taken = found.slice(0, limit);
  const last = taken.at(-1);
  const more = found.length > limit && last !== undefined;
  return {
    rows: taken.filter((row) => row.shown).map(rowOf),
    gone: taken.filter((row) => !row.shown && row.seen).map((row) => row.id),
    upTo: more ? Number(last.revision) : range.upTo,
    more,
  };
}

/** The start of a message that an answer or a list repeats. */
export type RoomMessageExcerpt = {
  id: string;
  position: number;
  senderId: string | null;
  text: string | null;
  shared: boolean;
};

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
  // index: room_messages_pkey, users_pkey
  const rows = await db.execute<Omit<RoomMessageExcerpt, 'position'> & { position: string }>(
    sql`select m.id, m.position, m.sender_id as "senderId",
               left(m.body, ${ROOM_REPLY_PREVIEW_MAX}::int + 1) as text,
               m.shared_id is not null as shared
        from unnest(${sql.param(messages.map(({ id }) => id))}::uuid[], ${floors}) as w (id, floor)
        join ${roomMessages} ${m} on m.id = w.id
        left join ${users} ${au} on au.id = m.sender_id
        where m.deleted_at is null
          and ${visibleRoomMessage(viewerId, m, au, sql`w.floor`)}`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      row.id,
      {
        ...row,
        position: Number(row.position),
        text: row.text === null ? null : previewText(row.text, ROOM_REPLY_PREVIEW_MAX, 'collapse'),
      },
    ]),
  );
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
  // index: room_invitations_invitee, rooms_pkey, users_pkey
  return db.execute<OpenInvitation>(
    sql`select i.id, i.room_id as "roomId", i.inviter_id as "inviterId", i.group_name as "groupName",
               to_char(i.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
               ${isoInstant(sql`i.expires_at`)} as "expiresAt"
        from room_invitations i
        join rooms r on r.id = i.room_id and r.state in ('open', 'read_only')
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
