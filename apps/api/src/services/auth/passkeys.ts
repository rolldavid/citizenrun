import { randomBytes } from 'node:crypto';
import { authIdentities, passkeys, sessions, takesAccountMail, users } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, PASSKEYS_MAX } from '@citizenrun/shared';
import type {
  AddPasskeyBody,
  ErrorCode,
  PasskeyAssertion,
  PasskeyChallenge,
  PasskeyList,
  PasskeyPurpose,
  ProvePasskeyBody,
  RemovableSignInMethod,
  SignInWithPasskeyBody,
  SignUpWithPasskeyBody,
} from '@citizenrun/shared';
import { wayRef } from '@citizenrun/shared/crypto';
import { and, asc, desc, eq, gt, isNull, or } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { hasRecentSignIn, parseAdminEmails } from '../../middleware/gates.ts';
import type { Platform, Viewer } from '../../middleware/session.ts';
import { onPasskeyRemoved } from '../protected/on-passkey-removed.ts';
import { finishSignIn } from './complete-sign-in.ts';
import {
  agesFromOf,
  madeFor,
  requireConfirmation,
  requireOlderWay,
  spendConfirmation,
  waySinceOf,
} from './confirmations.ts';
import { sendEmailRemoved } from './email-removed-mail.ts';
import {
  consumePasskeyChallenge,
  issuePasskeyChallenge,
  requirePasskeyChallenge,
} from './passkey-challenges.ts';
import { checkAssertion, checkRegistration, passkeySite } from './passkey-check.ts';
import type { NewPasskey } from './passkey-check.ts';
import { PASSKEY_MANAGERS } from './passkey-managers.ts';
import { notePasskeyProof } from './passkey-proof.ts';
import type { ProviderSignInResult } from './provider-sign-in.ts';
import { answerWaitingWayIn, deleteOtherSessions } from './sessions.ts';
import {
  checkCreationPreconditions,
  createUserWithoutIdentity,
  readStateRulesAhead,
} from './sign-up.ts';
import { tellDevices } from './tell-devices.ts';
import { requireNoneWaiting, stillWaiting, waitingPasskey } from './waiting-way-in.ts';

const HANDLE_BYTES = 32;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The passkeys that sign the user in. */
export const ofUser = (userId: string) =>
  and(eq(passkeys.userId, userId), isNull(passkeys.removedAt));

/**
 * The handle of the next passkey of an account. A password manager keeps one passkey for each handle,
 * so the account's own is used again, which keeps its passkeys under one name; but never that of a
 * removed one, which a new passkey would overwrite while it can still open something.
 */
async function handleForAnother(db: Db | Tx, userId: string): Promise<Uint8Array> {
  // index: passkeys_user
  const rows = await db
    .select({ handle: passkeys.userHandle, removedAt: passkeys.removedAt })
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .orderBy(asc(passkeys.createdAt));
  const taken = new Set(
    rows
      .filter((row) => row.removedAt !== null)
      .map((row) => Buffer.from(row.handle).toString('hex')),
  );
  const own = rows.find(
    (row) => row.removedAt === null && !taken.has(Buffer.from(row.handle).toString('hex')),
  );
  return own?.handle ?? new Uint8Array(randomBytes(HANDLE_BYTES));
}

