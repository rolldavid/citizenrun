import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { settleRoomReplies } from '../notifications/settle.ts';
import type { RoomAtDoor } from './state.ts';
import { readDiscussionRecords, subjectKey, uuidArray } from './subjects.ts';

// Many members read one room at the same moment. What a room is, and what is each reader's own, is
// asked here for all of them in one statement each, however many they are.

export type RoomReaderFacts = {
  role: 'owner' | 'admin' | 'member';
  epoch: number;
  /** Nothing at or below this place exists for them. */
  floor: number;
  viaSubjectId: string | null;
};

export type RoomWithReaders = Pick<RoomAtDoor, 'id' | 'kind' | 'state' | 'subject'> & {
  revision: number;
  /** What was read at an earlier revision than this one is out of date. */
  resetRevision: number;
  /** The active members among those who ask; nobody else is in it. */
  readers: ReadonlyMap<string, RoomReaderFacts>;
};

type RoomReaderRow = {
  kind: RoomAtDoor['kind'];
  state: RoomAtDoor['state'];
  subjectKind: 'office' | 'person' | null;
  subjectId: string | null;
  revision: string;
  resetRevision: string;
  userId: string | null;
  role: RoomReaderFacts['role'] | null;
  epoch: number | null;
  floor: string | null;
  viaSubjectId: string | null;
};

/** A room and those of these people who are in it now; null when there is no such room. */
export async function readRoomReaders(
  db: Db,
  roomId: string,
  userIds: readonly string[],
): Promise<RoomWithReaders | null> {
  // index: rooms_pkey, room_members_pkey
  const rows = await db.execute<RoomReaderRow>(
    sql`select r.kind, r.state, r.subject_kind as "subjectKind", r.subject_id as "subjectId",
               r.revision, r.reset_revision as "resetRevision", me.user_id as "userId", me.role,
               me.epoch, me.history_floor as floor, me.via_subject_id as "viaSubjectId"
        from rooms r
        left join room_members me on me.room_id = r.id and me.status = 'active'
          and me.user_id = any(${uuidArray(userIds)})
        where r.id = ${roomId}::uuid`,
    'objects',
  );
  const room = rows[0];
  if (room === undefined) {
    return null;
  }
  const readers = new Map<string, RoomReaderFacts>();
  for (const { userId, role, epoch, floor, viaSubjectId } of rows) {
    if (userId !== null && role !== null && epoch !== null) {
      readers.set(userId, { role, epoch, floor: Number(floor), viaSubjectId });
    }
  }
  const { kind, state, subjectKind, subjectId } = room;
  return {
    id: roomId,
    kind,
    state,
    subject:
      subjectKind === null || subjectId === null ? null : { kind: subjectKind, id: subjectId },
    revision: Number(room.revision),
    resetRevision: Number(room.resetRevision),
    readers,
  };
}

/**
 * Those of the readers for whom the record behind the room is there. A group has none; a discussion of
 * somebody who was taken down opens for nobody.
 */
export async function readersOfRecord(
  db: Db,
  room: RoomWithReaders,
  now: Date,
): Promise<ReadonlyMap<string, RoomReaderFacts>> {
  const { kind, subject, readers } = room;
  if (kind === 'group' || readers.size === 0) {
    return readers;
  }
  if (subject === null) {
    return new Map();
  }
  const cameFor = (reader: RoomReaderFacts) => ({
    kind: subject.kind,
    id: reader.viaSubjectId ?? subject.id,
  });
  const subjects = new Map(
    [subject, ...[...readers.values()].map(cameFor)].map((ref) => [ref.id, ref]),
  );
  const records = await readDiscussionRecords(db, [...subjects.values()], now);
  const record = records.get(subjectKey(subject));
  if (record === undefined || record.standing === 'gone') {
    return new Map();
  }
  return new Map([...readers].filter(([, reader]) => records.has(subjectKey(cameFor(reader)))));
}

/** Of these authors the ones each reader has a block with, either way. */
export async function readBlocksAmong(
  db: Db,
  readerIds: readonly string[],
  authorIds: readonly string[],
): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const blocked = new Map<string, Set<string>>();
  if (readerIds.length === 0 || authorIds.length === 0) {
    return blocked;
  }
  const [readers, authors] = [uuidArray(readerIds), uuidArray(authorIds)];
  // index: blocks_pkey, blocks_blocked
  const rows = await db.execute<{ reader: string; author: string }>(
    sql`select b.blocker_id as reader, b.blocked_id as author from blocks b
        where b.blocker_id = any(${readers}) and b.blocked_id = any(${authors})
        union
        select b.blocked_id, b.blocker_id from blocks b
        where b.blocker_id = any(${authors}) and b.blocked_id = any(${readers})`,
    'objects',
  );
  for (const { reader, author } of rows) {
    blocked.set(reader, (blocked.get(reader) ?? new Set()).add(author));
  }
  return blocked;
}

/** What one reader has to do with the people and offices on a page. */
export type ReaderTies = {
  follows: ReadonlySet<string>;
  bookmarks: ReadonlySet<string>;
  /** The own open declaration for an office. */
  declarations: ReadonlyMap<string, string>;
};

