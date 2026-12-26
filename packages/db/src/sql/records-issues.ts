import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { personTakenDown } from './taken-down.ts';
import { executiveNotWithdrawn } from './records-executive.ts';
import type { ExecutiveActionLink, ExecutiveActionListRow } from './records-executive.ts';

// The reads of the issue lens (E-REC-15, `GET /v1/people/:id/issues`): the issues with their
// neutral names, the viewer's picks, the office relevance of the person's current seats, the
// measures the person sponsored by issue and the person's executive actions by issue. Each is one
// statement whatever the number of issues; the newest three per issue come with the count, and
// nothing is ordered by a count or a value (12c 4.4, 13.2).

/** The most items a lens line lists per issue. */
export const LENS_LATEST = 3;

/** An issue of the reference list with its neutral topic name (the rubric's, else the list's). */
export type LensIssueRow = { id: string; sort: number; topicName: string };

/** One issue pick of the viewer. */
export type LensPickRow = { issueId: string; starred: boolean };

/** The relevance of one of the person's current offices to one issue (T-office_issues). */
export type OfficeRelevanceRow = { officeId: string; issueId: string; relevance: number };

/** One measure the person sponsored as primary, with the label it shows on the issue. */
export type SponsoredMeasureRow = {
  measureKey: string;
  slug: string;
  identifier: string;
  title: string;
  /** The date of the measure's earliest dated text version; null when none is dated. */
  introducedOn: string | null;
  quote: string;
  method: string;
  status: string;
};

/** The person's sponsored measures on one issue: how many, and the newest three. */
export type SponsoredByIssue = { count: number; latest: SponsoredMeasureRow[] };

/** How an executive action is tied to an issue. */
export type ExecutiveTie = 'measure_label' | 'document_label' | 'rule';

/** One executive action of the person tied to one issue. */
export type ExecutiveIssueRow = {
  action: ExecutiveActionListRow;
  via: ExecutiveTie;
  quote: string | null;
};

/** The person's executive actions on one issue: how many, and the newest three. */
export type ExecutiveByIssue = { count: number; latest: ExecutiveIssueRow[] };

type SponsoredDbRow = {
  issue_id: string;
  total: number | string;
  measure_key: string;
  slug: string;
  identifier: string;
  title: string;
  introduced_on: string | null;
  quote: string;
  method: string;
  status: string;
};

type ExecutiveDbRow = {
  issue_id: string;
  total: number | string;
  via: ExecutiveTie;
  quote: string | null;
  source_key: string;
  kind: string;
  scope: string;
  office_id: string;
  office_title: string;
  person_id: string | null;
  person_name: string | null;
  holder_basis: string | null;
  holder_conflict: boolean;
  action_date: string;
  action_text: string;
  identifier: string | null;
  title: string;
  number: string | null;
  agreement_model: string | null;
  measure_key: string | null;
  measure_slug: string | null;
  source_url: string;
  document_url: string | null;
  checked_at: Date | string;
};

/**
 * A measure's labels that a person page may show: tagged or audited, never from a title alone,
 * never withdrawn, and the measure under no active `measure_label` hold or withdrawal override,
 * both matched on the measure's key (E-REC-03's hold).
 */
function shownLabel(label: SQL, measure: SQL): SQL {
  return sql`${label}.status in ('tagged', 'audited') and ${label}.method <> 'title_only'
    and not exists (
      select 1 from record_holds h
      where h.status = 'active' and h.target_type = 'measure_label'
        and h.target_key = ${measure}.source_key)
    and not exists (
      select 1 from record_overrides o
      where o.status = 'active' and o.target_type = 'measure_label' and o.action = 'withdraw'
        and o.target_key = ${measure}.source_key)`;
}

/** Every issue of the reference list in `sort` order, named by its first family, else by the list. */
export async function lensIssues(db: Db | Tx): Promise<LensIssueRow[]> {
  // index: none; the 19 issues and the rubric's few hundred families are read whole
  const rows = await db.execute<{ id: string; sort: number; topic_name: string }>(
    sql`select i.id, i.sort,
               coalesce(
                 (select f.issue_topic_name from issue_families f
                  where f.issue_id = i.id and f.retired_at is null
                  order by f.sort, f.source_key
                  limit 1),
                 i.name) as topic_name
        from issues i
        order by i.sort`,
    'objects',
  );
  return rows.map((row) => ({ id: row.id, sort: row.sort, topicName: row.topic_name }));
}

