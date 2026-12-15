import type { MemberVoteOption } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

// The reads of "What it takes to win" (D-943 item 6). The record part: a holder's rows on the
// viewer's issues, the newest first, with what is listed per issue and the current own words. Each
// read is one statement whatever the number of people and issues; nothing is ordered by a count or
// a value (12c 4.4, 13.2).

/** The kind of a row of the record part. */
export type WinRecordRowKind = 'vote' | 'local_vote' | 'sponsored' | 'executive';

/** One person whose record rows are read, with where they are read. */
export type WinPathRecordPerson = {
  personId: string;
  /** The person's shown bodies: votes and sponsored measures are read in these only. */
  bodyIds: readonly string[];
  /** The scopes whose executive actions of the person are read; [] for none. */
  executiveScopes: readonly string[];
  /** Whether the person's own words are read. */
  ownWords: boolean;
};

/** What winPathRecordRows reads: the people, the issues, and the newest rows kept per issue. */
export type WinPathRecordQuery = {
  people: readonly WinPathRecordPerson[];
  issueIds: readonly string[];
  /** The newest rows kept per person and issue. */
  limit: number;
};

/** One row of a person on one issue: a vote, a local vote, a sponsored measure or an executive action. */
export type WinPathLatestRow = {
  personId: string;
  issueId: string;
  kind: WinRecordRowKind;
  /** The vote date, the measure's earliest version date, or the action date. */
  date: string;
  identifier: string;
  title: string;
  /** The recorded option of a vote; null for the other kinds. */
  option: MemberVoteOption | null;
  /** `<roll call key>|<person key>` of a vote; null for the other kinds. */
  memberVoteKey: string | null;
  rollCallKey: string | null;
  /** The measure's key and slug; null for an action with no loaded measure. */
  measureKey: string | null;
  measureSlug: string | null;
  /** The roll call's, the measure's or the action's official page. */
  sourceUrl: string;
  /** The measure's page beside a roll call; null otherwise. */
  measureUrl: string | null;
  /** An executive action's document; null otherwise. */
  documentUrl: string | null;
  checkedAt: Date;
};

/** The listed roll calls of a person on one issue in one body, by the family of the label shown. */
export type WinPathListedRow = {
  personId: string;
  issueId: string;
  bodyId: string;
  familyId: string | null;
  count: number;
};

/** A person's current own words on one issue. */
export type WinPathQuoteRow = {
  personId: string;
  issueId: string;
  sourceKey: string;
  quote: string;
  sourceUrl: string;
  pageDate: string;
  checkedAt: Date;
};

export type WinPathRecordRows = {
  latest: WinPathLatestRow[];
  listed: WinPathListedRow[];
  quotes: WinPathQuoteRow[];
};

type LatestDbRow = {
  person_id: string;
  issue_id: string;
  kind: WinRecordRowKind;
  row_date: string;
  identifier: string;
  title: string;
  option: MemberVoteOption | null;
  member_vote_key: string | null;
  roll_call_key: string | null;
  measure_key: string | null;
  measure_slug: string | null;
  source_url: string;
  measure_url: string | null;
  document_url: string | null;
  checked_at: Date | string;
};

type ListedDbRow = {
  person_id: string;
  issue_id: string;
  body_id: string;
  family_id: string | null;
  total: number | string;
};

