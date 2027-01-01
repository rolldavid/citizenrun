import { waitingWaysIn } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, WAY_IN_WAIT_MS } from '@citizenrun/shared';
import type { WaitingWayIn } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { oldestWaySince, sessionWaySince } from './confirmations.ts';

// A new way in that somebody without their only passkey has asked for (T-waiting_ways_in, D-1235).

const MS_PER_SECOND = 1000;

type Waiting = { sessionId: string | null; startsAt: Date; createdAt: Date };

async function lockWaiting(tx: Tx, userId: string): Promise<Waiting | null> {
  // index: waiting_ways_in_pkey
  const [row] = await tx
    .select({
      sessionId: waitingWaysIn.sessionId,
      startsAt: waitingWaysIn.startsAt,
      createdAt: waitingWaysIn.createdAt,
    })
    .from(waitingWaysIn)
    .where(eq(waitingWaysIn.userId, userId))
    .for('update');
  return row ?? null;
}

/**
 * Whether a way may end the new one that waits: only one that was old enough by itself when that one was
 * asked for, or the oldest of the account (D-1257). A way somebody has added of late ends nothing.
 */
async function mayEnd(
  tx: Tx,
  waiting: Waiting,
  input: { userId: string; since: Date | null; now: Date },
): Promise<boolean> {
  const { userId, since, now } = input;
  const askedAt = waiting.createdAt.getTime();
  if (since === null || since.getTime() > askedAt) {
    return false;
  }
  if (since.getTime() <= askedAt - WAY_IN_WAIT_MS) {
    return true;
  }
  const oldest = await oldestWaySince(tx, userId, now);
  return oldest !== null && since.getTime() <= oldest.getTime();
}

async function forget(tx: Tx, userId: string): Promise<void> {
  // index: waiting_ways_in_pkey
  await tx.delete(waitingWaysIn).where(eq(waitingWaysIn.userId, userId));
}

/**
 * Forgets the new way in that waits, if one does and the way with the days of `since` may end it. Answers
 * the session that asked, if it is still there, or null where nothing ended.
 */
export async function endWaitingWayIn(
  tx: Tx,
  input: { userId: string; since: Date | null; now: Date },
): Promise<{ askedBy: string | null } | null> {
  const waiting = await lockWaiting(tx, input.userId);
  if (waiting === null || !(await mayEnd(tx, waiting, input))) {
    return null;
  }
  await forget(tx, input.userId);
  return { askedBy: waiting.sessionId };
}

// The refusal of what only a way that was old already may do.
function olderWayRequired(since: Date | null, { startsAt }: Waiting, now: Date): ApiError {
  return since === null
    ? new ApiError('recent_sign_in_required')
    : new ApiError('older_way_in_required', { retryAfterSeconds: secondsUntil(startsAt, now) });
}

/**
 * While a new way waits, another one is added only after a sign-in that ends it (D-1241): one from before it
 * was asked for is not enough, and one with a way that may not end it neither.
 */
export async function requireNoneWaiting(
  tx: Tx,
  input: { userId: string; sessionId: string; now: Date },
): Promise<void> {
  const { userId, sessionId, now } = input;
  const waiting = await lockWaiting(tx, userId);
  if (waiting === null) {
    return;
  }
  const since = await sessionWaySince(tx, sessionId);
  throw (await mayEnd(tx, waiting, { userId, since, now }))
    ? new ApiError('recent_sign_in_required')
    : olderWayRequired(since, waiting, now);
}

/**
 * Ends the new way in that waits for the session that asked for it, or for one that was opened with a way
 * that may end it (D-1257). Answers the refusal for any other, or null.
 */
export async function endWaitingFrom(
  tx: Tx,
  input: { userId: string; sessionId: string; now: Date },
): Promise<ApiError | null> {
  const { userId, sessionId, now } = input;
  const waiting = await lockWaiting(tx, userId);
  if (waiting === null) {
    return null;
  }
  const since = await sessionWaySince(tx, sessionId);
  if (waiting.sessionId !== sessionId && !(await mayEnd(tx, waiting, { userId, since, now }))) {
    return olderWayRequired(since, waiting, now);
  }
  await forget(tx, userId);
  return null;
}

/** Takes the request for a new way in back. */
export async function cancelWayIn(
  deps: Deps,
  input: { userId: string; sessionId: string; now: Date },
): Promise<void> {
  const refusal = await deps.db.transaction((tx) => endWaitingFrom(tx, input));
  if (refusal !== null) {
    throw refusal;
  }
}

/** The user's new way in that waits, as this session is told of it, or null. */
export async function waitingWayInOf(
  db: Db | Tx,
  input: { userId: string; sessionId: string },
): Promise<WaitingWayIn | null> {
  // index: waiting_ways_in_pkey
  const [row] = await db
    .select({
      email: waitingWaysIn.email,
      startsAt: waitingWaysIn.startsAt,
      sessionId: waitingWaysIn.sessionId,
    })
    .from(waitingWaysIn)
    .where(eq(waitingWaysIn.userId, input.userId));
  return row === undefined
    ? null
    : {
        kind: row.email === null ? 'passkey' : 'email',
        startsAt: row.startsAt.toISOString(),
        askedHere: row.sessionId === input.sessionId,
      };
}

export type WaitingPasskey = {
  userHandle: Uint8Array;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  startsAt: Date;
};

/** The passkey of this id where it still waits, with what its signature is checked against. */
export async function waitingPasskey(
  db: Db | Tx,
  credentialId: string,
): Promise<WaitingPasskey | null> {
  // index: waiting_ways_in_credential_id_key
  const [row] = await db
    .select({
      userHandle: waitingWaysIn.userHandle,
      publicKey: waitingWaysIn.publicKey,
      counter: waitingWaysIn.counter,
      transports: waitingWaysIn.transports,
      startsAt: waitingWaysIn.startsAt,
    })
    .from(waitingWaysIn)
    .where(eq(waitingWaysIn.credentialId, credentialId));
  if (row === undefined) {
    return null;
  }
  const { userHandle, publicKey, counter, transports, startsAt } = row;
  if (userHandle === null || publicKey === null || counter === null || transports === null) {
    throw new Error('A waiting passkey is stored whole.');
  }
  return { userHandle, publicKey, counter, transports, startsAt };
}

/** From when this address signs somebody in, where it waits for that; else null. */
export async function waitingAddressStart(db: Db | Tx, email: string): Promise<Date | null> {
  // index: waiting_ways_in_email
  const [row] = await db
    .select({ startsAt: waitingWaysIn.startsAt })
    .from(waitingWaysIn)
    .where(eq(waitingWaysIn.email, email))
    .orderBy(waitingWaysIn.startsAt)
    .limit(1);
  return row?.startsAt ?? null;
}

function secondsUntil(at: Date, now: Date): number {
  return Math.ceil(Math.max(0, at.getTime() - now.getTime()) / MS_PER_SECOND);
}

/** The refusal of a way in that does not work yet, with how long until it does. */
export function stillWaiting(startsAt: Date, now: Date): ApiError {
  return new ApiError('way_in_waiting', { retryAfterSeconds: secondsUntil(startsAt, now) });
}
