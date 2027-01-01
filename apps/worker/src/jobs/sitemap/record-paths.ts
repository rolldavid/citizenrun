import { raceOrderSql, recordedVoteSql } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The sitemap's reader of the record pages (CTL-109, D-949): paths only, in one statement, never an
// amount, a count, a label, a quote or an individual's name. Funding's paths are listed while
// `funding_on` is on and the federal money scope holds a period; the Record's while `records_on` is
// on, each under its scope's `lists` rule; the method pages while either shows.

type PathRow = { path: string };

/** The two method pages, in the order they are listed (E-RWEB-03, E-RWEB-04). */
const METHOD_PATHS = ['/how-we-count', '/corrections'] as const;

/** `body_offices`: a row for each body that is not retired and each office type it covers. */
export function bodyOfficesCte(): SQL {
  return sql`body_offices as (
          select distinct t.office_type_id, b.state, b.jurisdiction_id,
                 b.id as body_id, b.scope, b.coverage, b.sort, b.source_key
          from record_bodies b
          cross join lateral unnest(b.office_type_ids) as t(office_type_id)
          where b.retired_at is null
        )`;
}

/**
 * The bodies of every person of a CTE of people and their offices (`person_id`, `office_type_id`,
 * `state`, `jurisdiction_id`), over `body_offices`. It is the office rule of `bodyOfficesSql`, which
 * compares each office with each body and is meant for a few people; here both halves join on equal
 * columns, so the time grows with the people and not with the people times the bodies. A body of one
 * jurisdiction is found by it, one without a jurisdiction by the office type, and none by both.
 */
export function personBodiesSql(people: 'seated' | 'standing'): SQL {
  const held = sql.identifier(people);
  return sql`
          select h.person_id, b.body_id, b.scope, b.coverage, b.sort, b.source_key
          from ${held} h
          join body_offices b on b.jurisdiction_id = h.jurisdiction_id
            and b.office_type_id = h.office_type_id
            and (b.state is null or b.state = h.state)
          union all
          select h.person_id, b.body_id, b.scope, b.coverage, b.sort, b.source_key
          from ${held} h
          join body_offices b on b.jurisdiction_id is null
            and b.office_type_id = h.office_type_id
            and (b.state is null or b.state = h.state)`;
}

/**
 * The `record_page` paths that show, in this order: `/c/<slug>/funding` for each person with a
 * federal period reached through a finance link no active hold covers; `/committees/<id>` for each
 * rule-M committee page (L-39); `/c/<slug>/record` for each person whose Record section shows by a
 * seat, a candidacy or an earlier office (E-REC-01's rule); `/c/<slug>/record/<issue id>` for each
 * topic with listed rows; `/measures/<slug>` for each measure of a body shown not `off`; then
 * `/how-we-count` and `/corrections`. Each part by its slug, id or path.
 */
