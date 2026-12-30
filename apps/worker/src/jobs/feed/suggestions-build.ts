import { buildSuggestionsFor, feedOpen } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

/** Viewers per transaction (J-suggestions.build). */
export const SUGGESTIONS_BATCH_SIZE = 500; // J-suggestions.build
/** An active user has a session seen within this many days (J-suggestions.build: "active user"). */
export const ACTIVE_SESSION_DAYS = 30; // J-suggestions.build: "active user"

// The next active viewers after `afterId`, in id order.
async function activeViewers(db: Db, afterId: string | null): Promise<string[]> {
  // index: users_pkey; sessions_user
  const rows = await db.execute<{ id: string }>(
    sql`select u.id from users u
        where u.status = 'active' and (${afterId}::uuid is null or u.id > ${afterId}::uuid)
          and exists (select 1 from sessions s
                      where s.user_id = u.id
                        and s.last_seen_at > now() - make_interval(days => ${ACTIVE_SESSION_DAYS}::int))
        order by u.id
        limit ${SUGGESTIONS_BATCH_SIZE}::int`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/**
 * J-suggestions.build: replaces the suggestions of every active user from public signals only
 * (INV-47), 500 viewers per transaction, in id order. Only the feed reads them, so it rests while
 * the feed is not part of the app: the schedule goes on and each run ends at once.
 */
export const suggestionsBuildJob: JobDefinition<'suggestions.build'> = {
  name: 'suggestions.build',
  queue: QUEUE_OPTIONS['suggestions.build'].queue,
  work: QUEUE_OPTIONS['suggestions.build'].work,
  async handle(_payload, ctx) {
    if (!feedOpen()) {
      ctx.log.info('suggestions.build.skipped', { reason: 'feed_closed' });
      return;
    }
    let viewers = 0;
    let rows = 0;
    let afterId: string | null = null;
    for (;;) {
      const ids = await activeViewers(ctx.db, afterId);
      if (ids.length === 0) {
        break;
      }
      const built = await ctx.db.transaction((tx) => buildSuggestionsFor(tx, ids, ctx.now()));
      viewers += built.viewers;
      rows += built.rows;
      afterId = ids[ids.length - 1] ?? null;
      await ctx.touch();
      if (ctx.signal.aborted) {
        throw new RetryableJobError('shutdown');
      }
    }
    ctx.log.info('suggestions.build.done', { viewers, rows });
  },
};