type QuoteDbRow = {
  person_id: string;
  issue_id: string;
  source_key: string;
  quote: string;
  source_url: string;
  page_date: string;
  checked_at: Date | string;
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

/** The person and body pairs of the query, as two parallel arrays for `unnest`. */
function bodyPairs(people: readonly WinPathRecordPerson[]): {
  persons: string[];
  bodies: string[];
} {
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
function scopePairs(people: readonly WinPathRecordPerson[]): {
  persons: string[];
  scopes: string[];
} {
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
 * The newest `limit` rows of each person on each issue, of every kind: the person's votes in their
 * bodies on measures with a listed label on the issue (a local body's as `local_vote`), the measures
 * they sponsored as primary in those bodies with such a label (dated by their earliest dated
 * version), and their executive actions of the given scopes whose measure carries such a label. A
 * row under an active hold or withdrawal (the member vote, or the measure's label) is left out.
 * Date descending, then key. One statement.
 */
async function latestRows(db: Db | Tx, q: WinPathRecordQuery): Promise<WinPathLatestRow[]> {
  const pairs = bodyPairs(q.people);
  const exec = scopePairs(q.people);
  if (q.issueIds.length === 0 || (pairs.persons.length === 0 && exec.persons.length === 0)) {
    return [];
  }
  const issues = sql.param([...new Set(q.issueIds)]);
  // index: member_votes_person, roll_calls primary key, measure_labels_measure,
  // measure_sponsors_person, executive_actions_person, record_holds_one_target,
  // record_overrides_one_target
  const rows = await db.execute<LatestDbRow>(
    sql`/* win-path-record */
        with pb as (
          select * from unnest(${sql.param(pairs.persons)}::uuid[], ${sql.param(pairs.bodies)}::uuid[])
            as pb(person_id, body_id)
        ),
        pe as (
          select * from unnest(${sql.param(exec.persons)}::uuid[], ${sql.param(exec.scopes)}::text[])
            as pe(person_id, scope)
        ),
        votes as (
          select distinct on (mv.person_id, rc.id, l.issue_id)
                 mv.person_id, l.issue_id,
                 case when b.tier = 'local' then 'local_vote' else 'vote' end as kind,
                 rc.vote_date::text as row_date, rc.source_key as row_key,
                 m.identifier, m.title, mv.option,
                 rc.source_key || '|' || p.source_key as member_vote_key,
                 rc.source_key as roll_call_key, m.source_key as measure_key, m.slug as measure_slug,
                 rc.source_url, m.source_url as measure_url, null::text as document_url,
                 rc.checked_at
          from pb
          join member_votes mv on mv.person_id = pb.person_id
          join roll_calls rc on rc.id = mv.roll_call_id and rc.body_id = pb.body_id
          join record_bodies b on b.id = rc.body_id
          join people p on p.id = mv.person_id
          join measures m on m.id = rc.measure_id
          join measure_labels l on l.measure_id = rc.measure_id and ${listedLabel(sql`l`)}
          where l.issue_id = any(${issues}::text[])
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
                 null::text as member_vote_key, null::text as roll_call_key,
                 m.source_key as measure_key, m.slug as measure_slug, m.source_url,
                 null::text as measure_url, null::text as document_url, l.checked_at
          from pb
          join measure_sponsors s on s.person_id = pb.person_id and s.role = 'primary'
          join measures m on m.id = s.measure_id and m.retired_at is null and m.body_id = pb.body_id
          join measure_labels l on l.measure_id = m.id and ${listedLabel(sql`l`)}
          where l.issue_id = any(${issues}::text[])
            and ${notHeld('measure_label', sql`m.source_key`)}
          order by s.person_id, m.id, l.issue_id, l.checked_at desc, l.source_key
        ),
        executive as (
          select distinct on (e.person_id, e.id, l.issue_id)
                 e.person_id, l.issue_id, 'executive' as kind, e.action_date::text as row_date,
                 e.source_key as row_key, coalesce(e.identifier, m.identifier) as identifier,
                 e.title, null::text as option, null::text as member_vote_key,
                 null::text as roll_call_key, m.source_key as measure_key, m.slug as measure_slug,
                 e.source_url, null::text as measure_url, e.document_url, e.checked_at
          from pe
          join executive_actions e on e.person_id = pe.person_id and e.scope = pe.scope
          join measures m on m.id = e.measure_id and m.retired_at is null
          join measure_labels l on l.measure_id = m.id and ${listedLabel(sql`l`)}
          where l.issue_id = any(${issues}::text[])
            and ${notHeld('measure_label', sql`m.source_key`)}
            and (m.body_id is null or exists (
              select 1 from record_bodies b where b.id = m.body_id and b.stage <> 'off'))
          order by e.person_id, e.id, l.issue_id
        ),
        every_row as (
          select * from votes
          union all select * from sponsored
          union all select * from executive
        ),
        ranked as (
          select every_row.*,
                 row_number() over (
                   partition by person_id, issue_id
                   order by row_date desc, row_key collate "C") as n
          from every_row
          where row_date is not null
        )
        select person_id, issue_id, kind, row_date, identifier, title, option, member_vote_key,
               roll_call_key, measure_key, measure_slug, source_url, measure_url, document_url,
               checked_at
        from ranked
        where n <= ${q.limit}
        order by person_id, issue_id, n`,
    'objects',
  );
  return rows.map((row) => ({
    personId: row.person_id,
    issueId: row.issue_id,
    kind: row.kind,
    date: row.row_date,
    identifier: row.identifier,
    title: row.title,
    option: row.option,
    memberVoteKey: row.member_vote_key,
    rollCallKey: row.roll_call_key,
    measureKey: row.measure_key,
    measureSlug: row.measure_slug,
    sourceUrl: row.source_url,
    measureUrl: row.measure_url,
    documentUrl: row.document_url,
    checkedAt: instant(row.checked_at),
  }));
}

/**
 * The listed roll calls of each person on each issue in their bodies (RecordTopic.listedCount, held
 * rows included as the Record section lists them), grouped by body and by the family of the label
 * each row shows: the label on the voted version (the lowest family sort), else the label of the
 * measure's newest labelled version. One statement.
 */
async function listedRows(db: Db | Tx, q: WinPathRecordQuery): Promise<WinPathListedRow[]> {
  const pairs = bodyPairs(q.people);
  if (q.issueIds.length === 0 || pairs.persons.length === 0) {
    return [];
  }
  // index: member_votes_person, roll_calls primary key, measure_labels_measure
  const rows = await db.execute<ListedDbRow>(
    sql`/* win-path-record */
        with pb as (
          select * from unnest(${sql.param(pairs.persons)}::uuid[], ${sql.param(pairs.bodies)}::uuid[])
            as pb(person_id, body_id)
        ),
        labelled as (
          select mv.person_id, rc.id as roll_call_id, rc.body_id, l.issue_id, l.family_id, l.id,
                 lv.version_date, lv.version_code, f.sort as family_sort,
                 (rc.measure_version_id is not null
                  and l.measure_version_id = rc.measure_version_id) as on_voted
          from pb
          join member_votes mv on mv.person_id = pb.person_id
          join roll_calls rc on rc.id = mv.roll_call_id and rc.body_id = pb.body_id
          join measure_labels l on l.measure_id = rc.measure_id and ${listedLabel(sql`l`)}
          join measure_versions lv on lv.id = l.measure_version_id
          left join issue_families f on f.id = l.family_id
          where l.issue_id = any(${sql.param([...new Set(q.issueIds)])}::text[])
        ),
        chosen as (
          select distinct on (person_id, roll_call_id, issue_id)
                 person_id, roll_call_id, body_id, issue_id, family_id
          from labelled
          order by person_id, roll_call_id, issue_id, on_voted desc,
                   case when on_voted then null else version_date end desc nulls last,
                   case when on_voted then null else version_code end collate "C" desc,
                   family_sort nulls last, id::text collate "C"
        )
        select person_id, issue_id, body_id, family_id, count(*) as total
        from chosen
        group by person_id, issue_id, body_id, family_id
        order by person_id, issue_id, body_id, family_id`,
    'objects',
  );
  return rows.map((row) => ({
    personId: row.person_id,
    issueId: row.issue_id,
    bodyId: row.body_id,
    familyId: row.family_id,
    count: Number(row.total),
  }));
}

/**
 * The current own words of each person whose own words are read, on each issue: the quote with a
 * page date that is not a vote explanation and has not been replaced. One statement.
 */
async function quoteRows(db: Db | Tx, q: WinPathRecordQuery): Promise<WinPathQuoteRow[]> {
  const personIds = q.people.filter((person) => person.ownWords).map((person) => person.personId);
  if (q.issueIds.length === 0 || personIds.length === 0) {
    return [];
  }
  // index: person_quotes_person
  const rows = await db.execute<QuoteDbRow>(
    sql`/* win-path-record */
        select q.person_id, q.issue_id, q.source_key, q.quote, q.source_url,
               q.page_date::text as page_date, q.checked_at
        from person_quotes q
        where q.person_id = any(${sql.param([...new Set(personIds)])}::uuid[])
          and q.issue_id = any(${sql.param([...new Set(q.issueIds)])}::text[])
          and q.page_date is not null
          and q.roll_call_id is null
          and q.replaced_by is null
        order by q.person_id, q.issue_id`,
    'objects',
  );
  return rows.map((row) => ({
    personId: row.person_id,
    issueId: row.issue_id,
    sourceKey: row.source_key,
    quote: row.quote,
    sourceUrl: row.source_url,
    pageDate: row.page_date,
    checkedAt: instant(row.checked_at),
  }));
}

/**
 * The record rows of the win path's record part and the card line's record item (D-943, D-948):
 * the newest rows per person and issue, what is listed per issue, body and family, and the current
 * own words. At most three statements whatever the number of people and issues; none for an empty
 * query.
 */
export async function winPathRecordRows(
  db: Db | Tx,
  q: WinPathRecordQuery,
): Promise<WinPathRecordRows> {
  const latest = await latestRows(db, q);
  const listed = await listedRows(db, q);
  const quotes = await quoteRows(db, q);
  return { latest, listed, quotes };
}

/** An office as the record part reads it: its jurisdiction's website and its strongest issue. */
export type WinPathOfficeRow = {
  officeId: string;
  jurisdictionWebsite: string | null;
  /** The office's strongest issue: the highest relevance, ties by issues.sort (L-impact-office rule 3). */
  strongestIssueId: string | null;
};

type OfficeDbRow = {
  office_id: string;
  website: string | null;
  issue_id: string | null;
};

/** The jurisdiction's website and the strongest issue of each office. One statement. */
export async function winPathOffices(
  db: Db | Tx,
  officeIds: readonly string[],
): Promise<Map<string, WinPathOfficeRow>> {
  const out = new Map<string, WinPathOfficeRow>();
  if (officeIds.length === 0) {
    return out;
  }
  // index: offices_pkey, jurisdictions_pkey, office_issues_pkey
  const rows = await db.execute<OfficeDbRow>(
    sql`select o.id as office_id, j.website, oi1.issue_id
        from offices o
        join jurisdictions j on j.id = o.jurisdiction_id
        left join lateral (
          select oi.issue_id
          from office_issues oi
          join issues i on i.id = oi.issue_id
          where oi.office_id = o.id
          order by oi.relevance desc, i.sort
          limit 1
        ) oi1 on true
        where o.id = any(${sql.param([...new Set(officeIds)])}::uuid[])`,
    'objects',
  );
  for (const row of rows) {
    out.set(row.office_id, {
      officeId: row.office_id,
      jurisdictionWebsite: row.website,
      strongestIssueId: row.issue_id,
    });
  }
  return out;
}
