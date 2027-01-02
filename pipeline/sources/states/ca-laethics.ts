// Los Angeles City Ethics Commission (PIPE-money-state): the `ca-laethics` funding adapter of the
// local scope CA-LAC, reading the Commission's campaign contributions dataset on data.lacity.org
// through SoQL. A row is one Form 460 receipt of a committee with the committee's id and type, its
// candidate, the office sought (`seat_desc`, with its council or school board district) and the
// election the committee was formed for.
//
// The dataset files no contributor class: no entity code is published, so every contribution is
// `unclassified` (R3): its dollars count in the filer's total only and nobody is named. The adapter
// therefore never requests a contributor's or an intermediary's column, nor the memo or the
// description; it asks the server for sums per committee, election, statement and schedule, with
// no name, place, employer or occupation in any request (12b invariant 6; INV-75). Schedules A
// (monetary) and C (non-monetary, D-1057) are contributions; B (loans) and I (miscellaneous
// increases to cash) are dropped by reason, and so is a receipt whose amount is not above zero.
//
// The City elects its offices with a separate controlled committee for the primary and for the
// general election: a candidate's committees for one office and one election year are one filer,
// whose id is its first committee's id and the year. The Commission publishes no statement totals
// as open data, so every person cycle reads `no_second_source` (D-944), and a statement's own page
// is on a host the scope does not list, so every row links to the scope's search page (D-583).
// Every request is streamed through the fetcher and parsed in memory; nothing is stored.
import type { Readable } from 'node:stream';
import { loadSources } from '../../lib/data-files.ts';
import type { StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
} from '../../money/state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateExpenditureTotal,
  StateFiler,
  StateMoneyAdapter,
  StateWindow,
} from '../../money/state/types.ts';

export const LAC_CF_DATASET = 'ca-laethics-cf';
export const LAC_EXP_DATASET = 'ca-laethics-expenditures';
export const LAC_STMTS_DATASET = 'ca-laethics-statements';
export const SOURCE_IDS = [LAC_CF_DATASET, LAC_EXP_DATASET, LAC_STMTS_DATASET] as const;
export const LAC_SCOPE = 'CA-LAC';

export const LAC_CF_ID = 'm6g2-gc6c';
export const LAC_CF = 'https://data.lacity.org/resource/m6g2-gc6c.json';
export const LAC_METADATA = 'https://data.lacity.org/api/views/m6g2-gc6c.json';

export const LAC_EXP_ID = '5mrt-4zhe';
export const LAC_EXP = 'https://data.lacity.org/resource/5mrt-4zhe.json';
export const LAC_EXP_METADATA = 'https://data.lacity.org/api/views/5mrt-4zhe.json';

export const LAC_STMTS_ID = 'br3a-db9a';
export const LAC_STMTS = 'https://data.lacity.org/resource/br3a-db9a.json';
export const LAC_STMTS_METADATA = 'https://data.lacity.org/api/views/br3a-db9a.json';

/** SoQL `$limit` per request. */
export const SOCRATA_PAGE_ROWS = 50_000;
/** Committee ids per `$where ... in(...)` of the sums query. */
export const COMMITTEE_CHUNK = 50;
export const LAC_RESPONSE_MAX_BYTES = 64 * 1024 * 1024;

const COMMITTEE_ID = /^[0-9]{1,10}$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;

// ---------------------------------------------------------------------------------------------
// The committees and offices read

/** The committee type of a candidate's controlled committee; every other committee is not a filer. */
export const LAC_CANDIDATE_COMMITTEE = 'C';

/** The B-jurisdictions names of the two jurisdictions whose offices the dataset files. */
export const LAC_CITY = 'Los Angeles city';
export const LAC_SCHOOL_DISTRICT = 'Los Angeles Unified School District';

/** The office texts (`seat_desc`) of an office with no district, each with its office type. */
export const LAC_CITYWIDE_OFFICES: Readonly<Record<string, string>> = {
  Mayor: 'mayor',
  'City Attorney': 'city-officer',
  'City Controller': 'city-officer',
};
const CITYWIDE: ReadonlyMap<string, string> = new Map(
  Object.entries(LAC_CITYWIDE_OFFICES).map(([text, type]) => [text.toUpperCase(), type]),
);

/** The office texts of a district seat: `<text> - District <n>`, each with its office type and jurisdiction. */
export const LAC_DISTRICT_OFFICES: Readonly<
  Record<string, { readonly officeTypeId: string; readonly jurisdictionName: string }>
> = {
  'City Council Member': { officeTypeId: 'city-council', jurisdictionName: LAC_CITY },
  'LAUSD Board Member': { officeTypeId: 'school-board', jurisdictionName: LAC_SCHOOL_DISTRICT },
};
const BY_DISTRICT: ReadonlyMap<string, { officeTypeId: string; jurisdictionName: string }> =
  new Map(
    Object.entries(LAC_DISTRICT_OFFICES).map(([text, office]) => [text.toUpperCase(), office]),
  );
const DISTRICT_SEAT = /^(.+?)\s*-\s*DISTRICT\s+0*([1-9][0-9]?)$/u;

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/**
 * The local office an office text names: its office type, its jurisdiction's name and its district
 * (null for a citywide office); null for any other text. The dataset files no jurisdiction column:
 * the jurisdiction is the office's own.
 */
export function laLocalOfficeOf(
  officeText: string | null,
): { officeTypeId: string; jurisdictionName: string; district: string | null } | null {
  if (officeText === null) {
    return null;
  }
  const text = oneSpace(officeText).toUpperCase();
  const citywide = CITYWIDE.get(text);
  if (citywide !== undefined) {
    return { officeTypeId: citywide, jurisdictionName: LAC_CITY, district: null };
  }
  const seat = DISTRICT_SEAT.exec(text);
  const office = seat === null ? undefined : BY_DISTRICT.get(seat[1] ?? '');
  return office === undefined || seat === null
    ? null
    : { ...office, district: String(Number(seat[2])) };
}