/** Starts one of the things a passkey is touched for. `add`, `prove` and `wait` are bound to the session. */
export async function startPasskey(
  deps: Deps,
  env: ApiEnv,
  input: {
    purpose: PasskeyPurpose;
    viewer: Viewer | null;
    platform: Platform;
    now: Date;
  },
): Promise<PasskeyChallenge> {
  const { purpose, viewer, platform, now } = input;
  const isOwn = purpose !== 'sign_in' && purpose !== 'sign_up';
  const own = isOwn ? viewer : null;
  if (isOwn && own === null) {
    throw new ApiError('unauthenticated');
  }
  // Refused before a passkey is made that could not be added. After an older sign-in the answer to the
  // challenge decides, as it does where the passkey is to wait.
  if (purpose === 'add' && own !== null && hasRecentSignIn(own, now)) {
    await requireOlderWay(deps.db, { userId: own.userId, sessionId: own.sessionId, now });
  }
  let userHandle: Uint8Array | null = null;
  if (purpose === 'sign_up') {
    userHandle = new Uint8Array(randomBytes(HANDLE_BYTES));
  } else if (purpose !== 'prove' && own !== null) {
    userHandle = await handleForAnother(deps.db, own.userId);
  }
  // index: passkeys_user. A removed passkey can still prove itself, and does not stand in the way.
  const known =
    own === null
      ? []
      : await deps.db
          .select({ id: passkeys.credentialId, transports: passkeys.transports })
          .from(passkeys)
          .where(purpose === 'prove' ? eq(passkeys.userId, own.userId) : ofUser(own.userId))
          .orderBy(asc(passkeys.createdAt));
  const { challenge, expiresAt } = await issuePasskeyChallenge(deps.db, {
    purpose,
    platform,
    sessionId: own?.sessionId ?? null,
    userHandle,
    now,
  });
  return {
    challenge,
    rpId: passkeySite(env).rpId,
    userHandle: userHandle === null ? null : Buffer.from(userHandle).toString('base64url'),
    passkeys: known,
    expiresAt: expiresAt.toISOString(),
  };
}

async function storePasskey(
  tx: Tx,
  input: {
    userId: string;
    made: NewPasskey;
    userHandle: Uint8Array | null;
    givesSecret: boolean | null;
    /** When its seven days begin; null until the email about it was taken. */
    agesFrom: Date | null;
    now: Date;
  },
): Promise<void> {
  if (input.userHandle === null) {
    throw new Error('The challenge holds no handle.');
  }
  // index: passkeys_pkey
  const stored = await tx
    .insert(passkeys)
    .values({
      ...input.made,
      userId: input.userId,
      userHandle: input.userHandle,
      givesSecret: input.givesSecret,
      lastUsedAt: input.now,
      createdAt: input.now,
      agesFrom: input.agesFrom,
    })
    .onConflictDoNothing({ target: passkeys.credentialId })
    .returning({ id: passkeys.credentialId });
  if (stored.length === 0) {
    // An id that is there already is refused, never taken over.
    throw new ApiError('identity_token_invalid');
  }
}

/** Creates an account with a passkey and no address, and signs it in. */
export async function signUpWithPasskey(
  deps: Deps,
  env: ApiEnv,
  input: {
    body: SignUpWithPasskeyBody;
    session: { id: string } | null;
    platform: Platform;
    addrHash: string;
    now: Date;
  },
): Promise<ProviderSignInResult> {
  const { body, platform, addrHash, now } = input;
  const answered = {
    challenge: body.challenge,
    purpose: 'sign_up',
    sessionId: null,
    now,
  } as const;
  await requirePasskeyChallenge(deps.db, answered);
  const made = await checkRegistration(env, body.credential, body.challenge);
  // A refusal here leaves the challenge usable, so the same passkey can be sent again.
  await checkCreationPreconditions(deps.db, {
    mode: 'full',
    intent: 'sign_in',
    signup: body.signup,
    platform,
    addrHash,
    flags: await readStateRulesAhead(deps, body.signup),
    now,
  });
  return deps.db.transaction(async (tx) => {
    const userHandle = await consumePasskeyChallenge(tx, answered);
    const userId = await createUserWithoutIdentity(tx, {
      signup: body.signup,
      platform,
      addrHash,
      now,
    });
    const { givesSecret } = body;
    await storePasskey(tx, { userId, made, userHandle, givesSecret, agesFrom: now, now });
    const { session, promoted } = await finishSignIn(deps, tx, {
      userId,
      carriedSessionId: input.session?.id ?? null,
      platform,
      now,
      adminEmails: parseAdminEmails(env.ADMIN_EMAILS),
      way: { kind: 'passkey', credentialId: made.credentialId },
      confirms: null,
    });
    await notePasskeyProof(tx, {
      sessionId: session.sessionId,
      credentialId: made.credentialId,
      now,
    });
    return { userId, created: true, session, promoted };
  });
}

type StoredPasskey = {
  userId: string;
  userHandle: Uint8Array;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  status: string;
  removedAt: Date | null;
};

