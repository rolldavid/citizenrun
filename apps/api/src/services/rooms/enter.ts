import { randomInt } from 'node:crypto';
import { RoomMovedError, enterDiscussion, tellAdded } from '@citizenrun/db';
import type { DiscussionSubjectRef, EnterInput, EnterResult, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { enqueueOf, flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { sqlStateOf } from '../../lib/sql-state.ts';
import { RoomBusyError, roomGateOf } from './gate.ts';
import type { RoomLane } from './gate.ts';

// A request's own way to a room: in its turn, and with a short wait for the room's row.

/** Seconds a refused request is told to wait, spread so that all do not come back at once. */
const BUSY_WAIT_SECONDS = { least: 1, most: 5 } as const;

/** 503 with a wait of its own; nothing was written and nothing is left waiting. */
export function busyAnswer(): ApiError {
  return new ApiError('unavailable', {
    retryAfterSeconds: randomInt(BUSY_WAIT_SECONDS.least, BUSY_WAIT_SECONDS.most + 1),
  });
}

/** SQLSTATE of a wait for a lock that took too long, and of a deadlock the server ended. */
const BUSY_STATES: ReadonlySet<string | null> = new Set(['55P03', '40P01']);

/** True when a later try may succeed because only the room stood in the way. */
export function isRoomBusy(error: unknown): boolean {
  return (
    error instanceof RoomBusyError ||
    error instanceof RoomMovedError ||
    BUSY_STATES.has(sqlStateOf(error))
  );
}

/** A busy room is a 503 with a wait of its own for each who is refused. */
export async function refuseWhenBusy<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw isRoomBusy(error) ? busyAnswer() : error;
  }
}

/**
 * Runs what a request asks of one room when it is this one's turn in its lane: one connection for a
 * line and a few for all rooms. Never inside another turn.
 */
export function atRoom<T>(
  deps: Deps,
  lane: RoomLane,
  line: string,
  work: () => Promise<T>,
): Promise<T> {
  return refuseWhenBusy(() => roomGateOf(deps.db).run(lane, line, work));
}

/** Runs `work` in one transaction that waits at most `lockMs` for a row. */
export function roomTransaction<T>(
  deps: Deps,
  lockMs: number,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  return deps.db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('lock_timeout', ${`${String(lockMs)}ms`}, true)`);
    return work(tx);
  });
}

type Entering = {
  subject: DiscussionSubjectRef;
  source: EnterInput['source'];
  rejoinEpoch?: number;
  lockMs: number;
  now: Date;
};

/**
 * Brings people in, in one transaction, and says what became of each; null when the subject names
 * nothing. `who` is asked first in it, before any row of the room is held, for those who may try; the
 * others are missing in the answer. When a load moved the record meanwhile it looks a second time.
 */
export async function enterTogether(
  deps: Deps,
  input: Entering & {
    userIds: readonly string[];
    who?: (tx: Tx, joinsOpen: boolean) => Promise<readonly string[]>;
  },
): Promise<ReadonlyMap<string, EnterResult> | null> {
  // Read before the transaction: a request holds one connection at a time (D-138).
  const joinsOpen = await flagsOf(deps).isOn('room_joins_open');
  const { subject, userIds, lockMs, who, ...rest } = input;
  const once = (): Promise<ReadonlyMap<string, EnterResult> | null> =>
    roomTransaction(deps, lockMs, async (tx) => {
      const asking = who === undefined ? userIds : await who(tx, joinsOpen);
      if (asking.length === 0) {
        return new Map();
      }
      const results = await enterDiscussion(tx, { subject, userIds: asking, joinsOpen, ...rest });
      for (const [userId, { entered, roomId }] of rest.source === 'follow' ? (results ?? []) : []) {
        if (entered && roomId !== null) {
          await tellAdded(enqueueOf(deps), { userId, roomId }, tx);
        }
      }
      return results;
    });
  let results: ReadonlyMap<string, EnterResult> | null;
  try {
    results = await once();
  } catch (error) {
    if (!(error instanceof RoomMovedError)) {
      throw error;
    }
    results = await once();
  }
  const joined = [...(results?.values() ?? [])].find(
    ({ state, roomId }) => state === 'joined' && roomId !== null,
  );
  if (joined?.roomId != null) {
    roomGateOf(deps.db).learn(subject, joined.roomId);
  }
  return results;
}

/** Brings one person in; null when the subject names nothing. */
export async function enterAs(
  deps: Deps,
  { userId, ...input }: Entering & { userId: string },
): Promise<EnterResult | null> {
  return (await enterTogether(deps, { ...input, userIds: [userId] }))?.get(userId) ?? null;
}
