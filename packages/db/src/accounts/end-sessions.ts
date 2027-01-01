import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

/** `isTold`: its device waits for a push that says so. */
export type EndedSession = { id: string; userId: string; isTold: boolean };

/** Why a session was ended, where its device is told: a way to sign in was taken off (D-1251). */
export type ClosedReason = 'way_in_removed';

/**
 * Deletes one session, or every session of a user but `keptSessionId`. `isClosed`: somebody ended it on
 * purpose, so the hash of its token stays in `closed_sessions` until the session would have run out, and
 * whoever still has the token learns it. `tells`: so do the devices by push, whose tokens go with the
 * session, but not `actingSessionId`, which did it (D-1257). Nothing there names the account.
 */
export async function endSessions(
  tx: Tx,
  which: { sessionId: string } | { userId: string; keptSessionId?: string },
  {
    isClosed,
    reason = null,
    tells = false,
    actingSessionId = null,
  }: {
    isClosed: boolean;
    reason?: ClosedReason | null;
    tells?: boolean;
    actingSessionId?: string | null;
  },
): Promise<EndedSession[]> {
  const mine =
    'sessionId' in which
      ? sql`id = ${which.sessionId}::uuid`
      : sql`user_id = ${which.userId}::uuid
            and id is distinct from ${which.keptSessionId ?? null}::uuid`;
  // index: sessions_pkey, sessions_user, push_tokens_session, closed_sessions_pkey
  return tx.execute<EndedSession>(
    sql`with ended as (
          delete from sessions where ${mine} returning id, user_id, token_hash, expires_at
        ), told as (
          select ended.*, case when ${isClosed && tells}::boolean
                                and ended.id is distinct from ${actingSessionId}::uuid
            then (select array_agg(p.token order by p.token) from push_tokens p
                  where p.session_id = ended.id) end as push_tokens
          from ended
        ), closed as (
          insert into closed_sessions (token_hash, expires_at, reason, push_tokens)
          select token_hash, expires_at, ${reason}::text, push_tokens from told
          where ${isClosed}::boolean
          on conflict (token_hash) do nothing
        )
        select id, user_id as "userId", push_tokens is not null as "isTold" from told order by id`,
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
