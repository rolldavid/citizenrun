import { LAST_VISIBLE_SEARCH_REQUEST, LAST_VISIBLE_SEARCH_ROOM } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../client.ts';
import { users } from '../schema/accounts.ts';
import { roomMessages } from '../schema/rooms.ts';
import { roomAuthorShown, visibleRoomMessage } from '../sql/visibility.ts';
import { readDiscussionRecords, subjectKey } from './subjects.ts';
import type { DiscussionRecord, DiscussionSubjectRef } from './subjects.ts';

// The rooms of one person's list of chats. Nothing is stored for a reader when somebody writes: what
// is new, and when a room last moved, comes from the row of the room and the reader's own mark. Only
// where the newest message is from somebody the reader does not see is the one before it looked for.

const m = alias(roomMessages, 'm');
const au = alias(users, 'au');

/** An instant with microseconds, as the list of direct messages orders by. */
export function microInstant(column: SQL): SQL {
  return sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export type InboxRoom = {
  id: string;
  kind: 'group' | 'discussion';
  subject: DiscussionSubjectRef | null;
  /** Where the subject leads now; null for a group. */
  record: DiscussionRecord | null;
  muted: boolean;
  floor: number;
  joinedAt: string;
  addedByFollow: boolean;
  /** When it last moved for this reader. */
  activityAt: string;
  /** The newest message this reader may see; null when there is none or it was not found. */
  lastMessageId: string | null;
  unread: boolean;
};

type InboxDbRow = {
  id: string;
  kind: InboxRoom['kind'];
  subjectKind: DiscussionSubjectRef['kind'] | null;
  subjectId: string | null;
  muted: boolean;
  floor: string;
  readPosition: string;
  joinedAt: string;
  visibleAt: string | null;
  entry: string;
  lastId: string | null;
  lastPosition: string | null;
  lastAt: string | null;
  lastOwn: boolean;
  lastShown: boolean;
  /** Of a protected group: when the newest text came, if this person was in it by then. */
  protectedAt: string | null;
};

const laterOf = (one: string, other: string | null): string =>
  other !== null && other > one ? other : one;

type Found = { id: string; position: string; at: string; own: boolean };

/** The newest message the reader may see in each room, looked for from the top down. */
async function searchLastVisible(
  db: Db,
  viewerId: string,
  rooms: readonly { id: string; floor: string }[],
): Promise<Map<string, Found>> {
  if (rooms.length === 0) {
    return new Map();
  }
  const ids = sql`${sql.param(rooms.map(({ id }) => id))}::uuid[]`;
  const floors = sql`${sql.param(rooms.map(({ floor }) => floor))}::bigint[]`;
  // index: room_messages_position, users_pkey
  const rows = await db.execute<Found & { roomId: string }>(
    sql`select w.id as "roomId", v.id, v.position, ${microInstant(sql`v.posted_at`)} as at,
               v.sender_id is not distinct from ${viewerId}::uuid as own
        from unnest(${ids}, ${floors}) as w (id, floor)
        cross join lateral (
          select m.id, m.position, m.posted_at, m.sender_id
          from (select * from room_messages top
                where top.room_id = w.id and top.position > w.floor
                order by top.position desc limit ${LAST_VISIBLE_SEARCH_ROOM}) m
          left join ${users} ${au} on au.id = m.sender_id
          where m.deleted_at is null and ${visibleRoomMessage(viewerId, m, au, sql`w.floor`)}
          order by m.position desc limit 1) v`,
    'objects',
  );
  return new Map(rows.map(({ roomId, ...found }) => [roomId, found]));
}

/** Every room the reader is in and may open, in no order. A fixed number of statements. */
export async function readInboxRooms(
  db: Db,
  input: { viewerId: string; kind: 'group' | 'discussion' | null; now: Date },
): Promise<InboxRoom[]> {
  const { viewerId, kind, now } = input;
  // index: room_members_user, rooms_pkey, users_pkey, chat_queues_room
  const rows = await db.execute<InboxDbRow>(
    sql`select r.id, r.kind, r.subject_kind as "subjectKind", r.subject_id as "subjectId",
               me.muted, me.history_floor as floor, me.last_read_position as "readPosition",
               ${microInstant(sql`me.joined_at`)} as "joinedAt",
               ${microInstant(sql`me.last_visible_at`)} as "visibleAt", me.entry,
               r.last_message_id as "lastId", r.last_position as "lastPosition",
               ${microInstant(sql`r.last_message_at`)} as "lastAt",
               (r.last_sender_id is not null and r.last_sender_id = ${viewerId}::uuid) as "lastOwn",
               ${roomAuthorShown(viewerId, sql`r.last_sender_id`, au)} is true as "lastShown",
               (select ${microInstant(sql`q.last_text_at`)} from chat_queues q
                where q.room_id = r.id and q.last_text_at > me.joined_at) as "protectedAt"
        from room_members me
        join rooms r on r.id = me.room_id
        left join lateral (select * from users where id = r.last_sender_id limit 1) au on true
        where me.user_id = ${viewerId}::uuid and me.status = 'active' and r.state <> 'hidden'
          and (${kind}::text is null or r.kind = ${kind}::text)`,
    'objects',
  );
  const hasLast = (row: InboxDbRow): boolean =>
    row.lastPosition !== null && Number(row.lastPosition) > Number(row.floor);
  const unseen = rows
    .filter((row) => hasLast(row) && !row.lastShown)
    .sort((a, b) => ((a.lastAt ?? '') < (b.lastAt ?? '') ? 1 : -1))
    .slice(0, LAST_VISIBLE_SEARCH_REQUEST / LAST_VISIBLE_SEARCH_ROOM);
  const found = await searchLastVisible(db, viewerId, unseen);
  const records = await readDiscussionRecords(
    db,
    rows.flatMap((row) => {
      const subject = subjectOf(row);
      return subject === null ? [] : [subject];
    }),
    now,
  );
  return rows.flatMap((row): InboxRoom[] => {
    const subject = subjectOf(row);
    const record = subject === null ? null : (records.get(subjectKey(subject)) ?? null);
    if (subject !== null && (record === null || record.standing === 'gone')) {
      return [];
    }
    const last: Found | undefined =
      hasLast(row) && row.lastShown && row.lastId !== null && row.lastAt !== null
        ? { id: row.lastId, position: row.lastPosition ?? '0', at: row.lastAt, own: row.lastOwn }
        : found.get(row.id);
    return [
      {
        id: row.id,
        kind: row.kind,
        subject,
        record,
        muted: row.muted,
        floor: Number(row.floor),
        joinedAt: row.joinedAt,
        addedByFollow: row.entry === 'fill_in',
        activityAt: laterOf(last?.at ?? row.visibleAt ?? row.joinedAt, row.protectedAt),
        lastMessageId: last?.id ?? null,
        unread: last !== undefined && !last.own && Number(last.position) > Number(row.readPosition),
      },
    ];
  });
}

function subjectOf(row: InboxDbRow): DiscussionSubjectRef | null {
  return row.subjectKind === null || row.subjectId === null
    ? null
    : { kind: row.subjectKind, id: row.subjectId };
}
