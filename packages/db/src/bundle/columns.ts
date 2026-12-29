import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The columns the loader writes and bundle_changes records (T-bundle_changes). Every SQL
// identifier and JSON key the loader writes comes from these constants (no value from a bundle is
// ever spliced into SQL text). Never listed: geometry, label_point, search, a score column,
// overrides, next_election_id, next_filing_deadline, completeness, updated_at, and the people
// columns claimed_by, donate_url, volunteer_url, pending_links, photo_pending_key. The two writes a
// load makes after the upsert (offices.completeness; field_reports.status and decided_at) are
// recorded and reverted through AFTER_UPSERT_COLUMNS, never written by the upsert.

export type ColumnType =
  | 'text'
  | 'int'
  | 'bigint'
  | 'numeric'
  | 'bool'
  | 'date'
  | 'time'
  | 'timestamptz'
  | 'jsonb'
  | 'text[]'
  | 'uuid';

export type LoaderTable =
  | 'jurisdictions'
  | 'districts'
  | 'district_registrations'
  | 'offices'
  | 'office_powers'
  | 'office_pay_years'
  | 'elections'
  | 'filing_tracks'
  | 'people'
  | 'person_aliases'
  | 'given_name_aliases'
  | 'officeholders'
  | 'results'
  | 'powers'
  | 'search_synonyms'
  | 'forms'
  | 'elector_contests'
  | 'finance_report_deadlines'
  | 'campaign_links'
  | 'legislative_committees'
  | 'contact_points'
  | 'person_facts'
  | 'office_past_terms'
  | 'committee_memberships'
  // J-filings.match's writes, recorded under the bundle it matches (T-bundle_changes).
  | 'candidacies'
  | 'candidacy_filings'
  | 'unmatched_filings'
  | 'declarations';

export type LoaderColumn = { readonly name: string; readonly type: ColumnType };

/** A table a revert may restore: the loader's tables and `field_reports` (PIPE-loader-field-reports). */
export type RevertTable = LoaderTable | 'field_reports';

/** The tables whose rows a load retires and never deletes (A4). */
export const RETIRING_TABLES: readonly LoaderTable[] = [
  'jurisdictions',
  'districts',
  'district_registrations',
  'offices',
  'elections',
  'people',
  'finance_report_deadlines',
  'campaign_links',
  'legislative_committees',
  'contact_points',
  'person_facts',
];

/** Each table's primary-key columns: the keys of bundle_changes.row_key (PC-70). */
export const KEY_COLUMNS: { readonly [T in RevertTable]: readonly string[] } = {
  jurisdictions: ['id'],
  districts: ['id'],
  district_registrations: ['id'],
  offices: ['id'],
  office_powers: ['office_id', 'power_id'],
  office_pay_years: ['office_id', 'year', 'period'],
  elections: ['id'],
  filing_tracks: ['id'],
  people: ['id'],
  person_aliases: ['person_id', 'alias'],
  given_name_aliases: ['canonical', 'alias'],
  officeholders: ['id'],
  results: ['id'],
  powers: ['id'], // text, the power id
  search_synonyms: ['term'],
  forms: ['id'],
  elector_contests: ['id'],
  finance_report_deadlines: ['id'],
  campaign_links: ['id'],
  legislative_committees: ['id'],
  contact_points: ['id'],
  person_facts: ['id'],
  office_past_terms: ['id'],
  committee_memberships: ['committee_id', 'person_id'],
  candidacies: ['id'],
  candidacy_filings: ['filing_key'],
  unmatched_filings: ['id'],
  declarations: ['id'],
  field_reports: ['id'],
};

/** The type of every key column. */
export const KEY_COLUMN_TYPES: Readonly<Record<string, ColumnType>> = {
  id: 'uuid',
  office_id: 'uuid',
  power_id: 'text',
  committee_id: 'uuid',
  person_id: 'uuid',
  alias: 'text',
  canonical: 'text',
  term: 'text',
  year: 'int',
  period: 'text',
  filing_key: 'text',
};

