import type { KindBundleStats, MoneyKindFileName } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { personArrays } from './load-money-resolve.ts';

// Step 6 of PIPE-money-loader: one statement per table, in MONEY_KIND_FILES order, inside the load
// transaction. Each upsert writes every column its row schema carries, maps `_key` references
// back to ids by joins on source_key (people through the person map), and writes a row only when a
// value differs, so loading the same content twice writes nothing. No civic id is computed here:
// staging carries it.

export type UpsertCounts = KindBundleStats['counts'];

export type MoneyUpsertContext = {
  readonly bundleId: string;
  readonly now: Date;
  /** The files the manifest lists; any other table is left untouched. */
  readonly files: ReadonlySet<MoneyKindFileName>;
  /** Person key to resolved person id. */
  readonly persons: ReadonlyMap<string, string>;
  /** Rows staged per file. */
  readonly rows: Readonly<Partial<Record<MoneyKindFileName, number>>>;
};

type Col = { readonly name: string; readonly value: SQL };

const field = (column: string): SQL => sql`s.data ->> ${column}`;
const text = (name: string, column: string = name): Col => ({ name, value: field(column) });
/** The column types a staged text value is cast to, as fixed fragments. */
const TYPES = {
  int: sql`int`,
  smallint: sql`smallint`,
  bigint: sql`bigint`,
  boolean: sql`boolean`,
  date: sql`date`,
  timestamptz: sql`timestamptz`,
  'text[]': sql`text[]`,
  'int[]': sql`int[]`,
  'bigint[]': sql`bigint[]`,
} as const;
type ScalarType = 'int' | 'smallint' | 'bigint' | 'boolean' | 'date' | 'timestamptz';
type ArrayType = 'text[]' | 'int[]' | 'bigint[]';

const cast =
  (type: ScalarType) =>
  (name: string): Col => ({
    name,
    value: sql`(${field(name)})::${TYPES[type]}`,
  });
const int = cast('int');
const small = cast('smallint');
const big = cast('bigint');
const bool = cast('boolean');
const day = cast('date');
const instant = cast('timestamptz');
/** A jsonb column; JSON null is stored as SQL null. */
const json = (name: string): Col => ({
  name,
  value: sql`nullif(s.data -> ${name}, 'null'::jsonb)`,
});
/** A Postgres array from a JSON array, in order; null when the value is JSON null. */
const array =
  (type: ArrayType) =>
  (name: string): Col => ({
    name,
    value: sql`case when jsonb_typeof(s.data -> ${name}) = 'array'
             then array(select t.v from jsonb_array_elements_text(s.data -> ${name}) with ordinality as t(v, i)
                        order by t.i)::${TYPES[type]} end`,
  });
const textArray = array('text[]');
const intArray = array('int[]');
const bigArray = array('bigint[]');
const fixed = (name: string, value: SQL): Col => ({ name, value });

const ident = (name: string): SQL => sql`${sql.identifier(name)}`;
const join = (items: readonly SQL[]): SQL => sql.join([...items], sql`, `);

/** The staged rows of `file` in this bundle, aliased `s`. */
const fromStaged = (bundleId: string, file: MoneyKindFileName): SQL =>
  sql`staging.money_records_rows s where s.bundle_id = ${bundleId}::uuid and s.file = ${file} and s.part = ''`;

/** `not exists` a staged row of `file` whose source_key is `t.source_key`. */
const notStaged = (bundleId: string, file: MoneyKindFileName, key: SQL = sql`t.source_key`): SQL =>
  sql`not exists (select 1 from staging.money_records_rows s
                  where s.bundle_id = ${bundleId}::uuid and s.file = ${file} and s.part = ''
                    and s.source_key = ${key})`;

type UpsertSpec = {
  readonly table: string;
  /** The conflict target. */
  readonly conflict: readonly string[];
  /** Every written column, the conflict target's first, each with its select expression. */
  readonly columns: readonly Col[];
  /** The source of the select: `staging.money_records_rows s ... where ...`, with joins. */
  readonly from: SQL;
  /** A CTE prefix (the person map). */
  readonly with?: SQL;
};

