import { uuidFloor } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { suggestions } from '../schema/feed.ts';
import type { NewSuggestionRow } from '../schema/feed.ts';

/** The scores and bounds of the nightly suggestions (J-suggestions.build, Plan choices). */
export const SUGGESTION_RULES = {
  coFollowFanout: 2000, // newest followers read per basis target
  coFollowMinSupport: 3,
  coFollowScoreDivisor: 10,
  declaredScore: 0.9,
  postsScoreFactor: 0.6,
  postsScoreDivisor: 5,
  candidateDistrictScore: 0.8,
  candidateIssueFactor: 0.5,
  postsWindowDays: 30,
  perUser: 30,
} as const; // J-suggestions.build (Plan choices)

const DAY_MS = 86_400_000;
const INSERT_CHUNK = 1000;

type SuggestionOut = {
  viewer: string;
  target_type: string;
  target_id: string;
  score: number;
  reason: string;
};

// J-suggestions.build's statement, its numbers bound from SUGGESTION_RULES. `user_districts` and
// `user_issues` are read for the viewers of the batch only (voff, cand_issue), and a user target
// comes only from a public signal: a follow, a public declaration or a live post (INV-47).
function suggestionsStatement(viewerIds: readonly string[], now: Date): SQL {
  const r = SUGGESTION_RULES;
  const today = now.toISOString().slice(0, 10);
  const postsFloor = uuidFloor(new Date(now.getTime() - r.postsWindowDays * DAY_MS));
  return sql`
    with v as (select unnest(${sql.param(viewerIds)}::uuid[]) as viewer),
    basis as (
      select f.follower_id as viewer, f.target_type, f.target_id
      from follows f join v on v.viewer = f.follower_id
      where f.target_type in ('user', 'person')
    ),
    co as (
      select b.viewer, cf.follower_id as co_user
      from basis b
      cross join lateral (
        select f2.follower_id from follows f2
        where f2.target_type = b.target_type and f2.target_id = b.target_id
          and f2.follower_id <> b.viewer
        order by f2.created_at desc limit ${r.coFollowFanout}::int
      ) cf
    ),
    co_follow as (
      select co.viewer, 'user'::text as target_type, f3.target_id,
             least(count(distinct co.co_user) / ${r.coFollowScoreDivisor}::numeric, 1.0) as score,
             'co_follow'::text as reason
      from co join follows f3 on f3.follower_id = co.co_user and f3.target_type = 'user'
      group by co.viewer, f3.target_id
      having count(distinct co.co_user) >= ${r.coFollowMinSupport}::int
    ),
    voff as (
      select ud.user_id as viewer, o.id as office_id, o.state
      from user_districts ud join v on v.viewer = ud.user_id
      join offices o on o.district_id = ud.district_id and o.retired_at is null and not o.placeholder
    ),
    declared as (
      select voff.viewer, 'user'::text, d.user_id, ${r.declaredScore}::numeric,
             'declared_in_district'::text
      from voff join declarations d on d.office_id = voff.office_id
      where d.is_public and d.ended_at is null and d.hidden_at is null
    ),
    posts_in as (
      select voff.viewer, 'user'::text, p.author_id,
             ${r.postsScoreFactor}::numeric
               * least(count(distinct p.id) / ${r.postsScoreDivisor}::numeric, 1.0),
             'posts_in_district'::text
      from voff
      join post_tags pt on pt.target_type = 'office' and pt.target_id = voff.office_id
      join posts p on p.id = pt.post_id and p.status = 'live' and p.id > ${postsFloor}::uuid
      join users au on au.id = p.author_id and au.status = 'active'
        and au.created_at <= now() - interval '7 days'
      group by voff.viewer, p.author_id
    ),
    open_cand as (
      select e.office_id, c.person_id
      from elections e join candidacies c on c.election_id = e.id
      where e.election_date >= ${today}::date and e.retired_at is null
        and c.status in ('committee_registered', 'filed', 'qualified', 'on_ballot', 'advanced')
    ),
    cand_district as (
      select voff.viewer, 'person'::text, oc.person_id, ${r.candidateDistrictScore}::numeric,
             'candidate_in_district'::text
      from voff join open_cand oc on oc.office_id = voff.office_id
    ),
    cand_issue as (
      select vs.viewer, 'person'::text, oc.person_id,
             ${r.candidateIssueFactor}::numeric * max(oi.relevance) / 3.0,
             'candidate_on_issue'::text
      from (select distinct viewer, state from voff) vs
      join offices o on o.state = vs.state and o.retired_at is null
      join open_cand oc on oc.office_id = o.id
      join office_issues oi on oi.office_id = o.id
      join user_issues ui on ui.user_id = vs.viewer and ui.issue_id = oi.issue_id
      group by vs.viewer, oc.person_id
    ),
    all_c (viewer, target_type, target_id, score, reason) as (
      select * from co_follow union all select * from declared union all select * from posts_in
      union all select * from cand_district union all select * from cand_issue
    ),
    best as (
      select distinct on (viewer, target_type, target_id) *
      from all_c order by viewer, target_type, target_id, score desc, reason
    ),
    kept as (
      select b.* from best b
      where not (b.target_type = 'user' and b.target_id = b.viewer)
        and not exists (select 1 from follows f
                        where f.follower_id = b.viewer and f.target_type = b.target_type
                          and f.target_id = b.target_id)
        and (b.target_type <> 'user' or exists (
              select 1 from users tu where tu.id = b.target_id and tu.status = 'active'
                and not exists (select 1 from people pc where pc.claimed_by = tu.id)
                and not exists (select 1 from blocks bl
                                where bl.blocker_id = b.viewer and bl.blocked_id = tu.id)
                and not exists (select 1 from blocks bl
                                where bl.blocker_id = tu.id and bl.blocked_id = b.viewer)))
        and (b.target_type <> 'person' or exists (
              select 1 from people p where p.id = b.target_id and p.retired_at is null
                and p.merged_into is null and not p.roster_only))
    )
    select viewer, target_type, target_id, score::real as score, reason
    from (select k.*, row_number() over (partition by viewer order by score desc, target_id) as rn
          from kept k) r
    where rn <= ${r.perUser}::int`;
}

/**
 * Replaces the suggestions of the given viewers with the rows of J-suggestions.build's statement;
 * returns counts. The statement, the delete and the inserts run on `tx`, so one call is one
 * transaction, and a viewer whose signals are gone is left with no row.
 */
export async function buildSuggestionsFor(
  tx: Tx,
  viewerIds: readonly string[],
  now: Date,
): Promise<{ viewers: number; rows: number }> {
  if (viewerIds.length === 0) {
    return { viewers: 0, rows: 0 };
  }
  // index: follows_follower, follows_target, offices_district, declarations_office_public,
  // post_tags_target, candidacies_election, office_issues_pkey, user_issues_pkey
  const found = await tx.execute<SuggestionOut>(suggestionsStatement(viewerIds, now), 'objects');
  await tx.execute(
    sql`delete from suggestions where user_id = any(${sql.param(viewerIds)}::uuid[])`,
  );
  const rows: NewSuggestionRow[] = found.map((row) => ({
    userId: row.viewer,
    targetType: row.target_type,
    targetId: row.target_id,
    score: row.score,
    reason: row.reason,
  }));
  for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
    await tx.insert(suggestions).values(rows.slice(start, start + INSERT_CHUNK));
  }
  return { viewers: viewerIds.length, rows: rows.length };
}