export async function* recordSitemapPaths(db: Db, now: Date): AsyncIterable<string> {
  // index: money_person_cycles_person_key, finance_filer_links_person, record_holds_one_target,
  // donor_entities_major, officeholders_person, candidacies_person_election_key,
  // record_bodies_scope, record_body_members_person, member_votes_person, measure_labels_measure,
  // measures_slug_key, roll_calls_measure
  // `offset 0` keeps the votes on the topics a step of their own, read once: the server cannot tell
  // how many seats there are, and else pairs each person with each roll call of the body.
  const rows = await db.execute<PathRow>(
    sql`/* sitemap-record-paths */
        with shown as (
          select exists (select 1 from app_flags where key = 'funding_on' and enabled)
             and exists (select 1 from money_scopes
                         where scope = 'federal' and cardinality(cycles) > 0) as shows,
                 exists (select 1 from app_flags where key = 'records_on' and enabled) as records
        ),
        listed_scopes as (
          select r.scope from record_scope_rules r
          where r.lists = 'on' and (select records from shown)
        ),
        shown_bodies as (
          select b.id from record_bodies b
          where b.retired_at is null and b.stage <> 'off'
            and b.scope in (select scope from listed_scopes)
        ),
        ${bodyOfficesCte()},
        seated as (
          select oh.person_id, o.office_type_id, o.state, o.jurisdiction_id
          from officeholders oh
          join offices o on o.id = oh.office_id and o.retired_at is null
          where oh.until is null and (select records from shown)
        ),
        seats as (${personBodiesSql('seated')}),
        seat_scopes as (
          select distinct on (s.person_id) s.person_id, s.scope
          from seats s
          order by s.person_id, s.sort, s.source_key
        ),
        standing as (
          select nc.person_id, o.office_type_id, o.state, o.jurisdiction_id
          from (select distinct on (c.person_id) c.person_id, e.office_id
                from candidacies c join elections e on e.id = c.election_id
                where c.status <> 'withdrawn' and (select records from shown)
                order by c.person_id, ${raceOrderSql('c', 'e', now)}) nc
          join offices o on o.id = nc.office_id
          where not exists (select 1 from seats s where s.person_id = nc.person_id)
        ),
        candidacy_scopes as (
          select distinct on (cb.person_id) cb.person_id, cb.scope
          from (${personBodiesSql('standing')}) cb
          order by cb.person_id, cb.sort, cb.source_key
        ),
        priors as (
          select m.person_id, m.body_id, m.first_day, m.last_day
          from record_body_members m
          join record_bodies b on b.id = m.body_id and b.coverage = 'votes'
          where not m.is_current and m.body_id in (select id from shown_bodies)
            and not exists (select 1 from seats s
                            where s.person_id = m.person_id and s.body_id = m.body_id)
        ),
        record_people as (
          select p.id, p.slug
          from people p
          join seat_scopes ss on ss.person_id = p.id
          where ss.scope in (select scope from listed_scopes)
            and exists (select 1 from seats s
                        where s.person_id = p.id
                          and (s.coverage <> 'votes' or s.body_id in (select id from shown_bodies)))
            and p.merged_into is null and not p.roster_only and p.retired_at is null
          union
          select p.id, p.slug
          from people p
          join candidacy_scopes cs on cs.person_id = p.id
          where cs.scope in (select scope from listed_scopes)
            and p.merged_into is null and not p.roster_only and p.retired_at is null
          union
          select p.id, p.slug
          from people p
          where exists (select 1 from priors pr where pr.person_id = p.id)
            and p.merged_into is null and not p.roster_only and p.retired_at is null
        ),
        vote_spans as (
          select s.person_id, s.body_id, null::date as first_day, null::date as last_day
          from seats s
          join seat_scopes ss on ss.person_id = s.person_id
            and ss.scope in (select scope from listed_scopes)
          where s.coverage = 'votes' and s.body_id in (select id from shown_bodies)
          union
          select pr.person_id, pr.body_id, pr.first_day, pr.last_day
          from priors pr
        ),
        topic_roll_calls as (
          select rc.id, rc.body_id, rc.vote_date, rc.vote_basis, ml.issue_id
          from roll_calls rc
          join measure_labels ml on ml.measure_id = rc.measure_id
            and ml.status in ('tagged', 'audited') and ml.method <> 'title_only'
          where rc.body_id in (select id from shown_bodies)
        ),
        record_topics as (
          select rp.slug, pt.issue_id
          from (select distinct tv.person_id, tv.issue_id
                from (select mv.person_id, rc.body_id, rc.vote_date, rc.issue_id
                      from member_votes mv
                      join topic_roll_calls rc on rc.id = mv.roll_call_id
                        and ${recordedVoteSql('mv', 'rc')}
                      offset 0) tv
                join vote_spans vs on vs.person_id = tv.person_id and vs.body_id = tv.body_id
                  and (vs.first_day is null or tv.vote_date between vs.first_day and vs.last_day)) pt
          join record_people rp on rp.id = pt.person_id
        ),
        record_measures as (
          select m.slug
          from measures m
          where m.retired_at is null
            and coalesce(
                  m.body_id,
                  (select rc.body_id from roll_calls rc
                   where rc.measure_id = m.id
                   order by rc.vote_date desc, rc.id desc
                   limit 1)) in (select id from shown_bodies)
        )
        select path from (
          select 0 as part, p.slug as sort, '/c/' || p.slug || '/funding' as path
          from people p
          where (select shows from shown)
            and p.merged_into is null and not p.roster_only and p.retired_at is null
            and exists (select 1 from money_person_cycles c
                        where c.person_id = p.id and c.scope = 'federal')
            and exists (select 1 from finance_filer_links l
                        where l.person_id = p.id and l.scope = 'federal'
                          and not exists (select 1 from record_holds h
                                          where h.status = 'active'
                                            and h.target_type = 'finance_link'
                                            and h.target_key = l.source_key))
          union all
          select 1 as part, e.fec_committee_id as sort, '/committees/' || e.fec_committee_id as path
          from donor_entities e
          where (select shows from shown)
            and e.is_major and e.retired_at is null and e.fec_committee_id is not null
          union all
          select 2 as part, rp.slug as sort, '/c/' || rp.slug || '/record' as path
          from record_people rp
          union all
          select 3 as part, t.slug || '/' || t.issue_id as sort,
                 '/c/' || t.slug || '/record/' || t.issue_id as path
          from record_topics t
          union all
          select 4 as part, rm.slug as sort, '/measures/' || rm.slug as path
          from record_measures rm
          union all
          select 5 as part, method.n::text as sort, method.path as path
          from (values (1, ${METHOD_PATHS[0]}::text), (2, ${METHOD_PATHS[1]}::text)) as method(n, path)
          where (select shows or records from shown)
        ) listed
        order by part, sort`,
    'objects',
  );
  for (const row of rows) {
    yield row.path;
  }
}