async function upsert(tx: Tx, spec: UpsertSpec): Promise<{ inserted: number; updated: number }> {
  const table = ident(spec.table);
  const names = spec.columns.map((col) => ident(col.name));
  const set = spec.columns
    .filter((col) => !spec.conflict.includes(col.name))
    .map((col) => sql`${ident(col.name)} = excluded.${ident(col.name)}`);
  const live = spec.columns
    .filter((col) => !spec.conflict.includes(col.name))
    .map((col) => sql`${table}.${ident(col.name)}`);
  const incoming = spec.columns
    .filter((col) => !spec.conflict.includes(col.name))
    .map((col) => sql`excluded.${ident(col.name)}`);
  const prefix = spec.with === undefined ? sql`with` : sql`with ${spec.with},`;
  const [row] = await tx.execute<{ inserted: number; updated: number }>(
    sql`${prefix} up as (
          insert into ${table} (${join(names)})
          select ${join(spec.columns.map((col) => col.value))}
          from ${spec.from}
          on conflict (${join(spec.conflict.map(ident))}) do update set ${join(set)}
          where row(${join(live)}) is distinct from row(${join(incoming)})
          returning (xmax = 0) as inserted
        )
        select count(*) filter (where inserted)::int as inserted,
               count(*) filter (where not inserted)::int as updated
        from up`,
    'objects',
  );
  return { inserted: row?.inserted ?? 0, updated: row?.updated ?? 0 };
}

async function countOf(tx: Tx, statement: SQL): Promise<number> {
  const [row] = await tx.execute<{ n: number }>(
    sql`with gone as (${statement} returning 1) select count(*)::int as n from gone`,
    'objects',
  );
  return row?.n ?? 0;
}

const idAndKey = [fixed('id', sql`s.id`), fixed('source_key', sql`s.source_key`)];

/** The person map as a CTE `pm(key, id)`. */
function personMap(persons: ReadonlyMap<string, string>): SQL {
  const { keys, ids } = personArrays(persons);
  return sql`pm as (select * from unnest(${keys}::text[], ${ids}::uuid[]) as pm(key, id))`;
}

const ENTITY_ID = sql`(select e.id from donor_entities e where e.source_key = s.data ->> 'entity_key')`;

