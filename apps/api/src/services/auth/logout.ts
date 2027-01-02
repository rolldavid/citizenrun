import { chatStores, passkeys, pushTokens } from '@citizenrun/db';
import type { Db, Enqueue, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { returnedPlace } from '../protected/returned-place.ts';
import { spendConfirmation } from './confirmations.ts';
import { passkeyProof } from './passkey-proof.ts';
import { identitiesOf, lockAccount, ofUser } from './passkeys.ts';
import { deleteAllSessions, deleteOtherSessions, deleteSession } from './sessions.ts';
import { endWaitingFrom } from './waiting-way-in.ts';

/** So long after its touch a passkey also logs out the place that has just come back into the chats. */
const TOUCH_FOR_RETURNED_MS = 60_000;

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
 *
 * A page that does not say which store is its own, or that it has none, is an old one. The server does not guess:
 * where the account has several it ends nothing, and the page is loaded anew (D-1271).
 *
 * With `keepThis` the place that came back into the private chats with a passkey less than an hour ago stays too:
 * the answer is until when, else null. Whoever has a stolen device could log it out again and again. A passkey
 * that was touched here just now logs it out with the others (D-1262).
 */
export function logoutAll(
  deps: Deps,
  input: {
    userId: string;
    sessionId: string;
    keepThis: boolean;
    keptStore: string | null | undefined;
    now: Date;
  },
): Promise<{ keptUntil: Date } | null> {
  const { userId, sessionId, keepThis, now } = input;
  return deps.db.transaction(async (tx) => {
    const { email } = await lockAccount(tx, userId);
    const keptStore = input.keptStore ?? (await onlyStoreOf(tx, userId, input.keptStore));
    if (keepThis) {
      const returned = await returnedPlace(tx, { accountId: userId, now });
      const isOther = returned !== null && returned.sessionId !== sessionId;
      const stays = isOther && !(await isTouched(tx, sessionId, now)) ? returned : null;
      const kept = { keptSessionId: sessionId, keptStore, alsoKept: stays?.sessionId ?? null };
      await deleteOtherSessions(deps, tx, { userId, ...kept, reason: null });
      return stays === null ? null : { keptUntil: stays.until };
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
    return null;
  });
}

/** Null where the page has none. Where it did not say, the only one there is, and a refusal where there are more. */
async function onlyStoreOf(
  tx: Tx,
  userId: string,
  named: null | undefined,
): Promise<string | null> {
  if (named === null) {
    return null;
  }
  // index: chat_stores_pkey
  const [only, more] = await tx
    .select({ id: chatStores.id })
    .from(chatStores)
    .where(eq(chatStores.accountId, userId))
    .limit(2);
  if (more !== undefined) {
    throw new ApiError('upgrade_required');
  }
  return only?.id ?? null;
}

// One that was taken off the account logs nobody out.
async function isTouched(tx: Tx, sessionId: string, now: Date): Promise<boolean> {
  const proof = await passkeyProof(tx, { sessionId, now, withinMs: TOUCH_FOR_RETURNED_MS });
  return proof !== null && !proof.isRemoved;
}
