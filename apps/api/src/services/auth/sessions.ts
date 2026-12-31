import { emitEvent, endSessions, sessions, users } from '@citizenrun/db';
import type { Db, Enqueue, Tx } from '@citizenrun/db';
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
import type { Platform } from '../../middleware/session.ts';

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
 * Whether the session was made from a restore key (E-AUTH-13): only then is its proof of identity
 * older than the session itself. False when the session has ended.
 */
export async function isRestoredSession(db: Db | Tx, sessionId: string): Promise<boolean> {
  // index: sessions_pkey
  const [row] = await db
    .select({ authenticatedAt: sessions.authenticatedAt, createdAt: sessions.createdAt })
    .from(sessions)
    .where(eq(sessions.id, sessionId));
  return row !== undefined && row.authenticatedAt.getTime() < row.createdAt.getTime();
}

/**
 * Replace and End one (L-session): deletes one session row and, when it existed, sends
 * `session_ended` to the row's own user, who may not be the one signing in (E-15). True when a
 * row was deleted. `isClosed`: it was ended from another device, and the one that has its token is to
 * learn it (T-closed_sessions).
 */
export async function deleteSession(
  tx: Tx,
  sessionId: string,
  { isClosed = false, enqueue }: { isClosed?: boolean; enqueue: Enqueue },
): Promise<boolean> {
  const deleted = await endSessions(tx, { sessionId }, { isClosed, enqueue });
  for (const row of deleted) {
    await emitEvent(tx, { u: row.userId, t: 'session_ended', s: row.id });
  }
  return deleted.length > 0;
}

/**
 * End all (L-session): deletes every session of the user and sends one `session_ended` with no
 * session id (E-16); returns how many sessions ended. The user's row is locked first, as the restore
 * of a session does, so a session restored at the same moment is either seen here or refused there.
 * `isClosed`: as with one session, and `keptStore` is the browser that asked for it.
 */
export async function deleteAllSessions(
  tx: Tx,
  userId: string,
  {
    isClosed = false,
    keptStore = null,
    enqueue,
  }: { isClosed?: boolean; keptStore?: string | null; enqueue: Enqueue },
): Promise<number> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');
  const deleted = await endSessions(tx, { userId, keptStore }, { isClosed, enqueue });
  await emitEvent(tx, { u: userId, t: 'session_ended' });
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