/** The upsert spec of each file that loads a table by id. */
function specs(c: MoneyUpsertContext): Partial<Record<MoneyKindFileName, UpsertSpec>> {
  const b = c.bundleId;
  return {
    entity_groups: {
      table: 'entity_groups',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('name'),
        day('reviewed_on'),
        fixed('retired_at', sql`null::timestamptz`),
      ],
      from: fromStaged(b, 'entity_groups'),
    },
    donor_entities: {
      table: 'donor_entities',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('entity_type'),
        text('scope'),
        text('fec_committee_id'),
        text('name_as_filed'),
        text('display_name'),
        day('display_name_on'),
        text('fec_committee_type'),
        text('fec_designation'),
        text('fec_org_type'),
        text('connected_org_name'),
        text('connected_org_source'),
        text('connected_org_relationship'),
        bool('is_lobbyist_registrant'),
        bool('is_conduit'),
        textArray('conduit_basis'),
        bool('is_platform'),
        text('platform_basis'),
        bool('is_major'),
        text('major_channel'),
        int('major_cycle'),
        big('major_amount_cents'),
        fixed(
          'group_id',
          sql`(select g.id from entity_groups g where g.source_key = s.data ->> 'group_key')`,
        ),
        textArray('lda_registrant_ids'),
        text('lda_registrant_name'),
        textArray('lda_issue_codes'),
        day('reviewed_on'),
        json('field_meta'),
        fixed('retired_at', sql`null::timestamptz`),
      ],
      from: fromStaged(b, 'donor_entities'),
    },
    entity_links: {
      table: 'entity_links',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('link_type'),
        fixed(
          'from_entity_id',
          sql`(select e.id from donor_entities e where e.source_key = s.data ->> 'from_entity_key')`,
        ),
        fixed(
          'to_entity_id',
          sql`(select e.id from donor_entities e where e.source_key = s.data ->> 'to_entity_key')`,
        ),
        text('to_committee_id'),
        text('to_name'),
        int('cycle'),
        big('amount_cents'),
        int('share_bp'),
        text('quote'),
        text('quote_url'),
        day('quote_read_on'),
        text('saved_copy_sha256'),
        text('source_url'),
        day('reviewed_on'),
      ],
      from: fromStaged(b, 'entity_links'),
    },
    money_scopes: {
      table: 'money_scopes',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('scope'),
        bool('topic_lines_live'),
        day('topics_matched_on'),
        intArray('cycles'),
        int('current_cycle'),
        day('through'),
        json('periods'),
        text('window_rule'),
        json('rule_m'),
        textArray('official_hosts'),
        bool('totals_as_filed'),
        text('state_site_url'),
        instant('checked_at'),
        json('category_split'),
        text('itemisation_rule_url'),
        day('source_changed_on'),
      ],
      from: fromStaged(b, 'money_scopes'),
    },
    money_filers: {
      table: 'money_filers',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        fixed('entity_id', ENTITY_ID),
        int('cycle'),
        big('line23_summary_cents'),
        day('line23_summary_through'),
        big('line23_itemised_cents'),
        text('itemised_from'),
        day('itemised_through'),
        text('line23_status'),
        big('ie_summary_cents'),
        day('ie_summary_through'),
        big('ie_itemised_cents'),
        day('ie_periodic_through'),
        big('ie_notice_cents'),
        int('ie_candidate_count'),
        text('spend_status'),
        big('refunds_reported_cents'),
        big('receipts_cents'),
        big('receipts_individuals_cents'),
        big('receipts_orgs_cents'),
        int('receipts_individual_contributors'),
        int('tolerance_bp'),
        json('raw_filings'),
        bigArray('file_numbers'),
        instant('checked_at'),
      ],
      from: fromStaged(b, 'money_filers'),
    },
    money_filings: {
      table: 'money_filings',
      conflict: ['file_number'],
      columns: [
        big('file_number'),
        text('filer_committee_id'),
        text('form'),
        text('report_code'),
        text('report_name'),
        day('coverage_from'),
        day('coverage_through'),
        big('amends'),
        instant('checked_at'),
      ],
      from: fromStaged(b, 'money_filings'),
    },
    finance_filer_links: {
      table: 'finance_filer_links',
      conflict: ['id'],
      with: personMap(c.persons),
      columns: [
        ...idAndKey,
        fixed('person_id', sql`pm.id`),
        text('scope'),
        int('cycle'),
        text('filer_kind'),
        text('fec_candidate_id'),
        text('fec_committee_id'),
        text('state_filer_id'),
        text('committee_name'),
        text('fec_committee_type'),
        text('fec_designation'),
        text('link_kind'),
        text('campaign_group'),
        text('method'),
        day('reviewed_on'),
        instant('checked_at'),
      ],
      from: sql`staging.money_records_rows s join pm on pm.key = s.data ->> 'person_key'
                where s.bundle_id = ${b}::uuid and s.file = 'finance_filer_links' and s.part = ''`,
    },
    money_receipts: {
      table: 'money_receipts',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('scope'),
        int('cycle'),
        text('channel'),
        text('election'),
        small('election_year'),
        text('position'),
        fixed('entity_id', ENTITY_ID),
        text('committee_id'),
        text('recipient_committee_id'),
        text('candidate_id'),
        text('state_filer_id'),
        text('recipient_kind'),
        text('via_committee_id'),
        text('via_committee_name'),
        big('jfc_own_cents'),
        big('amount_net_cents'),
        big('gross_cents'),
        big('voids_cents'),
        big('refunds_cents'),
        text('refund_source'),
        big('voids_unloaded_cents'),
        int('count'),
        text('count_kind'),
        bool('small_group'),
        text('built_from'),
        bool('earmark_text'),
        big('notice_cents'),
        day('notices_from'),
        big('max_single_cents'),
        bool('matched_by_name'),
        day('through'),
        bigArray('source_files'),
        text('source_url'),
        text('filer_status'),
        instant('checked_at'),
      ],
      from: fromStaged(b, 'money_receipts'),
    },
    money_person_cycles: {
      table: 'money_person_cycles',
      conflict: ['id'],
      with: personMap(c.persons),
      columns: [
        ...idAndKey,
        fixed('person_id', sql`pm.id`),
        text('scope'),
        int('cycle'),
        fixed(
          'office_id',
          sql`(select o.id from offices o where o.source_key = s.data ->> 'office_key')`,
        ),
        fixed(
          'election_id',
          sql`(select el.id from elections el where el.source_key = s.data ->> 'election_key')`,
        ),
        text('role'),
        small('seat_class'),
        bool('seat_up_in_cycle'),
        int('next_election_year'),
        int('window_first_cycle'),
        day('window_from'),
        day('window_to'),
        json('linked_committees'),
        textArray('candidate_ids'),
        bool('candidate_ids_checked'),
        bool('campaign_report_filed'),
        small('elections_in_cycle'),
        big('total_receipts_cents'),
        big('committee_money_cents'),
        json('type_breakdown'),
        big('lobbyist_pac_cents'),
        big('individual_itemised_cents'),
        big('individual_unitemised_cents'),
        big('candidate_contributions_cents'),
        big('candidate_loans_cents'),
        int('form3l_lobbyist_count'),
        big('form3l_lobbyist_cents'),
        json('platform_totals'),
        // D-944: absent from a bundle before TOTALS_CHECK_REVISION, so null.
        big('second_source_cents'),
        text('second_source_url'),
        text('totals_agreement'),
        text('coverage'),
        day('through'),
        instant('checked_at'),
        // Absent from a bundle before GIFT_FIGURES_REVISION, so null.
        int('gift_donor_count'),
        int('gift_count'),
        big('gift_cents'),
        big('gift_median_cents'),
        day('gift_through'),
        big('small_donor_cents'),
        big('itemisation_threshold_cents'),
        text('no_report_reason'),
        big('no_report_threshold_cents'),
        text('no_report_url'),
        // Absent from a bundle before CAMPAIGN_FIGURES_REVISION, so null.
        big('total_spent_cents'),
        big('candidate_loans_repaid_cents'),
        big('cash_on_hand_cents'),
        big('debts_cents'),
        day('balances_as_of'),
        day('covered_from'),
        big('place_base_cents'),
        big('home_state_cents'),
        big('home_district_cents'),
        big('district_unsure_cents'),
        int('place_gift_count'),
        int('place_min_donors'),
      ],
      from: sql`staging.money_records_rows s join pm on pm.key = s.data ->> 'person_key'
                where s.bundle_id = ${b}::uuid and s.file = 'money_person_cycles' and s.part = ''`,
    },
    money_comparisons: {
      table: 'money_comparisons',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        fixed('entity_id', ENTITY_ID),
        int('cycle'),
        text('channel'),
        text('campaign_group'),
        int('campaigns_count'),
        big('median_cents'),
        int('officeholders_house'),
        int('officeholders_senate'),
        big('spender_total_cents'),
        int('spender_candidate_count'),
        day('spender_through'),
        instant('checked_at'),
      ],
      from: fromStaged(b, 'money_comparisons'),
    },
    money_win_benchmarks: {
      table: 'money_win_benchmarks',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('scope'),
        text('office_type_id'),
        text('state'),
        text('level'),
        intArray('cycles'),
        int('sample'),
        big('median_receipts_cents'),
        int('spent_sample'),
        big('median_spent_cents'),
        text('group_level'),
        instant('checked_at'),
      ],
      from: fromStaged(b, 'money_win_benchmarks'),
    },
    money_spending_lines: {
      table: 'money_spending_lines',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('scope'),
        int('cycle'),
        text('filer_kind'),
        text('fec_committee_id'),
        text('state_filer_id'),
        text('purpose'),
        text('basis'),
        big('amount_cents'),
        int('count'),
        big('filer_itemised_cents'),
        big('second_source_cents'),
        text('second_source_url'),
        text('totals_agreement'),
        text('built_from'),
        day('through'),
        text('source_url'),
        intArray('source_files'),
        instant('checked_at'),
        big('individual_payees_cents'),
        bool('individual_payees_few'),
      ],
      from: fromStaged(b, 'money_spending_lines'),
    },
    money_spending_payees: {
      table: 'money_spending_payees',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('line_source_key'),
        text('scope'),
        int('cycle'),
        text('purpose'),
        text('payee_name'),
        text('payee_entity'),
        big('amount_cents'),
        int('count'),
        day('latest_date'),
        text('source_url'),
        instant('checked_at'),
      ],
      from: fromStaged(b, 'money_spending_payees'),
    },
    money_reports: {
      table: 'money_reports',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('scope'),
        int('cycle'),
        text('filer_kind'),
        text('fec_committee_id'),
        text('state_filer_id'),
        text('report_name'),
        day('coverage_from'),
        day('coverage_through'),
        day('filed_on'),
        big('receipts_cents'),
        big('spent_cents'),
        big('cash_on_hand_cents'),
        big('debts_cents'),
        text('source_url'),
        instant('checked_at'),
      ],
      from: fromStaged(b, 'money_reports'),
    },
    money_seat_cycles: {
      table: 'money_seat_cycles',
      conflict: ['id'],
      with: personMap(c.persons),
      columns: [
        ...idAndKey,
        text('scope'),
        int('cycle'),
        fixed(
          'office_id',
          sql`(select o.id from offices o where o.source_key = s.data ->> 'office_key')`,
        ),
        day('election_date'),
        text('finish'),
        fixed('person_id', sql`pm.id`),
        text('filer_kind'),
        text('fec_candidate_id'),
        text('state_filer_id'),
        big('total_receipts_cents'),
        big('total_spent_cents'),
        day('through'),
        text('source_url'),
        instant('checked_at'),
      ],
      // A campaign whose person is not in the data names none: the map is joined only where a key is set.
      from: sql`staging.money_records_rows s left join pm on pm.key = s.data ->> 'person_key'
                where s.bundle_id = ${b}::uuid and s.file = 'money_seat_cycles' and s.part = ''`,
    },
    entity_topic_links: {
      table: 'entity_topic_links',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        fixed('entity_id', ENTITY_ID),
        text('issue_id'),
        text('basis'),
        text('term'),
        text('quote'),
        text('quote_url'),
        day('quote_read_on'),
        text('saved_copy_sha256'),
        text('connected_org_name'),
        text('connected_org_source'),
        text('status'),
        text('method'),
        day('reviewed_on'),
      ],
      from: fromStaged(b, 'entity_topic_links'),
    },
    issue_money_lists: {
      table: 'issue_money_lists',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('issue_id'),
        text('subject'),
        textArray('scan_terms'),
        textArray('exclusions'),
        int('queued_count'),
        int('listed_count'),
        int('rejected_count'),
        json('equal_treatment'),
        day('approved_on'),
        text('rubric_version'),
        instant('checked_at'),
      ],
      from: fromStaged(b, 'issue_money_lists'),
    },
    state_lobbying_rows: {
      table: 'state_lobbying_rows',
      conflict: ['id'],
      with: personMap(c.persons),
      columns: [
        ...idAndKey,
        text('scope'),
        text('kind'),
        int('year'),
        day('period_from'),
        day('period_to'),
        text('employer_display_name'),
        textArray('employer_names_as_filed'),
        fixed('entity_id', ENTITY_ID),
        fixed('person_id', sql`pm.id`),
        text('official_role_text'),
        big('compensation_cents'),
        big('expenses_cents'),
        big('amount_cents'),
        text('amount_text'),
        text('benefit_kind'),
        text('cross_check'),
        big('cross_check_cents'),
        text('source_url'),
        instant('checked_at'),
      ],
      // An employer year names no person: the person map is joined only where a key is set.
      from: sql`staging.money_records_rows s left join pm on pm.key = s.data ->> 'person_key'
                where s.bundle_id = ${b}::uuid and s.file = 'state_lobbying_rows' and s.part = ''`,
    },
    money_category_breakdowns: {
      table: 'money_category_breakdowns',
      conflict: ['id'],
      with: personMap(c.persons),
      columns: [
        ...idAndKey,
        text('scope'),
        int('cycle'),
        text('subject_kind'),
        fixed('person_id', sql`pm.id`),
        fixed('entity_id', ENTITY_ID),
        text('givers'),
        text('withheld'),
        big('base_cents'),
        // Written as filed: the gate checked the scheme's order, and the loader never re-sorts.
        fixed('lines', sql`s.data -> 'lines'`),
        big('smaller_cents'),
        // A fact column with no default (12a 1.1): written from the row.
        bool('smaller_includes_not_classified'),
        big('not_classified_cents'),
        text('agreement'),
        big('second_source_cents'),
        text('scheme_version'),
        text('source_url'),
        instant('checked_at'),
      ],
      // A committee row names no person: the person map is joined only where a key is set.
      from: sql`staging.money_records_rows s left join pm on pm.key = s.data ->> 'person_key'
                where s.bundle_id = ${b}::uuid and s.file = 'money_category_breakdowns' and s.part = ''`,
    },
    donor_categories: {
      table: 'donor_categories',
      conflict: ['code'],
      columns: [
        text('code'),
        text('kind'),
        text('name'),
        int('sort'),
        text('basis_source'),
        text('basis_code'),
        text('basis_url'),
        text('scheme_version'),
      ],
      from: fromStaged(b, 'donor_categories'),
    },
    label_changes: {
      table: 'label_changes',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        fixed('bundle_kind', sql`'money'`),
        text('subject_type'),
        text('subject_key'),
        fixed('measure_id', sql`null::uuid`),
        fixed('entity_id', ENTITY_ID),
        text('issue_id'),
        json('old_value'),
        json('new_value'),
        text('reason'),
        fixed(
          'report_id',
          sql`(select rr.id from record_reports rr where rr.id = (s.data ->> 'report_id')::uuid)`,
        ),
        day('changed_on'),
      ],
      // A donor that left before it was ever loaded has no row to hang its log on.
      from: sql`${fromStaged(b, 'label_changes')}
                and exists (select 1 from donor_entities e
                            where e.source_key = s.data ->> 'entity_key')`,
    },
  };
}

