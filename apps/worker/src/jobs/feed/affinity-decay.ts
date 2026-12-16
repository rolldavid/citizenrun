import type { Db } from '@citizenrun/db';
import { dayPeriod } from '@citizenrun/db';
import { AFFINITY_DAILY_DECAY, AFFINITY_DELETE_BELOW } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

/** Users per transaction (J-affinity.decay). */
export const AFFINITY_DECAY_BATCH = 5000; // J-affinity.decay
/** The `usage_counters` name of the per-day marker: one row per UTC day whose decay has started. */
export const AFFINITY_DECAY_MARKER = 'affinity.decay.day';

// Writes today's marker; false when it already exists, so today's decay already started.
async function claimDay(db: Db, day: string): Promise<boolean> {
  const rows = await db.execute<{ name: string }>(
    sql`insert into usage_counters (name, period, count)
        values (${AFFINITY_DECAY_MARKER}, ${day}::date, 0)
        on conflict (name, period) do nothing
        returning name`,
    'objects',
  );
  return rows.length > 0;
}

// The next users holding weights after `afterId`, in id order.
async function usersWithWeights(db: Db, afterId: string | null): Promise<string[]> {
  // index: user_affinities_pkey
  const rows = await db.execute<{ user_id: string }>(
    sql`select distinct user_id from user_affinities
        where (${afterId}::uuid is null or user_id > ${afterId}::uuid)
        order by user_id
        limit ${AFFINITY_DECAY_BATCH}::int`,
    'objects',
  );
  return rows.map((row) => row.user_id);
}

// One batch in one transaction: decays the weights of its personalised users by the daily factor,
// deletes the weights left under the threshold, and adds the rows decayed to today's marker.
async function decayBatch(
  db: Db,
  userIds: readonly string[],
  day: string,
): Promise<{ updated: number; deleted: number }> {
  return db.transaction(async (tx) => {
    const updated = await tx.execute<{ user_id: string }>(
      sql`update user_affinities a set weight = (a.weight * ${AFFINITY_DAILY_DECAY}::float8)::real
          from users u
          where u.id = a.user_id and u.personalize and a.user_id = any(${sql.param(userIds)}::uuid[])
          returning a.user_id`,
      'objects',
    );
    const deleted = await tx.execute<{ user_id: string }>(
      sql`delete from user_affinities
          where user_id = any(${sql.param(userIds)}::uuid[])
            and abs(weight) < ${AFFINITY_DELETE_BELOW}::float8
          returning user_id`,
      'objects',
    );
    await tx.execute(
      sql`update usage_counters set count = count + ${updated.length}::bigint
          where name = ${AFFINITY_DECAY_MARKER} and period = ${day}::date`,
    );
    return { updated: updated.length, deleted: deleted.length };
  });
}

/**
 * J-affinity.decay (L-affinity-decay): every personalised user's weights lose 2% once a UTC day,
 * and weights under 0.001 are deleted. A user with personalisation off is neither read nor
 * written. The day's marker is written before the first batch, so a second run that day
 * decays nothing and a run cut off part way leaves the rest of the day undecayed.
 */
export const affinityDecayJob: JobDefinition<'affinity.decay'> = {
  name: 'affinity.decay',
  queue: QUEUE_OPTIONS['affinity.decay'].queue,
  work: QUEUE_OPTIONS['affinity.decay'].work,
  async handle(_payload, ctx) {
    const day = dayPeriod(ctx.now());
    if (!(await claimDay(ctx.db, day))) {
      ctx.log.info('affinity.decay.skipped', { day });
      return;
    }
    let users = 0;
    let updated = 0;
    let deleted = 0;
    let afterId: string | null = null;
    for (;;) {
      const ids = await usersWithWeights(ctx.db, afterId);
      if (ids.length === 0) {
        break;
      }
      const batch = await decayBatch(ctx.db, ids, day);
      users += ids.length;
      updated += batch.updated;
      deleted += batch.deleted;
      afterId = ids[ids.length - 1] ?? null;
      await ctx.touch();
      if (ctx.signal.aborted) {
        throw new RetryableJobError('shutdown');
      }
    }
    ctx.log.info('affinity.decay.done', { users, updated, deleted });
  },
};
