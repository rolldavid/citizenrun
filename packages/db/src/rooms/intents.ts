import {
  JOIN_INTENT_KEEP_DAYS,
  JOIN_RETRY_MAX_MINUTES,
  JOIN_SWEEP_BATCH,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { RoomMovedError, enterDiscussion } from './enter.ts';
import type { EnterResult, EnterSource, EnterState } from './enter.ts';
import { mayFillNow } from './fill.ts';
import type { DiscussionSubjectRef } from './subjects.ts';

// A follow and the wish to be in the discussion are committed together; the join itself comes after.
// What is waiting here is not undone by an unfollow, and never brings back somebody who left: the join
// decides that anew each time.

/**
 * Notes, in the transaction of a follow, that the follower is to be added to the discussion. Nothing is
 * noted for a person who is or was in the record's own room.
 */
export async function noteJoinIntent(
  tx: Tx,
  input: {
    userId: string;
    subject: DiscussionSubjectRef;
    source: Exclude<EnterSource, 'discuss'>;
    now: Date;
  },
): Promise<void> {
  const { userId, subject, source, now } = input;
  const at = sql`${now.toISOString()}::timestamptz`;
  // index: rooms_subject, room_members_pkey, room_join_intents_pkey
  await tx.execute<never>(
    sql`insert into room_join_intents (user_id, subject_kind, subject_id, source, next_at, created_at)
        select ${userId}::uuid, ${subject.kind}, ${subject.id}::uuid, ${source}, ${at}, ${at}
        where not exists (
          select 1 from rooms r join room_members m on m.room_id = r.id
          where r.subject_kind = ${subject.kind} and r.subject_id = ${subject.id}::uuid
            and m.user_id = ${userId}::uuid)
        on conflict do nothing`,
  );
}

export type SweepCounts = { joined: number; settled: number; waiting: number; expired: number };

// The states that end the wait without a chat.
const SETTLED: ReadonlySet<EnterState> = new Set<EnterState>([
  'left',
  'full',
  'chat_limit',
  'closed',
  'unavailable',
]);

async function dropIntents(
  tx: Tx,
  subject: DiscussionSubjectRef,
  userIds: readonly string[],
): Promise<void> {
  if (userIds.length === 0) {
    return;
  }
  // index: room_join_intents_pkey
  await tx.execute<never>(
    sql`delete from room_join_intents
        where user_id = any(${sql.param([...userIds])}::uuid[])
          and subject_kind = ${subject.kind} and subject_id = ${subject.id}::uuid`,
  );
}

// Puts the taken rows off: one minute, then two, four and so on.
async function putOff(
  tx: Tx,
  subject: DiscussionSubjectRef,
  now: Date,
  userIds: readonly string[],
): Promise<void> {
  // index: room_join_intents_pkey
  await tx.execute<never>(
    sql`update room_join_intents
        set attempts = attempts + 1,
            next_at = ${now.toISOString()}::timestamptz
              + make_interval(mins => least(${JOIN_RETRY_MAX_MINUTES}, power(2, least(attempts, 10)))::int)
        where user_id = any(${sql.param([...userIds])}::uuid[])
          and subject_kind = ${subject.kind} and subject_id = ${subject.id}::uuid`,
  );
}

/**
 * Joins these people to one discussion. Whoever is missing in the answer waits no longer; null when all
 * of them go on waiting, because the record is on the move or the fill-in is not running.
 */
async function sweepOf(
  db: Db,
  input: {
    subject: DiscussionSubjectRef;
    source: 'follow' | 'fill_in';
    userIds: readonly string[];
    now: Date;
  },
): Promise<ReadonlyMap<string, EnterResult> | null> {
  const { subject, source, userIds, now } = input;
  try {
    return await db.transaction(async (tx) => {
      // A wish of the fill-in goes no further than the run itself, and both may have changed since.
      const asking = source === 'follow' ? userIds : await mayFillNow(tx, { subject, userIds });
      if (asking === null) {
        return null;
      }
      const results =
        asking.length === 0
          ? null
          : await enterDiscussion(tx, { subject, userIds: asking, source, joinsOpen: true, now });
      // Null too when the record is gone altogether, and nothing brings its id back.
      const answered = results ?? new Map<string, EnterResult>();
      await dropIntents(
        tx,
        subject,
        userIds.filter((userId) => !answered.has(userId)),
      );
      return answered;
    });
  } catch (error) {
    if (error instanceof RoomMovedError) {
      return null;
    }
    throw error;
  }
}

/**
 * Takes the oldest due subject and joins up to JOIN_SWEEP_BATCH of its waiting people in one
 * transaction. Null when nothing is due. Rows another sweep holds are passed over.
 */
export async function sweepJoinIntents(
  db: Db,
  now: Date,
): Promise<
  | (Pick<SweepCounts, 'joined' | 'settled' | 'waiting'> & {
      /** Whom a follow of theirs brought in; the fill-in's are never told. */
      added: { userId: string; roomId: string }[];
    })
  | null
> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const taken = await db.transaction(async (tx) => {
    // index: room_join_intents_next
    const [next] = await tx.execute<DiscussionSubjectRef>(
      sql`select subject_kind as kind, subject_id as id from room_join_intents
          where next_at <= ${at} order by next_at limit 1 for update skip locked`,
      'objects',
    );
    if (next === undefined) {
      return null;
    }
    const rows = await tx.execute<{ userId: string; source: 'follow' | 'fill_in' }>(
      sql`select user_id as "userId", source from room_join_intents
          where subject_kind = ${next.kind} and subject_id = ${next.id}::uuid and next_at <= ${at}
          order by created_at, user_id limit ${JOIN_SWEEP_BATCH} for update skip locked`,
      'objects',
    );
    // Held back first: whatever goes wrong below, the rows come round again.
    const userIds = rows.map((row) => row.userId);
    await putOff(tx, next, now, userIds);
    return { subject: { kind: next.kind, id: next.id }, rows };
  });
  if (taken === null) {
    return null;
  }
  const counts = { joined: 0, settled: 0, waiting: 0 };
  const added: { userId: string; roomId: string }[] = [];
  const { subject } = taken;
  for (const source of ['follow', 'fill_in'] as const) {
    const userIds = taken.rows.filter((row) => row.source === source).map((row) => row.userId);
    if (userIds.length === 0) {
      continue;
    }
    const swept = await sweepOf(db, { subject, source, userIds, now });
    if (swept === null) {
      counts.waiting += userIds.length;
      continue;
    }
    counts.settled += userIds.length - swept.size;
    for (const [userId, { state, entered, roomId }] of swept) {
      if (state === 'joined') {
        counts.joined += 1;
      } else if (SETTLED.has(state)) {
        counts.settled += 1;
      } else {
        counts.waiting += 1;
      }
      if (source === 'follow' && entered && roomId !== null) {
        added.push({ userId, roomId });
      }
    }
  }
  return { ...counts, added };
}

/** Drops the joins that have waited for longer than JOIN_INTENT_KEEP_DAYS and returns their number. */
export async function expireJoinIntents(db: Db, now: Date): Promise<number> {
  // Few rows wait at all, and this runs once a sweep.
  const gone = await db.execute<never>(
    sql`delete from room_join_intents
        where created_at < ${now.toISOString()}::timestamptz - make_interval(days => ${JOIN_INTENT_KEEP_DAYS})`,
  );
  return gone.rowCount ?? 0;
}
