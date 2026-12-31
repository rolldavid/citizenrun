// The four steps after the parts of the full room: all sockets lost at one moment, people with a long
// list of chats, four crowded rooms at the same time, and a rush of people into one of them. In each of
// them people write as they do in normal use, so that what is asked of a room holds there too.
import { setTimeout as sleep } from 'node:timers/promises';
import { createDb, insertRoomMessage } from '@citizenrun/db';
import type { createPool } from '@citizenrun/db';
import { DISCUSSION_MEMBER_LIMIT, newId } from '@citizenrun/shared';
import { Crowd } from './rooms-crowd.ts';
import type { Account } from './rooms-crowd.ts';
import { ROOMS_LIMITS } from './rooms-report.ts';
import type {
  ChatListResult,
  PhaseResult,
  ReturnResult,
  RushResult,
  StepResults,
} from './rooms-report.ts';

type Pool = ReturnType<typeof createPool>;

/** Rooms that are crowded at the same time: the full one and three more. */
export const CROWDED_ROOMS = 4;
/** People with a long list of chats. */
export const LIST_READERS = 20;
/** Beside them one who writes in all their chats, and one whom they have blocked. */
export const LIST_PEOPLE = LIST_READERS + 2;
const LISTS_PER_SECOND = 5;
/** In one of so many chats the newest message is by the one who is blocked. */
const BLOCKED_EVERY = 10;
const WRITERS_AT_ONCE = 5;

export type Place = { jurisdictionId: string; districtId: string };
export type Discussion = { roomId: string; officeId: string };

/** So many discussions with the people `ids` in them: readers, then a writer, then one they blocked. */
export async function fillChatLists(
  pool: Pool,
  { chats, ids, place }: { chats: number; ids: readonly string[]; place: Place },
): Promise<void> {
  const readers = ids.slice(0, LIST_READERS);
  const [writer = '', blocked = ''] = ids.slice(LIST_READERS);
  const { rows } = await pool.query<{ id: string }>(
    `with listed as (
       insert into offices (id, source_key, title, slug, placeholder, seats, office_type_id,
                            jurisdiction_id, district_id, state)
       select gen_random_uuid(), 'load:list:' || n, 'Listed Office ' || n, 'load-list-' || n, false, 1,
              (select id from office_types order by id limit 1), $2, $3, 'ZZ'
       from generate_series(1, $1::int) n
       returning id
     )
     insert into rooms (id, kind, subject_kind, subject_id)
     select gen_random_uuid(), 'discussion', 'office', id from listed
     returning id`,
    [chats, place.jurisdictionId, place.districtId],
  );
  const rooms = rows.map(({ id }) => id);
  await pool.query(
    `insert into room_seats (room_id, member_limit, active_count)
     select unnest($1::uuid[]), $2, $3`,
    [rooms, DISCUSSION_MEMBER_LIMIT, ids.length],
  );
  await pool.query(
    `insert into room_members (room_id, user_id, role, entry)
     select r, u, 'member', 'follow' from unnest($1::uuid[]) r, unnest($2::uuid[]) u`,
    [rooms, ids],
  );
  await pool.query(
    `insert into blocks (blocker_id, blocked_id) select unnest($1::uuid[]), $2::uuid`,
    [readers, blocked],
  );
  const db = createDb(pool);
  const waiting = [...rooms.entries()];
  const write = async (): Promise<void> => {
    for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
      const [n, roomId] = next;
      const senders = n % BLOCKED_EVERY === 0 ? [writer, blocked] : [writer];
      for (const [at, senderId] of senders.entries()) {
        await db.transaction((tx) =>
          insertRoomMessage(tx, {
            id: newId(),
            roomId,
            senderId,
            epoch: 1,
            sendKey: newId(),
            body: 'A listed chat',
            replyToId: null,
            shared: null,
            status: 'sent',
            now: new Date(Date.now() - (n + 1) * 60_000 + at * 1_000),
          }),
        );
      }
    }
  };
  await Promise.all(Array.from({ length: WRITERS_AT_ONCE }, write));
}

/** One room of a part, by the name of its row, and how many apps have it open. */
export type Part = { crowd: Crowd; roomId: string; name: string; apps: number };
export type RunParts = (
  parts: readonly Part[],
  perSecond: number,
  readers?: { accounts: readonly Account[]; perSecond: number },
) => Promise<PhaseResult[]>;

