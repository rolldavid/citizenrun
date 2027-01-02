import { leaveStores } from '@citizenrun/messaging/server/protected';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { holdStoresOfYes, keptStores, setAside } from './browser-stores.ts';

/** `isTold`: its device waits for a push that says so. */
export type EndedSession = { id: string; userId: string; isTold: boolean };

/**
 * Why a session was ended, where its device is told: a way to sign in was taken off (D-1251). That says nothing
 * of a lost computer, so the private chats of its browser stay as they are (D-1264).
 */
export type ClosedReason = 'way_in_removed';

/**
 * Deletes one session, or every session of a user but `keptSessionId`. `isClosed`: somebody ended it on
 * purpose, so the hash of its token stays in `closed_sessions` until the session would have run out, and
 * whoever still has the token learns it. `tells`: so do the devices by push, whose tokens go with the
 * session, but not `leftBy`, which did it (D-1257). Nothing there names the account.
 *
 * A backup still has the session, so its end is written beside the backups too, in the same transaction
 * (D-1200): a restore ends it again, and tells nobody it was closed who was not told it here.
 *
 * The browser of a session that was closed keeps its private chats, and the part of the server for their key is
 * set aside (D-1232): for one session that of the browser it was in, and for all of them, or all but
 * `keptSessionId`, that of every browser but the one that did it: `keptStore`, or else that of its session
 * (D-1265). Nothing is set aside where a way to sign in was taken off: signing in is enough there. `alsoKept`:
 * a second session that goes on, with the stores of its browser (D-1262).
 *
 * `isFreshStart`: somebody has begun private chats anew, which ends the session of each device of before.
 * Nobody is told that it was closed, for that takes chats away for good, and the store is set aside with that
 * cause, so that "This wasn't me" can give it back (D-1265).
 *
 * `leftBy`: the session in which its own person signs out, whose device needs no push. A store that a yes
 * opened for it is open for the next sign-in there too (D-1259), for they may have no other device that could
 * say the next yes.
 */
export async function endSessions(
  tx: Tx,
  which:
    | { sessionId: string }
    | {
        userId: string;
        keptSessionId?: string;
        keptStore?: string | null;
        alsoKept?: string | null;
      },
  {
    isClosed,
    reason = null,
    tells = false,
    leftBy = null,
    isFreshStart = false,
    enqueue,
  }: {
    isClosed: boolean;
    reason?: ClosedReason | null;
    tells?: boolean;
    leftBy?: string | null;
    isFreshStart?: boolean;
    enqueue: Enqueue;
  },
): Promise<EndedSession[]> {
  const by = leftBy ?? ('userId' in which ? (which.keptSessionId ?? null) : null);
  const held = by === null ? null : await holdStoresOfYes(tx, by);
  const mine =
    'sessionId' in which
      ? sql`id = ${which.sessionId}::uuid`
      : sql`user_id = ${which.userId}::uuid
            and id is distinct from ${which.keptSessionId ?? null}::uuid
            and id is distinct from ${which.alsoKept ?? null}::uuid`;
  // index: sessions_pkey, sessions_user, push_tokens_session, closed_sessions_pkey
  const ended = await tx.execute<EndedSession & { tokenHash: string }>(
    sql`with ended as (
          delete from sessions where ${mine} returning id, user_id, token_hash, expires_at
        ), told as (
          select ended.*, case when ${isClosed && tells}::boolean
                                and ended.id is distinct from ${leftBy}::uuid
            then (select array_agg(p.token order by p.token) from push_tokens p
                  where p.session_id = ended.id) end as push_tokens
          from ended
        ), closed as (
          insert into closed_sessions (token_hash, expires_at, reason, push_tokens)
          select token_hash, expires_at, ${reason}::text, push_tokens from told
          where ${isClosed}::boolean
          on conflict (token_hash) do nothing
        )
        select id, user_id as "userId", token_hash as "tokenHash",
               push_tokens is not null as "isTold" from told order by id`,
    'objects',
  );
  for (const { tokenHash } of ended) {
    const why = isClosed && reason !== null ? { reason } : {};
    await enqueue('replay.log', { kind: 'session_ended', tokenHash, isClosed, ...why }, { tx });
  }
  if (leftBy !== null && held !== null) {
    await leaveStores(tx, held);
  }
  const [first] = ended;
  const closes = isClosed && reason === null;
  if (closes && 'userId' in which) {
    const also = which.alsoKept ?? null;
    const others = also === null ? null : await holdStoresOfYes(tx, also);
    const keep = [
      ...(await keptStores(tx, which.keptStore ?? null, held)),
      ...(await keptStores(tx, null, others)),
    ];
    await setAside(tx, { accountId: which.userId, which: { keep }, cause: null }, enqueue);
  } else if ((closes || isFreshStart) && first !== undefined && 'sessionId' in which) {
    const cause = isFreshStart ? 'fresh_start' : null;
    await setAside(tx, { accountId: first.userId, which, cause }, enqueue);
  }
  return ended.map(({ id, userId, isTold }) => ({ id, userId, isTold }));
}

/**
 * Whether this session is still there, and holds it until the transaction is over: who signs out everywhere
 * or deletes the account meanwhile waits. No session of an account that is being deleted counts, also not one that a
 * backup brought back.
 */
export async function holdLiveSession(
  tx: Tx,
  { sessionId, userId }: { sessionId: string; userId: string },
): Promise<boolean> {
  // index: sessions_pkey, users_pkey
  const [row] = await tx.execute<{ one: number }>(
    sql`select 1 as one from sessions s join users u on u.id = s.user_id
        where s.id = ${sessionId}::uuid and s.user_id = ${userId}::uuid and u.status <> 'deleting'
        for key share of s`,
    'objects',
  );
  return row !== undefined;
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
