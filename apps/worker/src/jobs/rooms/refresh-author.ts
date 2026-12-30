import { resetRoom, selectRoomsWrittenIn } from '@citizenrun/db';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

/** Rooms read at once. */
const PAGE = 100;

/**
 * Has the rooms an account wrote in read again, after it was suspended, restored or marked for
 * deletion. One room after another, so that none is held while another is waited for. A run that starts
 * over does the first ones twice, which costs a reading and changes nothing.
 */
export const roomsRefreshAuthor: JobDefinition<'rooms.refresh-author'> = {
  name: 'rooms.refresh-author',
  queue: QUEUE_OPTIONS['rooms.refresh-author'].queue,
  work: QUEUE_OPTIONS['rooms.refresh-author'].work,
  async handle({ userId }, ctx) {
    let count = 0;
    let after: string | null = null;
    for (;;) {
      const page: string[] = await selectRoomsWrittenIn(ctx.db, { userId, after, limit: PAGE });
      for (const roomId of page) {
        ctx.signal.throwIfAborted();
        await ctx.db.transaction((tx) => resetRoom(tx, roomId));
      }
      count += page.length;
      after = page.at(-1) ?? null;
      if (page.length < PAGE) {
        break;
      }
    }
    ctx.log.info('rooms.refresh_author.done', { count });
  },
};