async function readPasskey(db: Db | Tx, credentialId: string): Promise<StoredPasskey | null> {
  // index: passkeys_pkey
  const [row] = await db
    .select({
      userId: passkeys.userId,
      userHandle: passkeys.userHandle,
      publicKey: passkeys.publicKey,
      counter: passkeys.counter,
      transports: passkeys.transports,
      status: users.status,
      removedAt: passkeys.removedAt,
    })
    .from(passkeys)
    .innerJoin(users, eq(users.id, passkeys.userId))
    .where(eq(passkeys.credentialId, credentialId));
  return row ?? null;
}

// Notes the use of a passkey, whose row must still be as it was read. Returns false when it is not.
async function noteUse(
  tx: Tx,
  credential: PasskeyAssertion,
  read: StoredPasskey,
  use: { counter: number; backedUp: boolean; now: Date },
): Promise<boolean> {
  // index: passkeys_pkey
  const used = await tx
    .update(passkeys)
    .set({ counter: use.counter, backedUp: use.backedUp, lastUsedAt: use.now })
    .where(
      and(
        eq(passkeys.credentialId, credential.id),
        eq(passkeys.counter, read.counter),
        read.removedAt === null ? isNull(passkeys.removedAt) : undefined,
      ),
    )
    .returning({ id: passkeys.credentialId });
  return used.length > 0;
}

/**
 * Signs in with a passkey, or confirms with one who is there (`reauth`). One we do not know is
 * `passkey_unknown`. One that was removed is `passkey_removed`, said only to who can touch it, as its
 * password manager is to keep it (D-1235), and one that does not work yet is `way_in_waiting` in the
 * same way. The challenge is spent by every refusal after its check.
 */
export async function signInWithPasskey(
  deps: Deps,
  env: ApiEnv,
  input: {
    body: SignInWithPasskeyBody;
    viewer: Viewer | null;
    session: { id: string } | null;
    platform: Platform;
    now: Date;
  },
): Promise<ProviderSignInResult> {
  const { body, viewer, platform, now } = input;
  const { credential, challenge, intent } = body;
  const answered = { challenge, purpose: 'sign_in', sessionId: null, now } as const;
  await requirePasskeyChallenge(deps.db, answered);
  const refuse = async (why: ErrorCode | ApiError): Promise<never> => {
    await deps.db.transaction((tx) => consumePasskeyChallenge(tx, answered));
    throw typeof why === 'string' ? new ApiError(why) : why;
  };
  const stored = await readPasskey(deps.db, credential.id);
  if (stored === null) {
    const waiting = await waitingPasskey(deps.db, credential.id);
    if (waiting === null) {
      return refuse('passkey_unknown');
    }
    await checkAssertion(env, credential, challenge, waiting);
    return refuse(stillWaiting(waiting.startsAt, now));
  }
  const use = await checkAssertion(env, credential, challenge, stored);
  if (stored.removedAt !== null) {
    return refuse('passkey_removed');
  }
  if (stored.status === 'deleting') {
    return refuse('account_deleting');
  }
  if (intent === 'reauth' && stored.userId !== viewer?.userId) {
    return refuse('reauth_mismatch');
  }
  const { userId } = stored;
  const result = await deps.db.transaction(async (tx) => {
    // First, as whoever takes a way off does: a passkey that goes at this moment is waited for.
    await lockAccount(tx, userId);
    await consumePasskeyChallenge(tx, answered);
    if (!(await noteUse(tx, credential, stored, { ...use, now }))) {
      throw new ApiError('identity_token_invalid');
    }
    const { session, promoted } = await finishSignIn(deps, tx, {
      userId,
      carriedSessionId: input.session?.id ?? null,
      platform,
      now,
      adminEmails: parseAdminEmails(env.ADMIN_EMAILS),
      way: { kind: 'passkey', credentialId: credential.id },
      confirms: madeFor(body),
    });
    await notePasskeyProof(tx, { sessionId: session.sessionId, credentialId: credential.id, now });
    return { userId, created: false, session, promoted };
  });
  if (result.promoted) {
    deps.logger.info('auth.admin_bootstrap', { userId });
  }
  return result;
}

/**
 * Notes in the session that one of the account's passkeys was touched, a removed one too. It is no
 * sign-in: the session, its token and the time of the last sign-in stay as they are.
 */