/** A key column whose type differs from KEY_COLUMN_TYPES on one table. */
const TABLE_KEY_TYPES: { readonly [T in RevertTable]?: Readonly<Record<string, ColumnType>> } = {
  powers: { id: 'text' },
};

function cols(...entries: [string, ColumnType][]): readonly LoaderColumn[] {
  return entries.map(([name, type]) => ({ name, type }));
}

/** The columns the loader writes on each table and records in bundle_changes.before. */
export const LOADER_COLUMNS: { readonly [T in LoaderTable]: readonly LoaderColumn[] } = {
  jurisdictions: cols(
    ['source_key', 'text'],
    ['kind', 'text'],
    ['name', 'text'],
    ['state', 'text'],
    ['census_id', 'text'],
    ['parent_id', 'uuid'],
    ['population', 'int'],
    ['website', 'text'],
    ['timezone', 'text'],
    ['budget_cents', 'bigint'],
    ['budget_year', 'int'],
    ['government_employees_fte', 'int'],
    ['government_employees_year', 'int'],
    ['census_active', 'bool'],
    ['ended_on', 'date'],
    ['successor_id', 'uuid'],
    ['county_gov_site', 'text'],
    ['budget_basis', 'text'],
    ['field_meta', 'jsonb'],
    ['retired_at', 'timestamptz'],
  ),
  districts: cols(
    ['source_key', 'text'],
    ['jurisdiction_id', 'uuid'],
    ['name', 'text'],
    ['level', 'text'],
    ['geometry_quality', 'text'],
    ['population', 'int'],
    ['population_18', 'int'],
    ['lean', 'numeric'],
    ['lean_basis', 'text'],
    ['field_meta', 'jsonb'],
    ['retired_at', 'timestamptz'],
  ),
  // Every column but id and created_at (T-district_registrations, D-942).
  district_registrations: cols(
    ['source_key', 'text'],
    ['district_id', 'uuid'],
    ['as_of', 'date'],
    ['registered', 'int'],
    ['active', 'int'],
    ['basis', 'text'],
    ['source_url', 'text'],
    ['quote', 'text'],
    ['checked_at', 'timestamptz'],
    ['retired_at', 'timestamptz'],
  ),
  offices: cols(
    ['source_key', 'text'],
    ['slug', 'text'],
    ['jurisdiction_id', 'uuid'],
    ['district_id', 'uuid'],
    ['office_type_id', 'text'],
    ['state', 'text'],
    ['title', 'text'],
    ['placeholder', 'bool'],
    ['seats', 'int'],
    ['seats_known', 'bool'],
    ['body_size', 'int'],
    ['seats_up_next', 'int'],
    ['vacant_seats_up_next', 'int'],
    ['unnamed_seats', 'jsonb'],
    ['no_date', 'jsonb'],
    ['term_years', 'numeric'],
    ['term_limit_terms', 'int'],
    ['partisan', 'bool'],
    ['party_selection', 'text'],
    ['electorate', 'int'],
    ['pay_annual_cents', 'bigint'],
    ['pay_kind', 'text'],
    ['pay_amount_cents', 'bigint'],
    ['pay_period', 'text'],
    ['pay_change_note', 'text'],
    ['pay_max_cents', 'bigint'],
    ['pay_max_period', 'text'],
    ['pay_max_annual_cents', 'bigint'],
    ['pay_min_cents', 'bigint'],
    ['pay_min_period', 'text'],
    ['pay_min_annual_cents', 'bigint'],
    ['benefits', 'text[]'],
    ['hours_per_week', 'numeric'],
    ['full_time', 'bool'],
    ['meeting_times', 'text[]'],
    ['fits_day_job', 'text'],
    ['filing_fee_cents', 'bigint'],
    ['signatures_required', 'int'],
    ['where_to_file', 'text'],
    ['eligibility', 'jsonb'],
    ['body_page_url', 'text'],
    ['contact_url', 'text'],
    // D-948: the body-level roll-call count of B-offices; null when the row has none.
    ['record_activity', 'int'],
    ['field_meta', 'jsonb'],
    ['changed_at', 'timestamptz'],
    ['retired_at', 'timestamptz'],
  ),
  office_powers: cols(
    ['office_id', 'uuid'],
    ['power_id', 'text'],
    ['relevance', 'int'],
    ['quote', 'text'],
    ['source_url', 'text'],
    ['confidence', 'text'],
    ['checked_at', 'timestamptz'],
  ),
  // Every column but created_at (T-office_pay_years, D-1024); deleted, never retired.
  office_pay_years: cols(
    ['office_id', 'uuid'],
    ['year', 'int'],
    ['period', 'text'],
    ['amount_cents', 'bigint'],
    ['basis', 'text'],
    ['source_url', 'text'],
    ['quote', 'text'],
    ['checked_at', 'timestamptz'],
  ),
  elections: cols(
    ['source_key', 'text'],
    ['office_id', 'uuid'],
    ['election_date', 'date'],
    ['kind', 'text'],
    ['party', 'text'],
    ['turnout_class', 'text'],
    ['deadline_conflict', 'jsonb'],
    ['elects_outright', 'bool'],
    ['field_meta', 'jsonb'],
    ['retired_at', 'timestamptz'],
  ),
  filing_tracks: cols(
    ['source_key', 'text'],
    ['election_id', 'uuid'],
    ['track', 'text'],
    ['opens_on', 'date'],
    ['opening_basis', 'text'],
    ['closes_on', 'date'],
    ['closes_time', 'time'],
    ['petition_opens', 'date'],
    ['petition_due', 'date'],
    ['fee_cents', 'bigint'],
    ['signatures', 'int'],
    ['where_to_file', 'text'],
    ['basis', 'text'],
    ['source_url', 'text'],
    ['quote', 'text'],
    ['rule_citation', 'text'],
    ['confidence', 'text'],
    ['checked_at', 'timestamptz'],
    ['field_meta', 'jsonb'],
  ),
  people: cols(
    ['source_key', 'text'],
    ['slug', 'text'],
    ['name', 'text'],
    ['first_name', 'text'],
    ['middle_name', 'text'],
    ['last_name', 'text'],
    ['suffix', 'text'],
    ['party', 'text'],
    ['photo_key', 'text'],
    ['photo_credit', 'text'],
    ['photo_license', 'text'],
    ['photo_source_url', 'text'],
    ['photo_width', 'int'],
    ['photo_height', 'int'],
    ['website', 'text'],
    ['roster_only', 'bool'],
    ['origin', 'jsonb'],
    ['field_meta', 'jsonb'],
    ['retired_at', 'timestamptz'],
  ),
  // Insert-only (T-person_aliases): `before` is always null.
  person_aliases: [],
  given_name_aliases: cols(['source', 'text']),
  officeholders: cols(
    ['source_key', 'text'],
    ['office_id', 'uuid'],
    ['person_id', 'uuid'],
    ['seat_label', 'text'],
    ['since', 'date'],
    ['until', 'date'],
    ['term_end', 'date'],
    ['term_ended_on', 'date'],
    ['field_meta', 'jsonb'],
    ['seat_up_next', 'bool'],
    ['term_limited', 'bool'],
    ['not_running', 'bool'],
    ['cash_on_hand_cents', 'bigint'],
    ['cash_as_of', 'date'],
    ['cash_source_url', 'text'],
    ['roles', 'jsonb'],
  ),
  results: cols(
    ['source_key', 'text'],
    ['office_id', 'uuid'],
    ['election_id', 'uuid'],
    ['election_date', 'date'],
    ['kind', 'text'],
    ['party', 'text'],
    ['seat', 'text'],
    ['turnout_class', 'text'],
    ['total_votes', 'int'],
    ['winner_votes', 'int'],
    ['margin_votes', 'int'],
    ['contested', 'bool'],
    ['yes_votes', 'int'],
    ['no_votes', 'int'],
    ['retained', 'bool'],
    ['candidates', 'jsonb'],
    ['certified', 'bool'],
    ['source_url', 'text'],
    ['checked_at', 'timestamptz'],
    ['takes_office_on', 'date'],
    ['takes_office_basis', 'text'],
  ),
  // Never search, name or description: no bundle writes them (T-powers).
  powers: cols(['phrases', 'text[]']),
  search_synonyms: cols(['expands_to', 'text[]']),
  // Every column but id and created_at (T-forms).
  forms: cols(
    ['source_key', 'text'],
    ['state', 'text'],
    ['office_type_id', 'text'],
    ['jurisdiction_id', 'uuid'],
    ['kind', 'text'],
    ['ballot_line', 'text'],
    ['title', 'text'],
    ['source_url', 'text'],
    ['object_key', 'text'],
    ['sha256', 'text'],
    ['field_map', 'jsonb'],
    ['status', 'text'],
    ['check_by_hand', 'bool'],
    ['checked_at', 'timestamptz'],
  ),
  // Every column but id and created_at (T-elector_contests, D-943).
  elector_contests: cols(
    ['source_key', 'text'],
    ['office_id', 'uuid'],
    ['election_id', 'uuid'],
    ['election_date', 'date'],
    ['state', 'text'],
    ['unit', 'text'],
    ['allocation', 'text'],
    ['electoral_votes', 'int'],
    ['total_votes', 'int'],
    ['winner_votes', 'int'],
    ['margin_votes', 'int'],
    ['candidates', 'jsonb'],
    ['certified', 'bool'],
    ['ballot_tracks', 'jsonb'],
    ['source_url', 'text'],
    ['checked_at', 'timestamptz'],
    ['field_meta', 'jsonb'],
  ),
  // Every column but id (T-finance_report_deadlines, D-945).
  finance_report_deadlines: cols(
    ['source_key', 'text'],
    ['state', 'text'],
    ['level', 'text'],
    ['office_type_ids', 'text[]'],
    ['election_date', 'date'],
    ['election_kind', 'text'],
    ['rule_id', 'text'],
    ['name', 'text'],
    ['due_on', 'date'],
    ['period_start', 'date'],
    ['period_end', 'date'],
    ['filed_with', 'text'],
    ['agency_name', 'text'],
    ['citation', 'text'],
    ['source_url', 'text'],
    ['quote', 'text'],
    ['calendar_source_url', 'text'],
    ['calendar_agrees', 'bool'],
    ['field_meta', 'jsonb'],
    ['checked_at', 'timestamptz'],
    ['retired_at', 'timestamptz'],
  ),
  // Every column but id (T-campaign_links, D-945); never a people column.
  campaign_links: cols(
    ['source_key', 'text'],
    ['person_id', 'uuid'],
    ['candidacy_id', 'uuid'],
    ['kind', 'text'],
    ['url', 'text'],
    ['source_kind', 'text'],
    ['source_url', 'text'],
    ['reachable', 'bool'],
    ['field_meta', 'jsonb'],
    ['checked_at', 'timestamptz'],
    ['retired_at', 'timestamptz'],
  ),
  // Every column but id and created_at (T-contact_points, D-1125).
  contact_points: cols(
    ['source_key', 'text'],
    ['owner_kind', 'text'],
    ['jurisdiction_id', 'uuid'],
    ['office_type_id', 'text'],
    ['office_id', 'uuid'],
    ['kind', 'text'],
    ['value', 'text'],
    ['value_keys', 'text[]'],
    ['desk', 'text'],
    ['source_url', 'text'],
    ['source_page', 'text'],
    ['checked_at', 'date'],
    ['confirmation', 'text'],
    ['refused_at', 'timestamptz'],
    ['retired_at', 'timestamptz'],
  ),
  // Every column but id (T-person_facts).
  person_facts: cols(
    ['source_key', 'text'],
    ['person_id', 'uuid'],
    ['kind', 'text'],
    ['values', 'text[]'],
    ['issuer', 'text'],
    ['year', 'int'],
    ['stated_by', 'text'],
    ['source_url', 'text'],
    ['quote', 'text'],
    ['confidence', 'text'],
    ['checked_at', 'timestamptz'],
    ['retired_at', 'timestamptz'],
  ),
  // Every column but id and created_at (T-office_past_terms); deleted, never retired.
  office_past_terms: cols(
    ['source_key', 'text'],
    ['office_id', 'uuid'],
    ['person_id', 'uuid'],
    ['name', 'text'],
    ['seat_label', 'text'],
    ['first_listed', 'text'],
    ['last_listed', 'text'],
    ['next_listed', 'text'],
    ['basis', 'text'],
    ['chosen', 'text'],
    ['source_url', 'text'],
    ['next_source_url', 'text'],
    ['quote', 'text'],
    ['checked_at', 'timestamptz'],
  ),
  legislative_committees: cols(
    ['source_key', 'text'],
    ['state', 'text'],
    ['chamber', 'text'],
    ['name', 'text'],
    ['parent_committee_id', 'uuid'],
    ['website', 'text'],
    ['source_url', 'text'],
    ['retired_at', 'timestamptz'],
  ),
  committee_memberships: cols(['committee_id', 'uuid'], ['person_id', 'uuid'], ['role', 'text']),
  // The match writes only these columns, never overrides, a score or a user id (T-bundle_changes).
  candidacies: cols(['status', 'text'], ['status_history', 'jsonb']),
  candidacy_filings: cols(
    ['status', 'text'],
    ['source_url', 'text'],
    ['last_seen_at', 'timestamptz'],
    ['gone_at', 'timestamptz'],
    ['missed_at', 'timestamptz'],
  ),
  unmatched_filings: cols(
    ['filing_key', 'text'],
    ['kind', 'text'],
    ['source', 'text'],
    ['state', 'text'],
    ['raw', 'jsonb'],
    ['reason', 'text'],
    ['suggested', 'jsonb'],
  ),
  declarations: cols(['ended_at', 'timestamptz']),
};

