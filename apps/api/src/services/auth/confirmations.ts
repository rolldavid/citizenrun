import { authIdentities, passkeys, sessions } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, SENSITIVE_RECENT_SIGNIN_MS, WAY_IN_WAIT_MS } from '@citizenrun/shared';
import type { Confirms, SignInIntent } from '@citizenrun/shared';
import { and, eq, gt, isNull, max, min, or } from 'drizzle-orm';

// The way a sign-in used and since when the account has it, and a sign-in made for one thing: taking a
// way in off, or deleting the account (D-1235, D-1241).

/** The way a sign-in used. */
export type UsedWay =
  | { kind: 'passkey'; credentialId: string }
  | { kind: 'email'; address: string }
  | { kind: 'apple' | 'google' };

const MS_PER_SECOND = 1000;

/**
 * Since when the account has had this address: since the oldest way that brought it. An address that came
 * with Google is as old as Google is there. Null where no way that is left did.
 */
export async function addressSince(
  db: Db | Tx,
  userId: string,
  address: string,
): Promise<Date | null> {
  // index: auth_identities_user
  const [row] = await db
    .select({ since: min(authIdentities.createdAt) })
    .from(authIdentities)
    .where(
      and(
        eq(authIdentities.userId, userId),
        eq(authIdentities.email, address),
        or(eq(authIdentities.provider, 'email'), eq(authIdentities.emailVerified, true)),
      ),
    );
  return row?.since ?? null;
}

async function passkeySince(db: Db | Tx, credentialId: string): Promise<Date | null> {
  // index: passkeys_pkey
  const [row] = await db
    .select({ since: passkeys.createdAt })
    .from(passkeys)
    .where(eq(passkeys.credentialId, credentialId));
  return row?.since ?? null;
}

async function usedSince(db: Db | Tx, userId: string, way: UsedWay): Promise<Date | null> {
  if (way.kind === 'passkey') {
    return passkeySince(db, way.credentialId);
  }
  if (way.kind === 'email') {
    return addressSince(db, userId, way.address);
  }
  // index: auth_identities_user. The newest, should the account have two of one provider.
  const [row] = await db
    .select({ since: max(authIdentities.createdAt) })
    .from(authIdentities)
    .where(and(eq(authIdentities.userId, userId), eq(authIdentities.provider, way.kind)));
  return row?.since ?? null;
}

/** What a sign-in was made for. Only one of somebody who is signed in confirms anything. */
export function madeFor(input: {
  intent: SignInIntent | 'add_email';
  confirms?: Confirms | null | undefined;
}): Confirms | null {
  return input.intent === 'reauth' ? (input.confirms ?? null) : null;
}

/** Notes in the session of a sign-in since when the account has the way it used, and what it was made for. */
export async function noteWay(
  tx: Tx,
  input: { userId: string; sessionId: string; confirms: Confirms | null; way: UsedWay },
): Promise<void> {
  // A way that was taken off while this sign-in waited for the account's row opens nothing.
  const waySince = await usedSince(tx, input.userId, input.way);
  if (waySince === null) {
    throw new ApiError(input.way.kind === 'email' ? 'code_expired' : 'identity_token_invalid');
  }
  // index: sessions_pkey
  await tx
    .update(sessions)
    .set({ confirms: input.confirms, waySince })
    .where(eq(sessions.id, input.sessionId));
}

/** Since when the account has had the way that is to go. */
export async function waySinceOf(
  db: Db | Tx,
  input: { userId: string; way: UsedWay },
): Promise<Date | null> {
  const { userId, way } = input;
  if (way.kind === 'passkey') {
    return passkeySince(db, way.credentialId);
  }
  if (way.kind === 'email') {
    return addressSince(db, userId, way.address);
  }
  // index: auth_identities_user
  const [row] = await db
    .select({ since: min(authIdentities.createdAt) })
    .from(authIdentities)
    .where(and(eq(authIdentities.userId, userId), eq(authIdentities.provider, way.kind)));
  return row?.since ?? null;
}

