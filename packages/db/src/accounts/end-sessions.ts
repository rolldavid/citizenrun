import { setStoresAside } from '@citizenrun/messaging/server/protected';
import { STORES_PER_ENTRY } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';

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
 * session, but not `actingSessionId`, which did it (D-1257). Nothing there names the account.
 *
 * A backup still has the session, so its end is written beside the backups too, in the same transaction
 * (D-1200): a restore ends it again, and tells nobody it was closed who was not told it here.
 *
 * The browser of a session that was closed keeps its private chats, and the part of the server for their key is
 * set aside (D-1232): for one session, or all but one, those of the browsers they were in, and for all of
 * them that of every browser but `keptStore`. Nothing is set aside where a way to sign in was taken off:
 * signing in is enough there.
 */
export async function endSessions(
  tx: Tx,
  which:
    | { sessionId: string }
    | { userId: string; keptSessionId: string }
    | { userId: string; keptStore?: string | null },
  {
    isClosed,
    reason = null,
    tells = false,
    actingSessionId = null,
    enqueue,
  }: {
    isClosed: boolean;
    reason?: ClosedReason | null;
    tells?: boolean;
    actingSessionId?: string | null;
    enqueue: Enqueue;
  },
): Promise<EndedSession[]> {
  const mine =
    'sessionId' in which
      ? sql`id = ${which.sessionId}::uuid`
      : sql`user_id = ${which.userId}::uuid
            and id is distinct from ${'keptSessionId' in which ? which.keptSessionId : null}::uuid`;
  // index: sessions_pkey, sessions_user, push_tokens_session, closed_sessions_pkey
  const ended = await tx.execute<EndedSession & { tokenHash: string; at: Date | string }>(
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
        select id, user_id as "userId", token_hash as "tokenHash", now() as at,
               push_tokens is not null as "isTold" from told order by id`,
    'objects',
  );
  for (const { tokenHash } of ended) {
    const why = isClosed && reason !== null ? { reason } : {};
    await enqueue('replay.log', { kind: 'session_ended', tokenHash, isClosed, ...why }, { tx });
  }
  const [first] = ended;
  if (isClosed && reason === null && first !== undefined) {
    const those =
      'sessionId' in which || 'keptSessionId' in which
        ? ended.map(({ id }) => ({ sessionId: id }))
        : [{ keep: which.keptStore ?? null }];
    for (const stores of those) {
      const input = { accountId: first.userId, which: stores, now: new Date(first.at) };
      await setAside(tx, input, enqueue);
    }
  }
  return ended.map(({ id, userId, isTold }) => ({ id, userId, isTold }));
}

async function setAside(
  tx: Tx,
  input: Parameters<typeof setStoresAside>[1],
  enqueue: Enqueue,
): Promise<void> {
  const { accountId } = input;
  const { stores, identity } = await setStoresAside(tx, input);
  const list = identity === null ? null : Buffer.from(identity).toString('hex');
  // In groups: however many there are, nothing may keep somebody from signing out.
  for (let from = 0; from < stores.length; from += STORES_PER_ENTRY) {
    const some = stores.slice(from, from + STORES_PER_ENTRY);
    const entry = { kind: 'stores_aside', accountId, stores: some } as const;
    await enqueue('replay.log', { ...entry, identity: list }, { tx });
  }
}

/**
 * Sets the private chats of every browser but `keptStore` aside, also of one that no session is in any
 * more: for who signs out everywhere else and stays signed in here. After the sessions are gone.
 */
export async function setOtherStoresAside(
  tx: Tx,
  { userId, keptStore, enqueue }: { userId: string; keptStore: string; enqueue: Enqueue },
): Promise<void> {
  const [row] = await tx.execute<{ at: Date | string }>(sql`select now() as at`, 'objects');
  if (row === undefined) {
    throw new Error('The database did not say what time it is.');
  }
  const now = new Date(row.at);
  await setAside(tx, { accountId: userId, which: { keep: keptStore }, now }, enqueue);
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