const NAME = /^[a-z][a-z0-9_]*$/;

/** A lower snake_case name from the constants above, bound as a text parameter. */
export function nameLiteral(name: string): SQL {
  if (!NAME.test(name)) {
    throw new RangeError('A loader name is lower snake_case.');
  }
  return sql`${name}::text`;
}

/** True when `table` is one of the loader's tables. */
export function isLoaderTable(table: string): table is LoaderTable {
  return Object.hasOwn(LOADER_COLUMNS, table);
}

/**
 * The columns a load writes after the upsert, in the same transaction, each with its own
 * bundle_changes row whose `before` holds only these keys (T-bundle_changes):
 * PIPE-loader-completeness and PIPE-loader-field-reports. Never in LOADER_COLUMNS: the bundle
 * carries no completeness, so an upsert of it would null the label (08 B-offices).
 */
export const AFTER_UPSERT_COLUMNS: { readonly [T in RevertTable]?: readonly string[] } = {
  offices: ['completeness'],
  field_reports: ['status', 'decided_at'],
};

/** True when a revert may restore rows of `table`. */
export function isRevertTable(table: string): table is RevertTable {
  return isLoaderTable(table) || Object.hasOwn(AFTER_UPSERT_COLUMNS, table);
}

/** The columns a revert may restore on `table`: LOADER_COLUMNS, then AFTER_UPSERT_COLUMNS. */
export function revertColumnNames(table: RevertTable): string[] {
  const loaded = isLoaderTable(table) ? loaderColumnNames(table) : [];
  return [...loaded, ...(AFTER_UPSERT_COLUMNS[table] ?? [])];
}

