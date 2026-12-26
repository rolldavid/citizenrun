import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { personTakenDown } from './taken-down.ts';

// The executive action reads of E-REC-12 and E-REC-13: a person's or an office's acts, newest
// first then by key, one page per statement, each joined to its office, its holder when resolved
// and its measure's slug when the measure is in the records bundle.

/** One link of an executive action: the source's page, or the document it publishes. */
export type ExecutiveActionLink = { kind: 'source' | 'document'; url: string; host: string };

/** One executive action as the reads return it. */
export type ExecutiveActionListRow = {
  sourceKey: string;
  kind: string;
  scope: string;
  officeId: string;
  officeTitle: string;
  personId: string | null;
  personName: string | null;
  holderBasis: string | null;
  holderConflict: boolean;
  actionDate: string;
  actionText: string;
  identifier: string | null;
  title: string;
  number: string | null;
  agreementModel: string | null;
  /** The measure key and slug when the measure is loaded; null otherwise. */
  measure: { key: string; slug: string } | null;
  links: ExecutiveActionLink[];
  checkedAt: Date;
};

/** The last row of a page: its date and key. */
export type ExecutiveActionCursor = { date: string; key: string };

/** A page request: the kinds (null for every kind), the scopes shown, the cursor and the size. */
export type ExecutiveActionsQuery = {
  kinds: readonly string[] | null;
  scopes: readonly string[];
  cursor: ExecutiveActionCursor | null;
  limit: number;
};

/** An office as E-REC-13 checks it: its scope (`US` for a federal office) and whether retired. */
export type ExecutiveOfficeRow = { id: string; scope: string; retired: boolean };

type ExecutiveActionDbRow = {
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
 * No active withdrawal override on the act `action` names (L-record-hold): a withdrawn act is
 * neither listed nor counted, so a page, a count and the newest few are all read without it. A held
 * act stays, sent under review by the caller.
 */
export function executiveNotWithdrawn(action: SQL): SQL {
  return sql`not exists (
      select 1 from record_overrides wo
      where wo.status = 'active' and wo.target_type = 'executive_action' and wo.action = 'withdraw'
        and wo.target_key = ${action}.source_key)`;
}

function linkOf(kind: ExecutiveActionLink['kind'], url: string): ExecutiveActionLink {
  return { kind, url, host: new URL(url).host.toLowerCase() };
}

function rowOf(row: ExecutiveActionDbRow): ExecutiveActionListRow {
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

/** One page of the actions that `where` selects, in the published order. */
async function executiveActionsWhere(
  db: Db | Tx,
  where: SQL,
  q: ExecutiveActionsQuery,
): Promise<ExecutiveActionListRow[]> {
  if (q.scopes.length === 0 || q.limit <= 0 || (q.kinds !== null && q.kinds.length === 0)) {
    return [];
  }
  const ofKinds =
    q.kinds === null ? sql`true` : sql`e.kind = any(${sql.param([...q.kinds])}::text[])`;
  const after =
    q.cursor === null
      ? sql`true`
      : sql`(e.action_date < ${q.cursor.date}::date
             or (e.action_date = ${q.cursor.date}::date and e.source_key > ${q.cursor.key}))`;
  const rows = await db.execute<ExecutiveActionDbRow>(
    sql`select e.source_key, e.kind, e.scope, e.office_id, o.title as office_title,
               p.id as person_id, p.name as person_name, e.holder_basis, e.holder_conflict,
               e.action_date::text as action_date, e.action_text, e.identifier, e.title, e.number,
               e.agreement_model, e.measure_key, m.slug as measure_slug, e.source_url,
               e.document_url, e.checked_at
        from executive_actions e
        join offices o on o.id = e.office_id
        left join people p on p.id = e.person_id and not ${personTakenDown(sql`p.id`)}
        left join measures m on m.id = e.measure_id
        where ${where}
          and e.scope = any(${sql.param([...q.scopes])}::text[])
          and ${ofKinds}
          and ${after}
          and ${executiveNotWithdrawn(sql`e`)}
        order by e.action_date desc, e.source_key
        limit ${q.limit}`,
    'objects',
  );
  return rows.map(rowOf);
}

/**
 * E-REC-12's rows: the person's executive actions in every office they acted in, each naming its
 * office, of the scopes given and not withdrawn, `action_date` descending then key ascending. One
 * statement.
 */
export function personExecutiveActions(
  db: Db | Tx,
  personId: string,
  q: ExecutiveActionsQuery,
): Promise<ExecutiveActionListRow[]> {
  // index: executive_actions_person, record_overrides_one_target
  return executiveActionsWhere(db, sql`e.person_id = ${personId}::uuid`, q);
}

/**
 * E-REC-13's rows: the office's executive actions, the holder known or not, of the scopes given and
 * not withdrawn, `action_date` descending then key ascending. One statement.
 */
export function officeExecutiveActions(
  db: Db | Tx,
  officeId: string,
  q: ExecutiveActionsQuery,
): Promise<ExecutiveActionListRow[]> {
  // index: executive_actions_office, record_overrides_one_target
  return executiveActionsWhere(db, sql`e.office_id = ${officeId}::uuid`, q);
}

/** The office E-REC-13 reads, with its record scope, or null when no office has the id. */
export async function executiveOffice(
  db: Db | Tx,
  officeId: string,
): Promise<ExecutiveOfficeRow | null> {
  // index: offices_pkey, office_types_pkey
  const rows = await db.execute<{ id: string; scope: string; retired: boolean }>(
    sql`select o.id,
               case when t.level = 'federal' then 'US' else o.state::text end as scope,
               o.retired_at is not null as retired
        from offices o
        join office_types t on t.id = o.office_type_id
        where o.id = ${officeId}::uuid`,
    'objects',
  );
  return rows[0] ?? null;
}
