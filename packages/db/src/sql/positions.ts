import type { MemberVoteOption } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { personSummaryTiersCte } from './win-path.ts';
import type { WinPathSummaryCiteKind, WinPathSummaryRow } from './win-path.ts';
import { recordedVoteSql } from './vote-facts.ts';

// The reads of a person's positions on issues (D-949 item 4): the office page's holder and
// candidate rows and the person page. For a page of people, three statements whatever the number of
// people and issues: the stored position summaries with their cites resolved, the facts per person
// and issue, and the current own words. Nothing is ordered by a count or a value.

/** One person whose positions are read, with where their record shows. */
export type PositionPerson = {
  personId: string;
  /** The person's shown bodies: votes and sponsored measures are read in these only. */
  bodyIds: readonly string[];
  /** The scopes whose executive actions of the person are read; [] for none. */
  executiveScopes: readonly string[];
  /** Whether the person's own words are read. */
  ownWords: boolean;
};

/** What personPositionRows reads: the people and the issues, null for every issue. */
export type PersonPositionQuery = {
  people: readonly PositionPerson[];
  issueIds: readonly string[] | null;
};

/** The newest shown vote or sponsored measure of a person on one issue. */
export type PositionLatestRow = {
  kind: 'vote' | 'local_vote' | 'sponsored';
  /** The vote date, or the measure's earliest version date. */
  date: string;
  identifier: string;
  title: string;
  /** The recorded option of a vote; null for a sponsored measure. */
  option: MemberVoteOption | null;
  /** `<roll call key>|<person key>` of a vote; null for a sponsored measure. */
  memberVoteKey: string | null;
  measureKey: string;
  measureSlug: string | null;
};

/** What a person's record lists on one issue, with the issue's neutral topic name. */
export type PositionFactsRow = {
  personId: string;
  issueId: string;
  /** The rubric's neutral topic name of the issue (12c L-25), from its first family. */
  topicName: string;
  /** `issues.sort`. */
  issueSort: number;
  /** The roll calls listed for the person on the issue over the bodies read, held ones included (RecordTopic.listedCount). */
  listedCount: number;
  /** The person's votes and local votes on the issue under no hold or withdrawal. */
  votes: number;
  /** The measures the person sponsored and their executive actions on the issue under no hold or withdrawal. */
  bills: number;
  /** The newest vote, local vote or sponsored measure under no hold or withdrawal; null when there is none. */
  latest: PositionLatestRow | null;
};

/** A person's current own words on one issue. */
export type PositionQuoteRow = {
  personId: string;
  issueId: string;
  sourceKey: string;
  quote: string;
  sourceUrl: string;
  pageDate: string;
};

export type PersonPositionRows = {
  summaries: WinPathSummaryRow[];
  facts: PositionFactsRow[];
  quotes: PositionQuoteRow[];
};

type SummaryDbRow = {
  person_id: string;
  issue_id: string;
  input_hash: string;
  tier: number;
  current_tiers: number[] | null;
  model: string;
  prompt_version: string;
  generated_at: Date | string;
  sentences: Array<{ text: string; cites: string[] }>;
  cites: Array<{
    key: string;
    kind: WinPathSummaryCiteKind;
    body_id: string | null;
    scope: string | null;
    measure_key: string | null;
    measure_slug: string | null;
    identifier: string | null;
    quote: string | null;
    source_url: string;
  }>;
};

type FactsDbRow = {
  person_id: string;
  issue_id: string;
  topic_name: string;
  issue_sort: number;
  listed: number | string;
  votes: number | string;
  bills: number | string;
  kind: PositionLatestRow['kind'] | null;
  row_date: string | null;
  identifier: string | null;
  title: string | null;
  option: MemberVoteOption | null;
  member_vote_key: string | null;
  measure_key: string | null;
  measure_slug: string | null;
};

type QuoteDbRow = {
  person_id: string;
  issue_id: string;
  source_key: string;
  quote: string;
  source_url: string;
  page_date: string;
};

