import { pushTokens } from '@citizenrun/db';
import type { Db, Enqueue } from '@citizenrun/db';
import { and, eq } from 'drizzle-orm';
import { deleteAllSessions, deleteSession } from './sessions.ts';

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
 * session was closed. `sessionId` is the one that asks, and `keptStore` the store of private chats of its browser,
 * which stays as it is.
 * Returns how many sessions ended.
 */
export function logoutAll(
  db: Db,
  { userId, sessionId, keptStore }: { userId: string; sessionId: string; keptStore: string | null },
  enqueue: Enqueue,
): Promise<number> {
  return db.transaction((tx) =>
    deleteAllSessions(tx, userId, { isClosed: true, keptStore, leftBy: sessionId, enqueue }),
  );
}