/** True when `name` is a column the load writes after the upsert on `table`. */
export function isAfterUpsertColumn(table: RevertTable, name: string): boolean {
  return (AFTER_UPSERT_COLUMNS[table] ?? []).includes(name);
}

const SQL_TYPES: { readonly [T in ColumnType]: SQL } = {
  text: sql`text`,
  int: sql`int`,
  bigint: sql`bigint`,
  numeric: sql`numeric`,
  bool: sql`boolean`,
  date: sql`date`,
  time: sql`time`,
  timestamptz: sql`timestamptz`,
  jsonb: sql`jsonb`,
  'text[]': sql`text[]`,
  uuid: sql`uuid`,
};

/** The SQL type a ColumnType casts to. */
export function sqlType(type: ColumnType): SQL {
  return SQL_TYPES[type];
}

/** The column names of LOADER_COLUMNS[table]. */
export function loaderColumnNames(table: LoaderTable): string[] {
  return LOADER_COLUMNS[table].map((column) => column.name);
}

/** The type of a loader or key column of `table`. */
export function columnType(table: RevertTable, name: string): ColumnType {
  const found = isLoaderTable(table)
    ? LOADER_COLUMNS[table].find((column) => column.name === name)
    : undefined;
  const type = found?.type ?? TABLE_KEY_TYPES[table]?.[name] ?? KEY_COLUMN_TYPES[name];
  if (type === undefined) {
    throw new RangeError('No such loader column.');
  }
  return type;
}

