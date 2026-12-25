import { authIdentities, bannedIdentities, lockIdentityHashes, users } from '@citizenrun/db';
import type { Db, Enqueue, Tx } from '@citizenrun/db';
import { keyedHashCandidates } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { and, eq, inArray, isNull, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

/** One sign-in's identity, as the provider asserted it (L-account-link). */
export type IdentityInput = {
  provider: 'email' | 'apple' | 'google';
  subject: string; // email: the lower-cased address; apple and google: the token's sub
  email: string | null; // as asserted, lower-cased
  emailVerified: boolean | null; // as asserted by the provider (stored for audit, D-245)
  emailVerifiedAuthoritative: boolean; // input V of L-account-link
  isPrivateEmail: boolean | null; // apple only
};

/** The row of L-account-link's table a sign-in takes. */
export type Resolution =
  | {
      kind: 'existing'; // rows 2 and 5
      userId: string;
      attachedNow: boolean;
      addressBanned?: true; // row 2, for the transaction that writes: users.email stays null
    }
  | { kind: 'new' } // rows 6 and 7
  | { kind: 'refused'; code: 'account_deleting' | 'account_banned' }; // rows 1, 3 and 4

const UNIQUE_VIOLATION = '23505';

/**
 * Whether `error`, or an error it wraps, is a Postgres unique violation on `constraint`. Reads only
 * the SQLSTATE and the constraint name, never the error's text, which holds the value.
 */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    const code: unknown = Reflect.get(current, 'code');
    const name: unknown = Reflect.get(current, 'constraint');
    if (code === UNIQUE_VIOLATION && name === constraint) {
      return true;
    }
    current = Reflect.get(current, 'cause');
  }
  return false;
}

// Input E is consulted only for a verified, authoritative address that is not an Apple relay
// address: a relay address never matches another identity's email (D-245, D-462).
function linksByEmail(input: IdentityInput): input is IdentityInput & { email: string } {
  return (
    input.emailVerifiedAuthoritative &&
    input.email !== null &&
    !(input.provider === 'apple' && input.isPrivateEmail === true)
  );
}

/** The keyed hashes a ban of this identity can have, under every key of the ring. */
function banHashes(input: IdentityInput, ring: KeyRing): string[] {
  const hashes = keyedHashCandidates(ring, {
    kind: 'subject',
    provider: input.provider,
    subject: input.subject,
  });
  if (input.emailVerifiedAuthoritative && input.email !== null) {
    hashes.push(...keyedHashCandidates(ring, { kind: 'email', email: input.email }));
  }
  return hashes;
}

/**
 * Input B of L-account-link: the subject, or the address when V holds, matches a
 * `banned_identities` row under any key of the ring, so a ban made before a rotation still matches.
 * No hash, subject or email is logged.
 */
export async function isBanned(db: Db | Tx, input: IdentityInput, ring: KeyRing): Promise<boolean> {
  // index: banned_identities primary key
  const [banned] = await db
    .select({ one: sql<number>`1` })
    .from(bannedIdentities)
    .where(inArray(bannedIdentities.identityHash, banHashes(input, ring)))
    .limit(1);
  return banned !== undefined;
}

/**
 * Decides the row of L-account-link's table; reads only. Row 3 (a banned identity) is tested only
 * when no identity row exists, so an existing identity, a suspended one included, still signs in
 * (L-suspension).
 */
export async function resolveIdentity(
  db: Db | Tx,
  input: IdentityInput,
  ring: KeyRing,
): Promise<Resolution> {
  // index: auth_identities_pkey
  const [identity] = await db
    .select({ userId: authIdentities.userId, status: users.status })
    .from(authIdentities)
    .innerJoin(users, eq(users.id, authIdentities.userId))
    .where(
      and(eq(authIdentities.provider, input.provider), eq(authIdentities.subject, input.subject)),
    );
  if (identity !== undefined) {
    return identity.status === 'deleting'
      ? { kind: 'refused', code: 'account_deleting' }
      : { kind: 'existing', userId: identity.userId, attachedNow: false };
  }
  if (await isBanned(db, input, ring)) {
    return { kind: 'refused', code: 'account_banned' };
  }
  if (linksByEmail(input)) {
    // index: users_email_key
    const [holder] = await db
      .select({ id: users.id, status: users.status })
      .from(users)
      .where(eq(users.email, input.email));
    if (holder !== undefined) {
      return holder.status === 'deleting'
        ? { kind: 'refused', code: 'account_deleting' }
        : { kind: 'existing', userId: holder.id, attachedNow: true };
    }
  }
  return { kind: 'new' };
}

