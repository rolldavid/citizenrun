import { DISCUSSIONS_PER_PERSON } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { standingPerson } from '../sql/taken-down.ts';
import {
  readDiscussionRecords,
  readRecordIds,
  readRecordRooms,
  subjectKey,
  uuidArray,
} from './subjects.ts';
import type { DiscussionRecord, DiscussionSubjectRef, RecordRoom } from './subjects.ts';

// What one person's own state in a discussion is, for a page of its record and for the list of what
// they follow. Never whether a room exists: a person without a membership gets the same answer either
// way.

export type ViewerChatState =
  | 'none'
  | 'joined'
  | 'left'
  | 'pending'
  | 'full'
  | 'chat_limit'
  | 'paused'
  | 'closed'
  | 'unavailable';

export type ViewerDiscussion = {
  record: DiscussionRecord;
  state: ViewerChatState;
  roomId: string | null;
  epoch: number | null;
};

type OwnRow = {
  roomId: string;
  status: 'active' | 'left' | 'removed' | null;
  epoch: number | null;
  /** Of a person's room: the page that stands now for the one the viewer came for. */
  cameFor: string | null;
};

function stateOf(input: {
  record: DiscussionRecord;
  room: RecordRoom | undefined;
  own: OwnRow | undefined;
  /** The viewer came for a record that has been parted from this one: for them the room is frozen. */
  parted: boolean;
  bannedAny: boolean;
  waiting: boolean;
  joinsOpen: boolean;
  atLimit: boolean;
}): ViewerChatState {
  const { record, room, own } = input;
  if (record.standing === 'gone' || room?.state === 'hidden' || input.bannedAny) {
    return 'unavailable';
  }
  if (own?.status === 'active' && !input.parted) {
    return 'joined';
  }
  if (record.standing === 'ended' || room?.state === 'archived') {
    return 'closed';
  }
  if (own?.status === 'active') {
    // Discuss makes this record the one they came for.
    return 'none';
  }
  if (own?.status === 'left') {
    return 'left';
  }
  if (input.waiting) {
    return 'pending';
  }
  if (!input.joinsOpen) {
    return 'paused';
  }
  if (room !== undefined && room.activeCount >= room.memberLimit) {
    return 'full';
  }
  return input.atLimit ? 'chat_limit' : 'none';
}

/**
 * The viewer's state for each subject, by the subject's own key; one that names nothing is left out.
 * A fixed number of statements, however many subjects there are.
 */