export async function provePasskey(
  deps: Deps,
  env: ApiEnv,
  input: { body: ProvePasskeyBody; viewer: Viewer; now: Date },
): Promise<void> {
  const { body, viewer, now } = input;
  const { credential, challenge } = body;
  const { sessionId } = viewer;
  const answered = { challenge, purpose: 'prove', sessionId, now } as const;
  await requirePasskeyChallenge(deps.db, answered);
  const stored = await readPasskey(deps.db, credential.id);
  if (stored?.userId !== viewer.userId) {
    throw new ApiError('passkey_unknown');
  }
  const use = await checkAssertion(env, credential, challenge, stored);
  await deps.db.transaction(async (tx) => {
    await lockAccount(tx, viewer.userId);
    await consumePasskeyChallenge(tx, answered);
    if (!(await noteUse(tx, credential, stored, { ...use, now }))) {
      throw new ApiError('identity_token_invalid');
    }
    await notePasskeyProof(tx, { sessionId, credentialId: credential.id, now });
    if (stored.removedAt === null) {
      const way = { kind: 'passkey', credentialId: credential.id } as const;
      const since = await waySinceOf(tx, { userId: viewer.userId, way, now });
      if (since !== null) {
        await answerWaitingWayIn(deps, tx, { ...viewer, since, now });
      }
    }
  });
}

/** Holds the account's row, so that two changes of its ways in follow each other. */
export async function lockAccount(
  tx: Tx,
  userId: string,
): Promise<{ email: string | null; address: string | null }> {
  // index: users_pkey
  const [own] = await tx
    .select({ email: users.email, emailStatus: users.emailStatus })
    .from(users)
    .where(eq(users.id, userId))
    .for('update');
  if (own === undefined) {
    throw new ApiError('unauthenticated');
  }
  // An address that takes no mail gets no code, so it is no way in.
  return { email: takesAccountMail(own.emailStatus) ? own.email : null, address: own.email };
}

// Tells the account's address, where it has one, and its other devices. `added`: the new passkey's id.
async function tellOfPasskey(
  deps: Deps,
  tx: Tx,
  input: { userId: string; added: string | null },
): Promise<void> {
  const { userId, added } = input;
  const about = { userId, provider: 'passkey' } as const;
  await enqueueOf(deps)(
    'notify.email',
    added === null
      ? { template: 'signin_method_removed', ...about }
      : { template: 'signin_method_added', ...about, passkeyRef: wayRef(added) },
    { tx },
  );
  await tellDevices(deps, tx, {
    userId,
    change: added === null ? 'way_in_removed' : 'way_in_added',
  });
}

/** Adds a passkey to the account of the session, which counts as its touch too. */
export async function addPasskey(
  deps: Deps,
  env: ApiEnv,
  input: { body: AddPasskeyBody; viewer: Viewer; now: Date },
): Promise<void> {
  const { body, viewer, now } = input;
  const { userId, sessionId } = viewer;
  const answered = { challenge: body.challenge, purpose: 'add', sessionId, now } as const;
  await requirePasskeyChallenge(deps.db, answered);
  const made = await checkRegistration(env, body.credential, body.challenge);
  await deps.db.transaction(async (tx) => {
    const { email } = await lockAccount(tx, userId);
    const userHandle = await consumePasskeyChallenge(tx, answered);
    await requireOlderWay(tx, { userId, sessionId, now });
    await requireNoneWaiting(tx, { userId, sessionId, now });
    if ((await tx.$count(passkeys, ofUser(userId))) >= PASSKEYS_MAX) {
      throw new ApiError('passkey_limit_reached');
    }
    const { givesSecret } = body;
    const agesFrom = agesFromOf(email, now);
    await storePasskey(tx, { userId, made, userHandle, givesSecret, agesFrom, now });
    await notePasskeyProof(tx, { sessionId, credentialId: made.credentialId, now });
    await tellOfPasskey(deps, tx, { userId, added: made.credentialId });
  });
}

/** The passkeys that sign the user in, oldest first. */
export async function listPasskeys(db: Db, userId: string): Promise<PasskeyList> {
  // index: passkeys_user
  const rows = await db
    .select()
    .from(passkeys)
    .where(ofUser(userId))
    .orderBy(asc(passkeys.createdAt), asc(passkeys.credentialId));
  return {
    passkeys: rows.map((row) => ({
      id: row.credentialId,
      manager: row.aaguid === null ? null : (PASSKEY_MANAGERS[row.aaguid] ?? null),
      syncs: row.backupEligible,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    })),
  };
}

