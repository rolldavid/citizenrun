import { parseExecutiveActionKey } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { MONEY_MERGE_CHAIN_MAX } from './load-money-resolve.ts';

// T-executive_actions' part of PIPE-records-loader: the key check of a staged row, the person keys
// of the staged rows resolved by F9 in SQL, and the load of each staged scope part inside the load
// transaction (after the measures, so a measure staged in this bundle is live by then): upsert by
// id, then delete the part's rows the file no longer has. A bundle whose manifest lists no
// executive_actions file (a lower revision) leaves the table untouched. T-executive_action_labels
// is loaded the same way per scope part, after the actions it stands on.

const FILE = 'executive_actions';
const LABELS_FILE = 'executive_action_labels';

export type ExecutiveLoadCounts = {
  readonly rows: number;
  readonly inserted: number;
  readonly updated: number;
  readonly retired: number;
};

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * True when a staged row's key is the L-record-keys executive action key of its own fields: scope
 * and kind, and the reference L-record-keys gives the kind (the measure key; `<measure key>@<date>`; the order
 * number; `<office key>@<date>`; a roll-call key).
 */
export function executiveActionKeyMatches(row: Readonly<Record<string, unknown>>): boolean {
  const parsed = parseExecutiveActionKey(str(row.key));
  if (parsed === null || parsed.scope !== row.scope || parsed.kind !== row.kind) {
    return false;
  }
  const date = str(row.action_date);
  switch (parsed.kind) {
    case 'veto_overridden':
    case 'matter_vetoed':
      return parsed.ref === `${str(row.measure_key)}@${date}`;
    case 'agreement_287g':
      return parsed.ref === `${str(row.office_key)}@${date}`;
    case 'executive_order':
      return row.number === null || parsed.ref === row.number;
    case 'tie_breaking_vote':
      return true;
    case 'bill_signed':
    case 'bill_vetoed':
    case 'bill_line_item_veto':
    case 'bill_pocket_veto':
    case 'bill_became_law_unsigned':
      return parsed.ref === row.measure_key;
  }
}

/** The scope parts of `file` (executive_actions by default) staged in this load, sorted. */
export function executiveScopesOf(
  stagedParts: ReadonlySet<string>,
  file: typeof FILE | typeof LABELS_FILE = FILE,
): string[] {
  const prefix = `${file}/`;
  return [...stagedParts]
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
    .sort();
}

/**
 * The CTEs `xk`, `xd`, `xc` and `xp(key, id)` for a `with recursive` clause: each person key of
 * this bundle's staged executive actions and the person it resolves to by F9 (`people.source_key`,
 * or a known `filing:` key through its candidacy, then `merged_into` to the surviving person). A
 * key that resolves to no one has no `xp` row.
 */
export function executivePersonsCte(bundleId: string): SQL {
  return sql`xk as (
      select distinct s.data ->> 'person_key' as key from staging.money_records_rows s
      where s.bundle_id = ${bundleId}::uuid and s.file = ${FILE} and s.data ->> 'person_key' is not null
    ),
    xd as (
      select xk.key, coalesce(p.id, c.person_id) as person_id
      from xk
      left join people p on xk.key not like 'filing:%' and p.source_key = xk.key
      left join candidacy_filings f on xk.key like 'filing:%' and f.filing_key = substr(xk.key, 8)
      left join candidacies c on c.id = f.candidacy_id
    ),
    xc as (
      select xd.key, xd.person_id, 0 as hops from xd where xd.person_id is not null
      union all
      select xc.key, p.merged_into, xc.hops + 1
      from xc
      join people p on p.id = xc.person_id
      where p.merged_into is not null and xc.hops <= ${MONEY_MERGE_CHAIN_MAX}
    ),
    xp as (
      select l.key, l.person_id as id
      from (select distinct on (xc.key) xc.key, xc.person_id, xc.hops from xc
            order by xc.key, xc.hops desc) l
      where l.hops <= ${MONEY_MERGE_CHAIN_MAX}
    )`;
}

const COLUMNS = [
  'id',
  'source_key',
  'kind',
  'scope',
  'office_id',
  'person_id',
  'holder_basis',
  'holder_conflict',
  'measure_key',
  'measure_id',
  'identifier',
  'title',
  'action_date',
  'action_text',
  'number',
  'agreement_model',
  'source_url',
  'document_url',
  'checked_at',
] as const;
const UPDATED = COLUMNS.filter((name) => name !== 'id');
const ident = (name: string): SQL => sql`${sql.identifier(name)}`;
const list = (items: readonly SQL[]): SQL => sql.join([...items], sql`, `);

/**
 * Loads every staged scope part of executive_actions: upserts its rows by id, writing a row only
 * when a value differs, then deletes the rows of those scopes the files no longer have. Offices
 * resolve by slug and measures by key against the live rows (the staged measures were upserted
 * just before); a measure not in the records data leaves `measure_id` null. Gate 12 has already
 * refused an office or person that does not resolve.
 */
