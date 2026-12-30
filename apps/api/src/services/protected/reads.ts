import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { checkRateLimitPolicy } from '../../middleware/rate-limit.ts';
import type { Viewer } from '../../middleware/session.ts';

/**
 * Counts one read of these chats. It is one of the chats only when it names one that this person has said
 * yes to, began or is a member of. Everything else has a number of its own: a request that waits, one
 * that was declined, and one that has gone since. So nothing a stranger does uses up what the chats have.
 */
export async function countRead(
  deps: Deps,
  viewer: Viewer,
  chats: readonly string[],
): Promise<void> {
  const { userId, sessionId } = viewer;
  // index: chat_queues_pkey, conversations_pkey
  const [row] = await deps.db.execute<{ named: boolean }>(
    sql`select exists (
          select 1 from chat_queues q left join conversations c on c.id = q.conversation_id
          where q.id = any(${sql.param([...chats])}::uuid[])
            and (c.id is null or c.status = 'active' or c.requested_by = ${userId}::uuid)
        ) as named`,
    'objects',
  );
  const counted = await checkRateLimitPolicy(deps, {
    policy: row?.named === true ? 'protected.read' : 'protected.requests',
    userId,
    sessionId,
    addrHash: null,
    networkHash: null,
    now: deps.clock.now(),
  });
  if (!counted.ok) {
    throw new ApiError('rate_limited', { retryAfterSeconds: counted.retryAfterSeconds });
  }
}