// ---------------------------------------------------------------------------------------------
// The receipts (R3: by the filed schedule only)

/** The one class every row takes: the dataset files none, so its dollars count in the total only. */
export const LAC_UNCLASSIFIED = 'UNCLASSIFIED';
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  [LAC_UNCLASSIFIED]: 'unclassified',
};

/** Form 460 schedules of contributions received: A monetary, C non-monetary (D-1057). */
export const LAC_CONTRIBUTION_SCHEDULES = ['A', 'C'] as const;
/** Form 460 receipt schedules that are not contributions, by the reason each is dropped. */
export const LAC_NOT_CONTRIBUTION: Readonly<Record<string, string>> = {
  B: 'loan',
  I: 'other_receipt',
};

// ---------------------------------------------------------------------------------------------
// The columns each query names. Nothing else is ever requested.

/** The filer list: one group per committee, candidate spelling, office and election. */
export const FILER_GROUP = [
  'cmt_id',
  'cand_name',
  'seat_desc',
  'dist_num',
  'election_date',
] as const;
export const FILER_SELECT = [...FILER_GROUP, 'count(*) AS row_count'] as const;

/** The receipts: server sums per committee, election, statement, schedule and sign. */
export const SUM_GROUP = [
  'cmt_id',
  'election_date',
  'per_end_date',
  'schedule',
  'positive',
] as const;
export const SUM_SELECT = [
  'cmt_id',
  'election_date',
  'per_end_date',
  'schedule',
  'con_amount > 0 AS positive',
  'sum(con_amount) AS amount_sum',
  'count(*) AS row_count',
  'max(con_date) AS last_date',
] as const;

/** Columns a query filters on without selecting them. */
const WHERE_COLUMNS = ['cmt_type'] as const;

/** The dataset column a select item reads: `sum(con_amount) AS amount_sum` reads `con_amount`. */
function columnOf(item: string): string {
  const inner = /^[a-z_]+\(([a-z_*]+)\)/u.exec(item);
  if (inner !== null) {
    return inner[1] === '*' ? '' : (inner[1] ?? '');
  }
  return item.split(' ')[0] ?? item;
}

/** Every column of the contributions dataset this adapter names in a query. */
export const LAC_COLUMNS: readonly string[] = [
  ...new Set(
    [...FILER_SELECT, ...SUM_SELECT, ...WHERE_COLUMNS]
      .map(columnOf)
      .filter((column) => column !== ''),
  ),
];

/** Expenditure sums per committee, statement period, expenditure type, and sign (zero payee PII). */
export const EXP_SUM_GROUP = [
  'cmt_id',
  'per_beg_date',
  'per_end_date',
  'exp_type',
  'positive',
] as const;
export const EXP_SUM_SELECT = [
  'cmt_id',
  'per_beg_date',
  'per_end_date',
  'exp_type',
  'exp_amount > 0 AS positive',
  'sum(exp_amount) AS amount_sum',
  'count(*) AS row_count',
  'max(exp_date) AS last_date',
] as const;
const EXP_WHERE_COLUMNS = ['cmt_type', 'seat_desc'] as const;

/** Every column of `5mrt-4zhe` (Campaign Expenditures) this adapter names in a query. */
export const LAC_EXP_COLUMNS: readonly string[] = [
  ...new Set(
    [...EXP_SUM_SELECT, ...EXP_WHERE_COLUMNS].map(columnOf).filter((column) => column !== ''),
  ),
];

/** Payee/intermediary PII columns never requested from `5mrt-4zhe`. */
export const LAC_EXP_NEVER_READ = [
  'payee_name',
  'payee_fname',
  'payee_lname',
  'payee_addr_cty',
  'payee_addr_st',
  'payee_addr_zip',
  'int_name',
  'memo',
  'exp_desc',
] as const;

/** Filed statement columns requested from `br3a-db9a` (zero personal contact info). */
export const STMT_SELECT = [
  'cmt_id',
  'cmt_type_desc',
  'filing_type_desc',
  'period_from_date',
  'period_to_date',
  'election_date',
  'primary_general_flg',
  'stmt_link',
] as const;

/** Every column of `br3a-db9a` (Campaign Statements Filed) this adapter names in a query. */
export const LAC_STMT_COLUMNS: readonly string[] = [...STMT_SELECT];

/** The `cmt_type_desc` value of a candidate committee in `br3a-db9a`. */
export const LAC_STMT_CANDIDATE_TYPE = 'Candidate';

// ---------------------------------------------------------------------------------------------
// Errors

/** A column this adapter selects is missing from the dataset's metadata or its recorded fields. */
export class CaLaethicsFieldsChanged extends Error {
  override readonly name = 'CaLaethicsFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

export type CaLaethicsFailure =
  | 'window_rule_unsupported'
  | 'response_too_large'
  | 'response_invalid'
  | 'request_failed'
  | 'amount_format'
  | 'committee_id_invalid';

/** The adapter cannot go on; the run fails the scope. The message names the reason, never a value. */
export class CaLaethicsError extends Error {
  override readonly name = 'CaLaethicsError';
  readonly reason: CaLaethicsFailure;

