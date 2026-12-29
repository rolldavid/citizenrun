import { localDateTimeIn } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

// The public record behind a discussion, and the rooms that belong to it. Rooms name a record by kind
// and id only: a load joins two records of one person and can part them again, and it never writes to a
// room, so which room stands for a person is worked out at each read.

/** How many joins of records are followed from a person, in both directions. */
const MAX_MERGE_HOPS = 5; // L-person-resolve

export type DiscussionSubjectRef = { kind: 'office' | 'person'; id: string };

/**
 * `current` takes new members, `ended` (a retired office or person, a government that is over) keeps the
 * members it has, `gone` has no public page: nobody sees its room.
 */
export type DiscussionRecord = DiscussionSubjectRef & { standing: 'current' | 'ended' | 'gone' };

/** A room of a record. The first one of a record stands for it, every other one is frozen. */
export type RecordRoom = {
  id: string;
  subjectId: string;
  state: 'open' | 'read_only' | 'archived' | 'hidden';
  memberLimit: number;
  activeCount: number;
};

/** The key of a subject in the maps of this module, however its id is written. */
export function subjectKey(subject: DiscussionSubjectRef): string {
  return `${subject.kind}:${subject.id.toLowerCase()}`;
}

export function uuidArray(ids: readonly string[]): SQL {
  return sql`${sql.param([...new Set(ids)])}::uuid[]`;
}

/** SQL: a takedown of the whole person `<p>` is in force, whether or not somebody claimed the page. */
export function withheld(sourceKey: SQL): SQL {
  // index: suppressions_target_key
  return sql`exists (select 1 from suppressions wsx
    where wsx.target_table = 'people' and wsx.target_key = ${sourceKey} and wsx.field = '*')`;
}

type PersonRecordRow = {
  wanted: string;
  id: string;
  merged: boolean;
  withheld: boolean;
  rosterOnly: boolean;
  retired: boolean;
};

async function readPeople(
  db: Db | Tx,
  ids: readonly string[],
  into: Map<string, DiscussionRecord>,
): Promise<void> {
  // index: people_pkey
  const rows = await db.execute<PersonRecordRow>(
    sql`with recursive chain (wanted, id, merged_into, hops, withheld) as (
          select p.id, p.id, p.merged_into, 0, ${withheld(sql`p.source_key`)}
          from people p where p.id = any(${uuidArray(ids)})
          union all
          select c.wanted, p.id, p.merged_into, c.hops + 1, c.withheld or ${withheld(sql`p.source_key`)}
          from chain c join people p on p.id = c.merged_into
          where c.hops < ${MAX_MERGE_HOPS}
        )
        select distinct on (c.wanted) c.wanted, c.id, c.merged_into is not null as merged, c.withheld,
               p.roster_only as "rosterOnly", p.retired_at is not null as retired
        from chain c join people p on p.id = c.id
        order by c.wanted, c.hops desc`,
    'objects',
  );
  for (const row of rows) {
    into.set(subjectKey({ kind: 'person', id: row.wanted }), {
      kind: 'person',
      id: row.id,
      standing:
        row.merged || row.withheld || row.rosterOnly ? 'gone' : row.retired ? 'ended' : 'current',
    });
  }
}

type OfficeRecordRow = {
  id: string;
  retired: boolean;
  endedOn: string | null;
  timezone: string | null;
};

async function readOffices(
  db: Db | Tx,
  ids: readonly string[],
  now: Date,
  into: Map<string, DiscussionRecord>,
): Promise<void> {
  // index: offices_pkey, jurisdictions_pkey
  const rows = await db.execute<OfficeRecordRow>(
    sql`select o.id, o.retired_at is not null as retired, j.ended_on::text as "endedOn", j.timezone
        from offices o join jurisdictions j on j.id = o.jurisdiction_id
        where o.id = any(${uuidArray(ids)})`,
    'objects',
  );
  for (const row of rows) {
    const over = row.endedOn !== null && row.endedOn <= localDateTimeIn(row.timezone, now).date;
    into.set(subjectKey({ kind: 'office', id: row.id }), {
      kind: 'office',
      id: row.id,
      standing: row.retired || over ? 'ended' : 'current',
    });
  }
}

/**
 * The record each subject leads to now, by the subject's own key: a person joined to another one leads
 * to that one, at most five steps on. A subject that names nothing is left out.
 */
