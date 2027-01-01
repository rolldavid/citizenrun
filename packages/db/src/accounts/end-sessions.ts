import {
  leaveStores,
  setStoresAside,
  storesOfSession,
  storesOfYes,
} from '@citizenrun/messaging/server/protected';
import { STORES_PER_ENTRY } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';

export type EndedSession = { id: string; userId: string };

/**
 * Deletes one session, or every session of a user. `isClosed`: somebody ended it on purpose, so the
 * hash of its token stays in `closed_sessions` until the session would have run out, and whoever still
 * has the token learns it. Nothing there names the account.
 *
 * A backup still has the session, so its end is written beside the backups too, in the same transaction
 * (D-1200): a restore ends it again, and tells nobody it was closed who was not told it here.
 *
 * The browser of a session that was closed keeps its private chats, and the part of the server for their key is
 * set aside (D-1232): for one session that of the browser it was in, and for all of them that of every
 * browser but `keptStore`, or else that of the session `leftBy` (D-1265).
 *
 * `leftBy`: the session in which its own person signs out. A store that a yes opened for it is
 * open for the next sign-in there too (D-1259), for they may have no other device that could say the next yes.
 */
export async function endSessions(
  tx: Tx,
  which: { sessionId: string } | { userId: string; keptStore?: string | null },
  {
    isClosed,
    leftBy = null,
    enqueue,
  }: { isClosed: boolean; leftBy?: string | null; enqueue: Enqueue },
): Promise<EndedSession[]> {
  const left = leftBy === null ? null : await holdStoresOfYes(tx, leftBy);
  const mine =
    'sessionId' in which
      ? sql`id = ${which.sessionId}::uuid`
      : sql`user_id = ${which.userId}::uuid`;
  // index: sessions_pkey, sessions_user, closed_sessions_pkey
  const ended = await tx.execute<EndedSession & { tokenHash: string; at: Date | string }>(
    sql`with ended as (
          delete from sessions where ${mine} returning id, user_id, token_hash, expires_at
        ), closed as (
          insert into closed_sessions (token_hash, expires_at)
          select token_hash, expires_at from ended where ${isClosed}::boolean
          on conflict (token_hash) do nothing
        )
        select id, user_id as "userId", token_hash as "tokenHash", now() as at from ended order by id`,
    'objects',
  );
  for (const { tokenHash } of ended) {
    await enqueue('replay.log', { kind: 'session_ended', tokenHash, isClosed }, { tx });
  }
  if (left !== null) {
    await leaveStores(tx, left);
  }
  const [first] = ended;
  if (isClosed && first !== undefined) {
    const { stores, identity } = await setStoresAside(tx, {
      accountId: first.userId,
      which:
        'sessionId' in which
          ? which
          : { keep: await keptStores(tx, which.keptStore ?? null, left) },
      now: new Date(first.at),
    });
    const list = identity === null ? null : Buffer.from(identity).toString('hex');
    // In groups: however many there are, nothing may keep somebody from signing out.
    for (let from = 0; from < stores.length; from += STORES_PER_ENTRY) {
      const some = stores.slice(from, from + STORES_PER_ENTRY);
      const entry = { kind: 'stores_aside', accountId: first.userId, stores: some } as const;
      await enqueue('replay.log', { ...entry, identity: list }, { tx });
    }
  }
  return ended.map(({ id, userId }) => ({ id, userId }));
}

export type StoresOfYes = { accountId: string; sessionId: string; stores: string[] };

/**
 * The stores of the browser that signs the others out: the one its page names, or else those that had their part
 * last in its session (D-1265), and those that a yes opened for it.
 */
export async function keptStores(
  tx: Tx,
  named: string | null,
  held: StoresOfYes | null,
): Promise<string[]> {
  if (named !== null) {
    return [named, ...(held?.stores ?? [])];
  }
  return held === null ? [] : [...(await storesOfSession(tx, held)), ...held.stores];
}

/** Holds the session, so that no yes comes for it any more, and gives the stores that one has opened. */
export async function holdStoresOfYes(tx: Tx, sessionId: string): Promise<StoresOfYes | null> {
  // index: sessions_pkey
  const [row] = await tx.execute<{ accountId: string }>(
    sql`select user_id as "accountId" from sessions where id = ${sessionId}::uuid for update`,
    'objects',
  );
  return row === undefined
    ? null
    : { ...row, sessionId, stores: await storesOfYes(tx, { ...row, sessionId }) };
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