/**
 * Takes the identity's lock, before any `users` row is locked, so that a ban of it being written is
 * waited for and one written later finds what this transaction writes.
 */
export async function lockIdentity(tx: Tx, input: IdentityInput, ring: KeyRing): Promise<void> {
  await lockIdentityHashes(tx, banHashes(input, ring));
}

/** The identity a sign-in with a code sent to `email` has, once the code is proved. */
export function emailIdentityOf(email: string): IdentityInput {
  return {
    provider: 'email',
    subject: email,
    email,
    emailVerified: true,
    emailVerifiedAuthoritative: true,
    isPrivateEmail: null,
  };
}

// Whether row 2 would give the account an address that is banned. Only an account with none gets
// one, so no other sign-in takes the address's locks.
async function wouldFillBanned(
  tx: Tx,
  userId: string,
  input: IdentityInput,
  ring: KeyRing,
): Promise<boolean> {
  if (!input.emailVerifiedAuthoritative || input.email === null) {
    return false;
  }
  // index: users_pkey
  const [empty] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), isNull(users.email)));
  if (empty === undefined) {
    return false;
  }
  const address = emailIdentityOf(input.email);
  await lockIdentity(tx, address, ring);
  return isBanned(tx, address, ring);
}

/**
 * resolveIdentity for the transaction that writes. Before it answers that an identity is new or
 * joins an account, it takes the identity's lock and looks again: a ban being written then is seen
 * once it is there, and one written later finds the account this transaction makes. For an account
 * that has no address it also says when the one asserted is banned.
 */
export async function resolveIdentityForWrite(
  tx: Tx,
  input: IdentityInput,
  ring: KeyRing,
): Promise<Resolution> {
  const seen = await resolveIdentity(tx, input, ring);
  if (seen.kind === 'refused') {
    return seen;
  }
  if (seen.kind === 'existing' && !seen.attachedNow) {
    return (await wouldFillBanned(tx, seen.userId, input, ring))
      ? { ...seen, addressBanned: true }
      : seen;
  }
  await lockIdentity(tx, input, ring);
  return resolveIdentity(tx, input, ring);
}

/** Writes rows 2 and 5 inside the sign-in transaction. */
export async function applyExistingIdentity(
  tx: Tx,
  input: IdentityInput,
  resolution: { userId: string; attachedNow: boolean; addressBanned?: true },
  extra: { clientId: string | null; refreshTokenEnc: Uint8Array | null; enqueue: Enqueue },
): Promise<void> {
  const { userId } = resolution;
  if (resolution.attachedNow) {
    // Row 5: the identity joins the user holding the address, who is told (D-245, D-469).
    await tx
      .insert(authIdentities)
      .values({
        userId,
        provider: input.provider,
        subject: input.subject,
        email: input.email,
        emailVerified: input.emailVerified,
        isPrivateEmail: input.isPrivateEmail,
        clientId: extra.clientId,
        refreshTokenEnc: extra.refreshTokenEnc,
      })
      .onConflictDoNothing({ target: [authIdentities.provider, authIdentities.subject] });
    await extra.enqueue(
      'notify.email',
      { template: 'signin_method_added', userId, provider: input.provider },
      { tx },
    );
    return;
  }

  // Row 2: the audit columns, and the Apple refresh token with its client id when one came.
  await tx
    .update(authIdentities)
    .set({
      email: input.email,
      emailVerified: input.emailVerified,
      isPrivateEmail: input.isPrivateEmail,
      ...(extra.refreshTokenEnc === null
        ? {}
        : { refreshTokenEnc: extra.refreshTokenEnc, clientId: extra.clientId }),
    })
    .where(
      and(eq(authIdentities.provider, input.provider), eq(authIdentities.subject, input.subject)),
    );
  // A banned address is left out, and nobody is told: the sign-in is the account's as before.
  if (
    !input.emailVerifiedAuthoritative ||
    input.email === null ||
    resolution.addressBanned === true
  ) {
    return;
  }
  const email = input.email;
  const other = alias(users, 'other');
  try {
    // A savepoint, so a lost race on the address leaves the sign-in's transaction usable.
    await tx.transaction(async (sp) => {
      await sp
        .update(users)
        .set({ email })
        .where(
          and(
            eq(users.id, userId),
            isNull(users.email),
            notExists(
              sp
                .select({ one: sql`1` })
                .from(other)
                .where(eq(other.email, email)),
            ),
          ),
        );
    });
  } catch (error) {
    if (!isUniqueViolation(error, 'users_email_key')) {
      throw error;
    }
  }
}
