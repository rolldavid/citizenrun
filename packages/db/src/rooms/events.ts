import type { Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';

// The API and the worker both add followers to discussions, so what is told of it is written once.

/** Seconds in which a person who follows many offices is told of added discussions once. */
const ADDED_EVERY_SECONDS = 300;

/** Says that a follow brought a person into a discussion. `tx`: with the join, or after it. */
export async function tellAdded(
  enqueue: Enqueue,
  added: { userId: string; roomId: string },
  tx?: Tx,
): Promise<void> {
  await enqueue(
    'notify.event',
    { event: 'discussion_added', ...added },
    {
      ...(tx === undefined ? {} : { tx }),
      throttle: { seconds: ADDED_EVERY_SECONDS, key: `discussion_added:${added.userId}` },
    },
  );
}
