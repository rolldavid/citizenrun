import { displayPersonName } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { readRoomNames } from '../room-body.ts';
import { readDiscussionRecords, subjectKey } from './subjects.ts';
import type { DiscussionSubjectRef } from './subjects.ts';
import { readDiscussionCards } from './state.ts';

/** One room of a user's export. No other member, no count and no room id. */
export type ExportRoom = {
  kind: 'discussion' | 'group';
  /** Null when the room is hidden or its record has no page: its name is not the user's to keep. */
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
  subjectKind: DiscussionSubjectRef['kind'] | null;
  subjectId: string | null;
  role: ExportRoom['role'];
  joinedAt: string;
  leftAt: string | null;
  muted: boolean;
};

/** Every room the user is or was in, in the order in which they came in. */
export async function readRoomsOfUser(
  db: Db | Tx,
  userId: string,
  now: Date,
): Promise<ExportRoom[]> {
  // index: room_members_user, room_members_ended, rooms_pkey
  const rows = await db.execute<Row>(
    sql`select r.id, r.kind, r.state = 'hidden' as hidden, r.subject_kind as "subjectKind",
               r.subject_id as "subjectId", m.role, m.joined_at::text as "joinedAt",
               m.ended_at::text as "leftAt", m.muted
        from room_members m join rooms r on r.id = m.room_id
        where m.user_id = ${userId}::uuid
        order by m.joined_at, m.room_id`,
    'objects',
  );
  const subjectOf = (row: Row): DiscussionSubjectRef | null =>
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
  return rows.map((row) => {
    const subject = subjectOf(row);
    const record = subject === null ? undefined : records.get(subjectKey(subject));
    const card = record === undefined ? undefined : cards.get(subjectKey(record));
    const recordName =
      card === undefined
        ? null
        : record?.kind === 'person'
          ? displayPersonName(card.name)
          : card.name;
    return {
      kind: row.kind,
      title: row.hidden ? null : row.kind === 'group' ? (names.get(row.id) ?? null) : recordName,
      role: row.role,
      joinedAt: new Date(row.joinedAt),
      leftAt: row.leftAt === null ? null : new Date(row.leftAt),
      muted: row.muted,
    };
  });
}
