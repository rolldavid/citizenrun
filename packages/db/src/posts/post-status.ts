import { and, eq } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { posts } from '../schema/social.ts';

// The worker's moves of the post state machine (CTL-61): one function, each move checking its
// from-state in the UPDATE itself.

export type PostStatus = 'processing' | 'held' | 'live' | 'removed' | 'failed';

const POST_STATUSES: readonly PostStatus[] = ['processing', 'held', 'live', 'removed', 'failed'];

// The transitions CTL-61 gives the worker. `failed` is entered only from `processing` and left never.
const WORKER_MOVES: ReadonlySet<string> = new Set([
  'processing>live',
  'processing>held',
  'held>live',
  'processing>failed',
  'live>held',
]);

/** A `posts.status` value as the type; throws RangeError for any other text. */
export function postStatusOf(value: string): PostStatus {
  const found = POST_STATUSES.find((status) => status === value);
  if (found === undefined) {
    throw new RangeError('Not a post status.');
  }
  return found;
}

/**
 * UPDATE posts SET status = $to WHERE id = $postId AND status = $from; true when a row changed.
 * Only the worker's transitions of CTL-61 are accepted; any other pair throws RangeError. It
 * writes nothing but `status`.
 */
export async function movePost(
  tx: Tx,
  postId: string,
  from: PostStatus,
  to: PostStatus,
): Promise<boolean> {
  if (!WORKER_MOVES.has(`${from}>${to}`)) {
    throw new RangeError('The worker makes no such post transition.');
  }
  const changed = await tx
    .update(posts)
    .set({ status: to })
    .where(and(eq(posts.id, postId), eq(posts.status, from)))
    .returning({ id: posts.id });
  return changed.length > 0;
}
