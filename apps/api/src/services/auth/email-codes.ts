import {
  authIdentities,
  dayPeriod,
  emailCodes,
  takeUsage,
  takesAccountMail,
  users,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  ApiError,
  EMAIL_CODES_PER_EMAIL_PER_HOUR,
  EMAIL_CODES_PER_MARKED_EMAIL_PER_HOUR,
  EMAIL_CODES_PER_SPAM_EMAIL_PER_DAY,
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_RESEND_MIN_MS,
  EMAIL_CODE_TTL_MS,
  SIGNIN_EMAIL_ALERT_AT,
  SIGNIN_EMAIL_DAILY_CEILING,
  SIGNIN_EMAIL_OPEN_CEILING,
  SIGNIN_EMAILS_KEPT_PER_EMAIL_PER_DAY,
  brandVariant,
  newId,
  variantForAppEnv,
} from '@citizenrun/shared';
import type {
  Confirms,
  EmailStartResult,
  ErrorCode,
  SignInIntent,
  SignupDetails,
} from '@citizenrun/shared';
import {
  challengeEmailCode,
  emailCodeHash,
  keyedHash,
  newEmailCode,
  randomToken,
  safeEqualHex,
  sha256Hex,
} from '@citizenrun/shared/crypto';
import { and, eq, gt, isNull, lte, ne, sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { markedDevice } from '../../middleware/device-marks.ts';
import { parseAdminEmails } from '../../middleware/gates.ts';
import type { AdminEmails } from '../../middleware/gates.ts';
import {
  countWindow,
  deviceCodeKey,
  emailCodeKey,
  idleCodeKey,
  keptCodeKey,
  markedCodeKey,
  retryAfterSeconds,
  spamCodeKey,
  userKey,
} from '../../middleware/rate-limit-store.ts';
import type { Platform, Viewer } from '../../middleware/session.ts';
import { applyAdminElevation } from './admin-elevation.ts';
import { sendCodeAfterAnswer, sendCodeEmail } from './code-email.ts';
import { finishSignIn } from './complete-sign-in.ts';
import { isOwnersSession, madeFor, requireOlderWay } from './confirmations.ts';
import { pressedLinkOf } from './not-me.ts';
import {
  applyExistingIdentity,
  emailIdentityOf,
  isBanned,
  isUniqueViolation,
  lockIdentity,
  resolveIdentityForWrite,
} from './resolve-identity.ts';
import { isReviewAddress, parseReviewEmails } from './review-signin.ts';
import type { NewSession } from './sessions.ts';
import {
  checkCreationPreconditions,
  createUserWithIdentity,
  readStateRulesAhead,
} from './sign-up.ts';
import { tellDevices } from './tell-devices.ts';
import { requireNoneWaiting, stillWaiting, waitingAddressStart } from './waiting-way-in.ts';

/** Seconds between two `signin_ceiling` alerts: one email a day (J-ops.alert's throttle table). */
const SIGNIN_ALERT_THROTTLE_SECONDS = 86400; // J-ops.alert

const MS_PER_SECOND = 1000;
// The language of an email to an address no user holds (L-email-code).
const DEFAULT_LOCALE = 'en';
// How many addresses an account may be given a day.
const ADDRESSES_ADDED_PER_DAY = 10;
// How many times a sign-in resolves again after a concurrent sign-up won a race.
const MAX_RESOLUTIONS = 3;

function addMs(at: Date, ms: number): Date {
  return new Date(at.getTime() + ms);
}

/**
 * E-AUTH-01 (L-email-code): starts a challenge for `email`, or resends the code of the live
 * challenge `pendingToken` names, and sends the code email after the write commits. The answer
 * has the same shape for every address (D-243). Once the day's codes reach
 * SIGNIN_EMAIL_OPEN_CEILING, only an address with an account is sent one, a few a day: every address
 * still gets the same answer after the same statements, and gets it before any email is sent, so
 * neither the answer nor its time says which has an account. To an address that was marked as spam, and after
 * a pressed link, the worker sends the code, which may take the address off the provider's list first
 * (D-1257). Never logs the email, the code or the token.
 */
export async function startEmailSignIn(
  deps: Deps,
  env: ApiEnv,
  input: {
    email: string;
    pendingToken: string | null;
    viewer: Viewer | null;
    /** The link "This wasn't me" that was pressed in this browser. */
    pressed: string | null;
    /** What shows that an address was proved on this device (D-1242). */
    marks: readonly string[];
    now: Date;
  },
): Promise<EmailStartResult> {
  const { db, keyRing } = deps;
  const { email, viewer, now } = input;

  // index: users_email_key
  const [user] = await db
    .select({ id: users.id, emailStatus: users.emailStatus, locale: users.locale })
    .from(users)
    .where(eq(users.email, email));
  if (user !== undefined && !takesAccountMail(user.emailStatus)) {
    throw new ApiError('email_undeliverable');
  }

  let resend: { id: string; pendingToken: string; sendCount: number } | null = null;
  if (input.pendingToken !== null) {
    // index: email_codes_pending_token_hash_key
    const [live] = await db
      .select({
        id: emailCodes.id,
        lastSentAt: emailCodes.lastSentAt,
        sendCount: emailCodes.sendCount,
      })
      .from(emailCodes)
      .where(
        and(
          eq(emailCodes.pendingTokenHash, sha256Hex(input.pendingToken)),
          eq(emailCodes.email, email),
          gt(emailCodes.expiresAt, now),
        ),
      );
    if (live !== undefined) {
      const waitMs = live.lastSentAt.getTime() + EMAIL_CODE_RESEND_MIN_MS - now.getTime();
      if (waitMs > 0) {
        throw new ApiError('rate_limited', {
          retryAfterSeconds: Math.max(1, Math.ceil(waitMs / MS_PER_SECOND)),
        });
      }
      resend = { id: live.id, pendingToken: input.pendingToken, sendCount: live.sendCount };
    }
  }

  const emailHash = keyedHash(keyRing, { kind: 'email', email });
  // The limits live in rate_limits, so a deleted challenge never resets them (D-400). Who is signed in
  // and asks for a code to the account's own address has a count that nobody else can use up.
  const isOwn =
    viewer !== null &&
    viewer.email?.toLowerCase() === email &&
    (await isOwnersSession(db, { ...viewer, address: email, now }));
  // So has who pressed "This wasn't me" within the hour (D-1251).
  const pressed =
    user === undefined
      ? null
      : await pressedLinkOf(deps, { token: input.pressed, userId: user.id, email, now });
  let codesKey = isOwn ? userKey(viewer.userId, `own_code_${viewer.sessionId}`, '1h') : null;
  let keptKey = keptCodeKey(emailHash);
  if (pressed !== null && user !== undefined) {
    codesKey = userKey(user.id, `not_me_${pressed}`, '1h');
    keptKey = userKey(user.id, `not_me_${pressed}`, '1d');
  }
  const count = (key: string): Promise<number> => countWindow(db, key, '1h', now);
  let sends: number;
  if (codesKey !== null) {
    sends = await count(codesKey);
  } else {
    // A device that proved the address of an account has three of its own, all of them together ten, and
    // then those of everybody (D-1242). Every request counts three times, so that its time tells nothing of
    // a mark.
    const known = markedDevice(keyRing, { email, marks: input.marks, now });
    const device = user === undefined ? null : known;
    const own = await count(
      device === null ? idleCodeKey(emailHash, 1) : deviceCodeKey(emailHash, device),
    );
    const hasOwn = device !== null && own <= EMAIL_CODES_PER_EMAIL_PER_HOUR;
    const ofAll = await count(hasOwn ? markedCodeKey(emailHash) : idleCodeKey(emailHash, 2));
    const isApart = hasOwn && ofAll <= EMAIL_CODES_PER_MARKED_EMAIL_PER_HOUR;
    const open = await count(isApart ? idleCodeKey(emailHash, 3) : emailCodeKey(emailHash));
    sends = isApart ? own : open;
  }
  if (sends > EMAIL_CODES_PER_EMAIL_PER_HOUR) {
    throw new ApiError('rate_limited', { retryAfterSeconds: retryAfterSeconds('1h', now) });
  }
  // A few a day to who said that our email is spam (D-1257), but never none to who pressed the link.
  const isMarked = user?.emailStatus === 'complained';
  if (isMarked && pressed === null) {
    const today = await countWindow(db, spamCodeKey(emailHash), '1d', now);
    if (today > EMAIL_CODES_PER_SPAM_EMAIL_PER_DAY) {
      throw new ApiError('rate_limited', { retryAfterSeconds: retryAfterSeconds('1d', now) });
    }
  }

  // A review address signs in with the configured code and gets no email (L-review-signin).
  const reviewCode = isReviewAddress(email, parseReviewEmails(env.REVIEW_SIGNIN_EMAILS))
    ? env.REVIEW_SIGNIN_CODE
    : null;
  const isReview = reviewCode !== null;
  let sending: 'none' | 'now' | 'after_answer' = 'none';
  if (!isReview) {
    // Only codes that are sent count, so new addresses cannot use up what is kept for accounts.
    const take = (ceiling: number) => takeUsage(db, 'email.signin.day', dayPeriod(now), ceiling);
    let today = await take(SIGNIN_EMAIL_OPEN_CEILING);
    if (!today.taken && today.count < SIGNIN_EMAIL_DAILY_CEILING) {
      // Every address runs the same statements here; only an account's can take one of the rest.
      const kept = await countWindow(db, keptKey, '1d', now);
      const mayTake = user !== undefined && kept <= SIGNIN_EMAILS_KEPT_PER_EMAIL_PER_DAY;
      today = await take(mayTake ? SIGNIN_EMAIL_DAILY_CEILING : SIGNIN_EMAIL_OPEN_CEILING);
    }
    if (!today.taken && today.count >= SIGNIN_EMAIL_DAILY_CEILING) {
      throw new ApiError('email_signin_paused');
    }
    if (today.taken) {
      sending = today.count > SIGNIN_EMAIL_OPEN_CEILING ? 'after_answer' : 'now';
    }
    if (today.taken && today.count === SIGNIN_EMAIL_ALERT_AT) {
      await enqueueOf(deps)(
        'ops.alert',
        {
          kind: 'cost_projection',
          values: {
            line: 'signin_ceiling',
            value: SIGNIN_EMAIL_ALERT_AT,
            projected: SIGNIN_EMAIL_ALERT_AT,
            threshold: SIGNIN_EMAIL_ALERT_AT,
          },
        },
        { throttle: { seconds: SIGNIN_ALERT_THROTTLE_SECONDS, key: 'cost:signin_ceiling' } },
      );
    }
  }

  const isByWorker = isMarked || pressed !== null;
  const plainCode = reviewCode ?? newEmailCode();
  // The worker makes its code again from the challenge, so that none stands in a job.
  const codeOf = (challenge: { id: string; sendCount: number }): string =>
    isByWorker && !isReview ? challengeEmailCode(keyRing, challenge) : plainCode;
  const expiresAt = addMs(now, EMAIL_CODE_TTL_MS);

  let challenge = { id: resend?.id ?? newId(), sendCount: (resend?.sendCount ?? 0) + 1 };
  let pendingToken: string;
  // A resend keeps `attempts`, so one challenge never takes more than five wrong codes (D-243). The
  // update holds the 30-second rule and the expiry itself, so of two resends sent at once only one
  // passes, and a challenge spent or deleted since the read updates nothing.
  const [updated] =
    resend === null
      ? []
      : await db
          .update(emailCodes)
          .set({
            codeHash: emailCodeHash(keyRing, email, codeOf(challenge)),
            expiresAt,
            sendCount: challenge.sendCount,
            lastSentAt: now,
          })
          .where(
            and(
              eq(emailCodes.id, resend.id),
              eq(emailCodes.sendCount, resend.sendCount),
              gt(emailCodes.expiresAt, now),
              lte(emailCodes.lastSentAt, addMs(now, -EMAIL_CODE_RESEND_MIN_MS)),
            ),
          )
          .returning({ id: emailCodes.id });
  if (resend !== null && updated === undefined) {
    // index: email_codes_pkey
    const [still] = await db
      .select({ lastSentAt: emailCodes.lastSentAt })
      .from(emailCodes)
      .where(and(eq(emailCodes.id, resend.id), gt(emailCodes.expiresAt, now)));
    if (still !== undefined) {
      const waitMs = still.lastSentAt.getTime() + EMAIL_CODE_RESEND_MIN_MS - now.getTime();
      throw new ApiError('rate_limited', {
        retryAfterSeconds: Math.max(1, Math.ceil(waitMs / MS_PER_SECOND)),
      });
    }
    // The challenge is gone: this is a new challenge (E-AUTH-01 step 4).
    resend = null;
  }
  if (resend === null || updated === undefined) {
    pendingToken = randomToken();
    challenge = { id: newId(), sendCount: 1 };
    await db.insert(emailCodes).values({
      id: challenge.id,
      email,
      pendingTokenHash: sha256Hex(pendingToken),
      codeHash: emailCodeHash(keyRing, email, codeOf(challenge)),
      expiresAt,
      attempts: 0,
      sendCount: challenge.sendCount,
      lastSentAt: now,
    });
  } else {
    pendingToken = resend.pendingToken;
  }

  const { id: challengeId, sendCount } = challenge;
  const send = async (): Promise<void> => {
    if (isByWorker) {
      await enqueueOf(deps)('notify.email', { template: 'signin_code', challengeId });
      return;
    }
    await sendCodeEmail(deps.mailer, {
      to: email,
      code: plainCode,
      locale: user?.locale ?? DEFAULT_LOCALE,
      appName: brandVariant(variantForAppEnv(env.APP_ENV)).displayName,
      challengeId,
      sendCount,
    });
  };
  if (sending === 'after_answer') {
    sendCodeAfterAnswer(deps, send);
  }
  if (sending === 'now') {
    try {
      await send();
    } catch {
      if (resend === null) {
        await db.delete(emailCodes).where(eq(emailCodes.id, challengeId));
      }
      deps.logger.warn('auth.code_send_failed');
      throw new ApiError('unavailable');
    }
  }

  return {
    pendingToken,
    expiresAt: expiresAt.toISOString(),
    resendAvailableAt: addMs(now, EMAIL_CODE_RESEND_MIN_MS).toISOString(),
  };
}

/** What a finished email sign-in hands its route. */
export type EmailSignInResult = {
  userId: string;
  created: boolean;
  /** The address the code proved. */
  email: string;
  session: NewSession | null;
  keptSession: { id: string; expiresAt: Date } | null;
  promoted: boolean;
};

// A refusal that keeps the transaction's writes: returned from the callback, thrown after commit.
type Outcome = { refuse: ErrorCode } | { waitsUntil: Date } | { done: EmailSignInResult };

/** Spends a challenge. */
export async function deleteChallenge(tx: Tx, id: string): Promise<void> {
  await tx.delete(emailCodes).where(eq(emailCodes.id, id));
}

/**
 * Checks the code of the challenge `pendingToken` names, which stays until it is spent, and answers the
 * address it proves. A refusal is returned, for its caller to throw once the count of tries is stored.
 */
export async function proveCode(
  deps: Deps,
  tx: Tx,
  input: { pendingToken: string; code: string; now: Date },
): Promise<{ refuse: ErrorCode } | { challengeId: string; email: string }> {
  // index: email_codes_pending_token_hash_key
  const [row] = await tx
    .select({
      id: emailCodes.id,
      email: emailCodes.email,
      codeHash: emailCodes.codeHash,
      expiresAt: emailCodes.expiresAt,
    })
    .from(emailCodes)
    .where(eq(emailCodes.pendingTokenHash, sha256Hex(input.pendingToken)))
    .for('update');
  if (row === undefined) {
    throw new ApiError('code_expired');
  }
  if (row.expiresAt.getTime() <= input.now.getTime()) {
    await deleteChallenge(tx, row.id);
    return { refuse: 'code_expired' };
  }
  const email = row.email.toLowerCase();
  if (!safeEqualHex(emailCodeHash(deps.keyRing, email, input.code), row.codeHash)) {
    const [counted] = await tx
      .update(emailCodes)
      .set({ attempts: sql`${emailCodes.attempts} + 1` })
      .where(eq(emailCodes.id, row.id))
      .returning({ attempts: emailCodes.attempts });
    if (counted !== undefined && counted.attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
      await deleteChallenge(tx, row.id);
      return { refuse: 'code_attempts_exhausted' };
    }
    return { refuse: 'code_invalid' };
  }
  return { challengeId: row.id, email };
}

/** Refuses an address that another account has. */
export async function requireFreeAddress(
  tx: Tx,
  { userId, email }: { userId: string; email: string },
): Promise<void> {
  // index: users_email_key
  const [holder] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.email, email), ne(users.id, userId)));
  // index: auth_identities_pkey
  const [identity] = await tx
    .select({ userId: authIdentities.userId })
    .from(authIdentities)
    .where(
      and(
        eq(authIdentities.provider, 'email'),
        eq(authIdentities.subject, email),
        ne(authIdentities.userId, userId),
      ),
    );
  if (holder !== undefined || identity !== undefined) {
    throw new ApiError('email_in_use');
  }
}

