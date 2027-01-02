import { passkeys, pushTokens } from '@citizenrun/db';
import type { Db, Enqueue } from '@citizenrun/db';
import { and, eq } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { spendConfirmation } from './confirmations.ts';
import { identitiesOf, lockAccount, ofUser } from './passkeys.ts';
import { deleteAllSessions, deleteOtherSessions, deleteSession } from './sessions.ts';
import { endWaitingFrom } from './waiting-way-in.ts';

/**
 * E-AUTH-09, L-session End one: with a session, in one transaction, deletes this device's push token
 * when one is given and it belongs to the viewer, then the session; the session's other push
 * tokens go with it by cascade. Without a session it does nothing. The push token is never
 * logged.
 */
export async function logout(
  db: Db,
  session: { sessionId: string; userId: string } | null,
  pushToken: string | null,
  enqueue: Enqueue,
): Promise<void> {
  if (session === null) {
    return;
  }
  await db.transaction(async (tx) => {
    if (pushToken !== null) {
      // index: push_tokens_pkey
      await tx
        .delete(pushTokens)
        .where(and(eq(pushTokens.token, pushToken), eq(pushTokens.userId, session.userId)));
    }
    await deleteSession(tx, session.sessionId, { isLeft: true, enqueue });
  });
}

/**
 * E-AUTH-10, L-session End all: deletes every session of the user in one transaction; their push
 * tokens and those tokens' tickets cascade (CTL-18). Each device learns with its next request that its
 * session was closed. Where a passkey is the only way back in, it needs a sign-in made for it, which shows
 * that the person has one (D-1251). A new way in that waits ends with them, where this session may end it
 * (D-1257). `keepThis`: all but the one at hand, which needs nothing, and a new way in that waits goes on.
 * `keptStore`: the store of private chats of the browser that asks, which stays as it is, or else the one of
 * its session; those of the other browsers are set aside either way (D-1265).
 */
export function logoutAll(
  deps: Deps,
  input: {
    userId: string;
    sessionId: string;
    keepThis: boolean;
    keptStore: string | null;
    now: Date;
  },
): Promise<void> {
  const { userId, sessionId, keepThis, keptStore, now } = input;
  return deps.db.transaction(async (tx) => {
    const { email } = await lockAccount(tx, userId);
    if (keepThis) {
      const kept = { keptSessionId: sessionId, keptStore };
      await deleteOtherSessions(deps, tx, { userId, ...kept, reason: null });
      return;
    }
    const others = await identitiesOf(tx, userId);
    others.delete('email');
    const hasPasskey = (await tx.$count(passkeys, ofUser(userId))) > 0;
    if (email === null && others.size === 0 && hasPasskey) {
      // Any passkey of the account will do, however new.
      await spendConfirmation(tx, { sessionId, confirms: 'sessions', goes: now, now });
    }
    await endWaitingFrom(tx, { userId, sessionId, now });
    await deleteAllSessions(tx, userId, {
      ...{ isClosed: true, tells: true, enqueue: enqueueOf(deps) },
      ...{ keptStore, leftBy: sessionId },
    });
  });
}