/** The viewer's issue picks, read and never echoed; empty when logged out or with none. */
export async function viewerIssuePicks(
  db: Db | Tx,
  viewerId: string | null,
): Promise<LensPickRow[]> {
  if (viewerId === null) {
    return [];
  }
  // index: user_issues_pkey
  const rows = await db.execute<{ issue_id: string; starred: boolean }>(
    sql`select issue_id, starred from user_issues where user_id = ${viewerId}::uuid`,
    'objects',
  );
  return rows.map((row) => ({ issueId: row.issue_id, starred: row.starred }));
}

/**
 * The relevance (1 to 3) of each of the person's current, unretired offices to each issue asked
 * for, by office id then issue id (an order of keys, never of relevance).
 */
export async function officeRelevance(
  db: Db | Tx,
  personId: string,
  issueIds: readonly string[],
): Promise<OfficeRelevanceRow[]> {
  if (issueIds.length === 0) {
    return [];
  }
  // index: officeholders_person, office_issues_pkey
  const rows = await db.execute<{ office_id: string; issue_id: string; relevance: number }>(
    sql`select distinct oi.office_id, oi.issue_id, oi.relevance
        from officeholders oh
        join offices o on o.id = oh.office_id and o.retired_at is null
        join office_issues oi on oi.office_id = oh.office_id
        where oh.person_id = ${personId}::uuid and oh.until is null
          and oi.issue_id = any(${sql.param([...issueIds])}::text[])
        order by oi.office_id, oi.issue_id`,
    'objects',
  );
  return rows.map((row) => ({
    officeId: row.office_id,
    issueId: row.issue_id,
    relevance: row.relevance,
  }));
}

/**
 * The measures of the given bodies (by `record_bodies.source_key`) that the person sponsored as
 * primary and that carry a shown label on each issue: per issue the count of measures and the
 * newest three by their earliest version date, then key. A measure with several shown labels on
 * one issue shows its audited, then two-pass, then newest-version label. One statement.
 */
export async function sponsoredByIssue(
  db: Db | Tx,
  personId: string,
  issueIds: readonly string[],
  bodyKeys: readonly string[],
): Promise<Map<string, SponsoredByIssue>> {
  const out = new Map<string, SponsoredByIssue>();
  if (issueIds.length === 0 || bodyKeys.length === 0) {
    return out;
  }
  // index: measure_sponsors_person, measure_labels_measure, record_holds_one_target
  const rows = await db.execute<SponsoredDbRow>(
    sql`with labelled as (
          select distinct on (l.issue_id, m.id)
                 l.issue_id, m.source_key as measure_key, m.slug, m.identifier, m.title,
                 (select min(v.version_date) from measure_versions v
                  where v.measure_id = m.id)::text as introduced_on,
                 l.quote, l.method, l.status
          from measure_sponsors s
          join measures m on m.id = s.measure_id and m.retired_at is null
          join record_bodies b on b.id = m.body_id
          join measure_labels l on l.measure_id = m.id
          join measure_versions lv on lv.id = l.measure_version_id
          where s.person_id = ${personId}::uuid and s.role = 'primary'
            and b.source_key = any(${sql.param([...bodyKeys])}::text[])
            and l.issue_id = any(${sql.param([...issueIds])}::text[])
            and ${shownLabel(sql`l`, sql`m`)}
          order by l.issue_id, m.id, (l.status = 'audited') desc, (l.method = 'two_pass') desc,
                   lv.version_date desc nulls last, l.source_key
        ),
        ranked as (
          select labelled.*,
                 count(*) over (partition by issue_id) as total,
                 row_number() over (
                   partition by issue_id
                   order by introduced_on desc nulls last, measure_key) as n
          from labelled
        )
        select issue_id, total, measure_key, slug, identifier, title, introduced_on, quote,
               method, status
        from ranked
        where n <= ${LENS_LATEST}
        order by issue_id, n`,
    'objects',
  );
  for (const row of rows) {
    const entry = out.get(row.issue_id) ?? { count: Number(row.total), latest: [] };
    entry.latest.push({
      measureKey: row.measure_key,
      slug: row.slug,
      identifier: row.identifier,
      title: row.title,
      introducedOn: row.introduced_on,
      quote: row.quote,
      method: row.method,
      status: row.status,
    });
    out.set(row.issue_id, entry);
  }
  return out;
}

function linkOf(kind: ExecutiveActionLink['kind'], url: string): ExecutiveActionLink {
  return { kind, url, host: new URL(url).host.toLowerCase() };
}