/** The ways in of the account that are no passkeys. */
export async function identitiesOf(tx: Db | Tx, userId: string): Promise<Set<string>> {
  // index: auth_identities_user
  const rows = await tx
    .select({ provider: authIdentities.provider })
    .from(authIdentities)
    .where(eq(authIdentities.userId, userId));
  return new Set(rows.map((row) => row.provider));
}

/**
 * Takes a passkey off its account, and ends the other sessions. It signs in no more, and its row
 * stays for a while to open what was sealed to it. Needs a sign-in made for it, and another way in
 * (D-1231, D-1235).
 */
export async function removePasskey(
  deps: Deps,
  input: { viewer: Viewer; credentialId: string; now: Date },
): Promise<void> {
  const { viewer, credentialId, now } = input;
  const { userId, sessionId } = viewer;
  await deps.db.transaction(async (tx) => {
    const { email } = await lockAccount(tx, userId);
    await spendConfirmation(tx, {
      sessionId,
      confirms: `passkey:${credentialId}`,
      goes: await waySinceOf(tx, { userId, way: { kind: 'passkey', credentialId }, now }),
      now,
    });
    // index: passkeys_pkey
    const removed = await tx
      .update(passkeys)
      .set({ removedAt: now })
      .where(and(eq(passkeys.credentialId, credentialId), ofUser(userId)))
      .returning({ id: passkeys.credentialId });
    if (removed.length === 0) {
      throw new ApiError('not_found');
    }
    const others = await identitiesOf(tx, userId);
    others.delete('email');
    if (email === null && others.size === 0 && (await tx.$count(passkeys, ofUser(userId))) === 0) {
      throw new ApiError('last_sign_in_method');
    }
    await onPasskeyRemoved(tx, { userId, credentialId, now });
    await deleteOtherSessions(deps, tx, {
      userId,
      keptSessionId: sessionId,
      reason: 'way_in_removed',
    });
    await tellOfPasskey(deps, tx, { userId, added: null });
  });
}

// Refuses to take `method` off when it is not there to take, or when no way in would be left.
async function requireRemovable(
  db: Db | Tx,
  input: { userId: string; method: RemovableSignInMethod; email: string | null },
): Promise<void> {
  const { userId, method, email } = input;
  const identities = await identitiesOf(db, userId);
  const hasPasskey = (await db.$count(passkeys, ofUser(userId))) > 0;
  if (method === 'email') {
    if (email === null) {
      throw new ApiError('not_found');
    }
    if (identities.has('google') || identities.has('apple')) {
      throw new ApiError('invalid_request', { fields: { method: 'not_allowed' } });
    }
    if (!hasPasskey) {
      throw new ApiError('last_sign_in_method');
    }
    return;
  }
  if (!identities.has('google')) {
    throw new ApiError('not_found');
  }
  if (!hasPasskey && email === null && !identities.has('apple')) {
    throw new ApiError('last_sign_in_method');
  }
}

async function keepAddress(
  tx: Tx,
  input: { userId: string; address: string; createdAt: Date; agesFrom: Date | null },
): Promise<void> {
  const { userId, address, createdAt, agesFrom } = input;
  // index: auth_identities_pkey
  await tx
    .insert(authIdentities)
    .values({
      userId,
      provider: 'email',
      subject: address,
      email: address,
      emailVerified: true,
      createdAt,
      agesFrom,
    })
    .onConflictDoUpdate({
      target: [authIdentities.provider, authIdentities.subject],
      set: { createdAt, agesFrom },
      setWhere: eq(authIdentities.userId, userId),
    });
}

// The oldest way that brought the address.
async function oldestWith(
  tx: Tx,
  userId: string,
  address: string,
): Promise<{ createdAt: Date; agesFrom: Date | null } | null> {
  // index: auth_identities_user
  const [oldest] = await tx
    .select({ createdAt: authIdentities.createdAt, agesFrom: authIdentities.agesFrom })
    .from(authIdentities)
    .where(
      and(
        eq(authIdentities.userId, userId),
        eq(authIdentities.email, address),
        or(eq(authIdentities.provider, 'email'), eq(authIdentities.emailVerified, true)),
      ),
    )
    .orderBy(asc(authIdentities.createdAt))
    .limit(1);
  return oldest ?? null;
}

