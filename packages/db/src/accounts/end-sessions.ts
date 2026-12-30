import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

export type EndedSession = { id: string; userId: string };

/**
 * Deletes one session, or every session of a user. `isClosed`: somebody ended it on purpose, so the
 * hash of its token stays in `closed_sessions` until the session would have run out, and whoever still
 * has the token learns it. Nothing there names the account.
 */
export async function endSessions(
  tx: Tx,
  which: { sessionId: string } | { userId: string },
  { isClosed }: { isClosed: boolean },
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
          insert into closed_sessions (token_hash, expires_at)
          select token_hash, expires_at from ended where ${isClosed}::boolean
          on conflict (token_hash) do nothing
        )
        select id, user_id as "userId" from ended order by id`,
    'objects',
  );
}

/** Whether the session of this token was ended on purpose, and would still run. */
export async function isSessionClosed(db: Db | Tx, tokenHash: string, now: Date): Promise<boolean> {
  // index: closed_sessions_pkey
  const [row] = await db.execute<{ one: number }>(
    sql`select 1 as one from closed_sessions
        where token_hash = ${tokenHash} and expires_at > ${now.toISOString()}::timestamptz`,
    'objects',
  );
  return row !== undefined;
}
