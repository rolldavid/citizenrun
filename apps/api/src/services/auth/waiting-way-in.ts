import { waitingWaysIn } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { WaitingWayIn } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';

// A new way in that somebody without their only passkey has asked for (T-waiting_ways_in, D-1235).

const MS_PER_SECOND = 1000;

/** Forgets the new way in that waits, if one does. Answers the session that asked, if it is still there. */
export async function endWaitingWayIn(tx: Tx, userId: string): Promise<string | null> {
  // index: waiting_ways_in_pkey
  const [ended] = await tx
    .delete(waitingWaysIn)
    .where(eq(waitingWaysIn.userId, userId))
    .returning({ sessionId: waitingWaysIn.sessionId });
  return ended?.sessionId ?? null;
}

/**
 * While a new way waits, another one is added only after a sign-in, which ends it (D-1241): one from
 * before it was asked for is not enough.
 */
export async function requireNoneWaiting(tx: Tx, userId: string): Promise<void> {
  // index: waiting_ways_in_pkey
  if ((await tx.$count(waitingWaysIn, eq(waitingWaysIn.userId, userId))) > 0) {
    throw new ApiError('recent_sign_in_required');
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

/** The refusal of a way in that does not work yet, with how long until it does. */
export function stillWaiting(startsAt: Date, now: Date): ApiError {
  const waitMs = Math.max(0, startsAt.getTime() - now.getTime());
  return new ApiError('way_in_waiting', { retryAfterSeconds: Math.ceil(waitMs / MS_PER_SECOND) });
}
