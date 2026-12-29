import {
  DISCUSSION_MEMBER_LIMIT,
  DISCUSSIONS_PER_PERSON,
  newDiscussionId,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { standingPerson } from '../sql/taken-down.ts';
import {
  readDiscussionRecords,
  readRecordIds,
  readRecordRooms,
  subjectKey,
  uuidArray,
} from './subjects.ts';
import type { DiscussionRecord, DiscussionSubjectRef, RecordRoom } from './subjects.ts';

// The one way into a discussion, for a follow, Discuss, Rejoin, the sweep and the fill-in. Whoever is
// in already is found without a lock. Everybody else is decided a second time while the row of the
// room's seats is held, which every change of a membership holds, so the last seat goes to one person
// and a late join never undoes a newer Leave.

export type EnterSource = 'follow' | 'discuss' | 'fill_in';

/** `inactive`: the account is suspended or going; the join may be tried again. */
export type EnterState =
  'joined' | 'left' | 'full' | 'chat_limit' | 'paused' | 'closed' | 'unavailable' | 'inactive';

/** `entered`: this call brought the person in; false for one who was in already. */
export type EnterResult = {
  state: EnterState;
  roomId: string | null;
  epoch: number | null;
  entered: boolean;
};

/** The record moved between the look and the lock: the caller starts a new transaction. */
export class RoomMovedError extends Error {
  override readonly name = 'RoomMovedError';

  constructor() {
    super('The room that stands for the record has changed.');
  }
}

type Situation = {
  record: DiscussionRecord;
  rooms: readonly RecordRoom[];
  people: ReadonlyMap<string, PersonRow>;
};

type PersonRow = {
  userId: string;
  accountActive: boolean;
  status: 'active' | 'left' | 'removed' | null;
  epoch: number | null;
  /** Of an active member of a person's room: the page that stands now for the one they came for. */
  cameFor: string | null;
  banned: boolean;
  leftAny: boolean;
  removedAny: boolean;
  atLimit: boolean;
};

async function readPeople(
  tx: Tx,
  record: { kind: DiscussionSubjectRef['kind']; ids: readonly string[]; room: string | null },
  userIds: readonly string[],
): Promise<Map<string, PersonRow>> {
  const ids = uuidArray(record.ids);
  const ofRecord = (room: SQL): SQL =>
    sql`${room}.subject_kind = ${record.kind} and ${room}.subject_id = any(${ids})`;
  // An exit counts by the record the person came for as well: once two records are parted, the room is
  // the other one's.
  // index: users_pkey, room_members_pkey, room_sanctions_user, room_members_user, room_members_ended
  const rows = await tx.execute<PersonRow>(
    sql`select u.id as "userId", u.status = 'active' as "accountActive", m.status, m.epoch,
               case when m.status = 'active' then ${standingPerson(sql`m.via_subject_id`)} end
                 as "cameFor",
               exists (select 1 from room_sanctions s join rooms sr on sr.id = s.room_id
                       where s.user_id = u.id and s.lifted_at is null and s.kind = 'ban'
                         and ${ofRecord(sql`sr`)}) as banned,
               exists (select 1 from room_members l join rooms lr on lr.id = l.room_id
                       where l.user_id = u.id and l.status = 'left'
                         and (${ofRecord(sql`lr`)} or (lr.subject_kind = ${record.kind}
                              and l.via_subject_id = any(${ids})))) as "leftAny",
               exists (select 1 from room_members l join rooms lr on lr.id = l.room_id
                       where l.user_id = u.id and l.status = 'removed' and ${ofRecord(sql`lr`)})
                 as "removedAny",
               (select count(*) from (
                  select 1 from room_members c join rooms cr on cr.id = c.room_id
                  where c.user_id = u.id and c.status = 'active' and cr.kind = 'discussion'
                  limit ${DISCUSSIONS_PER_PERSON}) as counted) >= ${DISCUSSIONS_PER_PERSON}
                 as "atLimit"
        from users u
        left join room_members m on m.room_id = ${record.room}::uuid and m.user_id = u.id
        where u.id = any(${uuidArray(userIds)})`,
    'objects',
  );
  return new Map(rows.map((row) => [row.userId, row]));
}

async function look(
  tx: Tx,
  subject: DiscussionSubjectRef,
  userIds: readonly string[],
  now: Date,
): Promise<Situation | null> {
  const record = (await readDiscussionRecords(tx, [subject], now)).get(subjectKey(subject));
  if (record === undefined) {
    return null;
  }
  const rooms = (await readRecordRooms(tx, [record])).get(subjectKey(record)) ?? [];
  const ids = (await readRecordIds(tx, [record])).get(subjectKey(record)) ?? [record.id];
  const room = rooms[0]?.id ?? null;
  return { record, rooms, people: await readPeople(tx, { kind: record.kind, ids, room }, userIds) };
}

export type EnterInput = {
  subject: DiscussionSubjectRef;
  /** In the order in which the last seats are given. */
  userIds: readonly string[];
  source: EnterSource;
  /** The epoch of the membership the person left and asks to take up again. */
  rejoinEpoch?: number;
  joinsOpen: boolean;
  now: Date;
};

// An active member who came by a record that has been parted from this one since.
function isParted(record: DiscussionRecord, person: PersonRow): boolean {
  return record.kind === 'person' && person.status === 'active' && person.cameFor !== record.id;
}

// What is true of one person now; `enter` when nothing stands in the way but the number of seats.
function decide(
  situation: Situation,
  userId: string,
  input: Pick<EnterInput, 'source' | 'rejoinEpoch' | 'joinsOpen'>,
): EnterState | 'enter' {
  const { record, rooms, people } = situation;
  const room = rooms[0];
  const person = people.get(userId);
  if (person === undefined) {
    return 'unavailable';
  }
  if (record.standing === 'gone' || room?.state === 'hidden' || person.banned) {
    return 'unavailable';
  }
  const closed = record.standing === 'ended' || room?.state === 'archived';
  if (person.status === 'active') {
    // A closed page takes nobody over who came for a record parted from it.
    return closed && isParted(record, person) ? 'closed' : 'joined';
  }
  if (!person.accountActive) {
    return 'inactive';
  }
  if (closed) {
    return 'closed';
  }
  const explicit = input.source === 'discuss';
  if (person.status === 'left' && (!explicit || input.rejoinEpoch !== person.epoch)) {
    return 'left';
  }
  if (!explicit && person.leftAny) {
    return 'left';
  }
  // Once a ban is lifted only the person's own Discuss leads back.
  if (!explicit && person.removedAny) {
    return 'unavailable';
  }
  if (!input.joinsOpen) {
    return 'paused';
  }
  return person.atLimit ? 'chat_limit' : 'enter';
}

async function createRoom(tx: Tx, record: DiscussionRecord, now: Date): Promise<string> {
  // index: rooms_subject. A second first join waits here for the first one and then finds its room.
  await tx.execute<never>(
    sql`insert into rooms (id, kind, subject_kind, subject_id, created_at, updated_at)
        values (${newDiscussionId()}::uuid, 'discussion', ${record.kind}, ${record.id}::uuid,
                ${now.toISOString()}::timestamptz, ${now.toISOString()}::timestamptz)
        on conflict do nothing`,
  );
  const [room] = await tx.execute<{ id: string }>(
    sql`select id from rooms where subject_kind = ${record.kind} and subject_id = ${record.id}::uuid`,
    'objects',
  );
  if (room === undefined) {
    throw new RoomMovedError();
  }
  // index: room_seats_pkey
  await tx.execute<never>(
    sql`insert into room_seats (room_id, member_limit)
        values (${room.id}::uuid, ${DISCUSSION_MEMBER_LIMIT}) on conflict do nothing`,
  );
  return room.id;
}

/**
 * Makes this record the one its parted members came for, as they ask for it now. The caller holds the row
 * of the room's seats, as for every change of a membership.
 */
async function moveVia(
  tx: Tx,
  record: DiscussionRecord,
  roomId: string,
  others: readonly string[],
): Promise<void> {
  // index: room_members_pkey, rooms_pkey
  await tx.execute<never>(
    sql`update room_members set via_subject_id = ${record.id}::uuid
        where room_id = ${roomId}::uuid and user_id = any(${uuidArray(others)})
          and status = 'active'
          and exists (select 1 from rooms r where r.id = ${roomId}::uuid and r.state <> 'archived')
          and ${standingPerson(sql`via_subject_id`)} is distinct from ${record.id}::uuid`,
  );
}

async function write(
  tx: Tx,
  input: EnterInput,
  recordId: string,
  roomId: string,
  entering: readonly string[],
): Promise<void> {
  const at = sql`${input.now.toISOString()}::timestamptz`;
  // Role, floor and read mark start anew with every entry: an old right never comes back with a person.
  // index: room_members_pkey
  const entered = await tx.execute<{ userId: string }>(
    sql`insert into room_members (room_id, user_id, role, role_since, status, entry, via_subject_id,
                                  joined_at, history_floor, last_read_position)
        select r.id, w.user_id, 'member', ${at}, 'active', ${input.source}, ${recordId}::uuid, ${at}, 0,
               r.head_position
        from unnest(${uuidArray(entering)}) as w (user_id), rooms r where r.id = ${roomId}::uuid
        on conflict (room_id, user_id) do update
          set role = 'member', role_since = excluded.role_since, status = 'active',
              epoch = room_members.epoch + 1, entry = excluded.entry,
              via_subject_id = excluded.via_subject_id, joined_at = excluded.joined_at,
              ended_at = null, history_floor = 0, last_read_position = excluded.last_read_position,
              last_visible_at = null
          where room_members.status <> 'active'
        returning user_id as "userId"`,
    'objects',
  );
  // index: room_seats_pkey
  await tx.execute<never>(
    sql`update room_seats set active_count = active_count + ${entered.length}
        where room_id = ${roomId}::uuid`,
  );
}

/**
 * What enterDiscussion would find for these people, without a lock and without writing. `enter`: they
 * would come in, if there is a seat. Null when the subject names nothing.
 */
export async function previewDiscussion(
  tx: Tx,
  input: Pick<EnterInput, 'subject' | 'userIds' | 'source' | 'now'>,
): Promise<{
  states: Map<string, EnterState | 'enter'>;
  room: { activeCount: number; memberLimit: number } | null;
} | null> {
  const found = await look(tx, input.subject, input.userIds, input.now);
  if (found === null) {
    return null;
  }
  const decided = { source: input.source, joinsOpen: true };
  return {
    states: new Map(input.userIds.map((userId) => [userId, decide(found, userId, decided)])),
    room: found.rooms[0] ?? null,
  };
}

/** States after which a waiting join has nothing left to wait for. */
const FINAL: ReadonlySet<EnterState> = new Set<EnterState>([
  'joined',
  'left',
  'full',
  'chat_limit',
  'closed',
  'unavailable',
]);

async function settleIntents(
  tx: Tx,
  input: EnterInput,
  situation: Situation,
  results: ReadonlyMap<string, EnterResult>,
): Promise<void> {
  const settled = [...results]
    .filter(([, { state }]) => FINAL.has(state))
    .map(([userId]) => userId);
  if (settled.length === 0) {
    return;
  }
  const subjects = uuidArray([
    input.subject.id,
    situation.record.id,
    ...situation.rooms.map((room) => room.subjectId),
  ]);
  // index: room_join_intents_pkey
  await tx.execute<never>(
    sql`delete from room_join_intents
        where user_id = any(${uuidArray(settled)}) and subject_kind = ${input.subject.kind}
          and subject_id = any(${subjects})`,
  );
}

/**
 * Brings people into the discussion of one record and says what became of each. The room and its first
 * member are committed together. `tx` holds no other room's seats. Null when the subject names nothing.
 * Throws RoomMovedError when a load joined or parted the person meanwhile.
 */
export async function enterDiscussion(
  tx: Tx,
  input: EnterInput,
): Promise<Map<string, EnterResult> | null> {
  const before = await look(tx, input.subject, input.userIds, input.now);
  if (before === null) {
    return null;
  }
  const userIds = [...new Set(input.userIds)];
  const results = new Map<string, EnterResult>();
  const waiting: string[] = [];
  const settle = (situation: Situation, userId: string, state: EnterState): void => {
    const row = situation.people.get(userId);
    const member = row?.status ?? null;
    const own =
      member !== null && state !== 'unavailable' && (member !== 'active' || state === 'joined');
    results.set(userId, {
      state,
      roomId: own ? (situation.rooms[0]?.id ?? null) : null,
      epoch: own ? (row?.epoch ?? null) : null,
      entered: false,
    });
  };
  for (const userId of userIds) {
    const state = decide(before, userId, input);
    const seats = before.rooms[0];
    if (state !== 'enter') {
      settle(before, userId, state);
    } else if (seats !== undefined && seats.activeCount >= seats.memberLimit) {
      settle(before, userId, 'full');
    } else {
      waiting.push(userId);
    }
  }
  const standing = before.rooms[0];
  const moving = userIds.filter((userId) => {
    const person = before.people.get(userId);
    return (
      person !== undefined &&
      isParted(before.record, person) &&
      results.get(userId)?.state === 'joined'
    );
  });
  if (waiting.length === 0 && moving.length === 0) {
    await settleIntents(tx, input, before, results);
    return results;
  }

  const roomId = standing?.id ?? (await createRoom(tx, before.record, input.now));
  // index: room_seats_pkey. Every change of a membership of this room waits here.
  await tx.execute<never>(
    sql`select 1 from room_seats where room_id = ${roomId}::uuid for no key update`,
  );
  if (moving.length > 0) {
    await moveVia(tx, before.record, roomId, moving);
  }
  if (waiting.length === 0) {
    await settleIntents(tx, input, before, results);
    return results;
  }
  const held = await look(tx, input.subject, waiting, input.now);
  const room = held?.rooms[0];
  if (held === null || room === undefined || room.id !== roomId) {
    throw new RoomMovedError();
  }
  const entering: string[] = [];
  for (const userId of waiting) {
    const state = decide(held, userId, input);
    if (state !== 'enter') {
      settle(held, userId, state);
    } else if (room.activeCount + entering.length >= room.memberLimit) {
      settle(held, userId, 'full');
    } else {
      entering.push(userId);
    }
  }
  if (entering.length > 0) {
    await write(tx, input, held.record.id, roomId, entering);
    for (const userId of entering) {
      const epoch = (held.people.get(userId)?.epoch ?? 0) + 1;
      results.set(userId, { state: 'joined', roomId, epoch, entered: true });
    }
  } else if (standing === undefined && room.activeCount === 0) {
    // Nobody came in after all: a room without anybody is never left behind.
    await tx.execute<never>(
      sql`delete from rooms r where r.id = ${roomId}::uuid
            and not exists (select 1 from room_members m where m.room_id = r.id)`,
    );
  }
  await settleIntents(tx, input, held, results);
  return results;
}