export async function loadRecordsExecutive(
  tx: Tx,
  staged: { readonly bundleId: string; readonly rows: number },
  parts: ReadonlySet<string>,
): Promise<ExecutiveLoadCounts> {
  const scopes = executiveScopesOf(parts);
  if (scopes.length === 0) {
    return { rows: 0, inserted: 0, updated: 0, retired: 0 };
  }
  const b = staged.bundleId;
  const field = (name: string): SQL => sql`s.data ->> ${name}`;
  const values = list([
    sql`s.id`,
    sql`s.source_key`,
    field('kind'),
    field('scope'),
    sql`(select o.id from offices o where o.slug = s.data ->> 'office_key')`,
    sql`xp.id`,
    field('holder_basis'),
    sql`(${field('holder_conflict')})::boolean`,
    field('measure_key'),
    sql`(select m.id from measures m where m.source_key = s.data ->> 'measure_key')`,
    field('identifier'),
    field('title'),
    sql`(${field('action_date')})::date`,
    field('action_text'),
    field('number'),
    field('agreement_model'),
    field('source_url'),
    field('document_url'),
    sql`(${field('checked_at')})::timestamptz`,
  ]);
  const [up] = await tx.execute<{ inserted: number; updated: number }>(
    sql`with recursive ${executivePersonsCte(b)},
        up as (
          insert into executive_actions (${list(COLUMNS.map(ident))})
          select ${values}
          from staging.money_records_rows s
          left join xp on xp.key = s.data ->> 'person_key'
          where s.bundle_id = ${b}::uuid and s.file = ${FILE}
          on conflict (id) do update
          set ${list(UPDATED.map((name) => sql`${ident(name)} = excluded.${ident(name)}`))}
          where row(${list(UPDATED.map((name) => sql`executive_actions.${ident(name)}`))})
                is distinct from row(${list(UPDATED.map((name) => sql`excluded.${ident(name)}`))})
          returning (xmax = 0) as inserted
        )
        select count(*) filter (where inserted)::int as inserted,
               count(*) filter (where not inserted)::int as updated
        from up`,
    'objects',
  );
  // A load-time sweep of the staged scopes; no list query reads by scope.
  const [gone] = await tx.execute<{ n: number }>(
    sql`with gone as (
          delete from executive_actions e
          where e.scope = any(${sql.param(scopes)}::text[])
            and not exists (select 1 from staging.money_records_rows s
                            where s.bundle_id = ${b}::uuid and s.file = ${FILE}
                              and s.source_key = e.source_key)
          returning 1
        )
        select count(*)::int as n from gone`,
    'objects',
  );
  return {
    rows: staged.rows,
    inserted: up?.inserted ?? 0,
    updated: up?.updated ?? 0,
    retired: gone?.n ?? 0,
  };
}

const LABEL_COLUMNS = [
  'id',
  'source_key',
  'executive_action_id',
  'issue_id',
  'family_id',
  'quote',
  'quote_source',
  'method',
  'rule_basis',
  'rubric_version',
  'model',
  'checked_at',
] as const;
const LABEL_UPDATED = LABEL_COLUMNS.filter((name) => name !== 'id');

/**
 * Loads every staged scope part of executive_action_labels, after the actions: upserts its rows
 * by id, writing a row only when a value differs, then deletes the labels of those scopes the
 * files no longer have. An action resolves by key against the live actions (just loaded), a
 * family by key against the live families; records_gate_14 has already refused a label whose
 * action is not in its part or whose family is of another issue. A label of an action the actions
 * load removed went with it (on delete cascade).
 */
export async function loadRecordsExecutiveLabels(
  tx: Tx,
  staged: { readonly bundleId: string; readonly rows: number },
  parts: ReadonlySet<string>,
): Promise<ExecutiveLoadCounts> {
  const scopes = executiveScopesOf(parts, LABELS_FILE);
  if (scopes.length === 0) {
    return { rows: 0, inserted: 0, updated: 0, retired: 0 };
  }
  const b = staged.bundleId;
  const field = (name: string): SQL => sql`s.data ->> ${name}`;
  const values = list([
    sql`s.id`,
    sql`s.source_key`,
    sql`(select e.id from executive_actions e where e.source_key = s.data ->> 'action_key')`,
    field('issue_id'),
    sql`(select f.id from issue_families f where f.source_key = s.data ->> 'family_id')`,
    field('quote'),
    field('quote_source'),
    field('method'),
    field('rule_basis'),
    field('rubric_version'),
    field('model'),
    sql`(${field('checked_at')})::timestamptz`,
  ]);
  // index: executive_actions_source_key_key; issue_families_source_key_key
  const [up] = await tx.execute<{ inserted: number; updated: number }>(
    sql`with up as (
          insert into executive_action_labels (${list(LABEL_COLUMNS.map(ident))})
          select ${values}
          from staging.money_records_rows s
          where s.bundle_id = ${b}::uuid and s.file = ${LABELS_FILE}
          on conflict (id) do update
          set ${list(LABEL_UPDATED.map((name) => sql`${ident(name)} = excluded.${ident(name)}`))}
          where row(${list(LABEL_UPDATED.map((name) => sql`executive_action_labels.${ident(name)}`))})
                is distinct from row(${list(LABEL_UPDATED.map((name) => sql`excluded.${ident(name)}`))})
          returning (xmax = 0) as inserted
        )
        select count(*) filter (where inserted)::int as inserted,
               count(*) filter (where not inserted)::int as updated
        from up`,
    'objects',
  );
  // A load-time sweep of the staged scopes through the labels' actions (executive_action_labels_action).
  const [gone] = await tx.execute<{ n: number }>(
    sql`with gone as (
          delete from executive_action_labels l
          using executive_actions e
          where e.id = l.executive_action_id
            and e.scope = any(${sql.param(scopes)}::text[])
            and not exists (select 1 from staging.money_records_rows s
                            where s.bundle_id = ${b}::uuid and s.file = ${LABELS_FILE}
                              and s.source_key = l.source_key)
          returning 1
        )
        select count(*)::int as n from gone`,
    'objects',
  );
  return {
    rows: staged.rows,
    inserted: up?.inserted ?? 0,
    updated: up?.updated ?? 0,
    retired: gone?.n ?? 0,
  };
}
