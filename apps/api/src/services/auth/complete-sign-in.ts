import type { Context } from 'hono';
import { holdStoresOfYes } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { carryStores } from '@citizenrun/messaging/server/protected';
import { SessionInfoSchema } from '@citizenrun/shared';
import type { Confirms, SessionInfo } from '@citizenrun/shared';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { ClientValue } from '../../middleware/client-version.ts';
import { markedDevice, newMark, readMarks, writeMark } from '../../middleware/device-marks.ts';
import type { AdminEmails } from '../../middleware/gates.ts';
import { writeSessionCookie } from '../../middleware/session-cookie.ts';
import { publicSessionOptions } from '../../middleware/session.ts';
import type { Platform } from '../../middleware/session.ts';
import { respond } from '../../respond.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { loadMe } from '../me/load-me.ts';
import { applyAdminElevation } from './admin-elevation.ts';
import { noteWay } from './confirmations.ts';
import type { UsedWay } from './confirmations.ts';
import { answerWaitingWayIn, createSession, deleteSession } from './sessions.ts';
import type { NewSession } from './sessions.ts';

/**
 * The session part of every sign-in, inside its transaction: admin elevation (L-admin-elevation),
 * then Replace (the session the request carried is deleted) and Create (L-session). It ends a new way
 * in that waits, and the session that asked for it: who signs in with an old one has not lost it (D-1248).
 * `way`: what it signed in with;
 * `confirms`: the one thing it was made for.
 */
export async function finishSignIn(
  deps: Deps,
  tx: Tx,
  input: {
    userId: string;
    carriedSessionId: string | null;
    platform: Platform;
    now: Date;
    adminEmails: AdminEmails;
    way: UsedWay;
    confirms: Confirms | null;
  },
): Promise<{ session: NewSession; promoted: boolean }> {
  const enqueue = enqueueOf(deps);
  const promoted = await applyAdminElevation(tx, {
    userId: input.userId,
    adminEmails: input.adminEmails,
  });
  const from = input.carriedSessionId;
  const had = from === null ? null : await holdStoresOfYes(tx, from);
  const isSame = had?.accountId === input.userId;
  if (from !== null) {
    // Somebody else who signs in over it has signed the first one out there.
    await deleteSession(tx, from, { isLeft: !isSame, enqueue });
  }
  const session = await createSession(tx, {
    userId: input.userId,
    platform: input.platform,
    now: input.now,
    enqueue,
  });
  const { userId, way, confirms, now } = input;
  const { sessionId } = session;
  if (from !== null && had !== null && isSame) {
    await carryStores(tx, { ...had, from, to: sessionId, now });
  }
  const since = await noteWay(tx, { userId, sessionId, way, confirms, now });
  await answerWaitingWayIn(deps, tx, { userId, sessionId, since, now });
  return { session, promoted };
}

/** The `SessionInfo` answer: the token for phones only, never for the web, and the user's `Me`. */
export async function buildSessionInfo(
  deps: Deps,
  input: {
    userId: string;
    sessionId: string;
    token: string | null;
    expiresAt: Date;
    created: boolean;
    platform: Platform;
    now: Date;
    adminEmails: AdminEmails;
    client: ClientValue | null;
  },
): Promise<SessionInfo> {
  return {
    token: input.platform === 'web' ? null : input.token,
    mark: null,
    expiresAt: input.expiresAt.toISOString(),
    created: input.created,
    me: await loadMe(deps, {
      userId: input.userId,
      sessionId: input.sessionId,
      now: input.now,
      client: input.client,
    }),
  };
}

/**
 * Answers a finished sign-in: a new session's cookie on the web, then `SessionInfo`. A kept
 * session (E-AUTH-02 `add_email`) writes no cookie and sends no token. The device gets the mark of an
 * address proved on it just now; one it has of the account's address is made new (D-1242).
 */
export async function answerSignIn(
  c: Context<RouterEnv>,
  deps: Deps,
  input: {
    userId: string;
    session: NewSession | null;
    keptSession: { id: string; expiresAt: Date } | null;
    created: boolean;
    provedEmail: string | null;
    platform: Platform;
    now: Date;
    adminEmails: AdminEmails;
    publicUrl: string;
  },
): Promise<Response> {
  const { session, keptSession } = input;
  let current: { id: string; token: string | null; expiresAt: Date };
  if (session !== null) {
    if (input.platform === 'web') {
      writeSessionCookie(
        c,
        publicSessionOptions(input.publicUrl),
        session.token,
        session.expiresAt,
        input.now,
      );
    }
    current = { id: session.sessionId, token: session.token, expiresAt: session.expiresAt };
  } else if (keptSession !== null) {
    current = { id: keptSession.id, token: null, expiresAt: keptSession.expiresAt };
  } else {
    throw new Error('A sign-in answer needs a session.');
  }
  const info = await buildSessionInfo(deps, {
    userId: input.userId,
    sessionId: current.id,
    token: current.token,
    expiresAt: current.expiresAt,
    created: input.created,
    platform: input.platform,
    now: input.now,
    adminEmails: input.adminEmails,
    client: c.get('client')?.value ?? null,
  });
  const { publicUrl, provedEmail } = input;
  const own = info.me.email;
  const email = provedEmail ?? own;
  const held =
    email === null
      ? null
      : markedDevice(deps.keyRing, { email, marks: readMarks(c, publicUrl), now: input.now });
  if (email === null || (held === null && provedEmail === null)) {
    return respond(c, SessionInfoSchema, info);
  }
  const mark = newMark(deps.keyRing, { email, device: held, now: input.now });
  if (input.platform === 'web') {
    writeMark(c, publicUrl, mark);
    return respond(c, SessionInfoSchema, info);
  }
  return respond(c, SessionInfoSchema, { ...info, mark });
}
