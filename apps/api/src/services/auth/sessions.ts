import { emitEvent, endSessions, sessions, users } from '@citizenrun/db';
import type { ClosedReason, Enqueue, Tx } from '@citizenrun/db';
import {
  SESSIONS_PER_USER_MAX,
  SESSION_ABSOLUTE_MAX_MS,
  SESSION_EXTEND_STEP_MS,
  SESSION_LAST_SEEN_STEP_MS,
  SESSION_TTL_MS,
  newId,
} from '@citizenrun/shared';
import { randomToken, sha256Hex } from '@citizenrun/shared/crypto';
import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Platform } from '../../middleware/session.ts';
import { endWaitingWayIn } from './waiting-way-in.ts';

/** A session made by a sign-in: the raw token is returned once and never stored (L-session). */
export type NewSession = {
  sessionId: string;
  token: string;
  expiresAt: Date;
  authenticatedAt: Date;
};

function addMs(at: Date, ms: number): Date {
  return new Date(at.getTime() + ms);
}

/**
 * Create (L-session): inserts the row and keeps the user's newest `SESSIONS_PER_USER_MAX` sessions
 * by `last_seen_at`, deleting the rest in the same transaction and sending `session_ended` for each
 * (D-461, E-15). `authenticatedAt` is when the user last proved who they are: now, unless the session
 * is a restored one (E-AUTH-13).
 */
export async function createSession(
  tx: Tx,
  input: {
    userId: string;
    platform: Platform;
    now: Date;
    authenticatedAt?: Date;
    enqueue: Enqueue;
  },
): Promise<NewSession> {
  const token = randomToken();
  const sessionId = newId();
  const expiresAt = addMs(input.now, SESSION_TTL_MS);
  const authenticatedAt = input.authenticatedAt ?? input.now;
  await tx.insert(sessions).values({
    id: sessionId,
    userId: input.userId,
    tokenHash: sha256Hex(token),
    platform: input.platform,
    authenticatedAt,
    lastSeenAt: input.now,
    expiresAt,
    createdAt: input.now,
  });
  // index: sessions_user
  const kept = tx
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.userId, input.userId))
    .orderBy(sql`${sessions.lastSeenAt} desc nulls last`, desc(sessions.id))
    .limit(SESSIONS_PER_USER_MAX);
  // index: sessions_user
  const evicted = await tx
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.userId, input.userId), notInArray(sessions.id, kept)));
  for (const { id } of evicted) {
    await deleteSession(tx, id, { enqueue: input.enqueue });
  }
  return { sessionId, token, expiresAt, authenticatedAt };
}

/**
 * How a session ends. `isClosed`: on purpose, so that the device that has its token learns it
 * (T-closed_sessions), with the reason where there is one; `tells`: and by push, where another device did it
 * (D-1257). `isFreshStart`: by private chats that began anew, of which it is told nothing (D-1265).
 */
type Ending = { enqueue: Enqueue } & (
  | { isClosed?: false; isFreshStart?: boolean }
  | { isClosed: true; reason?: ClosedReason | null; tells: boolean }
);

// Has the worker send the pushes that endSessions has left in closed_sessions.
async function tellSignedOut(
  tx: Tx,
  ended: readonly { isTold: boolean }[],
  enqueue: Enqueue,
): Promise<void> {
  if (ended.some(({ isTold }) => isTold)) {
    await enqueue('notify.push', { kind: 'signed_out' }, { tx });
  }
}

/**
 * Replace and End one (L-session): deletes one session row and, when it existed, sends
 * `session_ended` to the row's own user, who may not be the one signing in (E-15). True when a
 * row was deleted. `isLeft`: its own person ends it there.
 */
export async function deleteSession(
  tx: Tx,
  sessionId: string,
  ending: Ending & { isLeft?: boolean },
): Promise<boolean> {
  const { isClosed = false, isLeft = false, enqueue } = ending;
  const { reason = null, tells = false } = ending.isClosed === true ? ending : {};
  const leftBy = isLeft ? sessionId : null;
  const isFreshStart = ending.isClosed !== true && ending.isFreshStart === true;
  const how = { isClosed, reason, tells, leftBy, isFreshStart, enqueue };
  const deleted = await endSessions(tx, { sessionId }, how);
  for (const row of deleted) {
    await emitEvent(tx, { u: row.userId, t: 'session_ended', s: row.id });
  }
  await tellSignedOut(tx, deleted, enqueue);
  return deleted.length > 0;
}

