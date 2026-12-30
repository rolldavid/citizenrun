import { DISCUSSION_MEMBER_LIMIT, DISCUSSIONS_PER_PERSON } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { enterDiscussion, previewDiscussion } from './enter.ts';
import type { EnterState } from './enter.ts';
import type { DiscussionSubjectRef } from './subjects.ts';
import { standingPerson } from '../sql/taken-down.ts';

// Adds the people whose follows are older than the discussions, in small steps beside the live app. A
// step is one transaction: a few followers of one page, the counters and the place reached. A run that
// was cut off goes on where its last step ended. Nobody is told, and nobody's chats show anything new to
// read. Only follows of offices and of people count: a follow of an account is no wish for a chat.

/** Followers read in one step, all of one page, while its seats are held. */
export const FILL_STEP_PEOPLE = 100;

/** What a run has counted. A `dry` run counts by the same reasons what a real one would do. */
export type FillCounters = {
  /** Offices and people with followers. */
  subjects: number;
  follows: number;
  joins: number;
  /** Rooms that somebody comes into, and the most people any room then holds. */
  rooms: number;
  largestRoom: number;
  alreadyIn: number;
  left: number;
  /** Banned or removed, or the page or its room is not to be seen. */
  refused: number;
  closed: number;
  inactive: number;
  blocked: number;
  roomFull: number;
  personFull: number;
  /**
   * Counted once, when a run ends: active accounts that follow a page, and those that follow more pages
   * than one person may have discussions.
   */
  people: number;
  peopleOverLimit: number;
};

export type FillCounter = keyof FillCounters;

const NONE: FillCounters = {
  subjects: 0,
  follows: 0,
  joins: 0,
  rooms: 0,
  largestRoom: 0,
  alreadyIn: 0,
  left: 0,
  refused: 0,
  closed: 0,
  inactive: 0,
  blocked: 0,
  roomFull: 0,
  personFull: 0,
  people: 0,
  peopleOverLimit: 0,
};

export function fillCounters(stored: Partial<Record<FillCounter, number>>): FillCounters {
  return { ...NONE, ...stored };
}

/** Where a run stands. */
export type FillCursor = {
  kind: DiscussionSubjectRef['kind'];
  id: string;
  /** Whether every follower of this page was handled. */
  done: boolean;
  /** The last follower handled, the oldest follow first. */
  at: string | null;
  user: string | null;
  /** Of a dry run: how many people the room would hold by now. */
  held: number | null;
  /** Whether this page is among the rooms already counted. */
  counted: boolean;
  largest: DiscussionSubjectRef | null;
};

const COUNTED: Record<Exclude<EnterState, 'paused'>, FillCounter> = {
  joined: 'alreadyIn',
  left: 'left',
  unavailable: 'refused',
  closed: 'closed',
  inactive: 'inactive',
  full: 'roomFull',
  chat_limit: 'personFull',
};

/** The first page after `last` that somebody follows: offices by id, then people. */
async function nextSubject(
  tx: Tx,
  last: DiscussionSubjectRef | null,
): Promise<DiscussionSubjectRef | null> {
  const kinds = last?.kind === 'person' ? (['person'] as const) : (['office', 'person'] as const);
  for (const kind of kinds) {
    const from = last?.kind === kind ? last.id : null;
    // index: follows_target
    const [page] = await tx.execute<{ id: string }>(
      sql`select target_id as id from follows
          where target_type = ${kind} and (${from}::uuid is null or target_id > ${from}::uuid)
          order by target_id limit 1`,
      'objects',
    );
    if (page !== undefined) {
      return { kind, id: page.id };
    }
  }
  return null;
}

type Follower = { userId: string; at: string; blocked: boolean };

/** The next followers of a page, the oldest follow first. */
async function nextFollowers(tx: Tx, cursor: FillCursor): Promise<Follower[]> {
  const { kind, id, at, user } = cursor;
  // index: follows_target, read backwards; people_pkey, blocks_pkey, blocks_blocked
  return tx.execute<Follower>(
    sql`select f.follower_id as "userId", f.created_at::text as at,
               ${blockedWithOwner(sql`f`)} as blocked
        from follows f
        where f.target_type = ${kind} and f.target_id = ${id}::uuid
          and (${at}::timestamptz is null or (f.created_at >= ${at}::timestamptz
            and (f.created_at > ${at}::timestamptz or f.follower_id < ${user}::uuid)))
        order by f.created_at, f.follower_id desc limit ${FILL_STEP_PEOPLE}`,
    'objects',
  );
}

/** SQL: follow `<f>` is of a person whose page an account owns, and one of the two blocks the other. */
function blockedWithOwner(f: SQL): SQL {
  return sql`(${f}.target_type = 'person' and exists (
    select 1 from people p join blocks b
      on (b.blocker_id = p.claimed_by and b.blocked_id = ${f}.follower_id)
      or (b.blocker_id = ${f}.follower_id and b.blocked_id = p.claimed_by)
    where p.id = ${standingPerson(sql`${f}.target_id`)}))`;
}