// E-AUTH-02 `add_email` (L-account-link "Intents"): the viewer, who has no email, gets this one. A
// banned address is refused, as it is to a new account, and the account is left as it is. Called
// once the code is proved, so nobody else learns that an address is banned.
async function addEmail(
  deps: Deps,
  tx: Tx,
  input: {
    challengeId: string;
    email: string;
    viewer: Viewer;
    session: { id: string; expiresAt: Date } | null;
    adminEmails: AdminEmails;
    now: Date;
  },
): Promise<Outcome> {
  const { email, viewer, now } = input;
  const added = emailIdentityOf(email);
  // Before the account's row (T-banned_identities).
  await lockIdentity(tx, added, deps.keyRing);
  const [own] = await tx
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, viewer.userId))
    .for('update');
  if (own === undefined) {
    throw new ApiError('unauthenticated');
  }
  if (own.email !== null) {
    throw new ApiError('email_already_set');
  }
  await requireOlderWay(tx, { userId: viewer.userId, sessionId: viewer.sessionId, now });
  await requireNoneWaiting(tx, { userId: viewer.userId, sessionId: viewer.sessionId, now });
  await requireFreeAddress(tx, { userId: viewer.userId, email });
  await deleteChallenge(tx, input.challengeId);
  if (await isBanned(tx, added, deps.keyRing)) {
    return { refuse: 'account_banned' };
  }
  await tx
    .insert(authIdentities)
    .values({
      userId: viewer.userId,
      provider: 'email',
      subject: email,
      email,
      emailVerified: true,
      createdAt: now,
      agesFrom: now,
    })
    .onConflictDoNothing({ target: [authIdentities.provider, authIdentities.subject] });
  try {
    await tx
      .update(users)
      .set({ email })
      .where(and(eq(users.id, viewer.userId), isNull(users.email)));
  } catch (error) {
    if (isUniqueViolation(error, 'users_email_key')) {
      throw new ApiError('email_in_use');
    }
    throw error;
  }
  // The address that goes is sent an email each time, so few a day are added and taken off again.
  const addedKey = userKey(viewer.userId, 'add_email', '1d');
  if ((await countWindow(tx, addedKey, '1d', now)) > ADDRESSES_ADDED_PER_DAY) {
    throw new ApiError('rate_limited', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
  const promoted = await applyAdminElevation(tx, {
    userId: viewer.userId,
    adminEmails: input.adminEmails,
  });
  await enqueueOf(deps)(
    'notify.email',
    { template: 'signin_method_added', userId: viewer.userId, provider: 'email' },
    { tx },
  );
  await tellDevices(deps, tx, { userId: viewer.userId, change: 'way_in_added' });
  return {
    done: {
      userId: viewer.userId,
      created: false,
      email,
      session: null,
      keptSession: input.session,
      promoted,
    },
  };
}

/**
 * E-AUTH-02: checks the code of the challenge `pendingToken` names and signs the address in,
 * creating, linking, re-authenticating or adding the email as the intent says. A wrong code and an
 * expired challenge commit their change before the refusal; a creation-check refusal changes
 * nothing. Logs `auth.admin_bootstrap` after the commit when the user became an admin. Never logs
 * the email, the code, the pending token or the session token.
 */
export async function verifyEmailSignIn(
  deps: Deps,
  env: ApiEnv,
  input: {
    pendingToken: string;
    code: string;
    intent: SignInIntent | 'add_email';
    signup: SignupDetails | null;
    confirms: Confirms | null;
    viewer: Viewer | null;
    session: { id: string; expiresAt: Date } | null;
    platform: Platform;
    addrHash: string;
    now: Date;
  },
): Promise<EmailSignInResult> {
  const { viewer, intent, now } = input;
  if (intent !== 'sign_in' && viewer === null) {
    throw new ApiError('unauthenticated');
  }
  // An address is a way in, so it takes the sign-in that adding a passkey takes. Before the code is
  // read, so the same code still works after the user signs in again.
  if (intent === 'add_email' && viewer !== null) {
    await requireOlderWay(deps.db, { userId: viewer.userId, sessionId: viewer.sessionId, now });
  }
  const adminEmails = parseAdminEmails(env.ADMIN_EMAILS);
  // Read before the transaction: the creation checks inside it never wait on a second client.
  const flags = await readStateRulesAhead(deps, input.signup);

  const outcome = await deps.db.transaction(async (tx): Promise<Outcome> => {
    const proved = await proveCode(deps, tx, { ...input, now });
    if ('refuse' in proved) {
      return proved;
    }
    const { challengeId, email } = proved;

    if (intent === 'add_email' && viewer !== null) {
      return addEmail(deps, tx, {
        challengeId,
        email,
        viewer,
        session: input.session,
        adminEmails,
        now,
      });
    }

    const identity = emailIdentityOf(email);
    for (let attempt = 1; attempt <= MAX_RESOLUTIONS; attempt += 1) {
      const resolution = await resolveIdentityForWrite(tx, identity, deps.keyRing);
      if (resolution.kind === 'refused') {
        await deleteChallenge(tx, challengeId);
        return { refuse: resolution.code };
      }
      if (
        intent === 'reauth' &&
        !(resolution.kind === 'existing' && resolution.userId === viewer?.userId)
      ) {
        // The challenge proved the address, so it is spent; nothing else changes.
        await deleteChallenge(tx, challengeId);
        return { refuse: 'reauth_mismatch' };
      }
      const waitsUntil = resolution.kind === 'new' ? await waitingAddressStart(tx, email) : null;
      if (waitsUntil !== null) {
        await deleteChallenge(tx, challengeId);
        return { waitsUntil };
      }
      if (resolution.kind === 'new') {
        // A refusal here rolls back, leaving the challenge and its attempts for a retry.
        await checkCreationPreconditions(tx, {
          mode: 'full',
          intent,
          signup: input.signup,
          platform: input.platform,
          addrHash: input.addrHash,
          flags,
          now,
        });
      }
      await deleteChallenge(tx, challengeId);
      let userId: string;
      let created = false;
      if (resolution.kind === 'existing') {
        await applyExistingIdentity(tx, identity, resolution, {
          clientId: null,
          refreshTokenEnc: null,
          enqueue: enqueueOf(deps),
          now,
        });
        userId = resolution.userId;
      } else {
        const made = await createUserWithIdentity(tx, {
          identity,
          signup: input.signup,
          platform: input.platform,
          addrHash: input.addrHash,
          now,
          name: null,
          clientId: null,
          refreshTokenEnc: null,
          method: 'email',
        });
        if (made.kind === 'retry') {
          continue;
        }
        userId = made.userId;
        created = true;
      }
      const finished = await finishSignIn(deps, tx, {
        userId,
        carriedSessionId: input.session?.id ?? null,
        platform: input.platform,
        now,
        adminEmails,
        way: { kind: 'email', address: email },
        confirms: madeFor(input),
      });
      return {
        done: {
          userId,
          created,
          email,
          session: finished.session,
          keptSession: null,
          promoted: finished.promoted,
        },
      };
    }
    throw new Error('The sign-in lost its race three times.');
  });

  if ('refuse' in outcome) {
    throw new ApiError(outcome.refuse);
  }
  if ('waitsUntil' in outcome) {
    throw stillWaiting(outcome.waitsUntil, now);
  }
  if (outcome.done.promoted) {
    deps.logger.info('auth.admin_bootstrap', { userId: outcome.done.userId });
  }
  return outcome.done;
}