const NO_TIES: ReaderTies = { follows: new Set(), bookmarks: new Set(), declarations: new Map() };

export type ReadersTies = { of(readerId: string): ReaderTies };

/**
 * The follows, by `user:id`, `person:id` and `office:id`, the bookmarks and the open declarations of
 * these readers. Following a person or the account that owns their page is one thing, asked by either.
 */
export async function readReaderTies(
  db: Db,
  readerIds: readonly string[],
  on: { users: readonly string[]; people: readonly string[]; offices: readonly string[] },
): Promise<ReadersTies> {
  type Ties = {
    follows: Set<string>;
    bookmarks: Set<string>;
    declarations: Map<string, string>;
  };
  const ties = new Map<string, Ties>();
  const answer: ReadersTies = { of: (readerId) => ties.get(readerId) ?? NO_TIES };
  if (readerIds.length === 0 || on.users.length + on.people.length + on.offices.length === 0) {
    return answer;
  }
  const readers = uuidArray(readerIds);
  const accounts = uuidArray(on.users);
  const people = uuidArray(on.people);
  const offices = uuidArray(on.offices);
  // index: follows_pkey, people_one_owner, people_pkey, bookmarks_pkey, declarations_one_open
  const rows = await db.execute<{
    reader: string;
    tie: 'follow' | 'bookmark' | 'declaration';
    on: string;
    value: string | null;
  }>(
    sql`with wanted (name, type, target) as (
          select 'user:' || w.id, 'user', w.id from unnest(${accounts}) as w (id)
          union all
          select 'user:' || p.claimed_by, 'person', p.id from people p
          where p.claimed_by = any(${accounts}) and p.retired_at is null and p.merged_into is null
          union all
          select 'person:' || w.id, 'person', w.id from unnest(${people}) as w (id)
          union all
          select 'person:' || p.id, 'user', p.claimed_by from people p
          where p.id = any(${people}) and p.claimed_by is not null
          union all
          select 'office:' || w.id, 'office', w.id from unnest(${offices}) as w (id)
        )
        select f.follower_id as reader, 'follow' as tie, w.name as "on", null::text as value
        from wanted w
        join follows f on f.target_type = w.type and f.target_id = w.target
          and f.follower_id = any(${readers})
        union all
        select b.user_id, 'bookmark', b.office_id::text, null from bookmarks b
        where b.user_id = any(${readers}) and b.office_id = any(${offices})
        union all
        select d.user_id, 'declaration', d.office_id::text, d.id::text from declarations d
        where d.user_id = any(${readers}) and d.office_id = any(${offices}) and d.ended_at is null`,
    'objects',
  );
  for (const row of rows) {
    let own = ties.get(row.reader);
    if (own === undefined) {
      own = { follows: new Set(), bookmarks: new Set(), declarations: new Map() };
      ties.set(row.reader, own);
    }
    if (row.tie === 'follow') {
      own.follows.add(row.on);
    } else if (row.tie === 'bookmark') {
      own.bookmarks.add(row.on);
    } else if (row.value !== null) {
      own.declarations.set(row.on, row.value);
    }
  }
  return answer;
}

export type ReadMark = { userId: string; epoch: number; position: number };

/**
 * Moves the read marks of many members of one room, none of them back, settles the rows in Activity
 * about what was read, and returns where each stands.
 * Who is no active member of that membership is not in the answer. Rows are held in one order, so two
 * of these never wait for each other.
 */
export async function moveReadMarks(
  db: Db,
  roomId: string,
  marks: readonly ReadMark[],
): Promise<ReadonlyMap<string, { epoch: number; position: number }>> {
  // index: room_members_pkey, rooms_pkey
  const rows = await db.execute<{ userId: string; epoch: number; position: string }>(
    sql`with wanted as (
          select w.user_id, w.epoch, max(w.position) as position
          from unnest(${sql.param(marks.map(({ userId }) => userId))}::uuid[],
                      ${sql.param(marks.map(({ epoch }) => String(epoch)))}::bigint[],
                      ${sql.param(marks.map(({ position }) => String(position)))}::bigint[])
            as w (user_id, epoch, position)
          group by w.user_id, w.epoch
        ), held as (
          select me.user_id, w.position, coalesce(r.last_position, 0) as latest
          from room_members me
          join wanted w on w.user_id = me.user_id and w.epoch = me.epoch
          join rooms r on r.id = me.room_id
          where me.room_id = ${roomId}::uuid and me.status = 'active'
          order by me.user_id for no key update of me
        )
        update room_members me
        set last_read_position = greatest(me.last_read_position, least(h.position, h.latest))
        from held h
        where me.room_id = ${roomId}::uuid and me.user_id = h.user_id
        returning me.user_id as "userId", me.epoch, me.last_read_position as position`,
    'objects',
  );
  const moved = new Map(
    rows.map(({ userId, epoch, position }) => [userId, { epoch, position: Number(position) }]),
  );
  await settleRoomReplies(db, roomId, moved);
  return moved;
}
