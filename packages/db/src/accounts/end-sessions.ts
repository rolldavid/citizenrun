import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

export type EndedSession = { id: string; userId: string };

/** Why a session was ended, where its device is told: a way to sign in was taken off (D-1251). */
export type ClosedReason = 'way_in_removed';

/**
 * Deletes one session, or every session of a user. `isClosed`: somebody ended it on purpose, so the
 * hash of its token stays in `closed_sessions` until the session would have run out, and whoever still
 * has the token learns it. Nothing there names the account.
 */
export async function endSessions(
  tx: Tx,
  which: { sessionId: string } | { userId: string },
  { isClosed, reason = null }: { isClosed: boolean; reason?: ClosedReason | null },
): Promise<EndedSession[]> {
  const mine =
    'sessionId' in which
      ? sql`id = ${which.sessionId}::uuid`
      : sql`user_id = ${which.userId}::uuid`;
  // index: sessions_pkey, sessions_user, closed_sessions_pkey
  return tx.execute<EndedSession>(
    sql`with ended as (
          delete from sessions where ${mine} returning id, user_id, token_hash, expires_at
        ), closed as (
          insert into closed_sessions (token_hash, expires_at, reason)
          select token_hash, expires_at, ${reason}::text from ended where ${isClosed}::boolean
          on conflict (token_hash) do nothing
        )
        select id, user_id as "userId" from ended order by id`,
    'objects',
  );
}

/** The session of this token where it was ended on purpose and would still run, with why; else null. */
export async function closedSession(
  db: Db | Tx,
  tokenHash: string,
  now: Date,
): Promise<{ reason: ClosedReason | null } | null> {
  // index: closed_sessions_pkey
  const [row] = await db.execute<{ reason: ClosedReason | null }>(
    sql`select reason from closed_sessions
        where token_hash = ${tokenHash} and expires_at > ${now.toISOString()}::timestamptz`,
    'objects',
  );
  return row ?? null;
}