export async function readDiscussionRecords(
  db: Db | Tx,
  subjects: readonly DiscussionSubjectRef[],
  now: Date,
): Promise<Map<string, DiscussionRecord>> {
  const records = new Map<string, DiscussionRecord>();
  const people = subjects.filter((subject) => subject.kind === 'person').map(({ id }) => id);
  const offices = subjects.filter((subject) => subject.kind === 'office').map(({ id }) => id);
  if (people.length > 0) {
    await readPeople(db, people, records);
  }
  if (offices.length > 0) {
    await readOffices(db, offices, now, records);
  }
  return records;
}

/**
 * SQL: the table `family` of the persons `ids` with everybody joined to each: `record_id`, `id`, and
 * whether a takedown of anybody on the way keeps that one's room shut. A record counts as joined only
 * while the row of the join is there and the person still points at the other one; a pair that was
 * parted never does.
 */
function familyOf(ids: readonly string[]): SQL {
  // index: person_merges_to, people_pkey
  return sql`family (record_id, id, hops, withheld) as (
          select w.id, w.id, 0, false from unnest(${uuidArray(ids)}) as w (id)
          union
          select f.record_id, pm.from_person_id, f.hops + 1,
                 f.withheld or ${withheld(sql`joined.source_key`)}
          from family f
          join person_merges pm on pm.to_person_id = f.id and pm.kind = 'merge'
          join people joined on joined.id = pm.from_person_id and joined.merged_into = f.id
          where f.hops < ${MAX_MERGE_HOPS}
        )`;
}

/**
 * The ids each record goes by, by the record's key: its own and those of the records joined to it, also
 * of one that was taken down. What a person decided about any of them, or a ban, holds for the record.
 */
export async function readRecordIds(
  db: Db | Tx,
  records: readonly DiscussionSubjectRef[],
): Promise<Map<string, string[]>> {
  const ids = new Map(records.map((record) => [subjectKey(record), [record.id]]));
  const people = records.filter((record) => record.kind === 'person').map(({ id }) => id);
  if (people.length > 0) {
    // index: person_merges_to, people_pkey
    const rows = await db.execute<{ recordId: string; id: string }>(
      sql`with recursive ${familyOf(people)}
          select distinct record_id as "recordId", id from family where hops > 0`,
      'objects',
    );
    for (const { recordId, id } of rows) {
      ids.get(subjectKey({ kind: 'person', id: recordId }))?.push(id);
    }
  }
  return ids;
}

type RecordRoomRow = RecordRoom & { kind: 'office' | 'person'; recordId: string };

/**
 * The rooms of each record, by the record's key, the one that stands for it first: its own, or else the
 * oldest among those of the records joined to it. The room of a joined record that was taken down is
 * shut for everybody, so it stands for nobody and is left out.
 */
export async function readRecordRooms(
  db: Db | Tx,
  records: readonly DiscussionSubjectRef[],
): Promise<Map<string, RecordRoom[]>> {
  const rooms = new Map<string, RecordRoom[]>();
  const people = records.filter((record) => record.kind === 'person').map(({ id }) => id);
  const offices = records.filter((record) => record.kind === 'office').map(({ id }) => id);
  if (people.length + offices.length === 0) {
    return rooms;
  }
  // index: person_merges_to, people_pkey, rooms_subject, room_seats_pkey
  const rows = await db.execute<RecordRoomRow>(
    sql`with recursive ${familyOf(people)}, wanted (kind, record_id, subject_id) as (
          select distinct 'person', f.record_id, f.id from family f where not f.withheld
          union all
          select 'office', w.id, w.id from unnest(${uuidArray(offices)}) as w (id)
        )
        select w.kind, w.record_id as "recordId", r.id, r.subject_id as "subjectId", r.state,
               s.member_limit as "memberLimit", s.active_count as "activeCount"
        from wanted w
        join rooms r on r.subject_kind = w.kind and r.subject_id = w.subject_id
        join room_seats s on s.room_id = r.id
        order by (r.subject_id = w.record_id) desc, r.created_at, r.id`,
    'objects',
  );
  for (const { kind, recordId, ...room } of rows) {
    const key = subjectKey({ kind, id: recordId });
    rooms.set(key, [...(rooms.get(key) ?? []), room]);
  }
  return rooms;
}