export async function readViewerDiscussions(
  db: Db | Tx,
  input: {
    viewerId: string;
    subjects: readonly DiscussionSubjectRef[];
    joinsOpen: boolean;
    now: Date;
  },
): Promise<Map<string, ViewerDiscussion>> {
  const { viewerId, subjects, joinsOpen, now } = input;
  const result = new Map<string, ViewerDiscussion>();
  const records = await readDiscussionRecords(db, subjects, now);
  if (records.size === 0) {
    return result;
  }
  const rooms = await readRecordRooms(db, [...records.values()]);
  const ids = await readRecordIds(db, [...records.values()]);
  const first = [...rooms.values()].flatMap(([room]) => (room === undefined ? [] : [room.id]));
  // index: room_members_pkey, people_pkey
  const own = await db.execute<OwnRow>(
    sql`select r.id as "roomId", m.status, m.epoch,
               case when m.status = 'active' then ${standingPerson(sql`m.via_subject_id`)} end
                 as "cameFor"
        from unnest(${uuidArray(first)}) as r (id)
        left join room_members m on m.room_id = r.id and m.user_id = ${viewerId}::uuid`,
    'objects',
  );
  const ownOf = new Map(own.map((row) => [row.roomId, row]));
  // index: room_join_intents_pkey, room_sanctions_user, room_members_user
  const [facts] = await db.execute<{ waiting: string[]; barred: string[]; atLimit: boolean }>(
    sql`select array(select i.subject_kind || ':' || i.subject_id from room_join_intents i
                     where i.user_id = ${viewerId}::uuid) as waiting,
               array(select sr.subject_kind || ':' || sr.subject_id
                     from room_sanctions s join rooms sr on sr.id = s.room_id
                     where s.user_id = ${viewerId}::uuid and s.kind = 'ban' and s.lifted_at is null
                       and sr.subject_id is not null) as barred,
               (select count(*) from (
                  select 1 from room_members c join rooms cr on cr.id = c.room_id
                  where c.user_id = ${viewerId}::uuid and c.status = 'active'
                    and cr.kind = 'discussion'
                  limit ${DISCUSSIONS_PER_PERSON}) as counted) >= ${DISCUSSIONS_PER_PERSON}
                 as "atLimit"`,
    'objects',
  );
  const waiting = new Set(facts?.waiting ?? []);
  const barred = new Set(facts?.barred ?? []);
  for (const subject of subjects) {
    const key = subjectKey(subject);
    const record = records.get(key);
    if (record === undefined) {
      continue;
    }
    const room = rooms.get(subjectKey(record))?.[0];
    const mine = room === undefined ? undefined : ownOf.get(room.id);
    const state = stateOf({
      record,
      room,
      own: mine,
      parted: record.kind === 'person' && mine?.cameFor !== record.id,
      bannedAny: (ids.get(subjectKey(record)) ?? []).some((id) =>
        barred.has(subjectKey({ kind: record.kind, id })),
      ),
      waiting: waiting.has(key) || waiting.has(subjectKey(record)),
      joinsOpen,
      atLimit: facts?.atLimit === true,
    });
    const known =
      state !== 'unavailable' &&
      mine !== undefined &&
      mine.status !== null &&
      !(mine.status === 'active' && state !== 'joined');
    result.set(key, {
      record,
      state,
      roomId: known ? mine.roomId : null,
      epoch: known ? mine.epoch : null,
    });
  }
  return result;
}

/** One room as the door of a link needs it, with the reader's own membership. */
export type RoomAtDoor = {
  id: string;
  kind: 'discussion' | 'group';
  state: RecordRoom['state'];
  subject: DiscussionSubjectRef | null;
  member: {
    status: 'active' | 'left' | 'removed';
    epoch: number;
    viaSubjectId: string | null;
  } | null;
};

