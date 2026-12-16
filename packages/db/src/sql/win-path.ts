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

// The money part (D-943 item 6, D-948): the holders' person-cycles and their spending rows, the
// office group's win benchmark, the category breakdowns of a period and the state scopes' search
// pages. Each read is one statement whatever the number of people or groups, none for an empty
// input; nothing is ordered by an amount (D-948).

/** One person whose money is read, in one money scope. */
export type WinMoneyPerson = { personId: string; scope: string };

/** A money_person_cycles row as the money part reads it. */
export type WinPathPersonCycleRow = {
  personId: string;
  scope: string;
  cycle: number;
  electionId: string | null;
  candidateIds: string[];
  campaignReportFiled: boolean;
  totalReceiptsCents: number | null;
  typeBreakdown: unknown;
  individualItemisedCents: number | null;
  individualUnitemisedCents: number | null;
  candidateContributionsCents: number | null;
  candidateLoansCents: number | null;
  coverage: string;
  through: string | null;
  checkedAt: Date;
};

/** A spending row (L-money-channels SPENDING_CHANNELS) whose subject is the person's linked candidate. */
export type WinPathSpendingRow = {
  personId: string;
  scope: string;
  cycle: number;
  key: string;
  channel: string;
  entityKey: string;
  /** The finance link the row was found through. */
  linkKey: string;
  amountNetCents: number | null;
  count: number | null;
  countKind: string;
  smallGroup: boolean;
};

export type WinPathMoneyRows = {
  /** Newest period first per person and scope. */
  cycles: WinPathPersonCycleRow[];
  spending: WinPathSpendingRow[];
};

/** What winPathMoneyRows reads: the people, and whether their spending rows are read. */
export type WinPathMoneyQuery = {
  people: readonly WinMoneyPerson[];
  /** The spending channels read; [] reads no spending row. */
  spendingChannels: readonly string[];
};

type PersonCycleDbRow = {
  person_id: string;
  scope: string;
  cycle: number;
  election_id: string | null;
  candidate_ids: string[];
  campaign_report_filed: boolean;
  total_receipts_cents: number | string | null;
  type_breakdown: unknown;
  individual_itemised_cents: number | string | null;
  individual_unitemised_cents: number | string | null;
  candidate_contributions_cents: number | string | null;
  candidate_loans_cents: number | string | null;
  coverage: string;
  through: string | null;
  checked_at: Date | string;
};

type SpendingDbRow = {
  person_id: string;
  scope: string;
  cycle: number;
  key: string;
  channel: string;
  entity_key: string;
  link_key: string;
  amount_net_cents: number | string | null;
  count: number | string | null;
  count_kind: string;
  small_group: boolean;
};

