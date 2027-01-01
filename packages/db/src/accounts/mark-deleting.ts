import { and, eq, ne, sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { emitEvent, notifyCounterparts } from '../realtime.ts';
import { users } from '../schema/accounts.ts';
import { endSessions } from './end-sessions.ts';

/** Whether this call marked the user, and how many sessions it ended. */
export type MarkDeletingResult = { marked: boolean; sessionsEnded: number };

/**
 * Marks the user deleting and ends every session, inside the caller's transaction; the caller
 * enqueues account.delete in the same transaction (L-account-deletion). A user already deleting
 * keeps the first request time and `marked` is false. Sends `session_ended` for every session of
 * the user and `unread` to everyone who shares a conversation with them, on commit (E-12, E-16,
 * D-467), and has the rooms they wrote in read again. `isByOwner`: the person asked for it, so their
 * other devices learn that the session was closed.
 */
export async function markAccountDeleting(
  tx: Tx,
  userId: string,
  enqueue: Enqueue,
  { isByOwner = false }: { isByOwner?: boolean } = {},
): Promise<MarkDeletingResult> {
  const marked = await tx
    .update(users)
    .set({ status: 'deleting', deletionRequestedAt: sql`now()` })
    .where(and(eq(users.id, userId), ne(users.status, 'deleting')))
    .returning({ id: users.id });
  // ws_ticket challenges go with their sessions by the cascade.
  const ended = await endSessions(tx, { userId }, { isClosed: isByOwner, enqueue });
  await emitEvent(tx, { u: userId, t: 'session_ended' });
  await notifyCounterparts(tx, userId, enqueue);
  return { marked: marked.length > 0, sessionsEnded: ended.length };
}