/** The tables deleted from before their upsert (rows the file no longer has), by the key the file stages. */
const DELETE_FIRST: Readonly<Partial<Record<MoneyKindFileName, SQL>>> = {
  entity_links: sql`t.source_key`,
  money_scopes: sql`t.source_key`,
  money_filers: sql`t.source_key`,
  money_filings: sql`t.file_number::text`,
  finance_filer_links: sql`t.source_key`,
  money_person_cycles: sql`t.source_key`,
  money_comparisons: sql`t.source_key`,
  entity_topic_links: sql`t.source_key`,
  issue_money_lists: sql`t.source_key`,
  state_lobbying_rows: sql`t.source_key`,
  money_category_breakdowns: sql`t.source_key`,
  money_win_benchmarks: sql`t.source_key`,
  money_spending_lines: sql`t.source_key`,
  money_spending_payees: sql`t.source_key`,
  money_reports: sql`t.source_key`,
  money_seat_cycles: sql`t.source_key`,
};

/**
 * The donor categories, after the breakdowns are replaced (T-donor_categories): the codes the
 * file no longer has deleted, a live code whose sort changes parked on a negative sort so no two
 * codes meet on donor_categories_sort_key mid-statement, then the upsert by code. Returns the
 * number of codes deleted.
 */
async function replaceCategories(tx: Tx, bundleId: string): Promise<number> {
  const gone = await countOf(
    tx,
    sql`delete from donor_categories t where ${notStaged(bundleId, 'donor_categories', sql`t.code`)}`,
  );
  await tx.execute(
    sql`update donor_categories t set sort = -1 - t.sort
        from staging.money_records_rows s
        where s.bundle_id = ${bundleId}::uuid and s.file = 'donor_categories' and s.part = ''
          and s.source_key = t.code and (s.data ->> 'sort')::int <> t.sort`,
  );
  return gone;
}