function cents(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

/** The people and scopes of a query as two parallel arrays for `unnest`, each pair once. */
function personScopes(people: readonly WinMoneyPerson[]): { persons: string[]; scopes: string[] } {
  const seen = new Set<string>();
  const persons: string[] = [];
  const scopes: string[] = [];
  for (const person of people) {
    const key = `${person.personId}|${person.scope}`;
    if (!seen.has(key)) {
      seen.add(key);
      persons.push(person.personId);
      scopes.push(person.scope);
    }
  }
  return { persons, scopes };
}

/** Every person-cycle of each person in their scope, newest period first. One statement. */
async function personCycleRows(
  db: Db | Tx,
  people: readonly WinMoneyPerson[],
): Promise<WinPathPersonCycleRow[]> {
  const pairs = personScopes(people);
  if (pairs.persons.length === 0) {
    return [];
  }
  // index: money_person_cycles_person_key
  const rows = await db.execute<PersonCycleDbRow>(
    sql`/* win-path-money */
        with ps as (
          select * from unnest(${sql.param(pairs.persons)}::uuid[], ${sql.param(pairs.scopes)}::text[])
            as ps(person_id, scope)
        )
        select pc.person_id, pc.scope, pc.cycle, pc.election_id, pc.candidate_ids,
               pc.campaign_report_filed, pc.total_receipts_cents::float8 as total_receipts_cents,
               pc.type_breakdown, pc.individual_itemised_cents::float8 as individual_itemised_cents,
               pc.individual_unitemised_cents::float8 as individual_unitemised_cents,
               pc.candidate_contributions_cents::float8 as candidate_contributions_cents,
               pc.candidate_loans_cents::float8 as candidate_loans_cents,
               pc.coverage, pc.through::text as through, pc.checked_at
        from ps
        join money_person_cycles pc on pc.person_id = ps.person_id and pc.scope = ps.scope
        order by pc.person_id, pc.scope, pc.cycle desc`,
    'objects',
  );
  return rows.map((row) => ({
    personId: row.person_id,
    scope: row.scope,
    cycle: row.cycle,
    electionId: row.election_id,
    candidateIds: row.candidate_ids,
    campaignReportFiled: row.campaign_report_filed,
    totalReceiptsCents: cents(row.total_receipts_cents),
    typeBreakdown: row.type_breakdown,
    individualItemisedCents: cents(row.individual_itemised_cents),
    individualUnitemisedCents: cents(row.individual_unitemised_cents),
    candidateContributionsCents: cents(row.candidate_contributions_cents),
    candidateLoansCents: cents(row.candidate_loans_cents),
    coverage: row.coverage,
    through: row.through,
    checkedAt: instant(row.checked_at),
  }));
}

/**
 * The spending rows of the given channels in every period of each person's scope whose subject is
 * a candidate the person is linked to (`fec_candidate` finance links), each once per person, with
 * the key of the first link, by key, it was found through. One statement.
 */
async function spendingRows(db: Db | Tx, q: WinPathMoneyQuery): Promise<WinPathSpendingRow[]> {
  const pairs = personScopes(q.people);
  if (pairs.persons.length === 0 || q.spendingChannels.length === 0) {
    return [];
  }
  // index: finance_filer_links_person, money_receipts_candidate, donor_entities_pkey
  const rows = await db.execute<SpendingDbRow>(
    sql`/* win-path-money */
        with ps as (
          select * from unnest(${sql.param(pairs.persons)}::uuid[], ${sql.param(pairs.scopes)}::text[])
            as ps(person_id, scope)
        )
        select distinct on (l.person_id, r.id)
               l.person_id, r.scope, r.cycle, r.source_key as key, r.channel,
               e.source_key as entity_key, l.source_key as link_key,
               r.amount_net_cents::float8 as amount_net_cents, r.count, r.count_kind, r.small_group
        from ps
        join finance_filer_links l on l.person_id = ps.person_id and l.scope = ps.scope
          and l.filer_kind = 'fec_candidate' and l.fec_candidate_id is not null
        join money_receipts r on r.scope = l.scope and r.cycle = l.cycle
          and r.candidate_id = l.fec_candidate_id
          and r.channel = any(${sql.param([...new Set(q.spendingChannels)])}::text[])
        join donor_entities e on e.id = r.entity_id
        order by l.person_id, r.id, l.source_key collate "C"`,
    'objects',
  );
  return rows.map((row) => ({
    personId: row.person_id,
    scope: row.scope,
    cycle: row.cycle,
    key: row.key,
    channel: row.channel,
    entityKey: row.entity_key,
    linkKey: row.link_key,
    amountNetCents: cents(row.amount_net_cents),
    count: cents(row.count),
    countKind: row.count_kind,
    smallGroup: row.small_group,
  }));
}

/**
 * The money rows of the win path's money part and the card line's money item (D-943, D-948): every
 * person-cycle of each person in their scope (the service picks the default period, L-money-window)
 * and the spending rows of the given channels with the person's linked candidate as subject. At
 * most two statements whatever the number of people; none for an empty query.
 */
export async function winPathMoneyRows(
  db: Db | Tx,
  q: WinPathMoneyQuery,
): Promise<WinPathMoneyRows> {
  const cycles = await personCycleRows(db, q.people);
  const spending = await spendingRows(db, q);
  return { cycles, spending };
}

/** The group of a win benchmark (T-money_win_benchmarks): the money scope, the office type and the office's state. */
export type WinBenchmarkGroup = { scope: string; officeTypeId: string; state: string };

/** A money_win_benchmarks row as the money part reads it. */
export type WinBenchmarkRead = {
  scope: string;
  officeTypeId: string;
  state: string | null;
  cycles: number[];
  sample: number;
  medianReceiptsCents: number | null;
  groupLevel: string;
  checkedAt: Date;
};

type BenchmarkDbRow = {
  n: number | string;
  scope: string;
  office_type_id: string;
  state: string | null;
  cycles: Array<number | string>;
  sample: number;
  median_receipts_cents: number | string | null;
  group_level: string;
  checked_at: Date | string;
};

/** The map key of a benchmark group. */
export function winBenchmarkGroupKey(group: WinBenchmarkGroup): string {
  return `${group.scope}|${group.officeTypeId}|${group.state}`;
}

/**
 * The benchmark of each group (T-money_win_benchmarks): the state row, else the national row; a row with a
 * median comes before one without, so a state group under the sample floor falls back to the
 * national row (PIPE-money-win-benchmarks). A group with neither is left out. One statement.
 */
export async function winBenchmarkRows(
  db: Db | Tx,
  groups: readonly WinBenchmarkGroup[],
): Promise<Map<string, WinBenchmarkRead>> {
  const out = new Map<string, WinBenchmarkRead>();
  const unique = [...new Map(groups.map((g) => [winBenchmarkGroupKey(g), g])).values()];
  if (unique.length === 0) {
    return out;
  }
  // index: money_win_benchmarks_group_key
  const rows = await db.execute<BenchmarkDbRow>(
    sql`/* win-path-money */
        with g as (
          select * from unnest(${sql.param(unique.map((g) => g.scope))}::text[],
                               ${sql.param(unique.map((g) => g.officeTypeId))}::text[],
                               ${sql.param(unique.map((g) => g.state))}::text[])
            with ordinality as g(scope, office_type_id, state, n)
        )
        select distinct on (g.n)
               g.n, b.scope, b.office_type_id, b.state::text as state, b.cycles, b.sample,
               b.median_receipts_cents::float8 as median_receipts_cents, b.group_level,
               b.checked_at
        from g
        join money_win_benchmarks b on b.scope = g.scope and b.office_type_id = g.office_type_id
          and (b.state = g.state or b.state is null)
        order by g.n, b.median_receipts_cents is null, b.state is null`,
    'objects',
  );
  for (const row of rows) {
    const group = unique[Number(row.n) - 1];
    if (group === undefined) {
      continue;
    }
    out.set(winBenchmarkGroupKey(group), {
      scope: row.scope,
      officeTypeId: row.office_type_id,
      state: row.state,
      cycles: row.cycles.map(Number),
      sample: row.sample,
      medianReceiptsCents: cents(row.median_receipts_cents),
      groupLevel: row.group_level,
      checkedAt: instant(row.checked_at),
    });
  }
  return out;
}

/** The benchmark of one group (winBenchmarkRows); null when none is stored. */
export async function winBenchmarkRow(
  db: Db | Tx,
  group: WinBenchmarkGroup,
): Promise<WinBenchmarkRead | null> {
  return (await winBenchmarkRows(db, [group])).get(winBenchmarkGroupKey(group)) ?? null;
}

/** One person's period, as winPathIndustryRows reads it. */
export type WinMoneyPeriodRef = { personId: string; scope: string; cycle: number };

/** One line of a category breakdown, with its category's kind; kind null for a code the scheme lacks. */
export type WinIndustryLine = { code: string; cents: number; kind: string | null };

/** A money_category_breakdowns row of a person's period (D-946), as the money part reads it. */
export type WinIndustryRow = {
  personId: string;
  scope: string;
  cycle: number;
  givers: string;
  withheld: string | null;
  baseCents: number | null;
  /** In the stored order. */
  lines: WinIndustryLine[];
  smallerIncludesNotClassified: boolean;
  notClassifiedCents: number | null;
  sourceUrl: string;
  checkedAt: Date;
};

type IndustryDbRow = {
  person_id: string;
  scope: string;
  cycle: number;
  givers: string;
  withheld: string | null;
  base_cents: number | string | null;
  lines: unknown;
  smaller_includes_not_classified: boolean;
  not_classified_cents: number | string | null;
  source_url: string;
  checked_at: Date | string;
};

function industryLinesOf(stored: unknown): WinIndustryLine[] {
  if (!Array.isArray(stored)) {
    return [];
  }
  return (stored as unknown[]).flatMap((entry): WinIndustryLine[] => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const { code, cents: amount, kind } = entry as Record<string, unknown>;
    if (typeof code !== 'string' || typeof amount !== 'number') {
      return [];
    }
    return [{ code, cents: amount, kind: typeof kind === 'string' ? kind : null }];
  });
}