function instant(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** A label a record page lists: tagged or audited, never from a title alone (L-record-lines). */
function listedLabel(label: SQL): SQL {
  return sql`${label}.status in ('tagged', 'audited') and ${label}.method <> 'title_only'`;
}

/** No active hold and no active withdrawal on the target (L-record-hold). */
function notHeld(targetType: string, targetKey: SQL): SQL {
  return sql`not exists (
      select 1 from record_holds h
      where h.status = 'active' and h.target_type = ${targetType} and h.target_key = ${targetKey})
    and not exists (
      select 1 from record_overrides o
      where o.status = 'active' and o.target_type = ${targetType} and o.action = 'withdraw'
        and o.target_key = ${targetKey})`;
}

/** The issue filter on `column`: every issue for null. */
function issueFilter(column: SQL, issueIds: readonly string[] | null): SQL {
  return issueIds === null
    ? sql`true`
    : sql`${column} = any(${sql.param([...new Set(issueIds)])}::text[])`;
}

/** The person ids of the query, each once. */
function personIdsOf(people: readonly PositionPerson[]): string[] {
  return [...new Set(people.map((person) => person.personId))];
}

/** The person and body pairs of the query, as two parallel arrays for `unnest`. */
function bodyPairs(people: readonly PositionPerson[]): { persons: string[]; bodies: string[] } {
  const persons: string[] = [];
  const bodies: string[] = [];
  for (const person of people) {
    for (const bodyId of new Set(person.bodyIds)) {
      persons.push(person.personId);
      bodies.push(bodyId);
    }
  }
  return { persons, bodies };
}

/** The person and scope pairs of the executive actions read. */
function scopePairs(people: readonly PositionPerson[]): { persons: string[]; scopes: string[] } {
  const persons: string[] = [];
  const scopes: string[] = [];
  for (const person of people) {
    for (const scope of new Set(person.executiveScopes)) {
      persons.push(person.personId);
      scopes.push(scope);
    }
  }
  return { persons, scopes };
}

/**
 * The stored position summaries of the people on the issues (T-position_summaries, D-943), each
 * with the person's summary tiers now and every cited key resolved as the Record section lists it,
 * exactly as winPathSummaryRows resolves one person's: an executive action under an active hold or
 * withdrawal does not resolve, and the other holds and the body stages are the caller's to apply.
 * One statement.
 */
async function summaryRows(db: Db | Tx, q: PersonPositionQuery): Promise<WinPathSummaryRow[]> {
  const persons = sql`${sql.param(personIdsOf(q.people))}::uuid[]`;
  // A member vote's and a sponsor's key end in `|<person key>`; the rest is the roll call's or the measure's key.
  const ref = sql`left(ci.key, length(ci.key) - length(ci.person_key) - 1)`;
  const ownKey = sql`right(ci.key, length(ci.person_key) + 1) = '|' || ci.person_key`;
  const labelled = (measure: SQL): SQL => sql`exists (
      select 1 from measure_labels l
      where l.measure_id = ${measure} and l.issue_id = ci.issue_id and ${listedLabel(sql`l`)})`;
  // index: position_summaries_pair_key, people primary key, roll_calls_source_key_key,
  // member_votes primary key, measures_source_key_key, measure_sponsors primary key,
  // executive_actions_source_key_key, person_quotes_source_key_key, measure_labels_measure,
  // record_holds_one_target, record_overrides_one_target, officeholders by person,
  // candidacies by person
  const rows = await db.execute<SummaryDbRow>(
    sql`/* positions */
        with ps as (
          select p.id, p.person_id, pp.source_key as person_key, p.issue_id, p.input_hash, p.tier,
                 p.model, p.prompt_version, p.generated_at, p.sentences
          from position_summaries p
          join people pp on pp.id = p.person_id
          where p.person_id = any(${persons})
            and ${issueFilter(sql`p.issue_id`, q.issueIds)}
        ),
        cited as (
          select distinct ps.id as summary_id, ps.person_id, ps.person_key, ps.issue_id, c.key
          from ps
          cross join lateral jsonb_array_elements(ps.sentences) as sn(v)
          cross join lateral jsonb_array_elements_text(sn.v -> 'cites') as c(key)
        ),
        resolved as (
          select ci.summary_id, ci.key,
                 case when b.tier = 'local' then 'local_vote' else 'vote' end as kind,
                 rc.body_id::text as body_id, null::text as scope, m.source_key as measure_key,
                 m.slug as measure_slug, m.identifier, null::text as quote, rc.source_url
          from cited ci
          join roll_calls rc on ${ownKey} and rc.source_key = ${ref}
          join member_votes mv on mv.roll_call_id = rc.id and mv.person_id = ci.person_id
            and ${recordedVoteSql('mv', 'rc')}
          join record_bodies b on b.id = rc.body_id
          join measures m on m.id = rc.measure_id
          where ${labelled(sql`m.id`)}
          union all
          select ci.summary_id, ci.key, 'sponsored', m.body_id::text, null, m.source_key, m.slug,
                 m.identifier, null, m.source_url
          from cited ci
          join measures m on ${ownKey} and m.source_key = ${ref} and m.retired_at is null
          join measure_sponsors s on s.measure_id = m.id and s.person_id = ci.person_id
                                 and s.role = 'primary'
          where m.body_id is not null and ${labelled(sql`m.id`)}
          union all
          select ci.summary_id, ci.key, 'executive', null, e.scope, m.source_key, m.slug,
                 coalesce(e.identifier, m.identifier), null, e.source_url
          from cited ci
          join executive_actions e on e.source_key = ci.key and e.person_id = ci.person_id
          join measures m on m.id = e.measure_id and m.retired_at is null
          where ${labelled(sql`m.id`)}
            and ${notHeld('executive_action', sql`e.source_key`)}
            and (m.body_id is null or exists (
              select 1 from record_bodies b where b.id = m.body_id and b.stage <> 'off'))
          union all
          select ci.summary_id, ci.key, 'own_words', null, null, null, null, null, q.quote,
                 q.source_url
          from cited ci
          join person_quotes q on q.source_key = ci.key and q.person_id = ci.person_id
                              and q.issue_id = ci.issue_id
          where q.replaced_by is null and q.roll_call_id is null and q.page_date is not null
        ),
        ${personSummaryTiersCte('tiers', persons)}
        select ps.person_id, ps.issue_id, ps.input_hash, ps.tier, ps.model, ps.prompt_version,
               ps.generated_at, ps.sentences,
               array(select distinct t.tier from tiers t where t.person_id = ps.person_id
                     order by 1) as current_tiers,
               coalesce((select jsonb_agg(jsonb_build_object(
                           'key', r.key, 'kind', r.kind, 'body_id', r.body_id, 'scope', r.scope,
                           'measure_key', r.measure_key, 'measure_slug', r.measure_slug,
                           'identifier', r.identifier, 'quote', r.quote, 'source_url', r.source_url)
                           order by r.key, r.kind)
                         from resolved r where r.summary_id = ps.id), '[]'::jsonb) as cites
        from ps
        order by ps.person_id, ps.issue_id`,
    'objects',
  );
  return rows.map((row) => ({
    personId: row.person_id,
    issueId: row.issue_id,
    inputHash: row.input_hash,
    tier: row.tier,
    currentTiers: row.current_tiers ?? [],
    model: row.model,
    promptVersion: row.prompt_version,
    generatedAt: instant(row.generated_at),
    sentences: row.sentences,
    cites: row.cites.map((cite) => ({
      key: cite.key,
      kind: cite.kind,
      bodyId: cite.body_id,
      scope: cite.scope,
      measureKey: cite.measure_key,
      measureSlug: cite.measure_slug,
      identifier: cite.identifier,
      quote: cite.quote,
      sourceUrl: cite.source_url,
    })),
  }));
}

/**
 * Per person and issue with a topic name: the roll calls listed in the person's bodies (held ones
 * included, as the Record section lists them); the shown items by kind under no hold or withdrawal
 * (the person's votes in their bodies on measures with a listed label on the issue, the measures
 * they sponsored as primary there with such a label, their executive actions of the given scopes on
 * such measures); and the newest shown vote or sponsored measure, date descending, then key. One
 * statement.
 */
async function factsRows(db: Db | Tx, q: PersonPositionQuery): Promise<PositionFactsRow[]> {
  const pairs = bodyPairs(q.people);
  const exec = scopePairs(q.people);
  // index: member_votes_person, roll_calls primary key, measure_labels_measure,
  // measure_sponsors_person, executive_actions_person, record_holds_one_target,
  // record_overrides_one_target, issue_families by issue
  const rows = await db.execute<FactsDbRow>(
    sql`/* positions */
        with pp as (
          select distinct pp.person_id
          from unnest(${sql.param(personIdsOf(q.people))}::uuid[]) as pp(person_id)
        ),
        pb as (
          select * from unnest(${sql.param(pairs.persons)}::uuid[], ${sql.param(pairs.bodies)}::uuid[])
            as pb(person_id, body_id)
        ),
        pe as (
          select * from unnest(${sql.param(exec.persons)}::uuid[], ${sql.param(exec.scopes)}::text[])
            as pe(person_id, scope)
        ),
        topics as (
          select distinct on (f.issue_id) f.issue_id, f.issue_topic_name, i.sort as issue_sort
          from issue_families f
          join issues i on i.id = f.issue_id
          where f.retired_at is null and ${issueFilter(sql`f.issue_id`, q.issueIds)}
          order by f.issue_id, f.sort
        ),
        listed as (
          select mv.person_id, l.issue_id, count(distinct rc.id) as listed
          from pb
          join member_votes mv on mv.person_id = pb.person_id
          join roll_calls rc on rc.id = mv.roll_call_id and rc.body_id = pb.body_id
          join measure_labels l on l.measure_id = rc.measure_id and ${listedLabel(sql`l`)}
          where l.issue_id in (select issue_id from topics)
            and ${recordedVoteSql('mv', 'rc')}
          group by mv.person_id, l.issue_id
        ),
        votes as (
          select distinct on (mv.person_id, rc.id, l.issue_id)
                 mv.person_id, l.issue_id,
                 case when b.tier = 'local' then 'local_vote' else 'vote' end as kind,
                 rc.vote_date::text as row_date, rc.source_key as row_key,
                 m.identifier, m.title, mv.option,
                 rc.source_key || '|' || p.source_key as member_vote_key,
                 m.source_key as measure_key, m.slug as measure_slug
          from pb
          join member_votes mv on mv.person_id = pb.person_id
          join roll_calls rc on rc.id = mv.roll_call_id and rc.body_id = pb.body_id
          join record_bodies b on b.id = rc.body_id
          join people p on p.id = mv.person_id
          join measures m on m.id = rc.measure_id
          join measure_labels l on l.measure_id = rc.measure_id and ${listedLabel(sql`l`)}
          where l.issue_id in (select issue_id from topics)
            and ${recordedVoteSql('mv', 'rc')}
            and ${notHeld('member_vote', sql`rc.source_key || '|' || p.source_key`)}
            and ${notHeld('measure_label', sql`m.source_key`)}
          order by mv.person_id, rc.id, l.issue_id
        ),
        sponsored as (
          select distinct on (s.person_id, m.id, l.issue_id)
                 s.person_id, l.issue_id, 'sponsored' as kind,
                 (select min(v.version_date) from measure_versions v
                  where v.measure_id = m.id)::text as row_date,
                 m.source_key as row_key, m.identifier, m.title, null::text as option,
                 null::text as member_vote_key, m.source_key as measure_key,
                 m.slug as measure_slug
          from pb
          join measure_sponsors s on s.person_id = pb.person_id and s.role = 'primary'
          join measures m on m.id = s.measure_id and m.retired_at is null and m.body_id = pb.body_id
          join measure_labels l on l.measure_id = m.id and ${listedLabel(sql`l`)}
          where l.issue_id in (select issue_id from topics)
            and ${notHeld('measure_label', sql`m.source_key`)}
          order by s.person_id, m.id, l.issue_id
        ),
        executive as (
          select distinct on (e.person_id, e.id, l.issue_id) e.person_id, l.issue_id
          from pe
          join executive_actions e on e.person_id = pe.person_id and e.scope = pe.scope
          join measures m on m.id = e.measure_id and m.retired_at is null
          join measure_labels l on l.measure_id = m.id and ${listedLabel(sql`l`)}
          where l.issue_id in (select issue_id from topics)
            and ${notHeld('measure_label', sql`m.source_key`)}
            and ${notHeld('executive_action', sql`e.source_key`)}
            and (m.body_id is null or exists (
              select 1 from record_bodies b where b.id = m.body_id and b.stage <> 'off'))
          order by e.person_id, e.id, l.issue_id
        ),
        counted as (
          select person_id, issue_id,
                 count(*) filter (where kind in ('vote', 'local_vote')) as votes,
                 count(*) filter (where kind = 'sponsored') as sponsored
          from (select person_id, issue_id, kind from votes
                union all select person_id, issue_id, kind from sponsored) shown
          group by person_id, issue_id
        ),
        actions as (
          select person_id, issue_id, count(*) as actions from executive group by person_id, issue_id
        ),
        newest as (
          select distinct on (person_id, issue_id) *
          from (select * from votes union all select * from sponsored) every_row
          where row_date is not null
          order by person_id, issue_id, row_date desc, row_key collate "C"
        )
        select pp.person_id, t.issue_id, t.issue_topic_name as topic_name, t.issue_sort,
               coalesce(li.listed, 0) as listed,
               coalesce(c.votes, 0) as votes,
               coalesce(c.sponsored, 0) + coalesce(a.actions, 0) as bills,
               n.kind, n.row_date, n.identifier, n.title, n.option, n.member_vote_key,
               n.measure_key, n.measure_slug
        from pp
        cross join topics t
        left join listed li on li.person_id = pp.person_id and li.issue_id = t.issue_id
        left join counted c on c.person_id = pp.person_id and c.issue_id = t.issue_id
        left join actions a on a.person_id = pp.person_id and a.issue_id = t.issue_id
        left join newest n on n.person_id = pp.person_id and n.issue_id = t.issue_id
        order by pp.person_id, t.issue_sort, t.issue_id`,
    'objects',
  );
  return rows.map((row) => ({
    personId: row.person_id,
    issueId: row.issue_id,
    topicName: row.topic_name,
    issueSort: row.issue_sort,
    listedCount: Number(row.listed),
    votes: Number(row.votes),
    bills: Number(row.bills),
    latest:
      row.kind === null ||
      row.row_date === null ||
      row.identifier === null ||
      row.title === null ||
      row.measure_key === null
        ? null
        : {
            kind: row.kind,
            date: row.row_date,
            identifier: row.identifier,
            title: row.title,
            option: row.option,
            memberVoteKey: row.member_vote_key,
            measureKey: row.measure_key,
            measureSlug: row.measure_slug,
          },
  }));
}

/**
 * The current own words of each person whose own words are read, on each issue: the quote with a
 * page date that is not a vote explanation and has not been replaced. One statement; none when no
 * person's own words are read.
 */
async function quoteRows(db: Db | Tx, q: PersonPositionQuery): Promise<PositionQuoteRow[]> {
  const personIds = personIdsOf(q.people.filter((person) => person.ownWords));
  if (personIds.length === 0) {
    return [];
  }
  // index: person_quotes_person
  const rows = await db.execute<QuoteDbRow>(
    sql`/* positions */
        select q.person_id, q.issue_id, q.source_key, q.quote, q.source_url,
               q.page_date::text as page_date
        from person_quotes q
        where q.person_id = any(${sql.param(personIds)}::uuid[])
          and ${issueFilter(sql`q.issue_id`, q.issueIds)}
          and q.page_date is not null
          and q.roll_call_id is null
          and q.replaced_by is null
        order by q.person_id, q.issue_id, q.source_key`,
    'objects',
  );
  return rows.map((row) => ({
    personId: row.person_id,
    issueId: row.issue_id,
    sourceKey: row.source_key,
    quote: row.quote,
    sourceUrl: row.source_url,
    pageDate: row.page_date,
  }));
}

/**
 * The rows behind the positions of a page of people (D-949 item 4): their stored position
 * summaries, their facts per issue and their current own words. At most three statements whatever
 * the number of people and issues; none for no person or an empty issue list.
 */
export async function personPositionRows(
  db: Db | Tx,
  q: PersonPositionQuery,
): Promise<PersonPositionRows> {
  if (q.people.length === 0 || (q.issueIds !== null && q.issueIds.length === 0)) {
    return { summaries: [], facts: [], quotes: [] };
  }
  const summaries = await summaryRows(db, q);
  const facts = await factsRows(db, q);
  const quotes = await quoteRows(db, q);
  return { summaries, facts, quotes };
}