/** Typed value of a staged field: (s.data ->> 'x')::<type>; jsonb as nullif(s.data -> 'x', 'null'::jsonb); text[] as
 *  case when jsonb_typeof(s.data -> 'x') = 'array' then array(select jsonb_array_elements_text(s.data -> 'x')) end. */
export function stagedValue(alias: string, field: string, type: ColumnType): SQL {
  const data = sql`${sql.identifier(alias)}.data`;
  const key = nameLiteral(field);
  if (type === 'jsonb') {
    return sql`nullif(${data} -> ${key}, 'null'::jsonb)`;
  }
  if (type === 'text[]') {
    return sql`case when jsonb_typeof(${data} -> ${key}) = 'array'
      then array(select jsonb_array_elements_text(${data} -> ${key})) end`;
  }
  return sql`(${data} ->> ${key})::${sqlType(type)}`;
}

function buildObject(alias: string, names: readonly string[], asText: boolean): SQL {
  const pairs = names.map((name) => {
    const value = sql`${sql.identifier(alias)}.${sql.identifier(name)}`;
    return sql`${nameLiteral(name)}, ${asText ? sql`${value}::text` : value}`;
  });
  return sql`jsonb_build_object(${sql.join(pairs, sql`, `)})`;
}

/** jsonb_build_object('<col>', <alias>.<col>, ...) over LOADER_COLUMNS; null::jsonb for a table with none. */
export function beforeObject(table: LoaderTable, alias: string): SQL {
  const names = loaderColumnNames(table);
  return names.length === 0 ? sql`null::jsonb` : buildObject(alias, names, false);
}