/**
 * Of these followers of a page those a run may add now: null while no run is going, and without those
 * who and the page's owner have blocked one another since. Holds the run, so that nobody is added once
 * it was paused.
 */
export async function mayFillNow(
  tx: Tx,
  input: { subject: DiscussionSubjectRef; userIds: readonly string[] },
): Promise<string[] | null> {
  const { subject, userIds } = input;
  // index: room_backfills_one
  const [run] = await tx.execute<{ one: number }>(
    sql`select 1 as one from room_backfills where mode = 'run' and status = 'running' for share`,
    'objects',
  );
  if (run === undefined) {
    return null;
  }
  // index: people_pkey, blocks_pkey, blocks_blocked
  const rows = await tx.execute<{ userId: string }>(
    sql`select f.follower_id as "userId"
        from (select w.id as follower_id, ${subject.kind}::text as target_type,
                     ${subject.id}::uuid as target_id, w.place
              from unnest(${sql.param([...userIds])}::uuid[]) with ordinality as w (id, place)) f
        where not ${blockedWithOwner(sql`f`)} order by f.place`,
    'objects',
  );
  return rows.map(({ userId }) => userId);
}

/** How many accounts a run is about: a read of every follow, once in a run. */
async function countPeople(tx: Tx): Promise<Pick<FillCounters, 'people' | 'peopleOverLimit'>> {
  // index: users_pkey; follows is read as a whole, at the end of a run an admin started
  const [row] = await tx.execute<{ people: number; peopleOverLimit: number }>(
    sql`select count(*)::int as people,
               (count(*) filter (where n > ${DISCUSSIONS_PER_PERSON}))::int as "peopleOverLimit"
        from (select f.follower_id, count(*) as n
              from follows f join users u on u.id = f.follower_id and u.status = 'active'
              where f.target_type in ('office', 'person')
              group by f.follower_id) as each`,
    'objects',
  );
  return row ?? { people: 0, peopleOverLimit: 0 };
}

type Run = {
  id: string;
  mode: 'dry' | 'run';
  cursor: FillCursor | null;
  counters: Partial<Record<FillCounter, number>>;
};

/** What a step did: nothing is running, so many follows were handled, or the run has ended. */
export type FillStep = { state: 'idle' | 'more' | 'done'; follows: number };

/**
 * Does the next step of the run that is going. It holds the row of the run, so a second job waits and
 * then goes on after it, and a pause takes hold between two steps. Throws RoomMovedError as
 * enterDiscussion does; nothing of the step is kept then.
 */
export async function fillStep(db: Db, now: Date): Promise<FillStep> {
  return db.transaction(async (tx) => {
    // index: room_backfills_one
    const [run] = await tx.execute<Run>(
      sql`select id, mode, cursor, counters from room_backfills
          where status = 'running' for no key update`,
      'objects',
    );
    if (run === undefined) {
      return { state: 'idle', follows: 0 };
    }
    const counters = fillCounters(run.counters);
    let cursor = run.cursor;
    if (cursor === null || cursor.done) {
      const next = await nextSubject(tx, cursor);
      if (next === null) {
        const total = { ...counters, ...(await countPeople(tx)) };
        await save(tx, run.id, { cursor, counters: total, now, done: true });
        return { state: 'done', follows: 0 };
      }
      counters.subjects += 1;
      cursor = {
        ...next,
        done: false,
        at: null,
        user: null,
        held: null,
        counted: false,
        largest: cursor?.largest ?? null,
      };
    }

    const followers = await nextFollowers(tx, cursor);
    const asking = followers.filter(({ blocked }) => !blocked).map(({ userId }) => userId);
    counters.follows += followers.length;
    counters.blocked += followers.length - asking.length;
    if (asking.length > 0) {
      const step = { subject: { kind: cursor.kind, id: cursor.id }, userIds: asking, now };
      const { states, held } =
        run.mode === 'dry' ? await preview(tx, step, cursor.held) : await enter(tx, step);
      let joins = 0;
      for (const state of states) {
        if (state === 'enter') {
          joins += 1;
        } else {
          counters[COUNTED[state]] += 1;
        }
      }
      counters.joins += joins;
      cursor.held = held;
      if (joins > 0) {
        counters.rooms += cursor.counted ? 0 : 1;
        cursor.counted = true;
        if (held !== null && held > counters.largestRoom) {
          counters.largestRoom = held;
          cursor.largest = step.subject;
        }
      }
    }

    const last = followers.at(-1);
    if (last !== undefined && followers.length === FILL_STEP_PEOPLE) {
      cursor.at = last.at;
      cursor.user = last.userId;
    } else {
      cursor.done = true;
    }
    await save(tx, run.id, { cursor, counters, now, done: false });
    return { state: 'more', follows: followers.length };
  });
}