  constructor(reason: CaLaethicsFailure, detail = '') {
    super(detail === '' ? reason : `${reason}: ${detail}`);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

/**
 * Local people are tried on jurisdiction_office_full_name, then full_name (PIPE-money-state step
 * 2); the dataset files no legislative or statewide office. Every proposal waits for the owner's
 * review (D-583 item 2).
 */
export const caLaethicsProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['jurisdiction_office_full_name', 'full_name'],
  chamberOf: () => null,
  statewideOfficeOf: () => null,
  localOfficeOf: (officeText) => laLocalOfficeOf(officeText),
  termYears: null,
  // The dataset holds each statement as last filed: no amendment is a separate row.
  duplicateRule: 'none',
  // A statement's page is on a host the scope does not list: every row links to state_site_url.
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['LOS ANGELES', 'LA', 'LAUSD'],
  datasets: [LAC_CF_DATASET, LAC_EXP_DATASET, LAC_STMTS_DATASET],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

/** `<base>?<params>`, every value encoded by URLSearchParams. */
export function buildSoqlUrl(base: string, params: Readonly<Record<string, string>>): string {
  return `${base}?${new URLSearchParams(params).toString()}`;
}

function quoted(values: readonly string[]): string {
  return values.map((value) => `'${value.replace(/'/gu, "''")}'`).join(',');
}

/** A SoQL list of committee ids, each checked first. */
function committeeList(ids: readonly string[]): string {
  for (const id of ids) {
    if (!COMMITTEE_ID.test(id)) {
      throw new CaLaethicsError('committee_id_invalid');
    }
  }
  return quoted(ids);
}

/** The SoQL condition of the elections of `from` to `to`, whole years. */
export function electionYearsWhere(from: number, to: number): string {
  return `election_date between '${String(from)}-01-01T00:00:00.000' and '${String(to)}-12-31T23:59:59.999'`;
}

/** A candidate's committees with a filed office: every query reads only these. */
export const CANDIDATE_WHERE = `cmt_type=${quoted([LAC_CANDIDATE_COMMITTEE])} AND seat_desc IS NOT NULL`;

function text(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'boolean') {
    return String(value);
  }
  return null;
}

function asRecord(row: unknown): Record<string, unknown> | null {
  return typeof row === 'object' && row !== null && !Array.isArray(row)
    ? (row as Record<string, unknown>)
    : null;
}

/** The first ten characters of a floating timestamp, when they are a real calendar date. */
export function dateOf(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const head = value.slice(0, 10);
  const match = ISO_DATE.exec(head);
  if (match === null) {
    return null;
  }
  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return month >= 1 && month <= 12 && day >= 1 && day <= days ? head : null;
}

/** A decimal string with at most two decimals once trailing zeros are removed; null otherwise. */
export function cleanAmount(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const match = /^([+-]?\d+)(?:\.(\d*))?$/u.exec(value.trim());
  if (match === null) {
    return null;
  }
  const fraction = (match[2] ?? '').replace(/0+$/u, '');
  if (fraction.length > 2) {
    return null;
  }
  try {
    return parseCents(fraction === '' ? (match[1] ?? '') : `${match[1] ?? ''}.${fraction}`);
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

function rowCount(row: Record<string, unknown>): number {
  const count = text(row, 'row_count');
  return count !== null && /^[0-9]{1,12}$/u.test(count) ? Number(count) : 0;
}

/** A candidate's name as compared across committees: one space, none before a comma, upper case. */
export function candidateKey(name: string): string {
  return oneSpace(name).replace(/\s+,/gu, ',').toUpperCase();
}

/** A candidate's name as listed: one space, none before a comma. */
function candidateSpelling(name: string): string {
  return oneSpace(name).replace(/\s+,/gu, ',');
}

/** A statement's id: the committee's id and the statement's period end, `<cmt_id>-<YYYYMMDD>`. */
export function lacReportId(committeeId: string, periodEnd: string): string {
  return `${committeeId}-${periodEnd.replaceAll('-', '')}`;
}

// ---------------------------------------------------------------------------------------------
// The filers

/** One filer: a candidate's committees for one office in one election year. */
export type LacFiler = StateFiler & { readonly committeeIds: readonly string[] };

/**
 * The filer list's rows as filers. A row whose committee id is missing or not digits, whose
 * candidate or election date cannot be read, or whose election is after `lastYear` or before the
 * floor is dropped and counted; a row whose office text names no covered office is counted as
 * `office_not_covered` and not listed. The committees of one candidate (compared by
 * `candidateKey`), office and election year are one filer: its id is the lowest committee id and
 * the year, its name and office text the spellings with most rows (ties: byte order).
 */
export function parseFilerRows(
  rows: readonly unknown[],
  lastYear: number,
): { filers: LacFiler[]; dropped: Record<string, number> } {
  type Seen = {
    readonly year: number;
    readonly committees: Set<string>;
    readonly names: Map<string, number>;
    readonly offices: Map<string, number>;
    readonly districts: Map<string, number>;
  };
  const dropped: Record<string, number> = {};
  const groups = new Map<string, Seen>();
  for (const raw of rows) {
    const row = asRecord(raw);
    const count = row === null ? 1 : Math.max(rowCount(row), 1);
    const committeeId = row === null ? null : text(row, 'cmt_id');
    if (row === null || committeeId === null || !COMMITTEE_ID.test(committeeId)) {
      bump(dropped, 'filer_id_missing', count);
      continue;
    }
    const name = text(row, 'cand_name');
    const election = dateOf(text(row, 'election_date'));
    if (name === null || election === null) {
      bump(dropped, 'filer_invalid', count);
      continue;
    }
    const year = Number(election.slice(0, 4));
    if (year < STATE_MONEY_FIRST_YEAR || year > lastYear) {
      bump(dropped, 'filer_out_of_years', count);
      continue;
    }
    const officeText = text(row, 'seat_desc');
    const office = laLocalOfficeOf(officeText);
    if (office === null || officeText === null) {
      bump(dropped, 'office_not_covered', count);
      continue;
    }
    const key = `${candidateKey(name)}\u0000${office.officeTypeId}\u0000${office.jurisdictionName}\u0000${office.district ?? ''}\u0000${oneSpace(officeText).toUpperCase()}\u0000${String(year)}`;
    let seen = groups.get(key);
    if (seen === undefined) {
      seen = {
        year,
        committees: new Set(),
        names: new Map(),
        offices: new Map(),
        districts: new Map(),
      };
      groups.set(key, seen);
    }
    seen.committees.add(committeeId);
    const spelling = candidateSpelling(name);
    seen.names.set(spelling, (seen.names.get(spelling) ?? 0) + count);
    const officeSpelling = oneSpace(officeText);
    seen.offices.set(officeSpelling, (seen.offices.get(officeSpelling) ?? 0) + count);
    const district = text(row, 'dist_num');
    if (district !== null) {
      seen.districts.set(district, (seen.districts.get(district) ?? 0) + count);
    }
  }
  const most = (counts: ReadonlyMap<string, number>): string | null => {
    let chosen: { value: string; rows: number } | null = null;
    for (const [value, rows] of [...counts].sort(([a], [b]) => byteOrder(a, b))) {
      if (chosen === null || rows > chosen.rows) chosen = { value, rows };
    }
    return chosen?.value ?? null;
  };
  const filers: LacFiler[] = [];
  for (const seen of groups.values()) {
    const committeeIds = [...seen.committees].sort(
      (a, b) => Number(a) - Number(b) || byteOrder(a, b),
    );
    const first = committeeIds[0];
    const candidateName = most(seen.names);
    if (first === undefined || candidateName === null) continue;
    filers.push({
      filerId: `${first}-${String(seen.year)}`,
      officeText: most(seen.offices),
      district: most(seen.districts),
      candidateName,
      electionYear: seen.year,
      jurisdictionText: null,
      committeeIds,
    });
  }
  return { filers: filers.sort((a, b) => byteOrder(a.filerId, b.filerId)), dropped };
}

// ---------------------------------------------------------------------------------------------
// The receipts

/** One statement's sum of one schedule, as the reading function leaves it: no name, no text. */
export type LacPart = {
  readonly filerId: string;
  readonly reportId: string;
  readonly date: string;
  readonly amountCents: number;
};

/**
 * The server sums of one page as parts of the filers' totals. A sum of a schedule that is not a
 * contribution, of receipts not above zero (`zero_amount` when it is zero, else `refund`), or of a committee and election no filer of `filerOf`
 * holds is dropped and counted by its rows; a sum whose statement or schedule cannot be read is
 * dropped as `row_invalid`. A part is dated by its latest receipt when that date is real and not
 * after the statement's period end, else by the period end. A sum that is not whole cents throws
 * amount_format.
 */
export function parseSumRows(
  rows: readonly unknown[],
  filerOf: (committeeId: string, year: number) => string | null,
): { parts: LacPart[]; dropped: Record<string, number> } {
  const parts: LacPart[] = [];
  const dropped: Record<string, number> = {};
  for (const raw of rows) {
    const row = asRecord(raw);
    const count = row === null ? 1 : Math.max(rowCount(row), 1);
    const committeeId = row === null ? null : text(row, 'cmt_id');
    const schedule = row === null ? null : text(row, 'schedule');
    const election = row === null ? null : dateOf(text(row, 'election_date'));
    const periodEnd = row === null ? null : dateOf(text(row, 'per_end_date'));
    if (
      row === null ||
      committeeId === null ||
      !COMMITTEE_ID.test(committeeId) ||
      schedule === null ||
      election === null
    ) {
      bump(dropped, 'row_invalid', count);
      continue;
    }
    const notContribution = Object.hasOwn(LAC_NOT_CONTRIBUTION, schedule)
      ? LAC_NOT_CONTRIBUTION[schedule]
      : undefined;
    if (notContribution !== undefined) {
      bump(dropped, notContribution, count);
      continue;
    }
    if (!(LAC_CONTRIBUTION_SCHEDULES as readonly string[]).includes(schedule)) {
      bump(dropped, 'schedule_other', count);
      continue;
    }
    const positive = text(row, 'positive');
    if (positive === 'false') {
      // A statement's empty unitemised line is a zero; a returned contribution is below zero.
      bump(dropped, cleanAmount(text(row, 'amount_sum')) === 0 ? 'zero_amount' : 'refund', count);
      continue;
    }
    if (positive !== 'true' || periodEnd === null) {
      bump(dropped, 'row_invalid', count);
      continue;
    }
    const filerId = filerOf(committeeId, Number(election.slice(0, 4)));
    if (filerId === null) {
      bump(dropped, 'filer_not_listed', count);
      continue;
    }
    const sum = text(row, 'amount_sum');
    const amountCents = cleanAmount(sum);
    if (amountCents === null) {
      throw new CaLaethicsError('amount_format');
    }
    const last = dateOf(text(row, 'last_date'));
    parts.push({
      filerId,
      reportId: lacReportId(committeeId, periodEnd),
      date: last !== null && last <= periodEnd ? last : periodEnd,
      amountCents,
    });
  }
  return { parts, dropped };
}

/** The unclassified totals of `parts`: one per filer, named by nobody. */
export function totalsOf(
  parts: readonly LacPart[],
  tally: CategoryCentsTally,
): StateContributionRow[] {
  const sums = new IndividualSums(tally, byteOrder);
  for (const part of parts) {
    sums.add({
      ...part,
      contributorClass: LAC_UNCLASSIFIED,
      category: NO_CATEGORY,
      classified: false,
      contributor: null,
      counted: false,
    });
  }
  return sums.rows();
}

// ---------------------------------------------------------------------------------------------
// Expenditures (`5mrt-4zhe`) and Filed Statements (`br3a-db9a`)

/** Classifies a Form 460 `exp_type` label into either an included expenditure or a drop reason. */
export function classifyLaExpenditureType(
  expType: string | null,
): { readonly kind: 'expenditure' } | { readonly kind: 'drop'; readonly reason: string } {
  if (expType === null) return { kind: 'drop', reason: 'exp_type_other' };
  const upper = oneSpace(expType).toUpperCase();
  if (upper.includes('SCHEDULE E') || upper.includes('SCHEDULE G')) {
    return { kind: 'expenditure' };
  }
  if (upper.includes('SCHEDULE F')) return { kind: 'drop', reason: 'debt_incurred' };
  if (upper.includes('SCHEDULE H')) return { kind: 'drop', reason: 'loan_made' };
  if (upper.includes('SCHEDULE D')) return { kind: 'drop', reason: 'contribution_other_committee' };
  return { kind: 'drop', reason: 'exp_type_other' };
}

/**
 * Parses server-grouped expenditure sums from `5mrt-4zhe` into per-statement `StateExpenditureTotal`
 * rows (aggregating Schedule E and Schedule G payments per committee and statement period end).
 * Never reads payee names, addresses, intermediary names, memos, or descriptions.
 */
export function parseExpenditureSumRows(
  rows: readonly unknown[],
  filerOf: (committeeId: string) => string | null,
): { totals: StateExpenditureTotal[]; dropped: Record<string, number> } {
  const dropped: Record<string, number> = {};
  const byReport = new Map<
    string,
    {
      readonly filerId: string;
      readonly reportId: string;
      readonly periodTo: string;
      totalCents: number;
    }
  >();
  for (const raw of rows) {
    const row = asRecord(raw);
    const count = row === null ? 1 : Math.max(rowCount(row), 1);
    const committeeId = row === null ? null : text(row, 'cmt_id');
    const periodEnd = row === null ? null : dateOf(text(row, 'per_end_date'));
    const expType = row === null ? null : text(row, 'exp_type');
    if (
      row === null ||
      committeeId === null ||
      !COMMITTEE_ID.test(committeeId) ||
      periodEnd === null
    ) {
      bump(dropped, 'exp_row_invalid', count);
      continue;
    }
    const kind = classifyLaExpenditureType(expType);
    if (kind.kind === 'drop') {
      bump(dropped, kind.reason, count);
      continue;
    }
    const positive = text(row, 'positive');
    if (positive === 'false') {
      bump(
        dropped,
        cleanAmount(text(row, 'amount_sum')) === 0 ? 'zero_amount' : 'exp_refund',
        count,
      );
      continue;
    }
    if (positive !== 'true') {
      bump(dropped, 'exp_row_invalid', count);
      continue;
    }
    const filerId = filerOf(committeeId);
    if (filerId === null) {
      bump(dropped, 'filer_not_listed', count);
      continue;
    }
    const amountCents = cleanAmount(text(row, 'amount_sum'));
    if (amountCents === null) {
      throw new CaLaethicsError('amount_format');
    }
    const reportId = lacReportId(committeeId, periodEnd);
    const key = `${filerId}\u0000${reportId}`;
    const existing = byReport.get(key);
    if (existing === undefined) {
      byReport.set(key, { filerId, reportId, periodTo: periodEnd, totalCents: amountCents });
    } else {
      existing.totalCents += amountCents;
    }
  }
  const totals: StateExpenditureTotal[] = [...byReport.values()]
    .map((entry) => ({
      filerId: entry.filerId,
      reportId: entry.reportId,
      periodTo: entry.periodTo,
      totalCents: entry.totalCents,
    }))
    .sort((a, b) => byteOrder(a.filerId, b.filerId) || byteOrder(a.reportId, b.reportId));
  return { totals, dropped };
}

/** One filed Form 460 campaign statement from `br3a-db9a`. */
export type LacFiledStatement = {
  readonly filerId: string;
  readonly reportId: string;
  readonly committeeId: string;
  readonly filingType: string | null;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly electionDate: string;
  readonly primaryGeneralFlag: string | null;
  readonly statementUrl: string | null;
};

function statementLinkOf(value: unknown): string | null {
  const candidate =
    typeof value === 'string'
      ? value.trim()
      : typeof value === 'object' && value !== null && !Array.isArray(value)
        ? text(value as Record<string, unknown>, 'url')
        : null;
  if (candidate === null) return null;
  return candidate.startsWith('https://') ? candidate : null;
}

/**
 * Parses candidate campaign statement records from `br3a-db9a`. Keeps Candidate committee filings
 * matched to a known filer and deduplicates repeated rows for the same `(filerId, reportId)`
 * deterministically.
 */
export function parseStatementRows(
  rows: readonly unknown[],
  filerOf: (committeeId: string, year: number) => string | null,
): { statements: LacFiledStatement[]; dropped: Record<string, number> } {
  const dropped: Record<string, number> = {};
  const byReport = new Map<string, LacFiledStatement>();
  for (const raw of rows) {
    const row = asRecord(raw);
    const committeeId = row === null ? null : text(row, 'cmt_id');
    const cmtTypeDesc = row === null ? null : text(row, 'cmt_type_desc');
    const periodFrom = row === null ? null : dateOf(text(row, 'period_from_date'));
    const periodTo = row === null ? null : dateOf(text(row, 'period_to_date'));
    const electionDate = row === null ? null : dateOf(text(row, 'election_date'));
    if (
      row === null ||
      committeeId === null ||
      !COMMITTEE_ID.test(committeeId) ||
      periodFrom === null ||
      periodTo === null ||
      periodTo < periodFrom ||
      electionDate === null
    ) {
      bump(dropped, 'stmt_invalid');
      continue;
    }
    if (cmtTypeDesc !== null && oneSpace(cmtTypeDesc).toUpperCase() !== 'CANDIDATE') {
      bump(dropped, 'stmt_not_candidate');
      continue;
    }
    const filerId = filerOf(committeeId, Number(electionDate.slice(0, 4)));
    if (filerId === null) {
      bump(dropped, 'filer_not_listed');
      continue;
    }
    const reportId = lacReportId(committeeId, periodTo);
    const key = `${filerId}\u0000${reportId}`;
    const statement: LacFiledStatement = {
      filerId,
      reportId,
      committeeId,
      filingType: text(row, 'filing_type_desc'),
      periodFrom,
      periodTo,
      electionDate,
      primaryGeneralFlag: text(row, 'primary_general_flg'),
      statementUrl: statementLinkOf(row['stmt_link']),
    };
    const existing = byReport.get(key);
    if (
      existing === undefined ||
      (existing.statementUrl === null && statement.statementUrl !== null) ||
      (statement.statementUrl !== null &&
        existing.statementUrl !== null &&
        byteOrder(statement.statementUrl, existing.statementUrl) > 0)
    ) {
      byReport.set(key, statement);
    }
  }
  const statements = [...byReport.values()].sort(
    (a, b) => byteOrder(a.filerId, b.filerId) || byteOrder(a.reportId, b.reportId),
  );
  return { statements, dropped };
}

// ---------------------------------------------------------------------------------------------
// Fetching

/** The UTC date of an HTTP date header; null when absent or unreadable. */
function headerDate(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

async function readCapped(body: Readable): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    bytes += buffer.length;
    if (bytes > LAC_RESPONSE_MAX_BYTES) {
      body.destroy();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function refused(result: Exclude<StreamResult, { kind: 'streamed' }>): CaLaethicsError {
  const why =
    result.kind === 'disallowed'
      ? result.reason
      : result.kind === 'error'
        ? result.reason
        : result.kind;
  return new CaLaethicsError(
    result.kind === 'error' && result.reason === 'too_large'
      ? 'response_too_large'
      : 'request_failed',
    why,
  );
}

/** Streams one request and parses its JSON; nothing is cached or written. */
async function streamJson(
  ctx: RunContext,
  url: string,
): Promise<{ json: unknown; lastModified: string | null }> {
  const got: { json: unknown; lastModified: string | null; tooLarge: boolean; bad: boolean } = {
    json: undefined,
    lastModified: null,
    tooLarge: false,
    bad: false,
  };
  const result = await ctx.fetcher.stream({ url, class: 'api' }, async (body, meta) => {
    got.lastModified = meta.lastModified;
    const bytes = await readCapped(body);
    if (bytes === null) {
      got.tooLarge = true;
      return 'abort';
    }
    try {
      got.json = JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      got.bad = true;
    }
    return 'done';
  });
  if (got.tooLarge) {
    throw new CaLaethicsError('response_too_large');
  }
  if (result.kind !== 'streamed') {
    throw refused(result);
  }
  if (result.status < 200 || result.status > 299) {
    throw new CaLaethicsError('request_failed', `status ${String(result.status)}`);
  }
  if (got.bad || got.json === undefined) {
    throw new CaLaethicsError('response_invalid', 'not JSON');
  }
  return { json: got.json, lastModified: got.lastModified };
}

/** A dataset's recorded `fields` list in data/sources.yaml, or null when its entry has none. */
async function recordedFieldsFor(datasetId: string): Promise<readonly string[] | null> {
  const sources = await loadSources();
  return sources.find((entry) => entry.id === datasetId)?.fields ?? null;
}

export type CaLaethicsAdapterOptions = {
  /** The contributions dataset's recorded `fields` list; read from data/sources.yaml when absent. */
  readonly recordedFields?: () => Promise<readonly string[] | null>;
  /** The expenditures dataset's recorded `fields` list; read from data/sources.yaml when absent. */
  readonly recordedExpenditureFields?: () => Promise<readonly string[] | null>;
  /** The statements dataset's recorded `fields` list; read from data/sources.yaml when absent. */
  readonly recordedStatementFields?: () => Promise<readonly string[] | null>;
  /** The run's classifier pass: nothing of the dataset reaches it, as no class is filed. */
  readonly classifier?: StateClassifier;
};

export type CaLaethicsAdapter = StateMoneyAdapter & {
  filedStatements(ctx: RunContext, window: StateWindow): AsyncIterable<LacFiledStatement>;
  report(): AdapterReport;
};

/** One fresh `ca-laethics` adapter: it remembers its field checks, its filers and its counts. */
export function createCaLaethicsAdapter(options: CaLaethicsAdapterOptions = {}): CaLaethicsAdapter {
  const loadFields = options.recordedFields ?? (() => recordedFieldsFor(LAC_CF_DATASET));
  const loadExpFields =
    options.recordedExpenditureFields ?? (() => recordedFieldsFor(LAC_EXP_DATASET));
  const loadStmtFields =
    options.recordedStatementFields ?? (() => recordedFieldsFor(LAC_STMTS_DATASET));
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let fieldsChecked: Promise<void> | null = null;
  let expFieldsChecked: Promise<void> | null = null;
  let stmtFieldsChecked: Promise<void> | null = null;
  let filerList: Promise<LacFiler[]> | null = null;
  let today: string | null = null;
  let edition: string | null | undefined;
  let expEdition: string | null | undefined;
  let stmtEdition: string | null | undefined;
  let rowsRead = 0;
  let requests = 0;

  const addDropped = (counts: Readonly<Record<string, number>>): void => {
    for (const [reason, count] of Object.entries(counts)) bump(dropped, reason, count);
  };

  const request = async (
    ctx: RunContext,
    url: string,
    dataset: 'cf' | 'exp' | 'stmts' | null,
  ): Promise<unknown> => {
    today = ctx.today;
    requests += 1;
    const answer = await streamJson(ctx, url);
    if (dataset === 'cf' && edition === undefined) {
      edition = headerDate(answer.lastModified);
    } else if (dataset === 'exp' && expEdition === undefined) {
      expEdition = headerDate(answer.lastModified);
    } else if (dataset === 'stmts' && stmtEdition === undefined) {
      stmtEdition = headerDate(answer.lastModified);
    }
    return answer.json;
  };

  const verifyMetadataFields = async (
    ctx: RunContext,
    spec: {
      readonly socrataId: string;
      readonly metadataUrl: string;
      readonly requiredColumns: readonly string[];
      readonly loadRecorded: () => Promise<readonly string[] | null>;
    },
  ): Promise<void> => {
    const listed = await spec.loadRecorded();
    const json = asRecord(await request(ctx, spec.metadataUrl, null));
    const columns = json?.['columns'];
    if (!Array.isArray(columns)) {
      throw new CaLaethicsError('response_invalid', `${spec.socrataId} metadata`);
    }
    const present = new Set(
      columns
        .map((column) => asRecord(column)?.['fieldName'])
        .filter((name): name is string => typeof name === 'string'),
    );
    if (listed === null) {
      bump(dropped, 'fields_unrecorded');
    }
    const recorded = listed === null ? null : new Set(listed);
    for (const column of spec.requiredColumns) {
      if (!present.has(column) || (recorded !== null && !recorded.has(column))) {
        throw new CaLaethicsFieldsChanged(spec.socrataId, column);
      }
    }
  };

  const ensureFields = (ctx: RunContext): Promise<void> => {
    fieldsChecked ??= verifyMetadataFields(ctx, {
      socrataId: LAC_CF_ID,
      metadataUrl: LAC_METADATA,
      requiredColumns: LAC_COLUMNS,
      loadRecorded: loadFields,
    });
    return fieldsChecked;
  };

  const ensureExpFields = (ctx: RunContext): Promise<void> => {
    expFieldsChecked ??= verifyMetadataFields(ctx, {
      socrataId: LAC_EXP_ID,
      metadataUrl: LAC_EXP_METADATA,
      requiredColumns: LAC_EXP_COLUMNS,
      loadRecorded: loadExpFields,
    });
    return expFieldsChecked;
  };

  const ensureStmtFields = (ctx: RunContext): Promise<void> => {
    stmtFieldsChecked ??= verifyMetadataFields(ctx, {
      socrataId: LAC_STMTS_ID,
      metadataUrl: LAC_STMTS_METADATA,
      requiredColumns: LAC_STMT_COLUMNS,
      loadRecorded: loadStmtFields,
    });
    return stmtFieldsChecked;
  };

  /** Every page of a query: a page of exactly SOCRATA_PAGE_ROWS rows asks for the next. */
  async function* pagesFor(
    ctx: RunContext,
    resourceUrl: string,
    dataset: 'cf' | 'exp' | 'stmts',
    params: Readonly<Record<string, string>>,
  ): AsyncIterable<unknown[]> {
    for (let offset = 0; ; offset += SOCRATA_PAGE_ROWS) {
      const json = await request(
        ctx,
        buildSoqlUrl(resourceUrl, {
          ...params,
          $limit: String(SOCRATA_PAGE_ROWS),
          $offset: String(offset),
        }),
        dataset,
      );
      if (!Array.isArray(json)) {
        throw new CaLaethicsError('response_invalid', 'not a row set');
      }
      rowsRead += json.length;
      yield json;
      if (json.length < SOCRATA_PAGE_ROWS) {
        return;
      }
    }
  }

  /**
   * The candidates' committees of every election from the floor's year to the run's year (no
   * window reaches past the run's year), as filers.
   */
  const readFilers = (ctx: RunContext): Promise<LacFiler[]> => {
    filerList ??= (async () => {
      await ensureFields(ctx);
      const lastYear = Number(ctx.today.slice(0, 4));
      const rows: unknown[] = [];
      for await (const page of pagesFor(ctx, LAC_CF, 'cf', {
        $select: FILER_SELECT.join(','),
        $where: `${CANDIDATE_WHERE} AND ${electionYearsWhere(STATE_MONEY_FIRST_YEAR, lastYear)}`,
        $group: FILER_GROUP.join(','),
        $order: FILER_GROUP.join(','),
      })) {
        for (const row of page) rows.push(row);
      }
      const parsed = parseFilerRows(rows, lastYear);
      addDropped(parsed.dropped);
      ctx.log.info('ca_laethics.filers', {
        filers: parsed.filers.length,
        not_covered: parsed.dropped['office_not_covered'] ?? 0,
        dropped: Object.values(parsed.dropped).reduce((a, b) => a + b, 0),
      });
      return parsed.filers;
    })();
    return filerList;
  };

  const windowCommittees = async (
    ctx: RunContext,
    window: StateWindow,
  ): Promise<{
    readonly year: number;
    readonly committees: readonly string[];
    readonly byCommittee: ReadonlyMap<string, string>;
    readonly byCommitteeYear: ReadonlyMap<string, string>;
  } | null> => {
    if (window.rule !== 'latest_campaign') {
      throw new CaLaethicsError('window_rule_unsupported');
    }
    const year = window.cycle;
    if (year > Number(ctx.today.slice(0, 4))) {
      return null;
    }
    const wanted = new Set(window.filerIds);
    const filers = (await readFilers(ctx)).filter(
      (filer) => wanted.has(filer.filerId) && filer.electionYear === year,
    );
    const byCommittee = new Map<string, string>();
    const byCommitteeYear = new Map<string, string>();
    for (const filer of filers) {
      for (const id of filer.committeeIds) {
        byCommittee.set(id, filer.filerId);
        byCommitteeYear.set(`${id}|${String(year)}`, filer.filerId);
      }
    }
    const committees = [...new Set(filers.flatMap((filer) => filer.committeeIds))].sort(byteOrder);
    return { year, committees, byCommittee, byCommitteeYear };
  };

  const adapter: CaLaethicsAdapter = {
    id: 'ca-laethics',
    state: 'CA',

    async *filers(ctx) {
      for (const filer of await readFilers(ctx)) {
        yield {
          filerId: filer.filerId,
          officeText: filer.officeText,
          district: filer.district,
          candidateName: filer.candidateName,
          electionYear: filer.electionYear,
          jurisdictionText: filer.jurisdictionText ?? null,
        };
      }
    },

    async *contributions(ctx, window: StateWindow) {
      const scope = await windowCommittees(ctx, window);
      if (scope === null) return;
      const filerOf = (committeeId: string, election: number): string | null =>
        scope.byCommitteeYear.get(`${committeeId}|${String(election)}`) ?? null;
      const parts: LacPart[] = [];
      for (let at = 0; at < scope.committees.length; at += COMMITTEE_CHUNK) {
        const ids = committeeList(scope.committees.slice(at, at + COMMITTEE_CHUNK));
        for await (const page of pagesFor(ctx, LAC_CF, 'cf', {
          $select: SUM_SELECT.join(','),
          $where: `${CANDIDATE_WHERE} AND cmt_id in(${ids}) AND ${electionYearsWhere(scope.year, scope.year)}`,
          $group: SUM_GROUP.join(','),
          $order: SUM_GROUP.join(','),
        })) {
          const parsed = parseSumRows(page, filerOf);
          addDropped(parsed.dropped);
          for (const part of parsed.parts) parts.push(part);
        }
      }
      yield* totalsOf(parts, tally);
    },

    async *expenditureTotals(ctx, window: StateWindow) {
      const scope = await windowCommittees(ctx, window);
      if (scope === null || scope.committees.length === 0) return;
      await ensureExpFields(ctx);
      const filerOf = (committeeId: string): string | null =>
        scope.byCommittee.get(committeeId) ?? null;
      const rawRows: unknown[] = [];
      for (let at = 0; at < scope.committees.length; at += COMMITTEE_CHUNK) {
        const ids = committeeList(scope.committees.slice(at, at + COMMITTEE_CHUNK));
        for await (const page of pagesFor(ctx, LAC_EXP, 'exp', {
          $select: EXP_SUM_SELECT.join(','),
          $where: `${CANDIDATE_WHERE} AND cmt_id in(${ids})`,
          $group: EXP_SUM_GROUP.join(','),
          $order: EXP_SUM_GROUP.join(','),
        })) {
          for (const row of page) rawRows.push(row);
        }
      }
      const parsed = parseExpenditureSumRows(rawRows, filerOf);
      addDropped(parsed.dropped);
      yield* parsed.totals;
    },

    async *filedStatements(ctx, window: StateWindow) {
      const scope = await windowCommittees(ctx, window);
      if (scope === null || scope.committees.length === 0) return;
      await ensureStmtFields(ctx);
      const filerOf = (committeeId: string, election: number): string | null =>
        scope.byCommitteeYear.get(`${committeeId}|${String(election)}`) ?? null;
      const rawRows: unknown[] = [];
      for (let at = 0; at < scope.committees.length; at += COMMITTEE_CHUNK) {
        const ids = committeeList(scope.committees.slice(at, at + COMMITTEE_CHUNK));
        for await (const page of pagesFor(ctx, LAC_STMTS, 'stmts', {
          $select: STMT_SELECT.join(','),
          $where: `cmt_type_desc=${quoted([LAC_STMT_CANDIDATE_TYPE])} AND cmt_id in(${ids}) AND ${electionYearsWhere(scope.year, scope.year)}`,
          $order: 'cmt_id,period_to_date',
        })) {
          for (const row of page) rawRows.push(row);
        }
      }
      const parsed = parseStatementRows(rawRows, filerOf);
      addDropped(parsed.dropped);
      yield* parsed.statements;
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null && edition !== undefined) {
        datasets[LAC_CF_DATASET] = {
          edition: edition ?? today,
          downloaded_on: today,
          source_url: LAC_CF,
        };
      }
      if (today !== null && expEdition !== undefined) {
        datasets[LAC_EXP_DATASET] = {
          edition: expEdition ?? today,
          downloaded_on: today,
          source_url: LAC_EXP,
        };
      }
      if (today !== null && stmtEdition !== undefined) {
        datasets[LAC_STMTS_DATASET] = {
          edition: stmtEdition ?? today,
          downloaded_on: today,
          source_url: LAC_STMTS,
        };
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved: 0,
        rowsDropped: Object.entries(dropped)
          .filter(([, count]) => count > 0)
          .sort(([a], [b]) => byteOrder(a, b))
          .map(([reason, count]) => ({ reason, count })),
        categoryCents: tally.snapshot(),
      };
    },
  };
  return adapter;
}

export const caLaethicsEntry: StateAdapterEntry = {
  id: 'ca-laethics',
  state: 'CA',
  scope: LAC_SCOPE,
  profile: caLaethicsProfile,
  create: (classifier) => createCaLaethicsAdapter({ classifier }),
};
