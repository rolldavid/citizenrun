import { activeOffices, activePeople, offices, people, users, visibleUser } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { FEED_CONSTANTS, SUGGESTIONS_ITEM_KEY, SuggestionReasonSchema } from '@citizenrun/shared';
import type { FeedCandidate, SuggestionReason } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { dateOfEpochMs, daysBetween, emptyCandidate } from './candidate-base.ts';
import type { ViewerContext } from './viewer-context.ts';

// S9 of L-feed-sources and E-FEED-04 step 1: one statement over the nightly suggestions, run by
// both through loadSuggestionTargets. Suggestions are only read here, never computed.

export type SuggestionTargetRow = {
  targetType: 'user' | 'person' | 'office';
  targetId: string;
  score: number;
  /** suggestions.reason; the column is nullable. */
  reason: SuggestionReason | null;
  createdAt: Date;
};

const su = alias(users, 'su');
const spe = alias(people, 'spe');
const so = alias(offices, 'so');

function targetTypeOf(value: string): SuggestionTargetRow['targetType'] {
  if (value === 'user' || value === 'person' || value === 'office') {
    return value;
  }
  throw new RangeError('A suggestion has an unknown target type.');
}

function reasonOf(value: string | null): SuggestionReason | null {
  if (value === null) {
    return null;
  }
  return SuggestionReasonSchema.parse(value);
}

/** E-FEED-04 step 1: the viewer's suggestions, best first, leaving out followed, invisible, retired and merged targets. */
export async function loadSuggestionTargets(
  tx: Tx | Db,
  viewerId: string,
  limit: number,
): Promise<SuggestionTargetRow[]> {
  // index: suggestions_user_score; follows_pkey; people_one_owner; users_pkey; people_pkey; offices_pkey
  const rows = await tx.execute<{
    target_type: string;
    target_id: string;
    score: number | string;
    reason: string | null;
    created_ms: number | string;
  }>(
    sql`select s.target_type, s.target_id, s.score, s.reason,
               (extract(epoch from s.created_at) * 1000)::float8 as created_ms
        from suggestions s
        where s.user_id = ${viewerId}::uuid
          and not exists (select 1 from follows f
                          where f.follower_id = ${viewerId}::uuid and f.target_type = s.target_type
                            and f.target_id = s.target_id)
          and (s.target_type <> 'user'
               or not exists (select 1 from people op
                              join follows fp on fp.follower_id = ${viewerId}::uuid
                                and fp.target_type = 'person' and fp.target_id = op.id
                              where op.claimed_by = s.target_id))
          and case s.target_type
                when 'user' then exists (select 1 from ${users} ${su}
                                         where ${su.id} = s.target_id and ${visibleUser(viewerId, su)})
                when 'person' then exists (select 1 from ${people} ${spe}
                                           where ${spe.id} = s.target_id and ${activePeople(spe)})
                when 'office' then exists (select 1 from ${offices} ${so}
                                           where ${so.id} = s.target_id and ${activeOffices(so)})
                else false
              end
        order by s.score desc, s.target_type, s.target_id
        limit ${limit}`,
    'objects',
  );
  return rows.map((row) => ({
    targetType: targetTypeOf(row.target_type),
    targetId: row.target_id,
    score: Number(row.score),
    reason: reasonOf(row.reason),
    createdAt: dateOfEpochMs(row.created_ms),
  }));
}

/** S9: one suggested-follows module of the best targets, or null when there is none. */
export async function suggestionModule(
  tx: Tx,
  ctx: ViewerContext,
  now: Date,
): Promise<FeedCandidate | null> {
  const rows = await loadSuggestionTargets(tx, ctx.userId, FEED_CONSTANTS.sources.suggestionsCap);
  if (rows.length === 0) {
    return null;
  }
  const newest = Math.max(...rows.map((row) => row.createdAt.getTime()));
  return {
    ...emptyCandidate(
      SUGGESTIONS_ITEM_KEY,
      'suggested_follows',
      'suggestions',
      FEED_CONSTANTS.relationship.nation,
    ),
    targets: rows.map((row) => ({ type: row.targetType, id: row.targetId, reason: row.reason })),
    daysSinceChange: daysBetween(new Date(newest), now),
  };
}