type Asked = { subject: DiscussionSubjectRef; userIds: readonly string[]; now: Date };
/** `held`: how many people are in the room after it; null when that is not known. */
type Answered = { states: (Exclude<EnterState, 'paused'> | 'enter')[]; held: number | null };

function notPaused(state: EnterState | 'enter'): Exclude<EnterState, 'paused'> | 'enter' {
  if (state === 'paused') {
    throw new Error('A run adds nobody while joining is paused.');
  }
  return state;
}

async function preview(tx: Tx, asked: Asked, before: number | null): Promise<Answered> {
  const found = await previewDiscussion(tx, { ...asked, source: 'fill_in' });
  if (found === null) {
    return { states: asked.userIds.map(() => 'unavailable' as const), held: before };
  }
  let held = before ?? found.room?.activeCount ?? 0;
  const limit = found.room?.memberLimit ?? DISCUSSION_MEMBER_LIMIT;
  const states = asked.userIds.map((userId) => {
    const state = notPaused(found.states.get(userId) ?? 'unavailable');
    if (state !== 'enter') {
      return state;
    }
    if (held >= limit) {
      return 'full' as const;
    }
    held += 1;
    return state;
  });
  return { states, held };
}

async function enter(tx: Tx, asked: Asked): Promise<Answered> {
  const results = await enterDiscussion(tx, { ...asked, source: 'fill_in', joinsOpen: true });
  if (results === null) {
    return { states: asked.userIds.map(() => 'unavailable' as const), held: null };
  }
  const entered = [...results.values()].find((result) => result.entered);
  // index: room_seats_pkey
  const [seats] =
    entered === undefined
      ? []
      : await tx.execute<{ held: number }>(
          sql`select active_count as held from room_seats where room_id = ${entered.roomId}::uuid`,
          'objects',
        );
  return {
    states: [...results.values()].map((result) =>
      result.entered ? ('enter' as const) : notPaused(result.state),
    ),
    held: seats?.held ?? null,
  };
}

async function save(
  tx: Tx,
  id: string,
  step: { cursor: FillCursor | null; counters: FillCounters; now: Date; done: boolean },
): Promise<void> {
  const at = sql`${step.now.toISOString()}::timestamptz`;
  const cursor = step.cursor === null ? null : JSON.stringify(step.cursor);
  // index: room_backfills_pkey
  await tx.execute<never>(
    sql`update room_backfills
        set cursor = ${cursor}::jsonb, counters = ${JSON.stringify(step.counters)}::jsonb,
            updated_at = ${at}, status = ${step.done ? 'done' : 'running'},
            finished_at = ${step.done ? step.now.toISOString() : null}::timestamptz
        where id = ${id}::uuid`,
  );
}

/**
 * Ends the run that is going as `paused` or `failed`; both can be resumed from the place reached. With
 * `mode`, only a run of that kind.
 */
export async function stopFill(
  db: Db | Tx,
  input: { status: 'paused' | 'failed'; now: Date; mode?: 'dry' | 'run' },
): Promise<string | null> {
  const ofMode = input.mode === undefined ? sql`` : sql` and mode = ${input.mode}`;
  // index: room_backfills_one
  const [run] = await db.execute<{ id: string }>(
    sql`update room_backfills
        set status = ${input.status}, updated_at = ${input.now.toISOString()}::timestamptz
        where status = 'running'${ofMode} returning id`,
    'objects',
  );
  return run?.id ?? null;
}

/**
 * Puts the older follows of somebody who opens their chats before everybody else's, while a run has not
 * come to them yet: the sweep adds them within a minute or two. Does nothing when no run is going.
 */
export async function fillFirst(db: Db, input: { userId: string; now: Date }): Promise<void> {
  const at = sql`${input.now.toISOString()}::timestamptz`;
  // index: room_backfills_one, users_pkey, follows_follower, rooms_subject, room_members_pkey,
  // people_pkey, blocks_pkey, blocks_blocked
  await db.execute<never>(
    sql`insert into room_join_intents (user_id, subject_kind, subject_id, source, next_at, created_at)
        select f.follower_id, f.target_type, f.target_id, 'fill_in', ${at}, ${at}
        from (select cursor from room_backfills where mode = 'run' and status = 'running') as run
        join users u on u.id = ${input.userId}::uuid and u.status = 'active'
        join follows f on f.follower_id = u.id and f.target_type in ('office', 'person')
        where (run.cursor is null or (f.target_type, f.target_id)
                 >= (run.cursor ->> 'kind', (run.cursor ->> 'id')::uuid))
          and not exists (select 1 from rooms r join room_members m on m.room_id = r.id
                          where r.subject_kind = f.target_type and r.subject_id = f.target_id
                            and m.user_id = f.follower_id)
          and not ${blockedWithOwner(sql`f`)}
        order by f.created_at limit ${DISCUSSIONS_PER_PERSON}
        on conflict do nothing`,
  );
}
