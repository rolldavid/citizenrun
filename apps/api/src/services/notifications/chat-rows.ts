import {
  addedDiscussionsSql,
  nameableRooms,
  readDiscussionCards,
  readDiscussionRecords,
  readInvitationNames,
  readRoomNames,
  subjectKey,
  targetSchemaFor,
} from '@citizenrun/db';
import type { Db, DiscussionSubjectRef, Tx } from '@citizenrun/db';
import type { ActivityRoomRef } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { publicSubject } from '../rooms/subjects.ts';

// What the rows of Activity about chats say, read when they are listed: how a room is called now, the
// name in an invitation, and the discussions the follows of a day brought. No text of a message.

type Head = { type: string; target: unknown };

type AddedDiscussions = { roomId: string; count: number };

export type ChatRows = {
  /** The name of the group, by invitation. */
  invitations: ReadonlyMap<string, string>;
  /** The newest discussion and how many there are, by UTC day. */
  added: ReadonlyMap<string, AddedDiscussions>;
  /** By id; a discussion whose record has no public page is left out. */
  rooms: ReadonlyMap<string, ActivityRoomRef>;
  /** The rooms a notice about a removed message may name, by id. */
  noticeRooms: ReadonlySet<string>;
};

/** Whether a notice is about a message that was removed: its subject is the room it was in. */
function isRemovedMessage(target: { notice: string; subject_type: string }): boolean {
  return target.notice === 'content_removed' && target.subject_type === 'room';
}

async function readAdded(
  db: Db | Tx,
  viewerId: string,
  days: readonly string[],
): Promise<Map<string, AddedDiscussions>> {
  if (days.length === 0) {
    return new Map();
  }
  const rows = await db.execute<{ day: string } & AddedDiscussions>(
    sql`select d.day, (array_agg(a.room_id order by a.joined_at desc, a.room_id))[1] as "roomId",
               count(*)::int as count
        from unnest(${sql.param([...new Set(days)])}::text[]) as d(day)
        cross join lateral ${addedDiscussionsSql(viewerId, sql`d.day`)} a
        group by d.day`,
    'objects',
  );
  return new Map(rows.map(({ day, roomId, count }) => [day, { roomId, count }]));
}

type RoomDbRow = {
  id: string;
  kind: ActivityRoomRef['kind'];
  subjectKind: DiscussionSubjectRef['kind'] | null;
  subjectId: string | null;
};

async function readRooms(
  db: Db | Tx,
  ids: readonly string[],
  now: Date,
): Promise<Map<string, ActivityRoomRef>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: rooms_pkey
  const rows = await db.execute<RoomDbRow>(
    sql`select id, kind, subject_kind as "subjectKind", subject_id as "subjectId" from rooms
        where id = any(${sql.param([...new Set(ids)])}::uuid[])`,
    'objects',
  );
  const subjects = rows.flatMap((row): DiscussionSubjectRef[] =>
    row.subjectKind === null || row.subjectId === null
      ? []
      : [{ kind: row.subjectKind, id: row.subjectId }],
  );
  const [names, records] = await Promise.all([
    readRoomNames(
      db,
      rows.filter((row) => row.kind === 'group').map((row) => row.id),
    ),
    readDiscussionRecords(db, subjects, now),
  ]);
  const cards = await readDiscussionCards(db, [...records.values()]);
  const found = new Map<string, ActivityRoomRef>();
  for (const { id, kind, subjectKind, subjectId } of rows) {
    if (subjectKind === null || subjectId === null) {
      const name = names.get(id);
      if (name !== undefined) {
        found.set(id, { id, kind, name, subject: null });
      }
      continue;
    }
    const record = records.get(subjectKey({ kind: subjectKind, id: subjectId }));
    const subject =
      record === undefined ? null : publicSubject(record, cards.get(subjectKey(record)));
    if (subject !== null) {
      found.set(id, { id, kind, name: null, subject });
    }
  }
  return found;
}

/** A fixed number of statements for all the heads, and none when no head is about a chat. */
export async function readChatRows(
  db: Db | Tx,
  viewerId: string,
  heads: Iterable<Head>,
  now: Date,
): Promise<ChatRows> {
  const invitationIds: string[] = [];
  const days: string[] = [];
  const roomIds: string[] = [];
  const noticeRoomIds: string[] = [];
  for (const { type, target } of heads) {
    if (type === 'group_invited') {
      const parsed = targetSchemaFor(type).safeParse(target);
      invitationIds.push(...(parsed.success ? [parsed.data.id] : []));
    } else if (type === 'discussion_added') {
      const parsed = targetSchemaFor(type).safeParse(target);
      days.push(...(parsed.success ? [parsed.data.day] : []));
    } else if (type === 'room_reply') {
      const parsed = targetSchemaFor(type).safeParse(target);
      roomIds.push(...(parsed.success ? [parsed.data.room_id] : []));
    } else if (type === 'account_notice') {
      const parsed = targetSchemaFor(type).safeParse(target);
      if (parsed.success && isRemovedMessage(parsed.data)) {
        noticeRoomIds.push(parsed.data.subject_id);
      }
    }
  }
  const [noticeRooms, invitations, added] = await Promise.all([
    nameableRooms(db, viewerId, noticeRoomIds),
    readInvitationNames(db, invitationIds),
    readAdded(db, viewerId, days),
  ]);
  const rooms = await readRooms(
    db,
    [...roomIds, ...noticeRooms, ...[...added.values()].map(({ roomId }) => roomId)],
    now,
  );
  return { invitations, added, rooms, noticeRooms };
}
