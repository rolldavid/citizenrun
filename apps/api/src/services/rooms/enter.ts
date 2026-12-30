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

/** Brings one person in. When a load moved the record meanwhile it looks a second time. */
export async function enterAs(
  deps: Deps,
  input: {
    subject: DiscussionSubjectRef;
    userId: string;
    source: EnterInput['source'];
    rejoinEpoch?: number;
    lockMs: number;
    now: Date;
    /** Asked first in the transaction, before any row of the room is held; it may refuse. */
    first?: (tx: Tx) => Promise<void>;
  },
): Promise<EnterResult | null> {
  // Read before the transaction: a request holds one connection at a time (D-138).
  const joinsOpen = await flagsOf(deps).isOn('room_joins_open');
  const { subject, userId, lockMs, first, ...rest } = input;
  const once = (): Promise<EnterResult | null> =>
    roomTransaction(deps, lockMs, async (tx) => {
      await first?.(tx);
      const results = await enterDiscussion(tx, { subject, userIds: [userId], joinsOpen, ...rest });
      const result = results?.get(userId) ?? null;
      if (rest.source === 'follow' && result?.entered === true && result.roomId !== null) {
        await tellAdded(enqueueOf(deps), { userId, roomId: result.roomId }, tx);
      }
      return result;
    });
  let result: EnterResult | null;
  try {
    result = await once();
  } catch (error) {
    if (!(error instanceof RoomMovedError)) {
      throw error;
    }
    result = await once();
  }
  if (result?.state === 'joined' && result.roomId !== null) {
    roomGateOf(deps.db).learn(subject, result.roomId);
  }
  return result;
}
