import { randomInt } from 'node:crypto';
import { RoomMovedError, enterDiscussion, subjectKey, tellAdded } from '@citizenrun/db';
import type { DiscussionSubjectRef, EnterInput, EnterResult, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { enqueueOf, flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { sqlStateOf } from '../../lib/sql-state.ts';
import { RoomBusyError, roomGateOf } from './gate.ts';

// A request's own way into and out of a room: through the gate, with a short wait for the room's row.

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

/** Runs `work` in one transaction that waits at most `lockMs` for a row, one at a time for each key. */
export function inRoom<T>(
  deps: Deps,
  key: string,
  lockMs: number,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  return roomGateOf(deps.db).run(key, () =>
    deps.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('lock_timeout', ${`${String(lockMs)}ms`}, true)`);
      return work(tx);
    }),
  );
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
  },
): Promise<EnterResult | null> {
  // Read before the transaction: a request holds one connection at a time (D-138).
  const joinsOpen = await flagsOf(deps).isOn('room_joins_open');
  const { subject, userId, lockMs, ...rest } = input;
  const once = (): Promise<EnterResult | null> =>
    inRoom(deps, subjectKey(subject), lockMs, async (tx) => {
      const results = await enterDiscussion(tx, { subject, userIds: [userId], joinsOpen, ...rest });
      const result = results?.get(userId) ?? null;
      if (rest.source === 'follow' && result?.entered === true && result.roomId !== null) {
        await tellAdded(enqueueOf(deps), { userId, roomId: result.roomId }, tx);
      }
      return result;
    });
  try {
    return await once();
  } catch (error) {
    if (error instanceof RoomMovedError) {
      return once();
    }
    throw error;
  }
}
