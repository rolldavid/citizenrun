import { authIdentities, passkeys, sessions, takesAccountMail, users } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, SENSITIVE_RECENT_SIGNIN_MS, WAY_IN_WAIT_MS } from '@citizenrun/shared';
import type { Confirms, SignInIntent } from '@citizenrun/shared';
import { and, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The way a sign-in used and since when the account has it, and a sign-in made for one thing: taking a
// way in off, or deleting the account (D-1235, D-1241).

/** The way a sign-in used. */
export type UsedWay =
  | { kind: 'passkey'; credentialId: string }
  | { kind: 'email'; address: string }
  | { kind: 'apple' | 'google' };

const MS_PER_SECOND = 1000;

// A way whose email the provider has not taken yet is of this moment: its seven days have not begun.
type Column = typeof authIdentities.agesFrom | typeof passkeys.agesFrom;
const pick = (which: SQL, column: Column, now: Date): SQL<Date | null> =>
  sql<Date | null>`${which}(coalesce(${column}, ${now.toISOString()}::timestamptz))`.mapWith(
    column,
  );

/**
 * When the seven days of a new way begin: null, until the email about it was taken, where the account has
 * an address that email can reach; else now (D-1251).
 */
export const agesFromOf = (reachable: string | null, now: Date): Date | null =>
  reachable === null ? now : null;

/**
 * Since when the account has had this address: since the oldest way that brought it. An address that came
 * with Google is as old as Google is there. Null where no way that is left did.
 */
export async function addressSince(
  db: Db | Tx,
  input: { userId: string; address: string; now: Date },
): Promise<Date | null> {
  const { userId, address, now } = input;
  // index: auth_identities_user
  const [row] = await db
    .select({ since: pick(sql`min`, authIdentities.agesFrom, now) })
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

async function passkeySince(db: Db | Tx, credentialId: string, now: Date): Promise<Date | null> {
  // index: passkeys_pkey
  const [row] = await db
    .select({ since: passkeys.agesFrom })
    .from(passkeys)
    .where(eq(passkeys.credentialId, credentialId));
  return row === undefined ? null : (row.since ?? now);
}

// `which`: of one provider, should the account have two of it.
async function since(
  db: Db | Tx,
  input: { userId: string; way: UsedWay; now: Date },
  which: 'min' | 'max',
): Promise<Date | null> {
  const { userId, way, now } = input;
  if (way.kind === 'passkey') {
    return passkeySince(db, way.credentialId, now);
  }
  if (way.kind === 'email') {
    return addressSince(db, { userId, address: way.address, now });
  }
  // index: auth_identities_user
  const [row] = await db
    .select({ since: pick(which === 'min' ? sql`min` : sql`max`, authIdentities.agesFrom, now) })
    .from(authIdentities)
    .where(and(eq(authIdentities.userId, userId), eq(authIdentities.provider, way.kind)));
  return row?.since ?? null;
}

/** When the days of the way that opened this session began; null for a session from before they were noted. */
export async function sessionWaySince(db: Db | Tx, sessionId: string): Promise<Date | null> {
  // index: sessions_pkey
  const [row] = await db
    .select({ since: sessions.waySince })
    .from(sessions)
    .where(eq(sessions.id, sessionId));
  return row?.since ?? null;
}

/** What a sign-in was made for. Only one of somebody who is signed in confirms anything. */
export function madeFor(input: {
  intent: SignInIntent | 'add_email';
  confirms?: Confirms | null | undefined;
}): Confirms | null {
  return input.intent === 'reauth' ? (input.confirms ?? null) : null;
}

/** Notes in the session of a sign-in since when the account has the way it used, which it answers, and what it was made for. */
export async function noteWay(
  tx: Tx,
  input: { userId: string; sessionId: string; confirms: Confirms | null; way: UsedWay; now: Date },
): Promise<Date> {
  // A way that was taken off while this sign-in waited for the account's row opens nothing.
  const waySince = await since(tx, input, 'max');
  if (waySince === null) {
    throw new ApiError(input.way.kind === 'email' ? 'code_expired' : 'identity_token_invalid');
  }
  // index: sessions_pkey
  await tx
    .update(sessions)
    .set({ confirms: input.confirms, waySince })
    .where(eq(sessions.id, input.sessionId));
  return waySince;
}

/** Since when the account has had the way that is to go. */
export function waySinceOf(
  db: Db | Tx,
  input: { userId: string; way: UsedWay; now: Date },
): Promise<Date | null> {
  return since(db, input, 'min');
}

/**
 * Whether the account has a way other than passkeys that is old enough by itself: whoever has one signs in
 * with it and waits for none (D-1257). An address that takes no code is none.
 */
export async function hasOldOtherWay(
  db: Db | Tx,
  input: { userId: string; now: Date },
): Promise<boolean> {
  const { userId, now } = input;
  // index: auth_identities_user
  const rows = await db
    .select({ provider: authIdentities.provider, emailStatus: users.emailStatus })
    .from(authIdentities)
    .innerJoin(users, eq(users.id, authIdentities.userId))
    .where(
      and(
        eq(authIdentities.userId, userId),
        lte(authIdentities.agesFrom, new Date(now.getTime() - WAY_IN_WAIT_MS)),
      ),
    );
  return rows.some((row) => row.provider !== 'email' || takesAccountMail(row.emailStatus));
}

/** Since when the account has had its oldest way in. */
export async function oldestWaySince(db: Db | Tx, userId: string, now: Date): Promise<Date | null> {
  // index: auth_identities_user
  const [identity] = await db
    .select({ since: pick(sql`min`, authIdentities.agesFrom, now) })
    .from(authIdentities)
    .where(eq(authIdentities.userId, userId));
  // index: passkeys_user
  const [passkey] = await db
    .select({ since: pick(sql`min`, passkeys.agesFrom, now) })
    .from(passkeys)
    .where(and(eq(passkeys.userId, userId), isNull(passkeys.removedAt)));
  const all = [identity?.since, passkey?.since].filter((at) => at instanceof Date);
  return all.length === 0 ? null : new Date(Math.min(...all.map((at) => at.getTime())));
}

// How long until a way that the account has `since` is old enough by itself.
const waitOf = (from: Date, now: Date): number => from.getTime() + WAY_IN_WAIT_MS - now.getTime();

const isYounger = (from: Date, than: Date | null): boolean =>
  than === null || from.getTime() > than.getTime();

const secondsOf = (waitMs: number): number => Math.ceil(waitMs / MS_PER_SECOND);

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
    throw new ApiError('way_in_too_new', { retryAfterSeconds: secondsOf(waitMs) });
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
 * itself or is the oldest one: one added a minute ago adds no other (D-1235). The refusal of one that is
 * too new says how long until it will do.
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
  const waitMs = waitOf(row.since, now);
  if (waitMs > 0 && isYounger(row.since, await oldestWaySince(db, userId, now))) {
    throw new ApiError('older_way_in_required', { retryAfterSeconds: secondsOf(waitMs) });
  }
}

/**
 * Whether this session was opened with a way at least as old as the account's address, or old enough by
 * itself. Only such a session has a count of its own for the codes of the address (D-1251).
 */
export async function isOwnersSession(
  db: Db | Tx,
  input: { userId: string; sessionId: string; address: string; now: Date },
): Promise<boolean> {
  const from = await sessionWaySince(db, input.sessionId);
  return (
    from !== null &&
    (waitOf(from, input.now) <= 0 || !isYounger(from, await addressSince(db, input)))
  );
}