/**
 * Who shows a way in that was old already has not lost it: ends the new one that waits, and the session that
 * asked for it unless it is `sessionId`, the one at hand (D-1248). `since`: when the days of the way that was
 * shown began; a young one ends nothing (D-1257). A way goes with that session, so its device keeps what it
 * has, closed (D-1264).
 */
export async function answerWaitingWayIn(
  deps: Deps,
  tx: Tx,
  input: { userId: string; sessionId: string; since: Date; now: Date },
): Promise<void> {
  const ended = await endWaitingWayIn(tx, input);
  const askedBy = ended?.askedBy ?? null;
  if (askedBy !== null && askedBy !== input.sessionId) {
    await deleteSession(tx, askedBy, {
      isClosed: true,
      reason: 'way_in_removed',
      tells: true,
      enqueue: enqueueOf(deps),
    });
  }
}

/**
 * Ends every session of the user but the one at hand (D-1248): with a way in that is gone go those who
 * came in by it, and the person may log their other devices out. The caller holds the lock of the user's
 * row, for which a sign-in under way waits. Without a `reason` the private chats of every other browser are
 * set aside, whether or not it is signed in: `keptStore` is the one of the session at hand, if its page says so.
 * `alsoKept`: another session that stays as it is, with its chats (D-1262).
 */
export async function deleteOtherSessions(
  deps: Deps,
  tx: Tx,
  input: {
    userId: string;
    keptSessionId: string;
    keptStore?: string | null;
    alsoKept?: string | null;
    reason: ClosedReason | null;
  },
): Promise<void> {
  const { userId, keptSessionId, keptStore = null, alsoKept = null, reason } = input;
  const enqueue = enqueueOf(deps);
  const ending = { isClosed: true, reason, tells: true, enqueue };
  const which = { userId, keptSessionId, keptStore, alsoKept };
  const ended = await endSessions(tx, which, ending);
  for (const { id } of ended) {
    await emitEvent(tx, { u: userId, t: 'session_ended', s: id });
  }
  await tellSignedOut(tx, ended, enqueue);
}

/**
 * End all (L-session): deletes every session of the user and sends one `session_ended` with no
 * session id (E-16); returns how many sessions ended. The user's row is locked first, as the restore
 * of a session does, so a session restored at the same moment is either seen here or refused there.
 * `isClosed`: as with one session, and `keptStore` is the browser that asked for it. `leftBy`: the session in
 * which its person does it, whose device needs no push. A new way in that waits goes on: who may end it ends
 * it (D-1257).
 */
export async function deleteAllSessions(
  tx: Tx,
  userId: string,
  ending: Ending & { leftBy?: string; keptStore?: string | null },
): Promise<number> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');
  const { isClosed = false, keptStore = null, leftBy = null, enqueue } = ending;
  const { reason = null, tells = false } = ending.isClosed === true ? ending : {};
  const how = { isClosed, reason, tells, leftBy, enqueue };
  const deleted = await endSessions(tx, { userId, keptStore }, how);
  await emitEvent(tx, { u: userId, t: 'session_ended' });
  await tellSignedOut(tx, deleted, enqueue);
  return deleted.length;
}

/**
 * Extend (L-session-middleware): the new `expiresAt`, at most once a day and never
 * past the one-year end, and the new `lastSeenAt`, at most once an hour; null for a column that
 * stays.
 */
export function sessionExtension(input: {
  expiresAt: Date;
  sessionCreatedAt: Date;
  lastSeenAt: Date | null;
  now: Date;
}): { expiresAt: Date | null; lastSeenAt: Date | null } {
  const nowMs = input.now.getTime();
  let expiresAt: Date | null = null;
  if (input.expiresAt.getTime() - nowMs < SESSION_TTL_MS - SESSION_EXTEND_STEP_MS) {
    const extended = Math.min(
      nowMs + SESSION_TTL_MS,
      input.sessionCreatedAt.getTime() + SESSION_ABSOLUTE_MAX_MS,
    );
    if (extended > input.expiresAt.getTime()) {
      expiresAt = new Date(extended);
    }
  }
  const lastSeenAt =
    input.lastSeenAt === null || nowMs - input.lastSeenAt.getTime() > SESSION_LAST_SEEN_STEP_MS
      ? new Date(nowMs)
      : null;
  return { expiresAt, lastSeenAt };
}
