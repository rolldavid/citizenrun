import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { checkRateLimitPolicy } from '../../middleware/rate-limit.ts';
import type { Viewer } from '../../middleware/session.ts';

/**
 * Counts one read of these chats. Requests that wait for this person have a number of their own, so that
 * no number of strangers uses up what the chats have. One read that names both is one of the chats.
 */
export async function countRead(
  deps: Deps,
  viewer: Viewer,
  chats: readonly string[],
): Promise<void> {
  const { userId, sessionId } = viewer;
  const v = sql`${userId}::uuid`;
  // index: chat_queues_pkey, conversations_pkey
  const [row] = await deps.db.execute<{ waiting: number }>(
    sql`select count(*)::int as waiting from chat_queues q
        join conversations c on c.id = q.conversation_id
        where q.id = any(${sql.param([...chats])}::uuid[]) and ${v} in (c.user_a, c.user_b)
          and c.status = 'request' and c.requested_by <> ${v}`,
    'objects',
  );
  const isOfRequests = chats.length > 0 && row?.waiting === new Set(chats).size;
  const counted = await checkRateLimitPolicy(deps, {
    policy: isOfRequests ? 'protected.requests' : 'protected.read',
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