/** The donor names of every staged entity: the pairs the file no longer has deleted, the staged pairs inserted. */
async function upsertNames(tx: Tx, c: MoneyUpsertContext): Promise<UpsertCounts[string]> {
  const b = c.bundleId;
  const retired = await countOf(
    tx,
    sql`delete from donor_entity_names n
        using donor_entities e
        where e.id = n.entity_id
          and (exists (select 1 from staging.money_records_rows s
                       where s.bundle_id = ${b}::uuid and s.file = 'donor_entities' and s.part = ''
                         and s.source_key = e.source_key)
               or exists (select 1 from staging.money_records_rows s
                          where s.bundle_id = ${b}::uuid and s.file = 'donor_entity_names' and s.part = ''
                            and s.data ->> 'entity_key' = e.source_key))
          and not exists (select 1 from staging.money_records_rows s
                          where s.bundle_id = ${b}::uuid and s.file = 'donor_entity_names' and s.part = ''
                            and s.data ->> 'entity_key' = e.source_key
                            and s.data ->> 'spelling' = n.spelling)`,
  );
  const [row] = await tx.execute<{ inserted: number; updated: number }>(
    sql`with up as (
          insert into donor_entity_names (entity_id, spelling, source)
          select e.id, s.data ->> 'spelling', s.data ->> 'source'
          from staging.money_records_rows s
          join donor_entities e on e.source_key = s.data ->> 'entity_key'
          where s.bundle_id = ${b}::uuid and s.file = 'donor_entity_names' and s.part = ''
          on conflict (entity_id, spelling) do update set source = excluded.source
          where donor_entity_names.source is distinct from excluded.source
          returning (xmax = 0) as inserted
        )
        select count(*) filter (where inserted)::int as inserted,
               count(*) filter (where not inserted)::int as updated
        from up`,
    'objects',
  );
  return {
    rows: c.rows.donor_entity_names ?? 0,
    inserted: row?.inserted ?? 0,
    updated: row?.updated ?? 0,
    retired,
  };
}

