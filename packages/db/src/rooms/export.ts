import { displayPersonName } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { readRoomNames } from '../room-body.ts';
import { readDiscussionRecords, subjectKey, uuidArray } from './subjects.ts';
import type { DiscussionSubjectRef } from './subjects.ts';
import { readDiscussionCards } from './state.ts';

/** One room of a user's export. No other member, no count and no room id. */
export type ExportRoom = {
  kind: 'discussion' | 'group';
  /**
   * Null when the room is hidden, its record has no page or it is a group they are no longer in: its
   * name is not the user's to keep.
   */
  title: string | null;
  role: 'owner' | 'admin' | 'member';
  joinedAt: Date;
  leftAt: Date | null;
  muted: boolean;
};

type Row = {
  kind: ExportRoom['kind'];
  id: string;
  hidden: boolean;
  /** Whether the person is in it now. */
  there: boolean;
  subjectKind: DiscussionSubjectRef['kind'] | null;
  subjectId: string | null;
  role: ExportRoom['role'];
  joinedAt: string;
  leftAt: string | null;
  muted: boolean;
};

/** What a room is, and how a person's own file names it. */
export type ExportRoomName = Pick<ExportRoom, 'kind' | 'title'>;

type NamedRow = Pick<Row, 'kind' | 'id' | 'hidden' | 'there' | 'subjectKind' | 'subjectId'>;

async function namesOf(
  db: Db | Tx,
  rows: readonly NamedRow[],
  now: Date,
): Promise<Map<string, ExportRoomName>> {
  const subjectOf = (row: NamedRow): DiscussionSubjectRef | null =>
    row.subjectKind === null || row.subjectId === null
      ? null
      : { kind: row.subjectKind, id: row.subjectId };
  const subjects = rows.map(subjectOf).filter((subject) => subject !== null);
  const records = await readDiscussionRecords(db, subjects, now);
  const names = await readRoomNames(
    db,
    rows.filter((row) => row.kind === 'group').map((row) => row.id),
  );
  const cards = await readDiscussionCards(
    db,
    [...records.values()].filter((record) => record.standing !== 'gone'),
  );
  return new Map(
    rows.map((row) => {
      const subject = subjectOf(row);
      const record = subject === null ? undefined : records.get(subjectKey(subject));
      const card = record === undefined ? undefined : cards.get(subjectKey(record));
      const recordName =
        card === undefined
          ? null
          : record?.kind === 'person'
            ? displayPersonName(card.name)
            : card.name;
      // A group may have been renamed since the person left it, and that name is not theirs to know.
      const groupName = row.there ? (names.get(row.id) ?? null) : null;
      const title = row.kind === 'group' ? groupName : recordName;
      return [row.id, { kind: row.kind, title: row.hidden ? null : title }];
    }),
  );
}

/**
 * The kind and title of each room, for what a person wrote there. A hidden one has no title, nor has a
 * group they are no longer in.
 */
export async function readExportRoomNames(
  db: Db | Tx,
  userId: string,
  roomIds: readonly string[],
  now: Date,
): Promise<Map<string, ExportRoomName>> {
  if (roomIds.length === 0) {
    return new Map();
  }
  // index: rooms_pkey, room_members_pkey
  const rows = await db.execute<NamedRow>(
    sql`select r.id, r.kind, r.state = 'hidden' as hidden, r.subject_kind as "subjectKind",
               r.subject_id as "subjectId",
               exists (select 1 from room_members m
                       where m.room_id = r.id and m.user_id = ${userId}::uuid
                         and m.status = 'active') as there
        from rooms r where r.id = any(${uuidArray(roomIds)})`,
    'objects',
  );
  return namesOf(db, rows, now);
}

/** Every room the user is or was in, in the order in which they came in. */
export async function readRoomsOfUser(
  db: Db | Tx,
  userId: string,
  now: Date,
): Promise<ExportRoom[]> {
  // index: room_members_user, room_members_ended, rooms_pkey
  const rows = await db.execute<Row>(
    sql`select r.id, r.kind, r.state = 'hidden' as hidden, r.subject_kind as "subjectKind",
               r.subject_id as "subjectId", m.status = 'active' as there, m.role, m.joined_at::text as "joinedAt",
               m.ended_at::text as "leftAt", m.muted
        from room_members m join rooms r on r.id = m.room_id
        where m.user_id = ${userId}::uuid
        order by m.joined_at, m.room_id`,
    'objects',
  );
  const names = await namesOf(db, rows, now);
  return rows.map((row) => ({
    kind: row.kind,
    title: names.get(row.id)?.title ?? null,
    role: row.role,
    joinedAt: new Date(row.joinedAt),
    leftAt: row.leftAt === null ? null : new Date(row.leftAt),
    muted: row.muted,
  }));
}