/** Since when the account has had its oldest way in. */
export async function oldestWaySince(db: Db | Tx, userId: string): Promise<Date | null> {
  // index: auth_identities_user
  const [identity] = await db
    .select({ since: min(authIdentities.createdAt) })
    .from(authIdentities)
    .where(eq(authIdentities.userId, userId));
  // index: passkeys_user
  const [passkey] = await db
    .select({ since: min(passkeys.createdAt) })
    .from(passkeys)
    .where(and(eq(passkeys.userId, userId), isNull(passkeys.removedAt)));
  const all = [identity?.since, passkey?.since].filter((since) => since instanceof Date);
  return all.length === 0 ? null : new Date(Math.min(...all.map((since) => since.getTime())));
}

// How long until a way that the account has `since` is old enough by itself.
const waitOf = (since: Date, now: Date): number => since.getTime() + WAY_IN_WAIT_MS - now.getTime();

const isYounger = (since: Date, than: Date | null): boolean =>
  than === null || since.getTime() > than.getTime();

/**
 * Refuses unless this session's sign-in was made for `confirms` a moment ago, with a way at least as old
 * as `goes` or old enough by itself: one added a minute ago takes off nothing older than itself. The
 * refusal of a way that is too new says how long until it is old enough.
 */
export async function requireConfirmation(
  db: Db | Tx,
  input: { sessionId: string; confirms: Confirms; goes: Date | null; now: Date },
): Promise<void> {
  const { sessionId, confirms, goes, now } = input;
  // index: sessions_pkey
  const [row] = await db
    .select({ since: sessions.waySince })
    .from(sessions)
    .where(
      and(
        eq(sessions.id, sessionId),
        eq(sessions.confirms, confirms),
        gt(sessions.authenticatedAt, new Date(now.getTime() - SENSITIVE_RECENT_SIGNIN_MS)),
      ),
    );
  if (row === undefined || row.since === null) {
    throw new ApiError('recent_sign_in_required');
  }
  const waitMs = waitOf(row.since, now);
  if (waitMs > 0 && isYounger(row.since, goes)) {
    throw new ApiError('way_in_too_new', { retryAfterSeconds: Math.ceil(waitMs / MS_PER_SECOND) });
  }
}

/** As `requireConfirmation`, for the transaction that does what was confirmed: it cannot be used again. */
export async function spendConfirmation(
  tx: Tx,
  input: { sessionId: string; confirms: Confirms; goes: Date | null; now: Date },
): Promise<void> {
  await requireConfirmation(tx, input);
  // index: sessions_pkey
  const spent = await tx
    .update(sessions)
    .set({ confirms: null })
    .where(and(eq(sessions.id, input.sessionId), eq(sessions.confirms, input.confirms)))
    .returning({ id: sessions.id });
  if (spent.length === 0) {
    throw new ApiError('recent_sign_in_required');
  }
}

/**
 * Refuses to add a way in unless this session was opened a moment ago with a way that is old enough by
 * itself or is the oldest one: one added a minute ago adds no other (D-1235).
 */
export async function requireOlderWay(
  db: Db | Tx,
  input: { userId: string; sessionId: string; now: Date },
): Promise<void> {
  const { userId, sessionId, now } = input;
  // index: sessions_pkey
  const [row] = await db
    .select({ since: sessions.waySince })
    .from(sessions)
    .where(
      and(
        eq(sessions.id, sessionId),
        gt(sessions.authenticatedAt, new Date(now.getTime() - SENSITIVE_RECENT_SIGNIN_MS)),
      ),
    );
  if (row === undefined || row.since === null) {
    throw new ApiError('recent_sign_in_required');
  }
  if (waitOf(row.since, now) > 0 && isYounger(row.since, await oldestWaySince(db, userId))) {
    throw new ApiError('older_way_in_required');
  }
}