async function methodSince(
  db: Db | Tx,
  input: { userId: string; method: RemovableSignInMethod; address: string | null; now: Date },
): Promise<Date | null> {
  const { userId, method, address, now } = input;
  if (method === 'google') {
    return waySinceOf(db, { userId, way: { kind: 'google' }, now });
  }
  return address === null ? null : waySinceOf(db, { userId, way: { kind: 'email', address }, now });
}

/**
 * The last email to an address that is about to leave the account. It goes first, and the address
 * stays when it cannot be sent: nobody loses the address without hearing of it. It is sent from here
 * and not by a job, so the address is written nowhere for it. It names a passkey of the last day too:
 * the email about that one finds no address once this one is gone. Answers the address it is about.
 */
async function tellRemovedAddress(
  deps: Deps,
  { userId, sessionId }: Viewer,
): Promise<string | null> {
  // index: users_pkey
  const [own] = await deps.db
    .select({ email: users.email, emailStatus: users.emailStatus, locale: users.locale })
    .from(users)
    .where(eq(users.id, userId));
  if (own === undefined) {
    throw new ApiError('unauthenticated');
  }
  await requireRemovable(deps.db, { userId, method: 'email', email: own.email });
  const now = deps.clock.now();
  const goes = await methodSince(deps.db, { userId, method: 'email', address: own.email, now });
  await requireConfirmation(deps.db, { sessionId, confirms: 'email', goes, now });
  if (own.email === null || !takesAccountMail(own.emailStatus)) {
    return own.email;
  }
  // index: passkeys_user
  const [added] = await deps.db
    .select({ at: passkeys.createdAt })
    .from(passkeys)
    .where(and(ofUser(userId), gt(passkeys.createdAt, new Date(now.getTime() - DAY_MS))))
    .orderBy(desc(passkeys.createdAt))
    .limit(1);
  await sendEmailRemoved(deps.mailer, {
    to: own.email,
    locale: own.locale,
    now,
    passkeyAddedAt: added?.at ?? null,
  });
  return own.email;
}

/**
 * Takes the address or Google off the account while another way in is left, and ends the other sessions.
 * The address stays while Google or Apple is connected: their next sign-in would bring it back. Needs a
 * sign-in made for it.
 */
export async function removeSignInMethod(
  deps: Deps,
  input: { viewer: Viewer; method: RemovableSignInMethod },
): Promise<void> {
  const { viewer, method } = input;
  const { userId, sessionId } = viewer;
  const told = method === 'email' ? await tellRemovedAddress(deps, viewer) : null;
  await deps.db.transaction(async (tx) => {
    const { email, address } = await lockAccount(tx, userId);
    // The email took its time: the session may have ended meanwhile, and the address may be another.
    if ((await tx.$count(sessions, eq(sessions.id, sessionId))) === 0) {
      throw new ApiError('unauthenticated');
    }
    if (method === 'email' && address !== told) {
      throw new ApiError('not_found');
    }
    await requireRemovable(tx, { userId, method, email: method === 'email' ? address : email });
    const now = deps.clock.now();
    const goes = await methodSince(tx, { userId, method, address, now });
    await spendConfirmation(tx, { sessionId, confirms: method, goes, now });
    if (method === 'email') {
      // index: users_pkey
      await tx.update(users).set({ email: null, emailStatus: 'ok' }).where(eq(users.id, userId));
    }
    // The address may have come with Google: it stays, and stays as old as it was.
    const left = method === 'google' && address !== null ? address : null;
    const oldest = left === null ? null : await oldestWith(tx, userId, left);
    // index: auth_identities_user
    await tx
      .delete(authIdentities)
      .where(and(eq(authIdentities.userId, userId), eq(authIdentities.provider, method)));
    if (left !== null && oldest !== null) {
      await keepAddress(tx, { userId, address: left, ...oldest });
    }
    if (method === 'google') {
      await enqueueOf(deps)(
        'notify.email',
        { template: 'signin_method_removed', userId, provider: 'google' },
        { tx },
      );
    }
    await deleteOtherSessions(deps, tx, {
      userId,
      keptSessionId: sessionId,
      reason: 'way_in_removed',
    });
    await tellDevices(deps, tx, { userId, change: 'way_in_removed' });
  });
}