function actionOf(row: ExecutiveDbRow): ExecutiveActionListRow {
  const links = [linkOf('source', row.source_url)];
  if (row.document_url !== null) {
    links.push(linkOf('document', row.document_url));
  }
  return {
    sourceKey: row.source_key,
    kind: row.kind,
    scope: row.scope,
    officeId: row.office_id,
    officeTitle: row.office_title,
    personId: row.person_id,
    personName: row.person_name,
    holderBasis: row.holder_basis,
    holderConflict: row.holder_conflict,
    actionDate: row.action_date,
    actionText: row.action_text,
    identifier: row.identifier,
    title: row.title,
    number: row.number,
    agreementModel: row.agreement_model,
    measure:
      row.measure_key !== null && row.measure_slug !== null
        ? { key: row.measure_key, slug: row.measure_slug }
        : null,
    links,
    checkedAt: row.checked_at instanceof Date ? row.checked_at : new Date(row.checked_at),
  };
}

/**
 * The person's executive actions of the given scopes tied to each issue: through their measure's
 * shown labels (the measure's body not `off`, its scope among `scopes`), their own labels
 * (`two_pass` and `tag_only`), or a rule label. An action tied more than one way counts once, by
 * its own label first; a withdrawn action is neither counted nor ranked. Per issue the count and
 * the newest three, `action_date` descending then key. No direction is read. One statement.
 */
export async function executiveByIssue(
  db: Db | Tx,
  personId: string,
  issueIds: readonly string[],
  scopes: readonly string[],
): Promise<Map<string, ExecutiveByIssue>> {
  const out = new Map<string, ExecutiveByIssue>();
  if (issueIds.length === 0 || scopes.length === 0) {
    return out;
  }
  const issues = sql.param([...issueIds]);
  const shownScopes = sql.param([...scopes]);
  // index: executive_actions_person, measure_labels_measure, executive_action_labels_action,
  // record_overrides_one_target
  const rows = await db.execute<ExecutiveDbRow>(
    sql`with mine as (
          select e.* from executive_actions e
          where e.person_id = ${personId}::uuid and e.scope = any(${shownScopes}::text[])
            and ${executiveNotWithdrawn(sql`e`)}
        ),
        ties as (
          select e.id as action_id, l.issue_id, 'measure_label' as via, l.quote,
                 2 as tie_rank, (l.status = 'audited') as audited, l.source_key as tie_key
          from mine e
          join measures m on m.id = e.measure_id and m.retired_at is null
            and m.scope = any(${shownScopes}::text[])
          join measure_labels l on l.measure_id = m.id
          where l.issue_id = any(${issues}::text[])
            and ${shownLabel(sql`l`, sql`m`)}
            and (m.body_id is null or exists (
              select 1 from record_bodies b where b.id = m.body_id and b.stage <> 'off'))
          union all
          select e.id, x.issue_id, 'document_label', x.quote,
                 case when x.method = 'two_pass' then 0 else 1 end, false, x.source_key
          from mine e
          join executive_action_labels x on x.executive_action_id = e.id
          where x.issue_id = any(${issues}::text[]) and x.method <> 'rule'
          union all
          select e.id, x.issue_id, 'rule', null, 1, false, x.source_key
          from mine e
          join executive_action_labels x on x.executive_action_id = e.id
          where x.issue_id = any(${issues}::text[]) and x.method = 'rule'
        ),
        one as (
          select distinct on (issue_id, action_id) issue_id, action_id, via, quote
          from ties
          order by issue_id, action_id, tie_rank, audited desc, tie_key
        ),
        ranked as (
          select one.issue_id, one.via, one.quote, e.*,
                 count(*) over (partition by one.issue_id) as total,
                 row_number() over (
                   partition by one.issue_id
                   order by e.action_date desc, e.source_key) as n
          from one
          join mine e on e.id = one.action_id
        )
        select r.issue_id, r.total, r.via, r.quote, r.source_key, r.kind, r.scope, r.office_id,
               o.title as office_title, p.id as person_id, p.name as person_name, r.holder_basis,
               r.holder_conflict, r.action_date::text as action_date, r.action_text,
               r.identifier, r.title, r.number, r.agreement_model, r.measure_key,
               m.slug as measure_slug, r.source_url, r.document_url, r.checked_at
        from ranked r
        join offices o on o.id = r.office_id
        left join people p on p.id = r.person_id and not ${personTakenDown(sql`p.id`)}
        left join measures m on m.id = r.measure_id
        where r.n <= ${LENS_LATEST}
        order by r.issue_id, r.n`,
    'objects',
  );
  for (const row of rows) {
    const entry = out.get(row.issue_id) ?? { count: Number(row.total), latest: [] };
    entry.latest.push({ action: actionOf(row), via: row.via, quote: row.quote });
    out.set(row.issue_id, entry);
  }
  return out;
}