/**
 * The category breakdowns of each person's period (the donor category aggregates, D-946), at most one per
 * giver kind, individuals first, each line with its category's kind. One statement.
 */
export async function winPathIndustryRows(
  db: Db | Tx,
  periods: readonly WinMoneyPeriodRef[],
): Promise<WinIndustryRow[]> {
  const unique = [
    ...new Map(periods.map((p) => [`${p.personId}|${p.scope}|${String(p.cycle)}`, p])).values(),
  ];
  if (unique.length === 0) {
    return [];
  }
  // index: money_category_breakdowns_person; donor_categories_pkey
  const rows = await db.execute<IndustryDbRow>(
    sql`/* win-path-money */
        with p as (
          select * from unnest(${sql.param(unique.map((p) => p.personId))}::uuid[],
                               ${sql.param(unique.map((p) => p.scope))}::text[],
                               ${sql.param(unique.map((p) => p.cycle))}::int[])
            as p(person_id, scope, cycle)
        )
        select b.person_id, b.scope, b.cycle, b.givers, b.withheld,
               b.base_cents::float8 as base_cents,
               coalesce((select jsonb_agg(jsonb_build_object('code', l.v->>'code',
                                                             'cents', l.v->'cents', 'kind', c.kind)
                                          order by l.ord)
                         from jsonb_array_elements(b.lines) with ordinality as l(v, ord)
                         left join donor_categories c on c.code = l.v->>'code'), '[]'::jsonb) as lines,
               b.smaller_includes_not_classified,
               b.not_classified_cents::float8 as not_classified_cents, b.source_url, b.checked_at
        from p
        join money_category_breakdowns b on b.person_id = p.person_id and b.scope = p.scope
          and b.cycle = p.cycle and b.subject_kind = 'person'
        order by b.person_id, b.scope, b.cycle, b.givers desc, b.source_key collate "C"`,
    'objects',
  );
  return rows.map((row) => ({
    personId: row.person_id,
    scope: row.scope,
    cycle: row.cycle,
    givers: row.givers,
    withheld: row.withheld,
    baseCents: cents(row.base_cents),
    lines: industryLinesOf(row.lines),
    smallerIncludesNotClassified: row.smaller_includes_not_classified,
    notClassifiedCents: cents(row.not_classified_cents),
    sourceUrl: row.source_url,
    checkedAt: instant(row.checked_at),
  }));
}

/** The search page of each state money scope (money_scopes.state_site_url); a scope with none is left out. One statement. */
export async function winMoneyScopeSites(
  db: Db | Tx,
  scopes: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const wanted = [...new Set(scopes)];
  if (wanted.length === 0) {
    return out;
  }
  // index: money_scopes_scope_key
  const rows = await db.execute<{ scope: string; state_site_url: string | null }>(
    sql`/* win-path-money */
        select scope, state_site_url from money_scopes
        where scope = any(${sql.param(wanted)}::text[])`,
    'objects',
  );
  for (const row of rows) {
    if (row.state_site_url !== null) {
      out.set(row.scope, row.state_site_url);
    }
  }
  return out;
}