/**
 * Step 6: every listed file's table, in MONEY_KIND_FILES order but for the category breakdowns,
 * which go before the donor categories their lines name. Groups and entities are retired,
 * never deleted, and un-retired when they return; the other tables delete the rows the file no
 * longer has before their upsert, so a secondary unique key never meets a row the same
 * transaction deletes; receipts are deleted only within the scopes the bundle lists; the change
 * log is never deleted.
 */
export async function applyMoneyUpsert(tx: Tx, c: MoneyUpsertContext): Promise<UpsertCounts> {
  const counts: UpsertCounts = {};
  const all = specs(c);
  const now = c.now.toISOString();
  for (const file of [
    'entity_groups',
    'donor_entities',
    'donor_entity_names',
    'entity_links',
    'money_scopes',
    'money_filers',
    'money_filings',
    'finance_filer_links',
    'money_receipts',
    'money_person_cycles',
    'money_comparisons',
    'entity_topic_links',
    'issue_money_lists',
    'state_lobbying_rows',
    // The breakdowns are replaced before the categories whose codes their lines name (D-946).
    'money_category_breakdowns',
    'donor_categories',
    'money_win_benchmarks',
    'money_spending_lines',
    'money_spending_payees',
    'money_reports',
    'money_seat_cycles',
    'label_changes',
  ] as const satisfies readonly MoneyKindFileName[]) {
    if (!c.files.has(file)) {
      continue;
    }
    if (file === 'donor_entity_names') {
      counts[file] = await upsertNames(tx, c);
      continue;
    }
    const spec = all[file];
    if (spec === undefined) {
      continue;
    }
    const table = ident(spec.table);
    let retired = file === 'donor_categories' ? await replaceCategories(tx, c.bundleId) : 0;
    const key = DELETE_FIRST[file];
    if (key !== undefined) {
      retired += await countOf(
        tx,
        sql`delete from ${table} t where ${notStaged(c.bundleId, file, key)}`,
      );
    }
    if (file === 'money_receipts') {
      retired += await countOf(
        tx,
        sql`delete from money_receipts t
            where t.scope in (select s.data ->> 'scope' from ${fromStaged(c.bundleId, 'money_scopes')})
              and ${notStaged(c.bundleId, 'money_receipts')}`,
      );
    }
    const { inserted, updated } = await upsert(tx, spec);
    if (file === 'entity_groups' || file === 'donor_entities') {
      retired += await countOf(
        tx,
        sql`update ${table} t set retired_at = ${now}::timestamptz
            where t.retired_at is null and ${notStaged(c.bundleId, file)}`,
      );
    }
    counts[file] = { rows: c.rows[file] ?? 0, inserted, updated, retired };
  }
  return counts;
}
