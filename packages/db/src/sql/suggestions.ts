import { uuidFloor } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { suggestions } from '../schema/feed.ts';
import type { NewSuggestionRow } from '../schema/feed.ts';
import { electionStandsAloneSql } from './ended-government.ts';
import { noticedDistrictSql } from './noticed-districts.ts';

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
  similarOfficeMinRelevance: 2, // a seed's top issue and a candidate's match need relevance of at least 2
  similarOfficeSameState: 0.55, // the candidate is in the state of one of the viewer's live seeds
  similarOfficeOtherState: 0.3,
  similarOfficePerUser: 10, // at most 10 office suggestions per viewer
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
// `bookmarks` and office follows seed `similar_office` for the viewers of the batch only (oseed).
function suggestionsStatement(viewerIds: readonly string[], now: Date): SQL {
  const r = SUGGESTION_RULES;
  const today = now.toISOString().slice(0, 10);
  const postsFloor = uuidFloor(new Date(now.getTime() - r.postsWindowDays * DAY_MS));
  return sql`
    with v as (select unnest(${sql.param(viewerIds)}::uuid[]) as viewer),
    oseed as (                -- the viewer's own office bookmarks and office follows; viewer side only (INV-47)
      select b.user_id as viewer, b.office_id
      from bookmarks b join v on v.viewer = b.user_id
      union
      select f.follower_id, f.target_id
      from follows f join v on v.viewer = f.follower_id
      where f.target_type = 'office'
    ),
    lseed as (                -- the live seeds, with their type and state
      select s.viewer, o.id as office_id, o.office_type_id, o.state
      from oseed s join offices o on o.id = s.office_id and o.retired_at is null
    ),
    vstate as (               -- the viewer's seed states: a candidate in any of them scores $same
      select distinct ls.viewer, ls.state from lseed ls
    ),
    seed_top as (             -- (viewer, type, top issue) of every live seed
      select distinct ls.viewer, ls.office_type_id, oi.issue_id
      from lseed ls
      join (select x.office_id, x.issue_id, x.relevance,
                   max(x.relevance) over (partition by x.office_id) as top_rel
            from office_issues x
            where x.office_id in (select office_id from lseed)) oi
        on oi.office_id = ls.office_id and oi.relevance = oi.top_rel
          and oi.top_rel >= ${r.similarOfficeMinRelevance}::int
    ),
    nex as (                  -- per viewer and type: how many offices of that type the viewer bookmarks or follows
      select s.viewer, o.office_type_id, count(*)::int as n
      from oseed s join offices o on o.id = s.office_id
      group by s.viewer, o.office_type_id
    ),
    tkey as (                 -- each (type, issue) once per batch, with how many of its best offices to keep
      select st.office_type_id, st.issue_id, (${r.similarOfficePerUser}::int + max(nx.n))::int as take
      from seed_top st
      join nex nx on nx.viewer = st.viewer and nx.office_type_id = st.office_type_id
      group by st.office_type_id, st.issue_id
    ),
    skey as (                 -- each (type, issue, seed state) once per batch
      select distinct st.office_type_id, st.issue_id, vs.state
      from seed_top st join vstate vs on vs.viewer = st.viewer
    ),
    kcand as (
      -- per (type, issue, seed state): the best \`take\` matching offices in that state
      select k.office_type_id, k.issue_id, c.id as office_id, c.state, c.rank_base
      from skey k
      join tkey t on t.office_type_id = k.office_type_id and t.issue_id = k.issue_id
      cross join lateral (
        select o.id, o.state, o.rank_base
        from offices o
        join office_issues ci on ci.office_id = o.id and ci.issue_id = k.issue_id
          and ci.relevance >= ${r.similarOfficeMinRelevance}::int
        where o.state = k.state and o.office_type_id = k.office_type_id
          and o.retired_at is null and not o.placeholder
        order by o.rank_base desc nulls last, o.id
        limit t.take
      ) c
      union
      -- per (type, issue): the best \`take\` matching offices in any state
      select t.office_type_id, t.issue_id, c.id, c.state, c.rank_base
      from tkey t
      cross join lateral (
        select o.id, o.state, o.rank_base
        from offices o
        join office_issues ci on ci.office_id = o.id and ci.issue_id = t.issue_id
          and ci.relevance >= ${r.similarOfficeMinRelevance}::int
        where o.office_type_id = t.office_type_id and o.retired_at is null and not o.placeholder
        order by o.rank_base desc nulls last, o.id
        limit t.take
      ) c
    ),
    sim as (                  -- per viewer and office: one row, scored by the viewer's own seed states
      select distinct st.viewer, kc.office_id, kc.rank_base,
             case when exists (select 1 from vstate vs where vs.viewer = st.viewer and vs.state = kc.state)
                  then ${r.similarOfficeSameState}::numeric
                  else ${r.similarOfficeOtherState}::numeric end as score
      from seed_top st
      join kcand kc on kc.office_type_id = st.office_type_id and kc.issue_id = st.issue_id
      where not exists (select 1 from oseed s3 where s3.viewer = st.viewer and s3.office_id = kc.office_id)
    ),
    similar_office as (
      select r.viewer, 'office'::text as target_type, r.office_id as target_id, r.score,
             'similar_office'::text as reason
      from (select sim.*, row_number() over (partition by sim.viewer
              order by sim.score desc, sim.rank_base desc nulls last, sim.office_id) as rn
            from sim) r
      where r.rn <= ${r.similarOfficePerUser}::int
    ),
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
      where ${noticedDistrictSql}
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
        and ${electionStandsAloneSql('e')}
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
      union all select * from similar_office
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
  // user_districts_pkey, districts_pkey,
  // post_tags_target, candidacies_election, office_issues_pkey, user_issues_pkey
  // index: bookmarks_user, follows_follower, office_issues pkey, offices_office_type, offices_state_rank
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