/**
 * `beforeObject` without the columns whose value stays: those equal to `incoming(name)`, the value the
 * load is about to write, and those it gives as null (a key column, which never changes).
 */
export function changedBeforeObject(
  table: LoaderTable,
  alias: string,
  incoming: (name: string) => SQL | null,
): SQL {
  const same = loaderColumnNames(table).map((name) => {
    const next = incoming(name);
    return next === null
      ? nameLiteral(name)
      : sql`case when ${sql.identifier(alias)}.${sql.identifier(name)} is not distinct from ${next}
          then ${nameLiteral(name)} end`;
  });
  return sql`(${beforeObject(table, alias)} - array_remove(array[${sql.join(same, sql`, `)}]::text[], null))`;
}

/** jsonb_build_object over KEY_COLUMNS, values cast to text. */
export function rowKeyObject(table: LoaderTable, alias: string): SQL {
  return buildObject(alias, KEY_COLUMNS[table], true);
}

/** `<left>.<key> = <right>.<key> and ...` over KEY_COLUMNS. */
export function keyMatch(table: LoaderTable, left: string, right: string): SQL {
  return sql.join(
    KEY_COLUMNS[table].map(
      (key) =>
        sql`${sql.identifier(left)}.${sql.identifier(key)} = ${sql.identifier(right)}.${sql.identifier(key)}`,
    ),
    sql` and `,
  );
}

/** `<alias>.<key> = (<change>.row_key ->> '<key>')::<type> and ...` over KEY_COLUMNS. */
export function rowKeyMatch(table: RevertTable, alias: string, change: string): SQL {
  return sql.join(
    KEY_COLUMNS[table].map(
      (key) =>
        sql`${sql.identifier(alias)}.${sql.identifier(key)} = (${sql.identifier(change)}.row_key ->> ${nameLiteral(key)})::${sqlType(columnType(table, key))}`,
    ),
    sql` and `,
  );
}