export type StepsInput = {
  pool: Pool;
  baseUrl: string;
  seconds: number;
  /** The full room and those who have it open. */
  full: Part;
  fullOffice: string;
  /** Three more rooms; the first of them is the one people rush into. */
  others: readonly Discussion[];
  /** Members of all these rooms, one for each app. */
  members: readonly Account[];
  readers: readonly Account[];
  chats: number;
  rushers: readonly Account[];
  /** Leaves out the steps before the rush. */
  onlyRush: boolean;
  run: RunParts;
};

async function longLists(input: StepsInput, phases: PhaseResult[]): Promise<ChatListResult> {
  const { full, readers, chats, run } = input;
  const perSecond = ROOMS_LIMITS.normalPerSecond;
  const name = `${full.name}, beside lists of ${String(chats)} chats`;
  const [phase] = await run([{ ...full, name }], perSecond, {
    accounts: readers,
    perSecond: LISTS_PER_SECOND,
  });
  const [reader] = readers;
  if (phase === undefined || reader === undefined) {
    throw new Error('Nobody has a long list of chats.');
  }
  phases.push(phase);
  return { chats, shown: await full.crowd.countChats(reader), tally: phase.requests.chats };
}

async function rushInto(
  input: StepsInput,
  part: Part,
  room: Discussion,
  phases: PhaseResult[],
): Promise<RushResult> {
  const { pool, baseUrl, rushers, run } = input;
  const crowd = new Crowd({ ...part.crowd.input, baseUrl, joiners: rushers });
  const { rows: before } = await pool.query<{ members: number }>(
    `select count(*)::int as members from room_members where room_id = $1 and status = 'active'`,
    [room.roomId],
  );
  const start = performance.now();
  const rushing = crowd.rush(rushers).then((result) => ({
    ...result,
    seconds: Math.round((performance.now() - start) / 1_000),
  }));
  const name = `${String(rushers.length)} joins at once, ${part.name}`;
  let rushed: Awaited<typeof rushing>;
  try {
    phases.push(...(await run([{ ...part, name }], ROOMS_LIMITS.normalPerSecond)));
    rushed = await rushing;
  } finally {
    crowd.close();
  }
  const { rows } = await pool.query<{ members: number; counted: number }>(
    `select (select count(*)::int from room_members where room_id = $1 and status = 'active')
              as members,
            (select active_count from room_seats where room_id = $1) as counted`,
    [room.roomId],
  );
  const [members, counted] = [rows[0]?.members ?? 0, rows[0]?.counted ?? 0];
  const joined = members - (before[0]?.members ?? 0);
  return { people: rushers.length, joined, counted, members, ...rushed };
}

async function loseAll(input: StepsInput, phases: PhaseResult[]): Promise<ReturnResult> {
  const { seconds, full, run } = input;
  const losing = sleep((seconds * 1_000) / 4).then(() =>
    full.crowd.loseSockets(ROOMS_LIMITS.backWithinMs),
  );
  const name = `${full.name}, all sockets lost at once`;
  phases.push(...(await run([{ ...full, name }], ROOMS_LIMITS.normalPerSecond)));
  return losing;
}

/** The four steps, one after the other; adds a part for each room to `phases`. */
export async function runSteps(input: StepsInput, phases: PhaseResult[]): Promise<StepResults> {
  const { baseUrl, full, members, run, onlyRush } = input;
  const perSecond = ROOMS_LIMITS.normalPerSecond;
  const sockets = onlyRush ? null : await loseAll(input, phases);
  const chatList = onlyRush ? null : await longLists(input, phases);
  full.crowd.close();

  const rooms = [{ roomId: full.roomId, officeId: input.fullOffice }, ...input.others];
  const apps = Math.max(1, Math.floor(full.apps / rooms.length));
  const parts = rooms.map(({ roomId, officeId }, n): Part => {
    const crowd = new Crowd({
      baseUrl,
      roomId,
      officeId,
      groupId: '',
      members: members.slice(n * apps, (n + 1) * apps),
      groupMembers: 0,
      joiners: [],
    });
    const name = `room ${String(n + 1)} of ${String(rooms.length)} at once, ${String(apps)} apps`;
    return { crowd, roomId, name, apps };
  });
  try {
    for (const { crowd } of parts) {
      await crowd.openApps(apps);
    }
    phases.push(...(await run(parts, perSecond)));
    const [, second] = parts;
    const [, room] = rooms;
    if (second === undefined || room === undefined) {
      throw new Error('There is no second room.');
    }
    const rush = await rushInto(input, second, room, phases);
    return { sockets, chatList, rush };
  } finally {
    for (const { crowd } of parts) {
      crowd.close();
    }
  }
}
