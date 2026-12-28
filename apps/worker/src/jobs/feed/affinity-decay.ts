import type { Db } from '@citizenrun/db';
import { dayPeriod } from '@citizenrun/db';
import { AFFINITY_DAILY_DECAY, AFFINITY_DELETE_BELOW } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

/**
 * Users per transaction (J-affinity.decay): few enough that it holds their rows for well under the
 * three seconds an API request waits for a lock.
 */
export const AFFINITY_DECAY_BATCH = 500; // J-affinity.decay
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

// The next personalised users holding weights after `afterId`, in id order. An opted-out
// user's weights are neither read nor written (INV-20).
async function usersWithWeights(db: Db, afterId: string | null): Promise<string[]> {
  // index: user_affinities_pkey, users_pkey
  const rows = await db.execute<{ user_id: string }>(
    sql`select distinct a.user_id from user_affinities a
        join users u on u.id = a.user_id and u.personalize
        where (${afterId}::uuid is null or a.user_id > ${afterId}::uuid)
        order by a.user_id
        limit ${AFFINITY_DECAY_BATCH}::int`,
    'objects',
  );
  return rows.map((row) => row.user_id);
}

// One batch in one transaction: decays the weights of its personalised users by the daily factor,
// deletes those of the rows just decayed that are left under the threshold, and adds the rows
// decayed to today's marker. Only rows this transaction decayed (and so holds locked) are deleted,
// so a user who turned personalisation off keeps every weight, however small.
async function decayBatch(
  db: Db,
  userIds: readonly string[],
  day: string,
): Promise<{ updated: number; deleted: number }> {
  return db.transaction(async (tx) => {
    const [decayed] = await tx.execute<{
      updated: number;
      user_ids: string[];
      kinds: string[];
      keys: string[];
    }>(
      sql`with decayed as (
            update user_affinities a set weight = (a.weight * ${AFFINITY_DAILY_DECAY}::float8)::real
            from users u
            where u.id = a.user_id and u.personalize and a.user_id = any(${sql.param(userIds)}::uuid[])
            returning a.user_id, a.kind, a.key, a.weight
          )
          select (select count(*)::int from decayed) as updated,
                 coalesce(s.user_ids, '{}') as user_ids,
                 coalesce(s.kinds, '{}') as kinds,
                 coalesce(s.keys, '{}') as keys
          from (select array_agg(user_id::text order by user_id, kind, key) as user_ids,
                       array_agg(kind order by user_id, kind, key) as kinds,
                       array_agg(key order by user_id, kind, key) as keys
                from decayed
                where abs(weight) < ${AFFINITY_DELETE_BELOW}::float8) s`,
      'objects',
    );
    const updated = decayed?.updated ?? 0;
    const small = decayed?.user_ids ?? [];
    const deleted =
      small.length === 0
        ? []
        : await tx.execute<{ user_id: string }>(
            sql`delete from user_affinities a
                using unnest(${sql.param(small)}::uuid[], ${sql.param(decayed?.kinds ?? [])}::text[],
                             ${sql.param(decayed?.keys ?? [])}::text[]) as d(user_id, kind, key)
                where a.user_id = d.user_id and a.kind = d.kind and a.key = d.key
                returning a.user_id`,
            'objects',
          );
    await tx.execute(
      sql`update usage_counters set count = count + ${updated}::bigint
          where name = ${AFFINITY_DECAY_MARKER} and period = ${day}::date`,
    );
    return { updated, deleted: deleted.length };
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