/** A room by its id; null when there is none. A visitor has no membership. */
export async function readRoomAtDoor(
  db: Db | Tx,
  roomId: string,
  viewerId: string | null,
): Promise<RoomAtDoor | null> {
  // index: rooms_pkey, room_members_pkey
  const [row] = await db.execute<{
    id: string;
    kind: RoomAtDoor['kind'];
    state: RoomAtDoor['state'];
    subjectKind: 'office' | 'person' | null;
    subjectId: string | null;
    status: 'active' | 'left' | 'removed' | null;
    epoch: number | null;
    viaSubjectId: string | null;
  }>(
    sql`select r.id, r.kind, r.state, r.subject_kind as "subjectKind", r.subject_id as "subjectId",
               m.status, m.epoch, m.via_subject_id as "viaSubjectId"
        from rooms r
        left join room_members m on m.room_id = r.id and m.user_id = ${viewerId}::uuid
        where r.id = ${roomId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  return {
    id: row.id,
    kind: row.kind,
    state: row.state,
    subject:
      row.subjectKind === null || row.subjectId === null
        ? null
        : { kind: row.subjectKind, id: row.subjectId },
    member:
      row.status === null || row.epoch === null
        ? null
        : { status: row.status, epoch: row.epoch, viaSubjectId: row.viaSubjectId },
  };
}

type CardRow = {
  kind: 'office' | 'person';
  id: string;
  slug: string;
  name: string;
  place: string | null;
};

/** The public name, page name and place of each record, by its key. A person's place is their office's. */
export async function readDiscussionCards(
  db: Db | Tx,
  records: readonly DiscussionSubjectRef[],
): Promise<Map<string, Omit<CardRow, 'kind' | 'id'>>> {
  const offices = records.filter((record) => record.kind === 'office').map(({ id }) => id);
  const people = records.filter((record) => record.kind === 'person').map(({ id }) => id);
  // index: offices_pkey, people_pkey, officeholders_person, candidacies_person
  const rows = await db.execute<CardRow>(
    sql`select 'office' as kind, o.id, o.slug, o.title as name, j.name as place
        from offices o join jurisdictions j on j.id = o.jurisdiction_id
        where o.id = any(${uuidArray(offices)})
        union all
        select 'person', p.id, p.slug, p.name,
               (select pj.name from (
                  select h.office_id, 0 as part, h.since as day from officeholders h
                  where h.person_id = p.id and h.until is null
                  union all
                  select e.office_id, 1, e.election_date from candidacies c
                  join elections e on e.id = c.election_id
                  where c.person_id = p.id
                ) as held
                join offices po on po.id = held.office_id
                join jurisdictions pj on pj.id = po.jurisdiction_id
                order by held.part, held.day desc nulls last, held.office_id limit 1)
        from people p where p.id = any(${uuidArray(people)})`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      subjectKey({ kind: row.kind, id: row.id }),
      { slug: row.slug, name: row.name, place: row.place },
    ]),
  );
}

/** What a member's view of a room shows beside its subject. */
export type RoomForMember = {
  title: string | null;
  role: 'owner' | 'admin' | 'member';
  muted: boolean;
  lastReadPosition: number;
  latestPosition: number;
  revision: number;
  activeCount: number;
  /** A sanction that keeps the member from writing, with its end if it has one. */
  restricted: { until: Date | null } | null;
};

/** The room as one active member of it sees it; null for anybody else. */
export async function readRoomForMember(
  db: Db | Tx,
  roomId: string,
  userId: string,
  now: Date,
): Promise<RoomForMember | null> {
  // index: rooms_pkey, room_seats_pkey, room_members_pkey, room_sanctions_one
  const [row] = await db.execute<
    Omit<RoomForMember, 'restricted' | 'lastReadPosition' | 'latestPosition' | 'revision'> & {
      lastReadPosition: string;
      latestPosition: string;
      revision: string;
      restricted: boolean;
      until: string | null;
    }
  >(
    sql`select r.name as title, m.role, m.muted, m.last_read_position::int8 as "lastReadPosition",
               greatest(coalesce(r.last_position, 0), m.history_floor)::int8 as "latestPosition",
               r.revision, s.active_count as "activeCount", x.id is not null as restricted,
               to_char(x.until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as until
        from room_members m
        join rooms r on r.id = m.room_id
        join room_seats s on s.room_id = r.id
        left join room_sanctions x on x.room_id = m.room_id and x.user_id = m.user_id
          and x.kind = 'read_only' and x.lifted_at is null
          and (x.until is null or x.until > ${now.toISOString()}::timestamptz)
        where m.room_id = ${roomId}::uuid and m.user_id = ${userId}::uuid and m.status = 'active'`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  const { restricted, until, ...rest } = row;
  return {
    ...rest,
    lastReadPosition: Number(row.lastReadPosition),
    latestPosition: Number(row.latestPosition),
    revision: Number(row.revision),
    restricted: restricted ? { until: until === null ? null : new Date(until) } : null,
  };
}

/** Whether `room` is the one that stands for the record this member came for. */
export async function readMemberStanding(
  db: Db | Tx,
  room: RoomAtDoor,
  now: Date,
): Promise<{ record: DiscussionRecord; own: DiscussionRecord; frozen: boolean } | null> {
  if (room.subject === null) {
    return null;
  }
  const via = { kind: room.subject.kind, id: room.member?.viaSubjectId ?? room.subject.id };
  const records = await readDiscussionRecords(db, [room.subject, via], now);
  const record = records.get(subjectKey(room.subject));
  const own = records.get(subjectKey(via));
  if (record === undefined || own === undefined) {
    return null;
  }
  const standing = (await readRecordRooms(db, [own])).get(subjectKey(own))?.[0];
  return { record, own, frozen: standing?.id !== room.id };
}
