// San Francisco Ethics Commission (PIPE-money-state): the `ca-sfethics` funding adapter of the local
// scope CA-SF, reading the Commission's campaign finance datasets on DataSF through SoQL: the
// transactions of the committees' FPPC statements (`pitq-e56w`), the statements' summary pages
// (`9ggq-m8hp`) and the committee list (`4c8t-ngau`).
//
// The filers are the candidates' controlled committees (filer type "Candidate or Officeholder")
// with a contribution dated from the floor's year on. The Commission publishes no recipient office:
// the office a committee was formed for is read from its name as filed ("<candidate> for Supervisor
// 2024", "Re-Elect Mayor ..."), which names the office it seeks, and a committee whose name names
// no city office (a party central committee, a legal defense fund) is not listed. A candidate's
// committees for one office are one filer. The name carries no election the dataset vouches for,
// so every filer's election year is null and the window is dated (`two_year_dated`).
//
// Contributions are Form 460 Schedule A (monetary) and Schedule C (non-monetary, D-1057) rows,
// each filing at its current version only (the dataset replaces an amended filing). Named rows are
// requested only for the non-individual entity codes, and only where the row files no first name:
// an organisation's name is in the last-name column. Every other row (an individual's, a row
// whose code is blank, a non-individual row filed with a first name) is summed by the server per
// committee, code and the individual's employer and occupation, which go to the contributor
// classifier inside the parser and are dropped (12b invariant 6; D-946). No query selects a
// contributor's first name, address, ZIP code, phone, email or any intermediary or treasurer
// column. A transfer in from another committee, a returned contribution and a memo entry are
// dropped by reason. The summary page's monetary and non-monetary lines are the second source
// (D-944); a filer with a dropped transfer, return or unreadable row in the window offers none,
// since the summary counts what the rows do not. No statement has a page on a host the scope
// lists, so every row links to the scope's search page (D-583). Every request is streamed through
// the fetcher and parsed in memory; nothing is stored.
import type { Readable } from 'node:stream';
import { looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { loadSources } from '../../lib/data-files.ts';
import type { StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  organisationProposal,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import type { IndividualPart } from '../../money/state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateFiler,
  StateMoneyAdapter,
  StateSummaryRow,
  StateWindow,
} from '../../money/state/types.ts';

export const SF_CF_DATASET = 'ca-sfethics-cf';
export const SF_SUMMARY_DATASET = 'ca-sfethics-cf-summary';
export const SF_FILERS_DATASET = 'ca-sfethics-filers';
export const SOURCE_IDS = [SF_CF_DATASET, SF_SUMMARY_DATASET, SF_FILERS_DATASET] as const;
export const SF_SCOPE = 'CA-SF';

export type SfDatasetId = 'pitq-e56w' | '9ggq-m8hp' | '4c8t-ngau';
export const SF_CF_ID: SfDatasetId = 'pitq-e56w';
export const SF_SUMMARY_ID: SfDatasetId = '9ggq-m8hp';
export const SF_FILERS_ID: SfDatasetId = '4c8t-ngau';

export const SF_CF = 'https://data.sf.gov/resource/pitq-e56w.json';
export const SF_SUMMARY = 'https://data.sf.gov/resource/9ggq-m8hp.json';
export const SF_FILERS = 'https://data.sf.gov/resource/4c8t-ngau.json';
export const SF_METADATA = (datasetId: SfDatasetId): string =>
  `https://data.sf.gov/api/views/${datasetId}.json`;

/** The register entry of each dataset. */
export const SF_DATASET_SOURCE: Readonly<Record<SfDatasetId, string>> = {
  'pitq-e56w': SF_CF_DATASET,
  '9ggq-m8hp': SF_SUMMARY_DATASET,
  '4c8t-ngau': SF_FILERS_DATASET,
};
const SF_RESOURCE: Readonly<Record<SfDatasetId, string>> = {
  'pitq-e56w': SF_CF,
  '9ggq-m8hp': SF_SUMMARY,
  '4c8t-ngau': SF_FILERS,
};

/** SoQL `$limit` per request. */
export const SOCRATA_PAGE_ROWS = 50_000;
/** Committee ids per `$where ... in(...)`. */
export const COMMITTEE_CHUNK = 50;
export const SF_RESPONSE_MAX_BYTES = 64 * 1024 * 1024;

const COMMITTEE_ID = /^[0-9]{1,12}$/u;
const FILING_ID = /^[0-9]{1,12}$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;

// ---------------------------------------------------------------------------------------------
// The committees and offices read

/** The committee list's filer type of a candidate's controlled committee; no other type is a filer. */
export const SF_CANDIDATE_FILER_TYPE = 'Candidate or Officeholder';

/** The B-jurisdictions names of the jurisdictions whose offices the committees' names name. */
export const SF_CITY = 'San Francisco city';
export const SF_SCHOOL_DISTRICT = 'San Francisco Unified School District';
export const SF_COLLEGE_DISTRICT = 'City College of San Francisco';

/**
 * The office phrases a committee's name files, each with its office type and jurisdiction. A name
 * is read from its last "for" or "to" on (the office it was formed for), else whole; it names an
 * office when every phrase found in that part names one office type.
 */
export const SF_OFFICE_PHRASES: readonly {
  readonly phrase: string;
  readonly officeTypeId: string;
  readonly jurisdictionName: string;
}[] = [
  { phrase: 'BOARD OF SUPERVISORS', officeTypeId: 'city-council', jurisdictionName: SF_CITY },
  { phrase: 'SUPERVISOR', officeTypeId: 'city-council', jurisdictionName: SF_CITY },
  { phrase: 'MAYOR', officeTypeId: 'mayor', jurisdictionName: SF_CITY },
  { phrase: 'CITY ATTORNEY', officeTypeId: 'city-officer', jurisdictionName: SF_CITY },
  { phrase: 'DISTRICT ATTORNEY', officeTypeId: 'district-attorney', jurisdictionName: SF_CITY },
  { phrase: 'PUBLIC DEFENDER', officeTypeId: 'county-row-other', jurisdictionName: SF_CITY },
  { phrase: 'SHERIFF', officeTypeId: 'sheriff', jurisdictionName: SF_CITY },
  { phrase: 'ASSESSOR', officeTypeId: 'county-assessor', jurisdictionName: SF_CITY },
  { phrase: 'TREASURER', officeTypeId: 'county-treasurer', jurisdictionName: SF_CITY },
  {
    phrase: 'BOARD OF EDUCATION',
    officeTypeId: 'school-board',
    jurisdictionName: SF_SCHOOL_DISTRICT,
  },
  { phrase: 'SCHOOL BOARD', officeTypeId: 'school-board', jurisdictionName: SF_SCHOOL_DISTRICT },
  {
    phrase: 'COLLEGE BOARD',
    officeTypeId: 'community-college-board',
    jurisdictionName: SF_COLLEGE_DISTRICT,
  },
];

/** Words of a name that mark a committee as no candidate's for a city office. */
export const SF_NOT_OFFICE_PHRASES: readonly string[] = [
  'CENTRAL COMMITTEE',
  'DCCC',
  'RCCC',
  'LEGAL DEFENSE',
];

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** The compared words of a text: upper case, letters and digits, one space between words. */
function words(text: string): string {
  return ` ${oneSpace(
    text
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toUpperCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' '),
  )} `;
}

/** The part of a name that names the office: from its last FOR or TO on, else the whole name. */
function officePart(compared: string): string {
  const at = Math.max(compared.lastIndexOf(' FOR '), compared.lastIndexOf(' TO '));
  return at < 0 ? compared : compared.slice(at);
}

const SEAT = /\s(?:DISTRICT|D)\s?(\d{1,2})\s/u;

/**
 * The local office a committee's name names: its office type, its jurisdiction's name and, for a
 * supervisor's seat, the district the name gives (`District 4`, `D4`, `D-10`); null for a name
 * that names no office, two offices, or a party committee. The dataset files no jurisdiction
 * column: the jurisdiction is the office's own.
 */
export function sfLocalOfficeOf(
  officeText: string | null,
): { officeTypeId: string; jurisdictionName: string; district: string | null } | null {
  if (officeText === null) {
    return null;
  }
  const compared = words(officeText);
  if (SF_NOT_OFFICE_PHRASES.some((phrase) => compared.includes(` ${phrase} `))) {
    return null;
  }
  const part = officePart(compared);
  const found = SF_OFFICE_PHRASES.filter(({ phrase }) => part.includes(` ${phrase}`));
  const first = found[0];
  if (
    first === undefined ||
    found.some(
      (office) =>
        office.officeTypeId !== first.officeTypeId ||
        office.jurisdictionName !== first.jurisdictionName,
    )
  ) {
    return null;
  }
  // A plural ("SUPERVISORS") or a longer word is still the office; "SUPERVISORIAL" is not filed.
  const seat = first.officeTypeId === 'city-council' ? SEAT.exec(part) : null;
  return {
    officeTypeId: first.officeTypeId,
    jurisdictionName: first.jurisdictionName,
    district: seat === null ? null : String(Number(seat[1])),
  };
}

// ---------------------------------------------------------------------------------------------
// The receipts (R3: by the filed entity code only)

/**
 * The receipts' entity codes as filed (INV-76): individuals; committees, small contributor
 * committees and other entities as organisations; party committees. A row that files no code is
 * `unclassified`: its dollars count in the total only and are never named.
 */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  IND: 'individual',
  COM: 'organisation',
  OTH: 'organisation',
  SCC: 'organisation',
  PTY: 'party_caucus',
  '': 'unclassified',
};

/** The entity codes whose rows are requested by name: every filed code but an individual's. */
export const SF_NAMED_CODES = ['COM', 'OTH', 'PTY', 'SCC'] as const;

/** Form 460 schedules of contributions received: A monetary, C non-monetary (D-1057). */
export const SF_CONTRIBUTION_FORMS = ['A', 'C'] as const;

/**
 * The transaction type of a transfer in (`X`): money moved in from another committee, counted
 * where it was first given; not a contribution, so it is dropped, and the summary, which counts
 * it, is withheld for the filer.
 */
export const SF_TRANSFER_TYPE = 'X';

/**
 * The summary page's lines (Form 460, column A, this period): line 1 monetary and line 4
 * non-monetary contributions received; Schedule A line 2 and Schedule C line 2 the contributions
 * not itemised. Loans (line 2) and other receipts are never read.
 */
export const SF_SUMMARY_FORM = 'FPPC460';
export const SF_SUMMARY_CONTRIBUTIONS = ['line_1_col_a', 'line_4_col_a'] as const;
export const SF_SUMMARY_UNITEMISED = ['schedulea_line_2', 'schedulec_line_2'] as const;

// ---------------------------------------------------------------------------------------------
// The columns each query names. Nothing else is ever requested.

/** The committee list: one row per committee. */
export const FILER_SELECT = ['filer_nid', 'filer_name', 'candidate_name'] as const;
const FILER_WHERE_COLUMNS = ['filer_type'] as const;

/** The committees with a contribution in the years read. */
export const ACTIVE_SELECT = ['filer_nid', 'count(*) AS row_count'] as const;
export const ACTIVE_GROUP = ['filer_nid'] as const;

/** The named rows: non-individual codes filed with no first name only. */
export const ORG_SELECT = [
  'filer_nid',
  'filing_id_number',
  'form_type',
  'transaction_date',
  'transaction_amount_1',
  'entity_code',
  'transaction_type',
  'memo_code',
  'transaction_last_name',
] as const;

/**
 * The server sums of every other row, per committee, code, kind and sign, and an individual's
 * employer and occupation for the classifier: no name is grouped by or selected.
 */
export const SUM_GROUP = [
  'filer_nid',
  'entity_code',
  'transaction_type',
  'memo_code',
  'positive',
  'transaction_employer',
  'transaction_occupation',
] as const;
export const SUM_SELECT = [
  'filer_nid',
  'entity_code',
  'transaction_type',
  'memo_code',
  'transaction_amount_1 > 0 AS positive',
  'transaction_employer',
  'transaction_occupation',
  'sum(transaction_amount_1) AS amount_sum',
  'count(*) AS row_count',
  'max(transaction_date) AS last_date',
  'max(filing_id_number) AS last_report',
] as const;
const CF_WHERE_COLUMNS = ['filer_type', 'transaction_first_name'] as const;

/** The summary pages of the filers' Form 460 statements. */
export const SUMMARY_SELECT = [
  'filing_id_number',
  'filer_nid',
  'start_date',
  'end_date',
  ...SF_SUMMARY_CONTRIBUTIONS,
  ...SF_SUMMARY_UNITEMISED,
] as const;
const SUMMARY_WHERE_COLUMNS = ['form_type'] as const;

/** The dataset column a select item reads: `sum(transaction_amount_1) AS amount_sum` reads `transaction_amount_1`. */
function columnOf(item: string): string {
  const inner = /^[a-z_]+\(([a-z0-9_*]+)\)/u.exec(item);
  if (inner !== null) {
    return inner[1] === '*' ? '' : (inner[1] ?? '');
  }
  return item.split(' ')[0] ?? item;
}

function columnsOf(...lists: readonly (readonly string[])[]): string[] {
  return [
    ...new Set(
      lists
        .flat()
        .map(columnOf)
        .filter((column) => column !== '' && column !== 'positive'),
    ),
  ];
}

/** Every column of each dataset this adapter names in a query. */
export const SF_COLUMNS: Readonly<Record<SfDatasetId, readonly string[]>> = {
  'pitq-e56w': columnsOf(ACTIVE_SELECT, ORG_SELECT, SUM_SELECT, CF_WHERE_COLUMNS, ['form_type']),
  '9ggq-m8hp': columnsOf(SUMMARY_SELECT, SUMMARY_WHERE_COLUMNS),
  '4c8t-ngau': columnsOf(FILER_SELECT, FILER_WHERE_COLUMNS),
};

// ---------------------------------------------------------------------------------------------
// Errors

/** A column this adapter selects is missing from the dataset's metadata or its recorded fields. */
export class CaSfethicsFieldsChanged extends Error {
  override readonly name = 'CaSfethicsFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

export type CaSfethicsFailure =
  | 'window_rule_unsupported'
  | 'response_too_large'
  | 'response_invalid'
  | 'request_failed'
  | 'amount_format'
  | 'committee_id_invalid';

/** The adapter cannot go on; the run fails the scope. The message names the reason, never a value. */
export class CaSfethicsError extends Error {
  override readonly name = 'CaSfethicsError';
  readonly reason: CaSfethicsFailure;

  constructor(reason: CaSfethicsFailure, detail = '') {
    super(detail === '' ? reason : `${reason}: ${detail}`);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

/**
 * Local people are tried on jurisdiction_office_full_name, then full_name (PIPE-money-state step
 * 2); the Commission's committees seek no legislative or statewide office. Every proposal waits
 * for the owner's review (D-583 item 2).
 */
export const caSfethicsProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['jurisdiction_office_full_name', 'full_name'],
  chamberOf: () => null,
  statewideOfficeOf: () => null,
  localOfficeOf: (officeText) => sfLocalOfficeOf(officeText),
  termYears: null,
  // The dataset holds each filing at its current version: an amendment replaces the original.
  duplicateRule: 'none',
  // No statement has a page on a host the scope lists: every row links to state_site_url.
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['SAN FRANCISCO', 'SF'],
  datasets: [...SOURCE_IDS],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

/** `<base>?<params>`, every value encoded by URLSearchParams. */
export function buildSoqlUrl(base: string, params: Readonly<Record<string, string>>): string {
  return `${base}?${new URLSearchParams(params).toString()}`;
}

export function quoted(values: readonly string[]): string {
  return values.map((value) => `'${value.replace(/'/gu, "''")}'`).join(',');
}

/** A SoQL list of committee ids, each checked first. */
export function committeeList(ids: readonly string[]): string {
  for (const id of ids) {
    if (!COMMITTEE_ID.test(id)) {
      throw new CaSfethicsError('committee_id_invalid');
    }
  }
  return quoted(ids);
}

/** The SoQL condition of `column`'s dates from `from` to `to` (YYYY-MM-DD), whole days. */
export function datesWhere(column: string, from: string, to: string): string {
  return `${column} between '${from}T00:00:00.000' and '${to}T23:59:59.999'`;
}

/** The candidates' controlled committees of the transactions dataset. */
export const CANDIDATE_WHERE = `filer_type=${quoted([SF_CANDIDATE_FILER_TYPE])}`;
/** The contribution schedules. */
export const CONTRIBUTION_WHERE = `form_type in(${quoted(SF_CONTRIBUTION_FORMS)})`;
/** The rows requested by name: a non-individual code filed with no first name. */
export const NAMED_WHERE = `entity_code in(${quoted(SF_NAMED_CODES)}) AND transaction_first_name IS NULL`;
/** Every other row: summed by the server, never named. */
export const SUMMED_WHERE = `(entity_code IS NULL OR entity_code not in(${quoted(SF_NAMED_CODES)}) OR transaction_first_name IS NOT NULL)`;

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

/** A filed amount: null when absent; a value that is not whole cents throws amount_format. */
function amountOf(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const cents = cleanAmount(value);
  if (cents === null) {
    throw new CaSfethicsError('amount_format');
  }
  return cents;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Filing ids by number; a filing filed later has the greater id. */
function reportOrder(a: string, b: string): number {
  return a.length - b.length || byteOrder(a, b);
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

/** The year a window's dated rows may reach: never past the run's own year. */
export function windowDates(
  window: StateWindow,
  today: string,
): { from: string; to: string } | null {
  const lastDay = `${today.slice(0, 4)}-12-31`;
  const to = window.to < lastDay ? window.to : lastDay;
  return window.from > to ? null : { from: window.from, to };
}

// ---------------------------------------------------------------------------------------------
// The filers

/** One filer: a candidate's committees for one office. */
export type SfFiler = StateFiler & { readonly committeeIds: readonly string[] };

/**
 * The committee list's rows as filers. A row whose committee id is missing or not digits is
 * dropped as `filer_id_missing`, one with no contribution in the years read (`active` lacks it)
 * as `filer_inactive`, one with no candidate as `filer_invalid`; a row whose name names no covered
 * office is counted as `office_not_covered` and not listed. The committees of one candidate
 * (compared by `candidateKey`), office and named district are one filer: its id is the lowest
 * committee id, its name and office text the spellings of the committee with most contribution
 * rows (ties: byte order), its election year null.
 */
export function parseFilerRows(
  rows: readonly unknown[],
  active: ReadonlyMap<string, number>,
): { filers: SfFiler[]; dropped: Record<string, number> } {
  type Seen = {
    readonly committees: Set<string>;
    readonly names: Map<string, number>;
    readonly offices: Map<string, number>;
    readonly district: string | null;
  };
  const dropped: Record<string, number> = {};
  const groups = new Map<string, Seen>();
  for (const raw of rows) {
    const row = asRecord(raw);
    const committeeId = row === null ? null : text(row, 'filer_nid');
    if (row === null || committeeId === null || !COMMITTEE_ID.test(committeeId)) {
      bump(dropped, 'filer_id_missing');
      continue;
    }
    const weight = active.get(committeeId);
    if (weight === undefined) {
      bump(dropped, 'filer_inactive');
      continue;
    }
    const name = text(row, 'candidate_name');
    const committeeName = text(row, 'filer_name');
    if (name === null || committeeName === null) {
      bump(dropped, 'filer_invalid');
      continue;
    }
    const office = sfLocalOfficeOf(committeeName);
    if (office === null) {
      bump(dropped, 'office_not_covered');
      continue;
    }
    const key = `${candidateKey(name)}\u0000${office.officeTypeId}\u0000${office.jurisdictionName}\u0000${office.district ?? ''}`;
    let seen = groups.get(key);
    if (seen === undefined) {
      seen = {
        committees: new Set(),
        names: new Map(),
        offices: new Map(),
        district: office.district,
      };
      groups.set(key, seen);
    }
    seen.committees.add(committeeId);
    const spelling = candidateSpelling(name);
    seen.names.set(spelling, (seen.names.get(spelling) ?? 0) + Math.max(weight, 1));
    const officeSpelling = oneSpace(committeeName);
    seen.offices.set(officeSpelling, (seen.offices.get(officeSpelling) ?? 0) + Math.max(weight, 1));
  }
  const most = (counts: ReadonlyMap<string, number>): string | null => {
    let chosen: { value: string; rows: number } | null = null;
    for (const [value, count] of [...counts].sort(([a], [b]) => byteOrder(a, b))) {
      if (chosen === null || count > chosen.rows) chosen = { value, rows: count };
    }
    return chosen?.value ?? null;
  };
  const filers: SfFiler[] = [];
  for (const seen of groups.values()) {
    const committeeIds = [...seen.committees].sort(
      (a, b) => Number(a) - Number(b) || byteOrder(a, b),
    );
    const first = committeeIds[0];
    const candidateName = most(seen.names);
    if (first === undefined || candidateName === null) continue;
    filers.push({
      filerId: first,
      officeText: most(seen.offices),
      district: seen.district,
      candidateName,
      electionYear: null,
      jurisdictionText: null,
      committeeIds,
    });
  }
  return { filers: filers.sort((a, b) => byteOrder(a.filerId, b.filerId)), dropped };
}

/** The activity query's rows: committee id to its contribution rows in the years read. */
export function parseActiveRows(rows: readonly unknown[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const raw of rows) {
    const row = asRecord(raw);
    const committeeId = row === null ? null : text(row, 'filer_nid');
    if (row !== null && committeeId !== null && COMMITTEE_ID.test(committeeId)) {
      out.set(committeeId, (out.get(committeeId) ?? 0) + rowCount(row));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The receipts

/** What a parser needs to classify an individual inside it: the run's classifier. */
export type SfReader = { readonly classifier: StateClassifier };

function defaultReader(): SfReader {
  return { classifier: unclassifiedStateClassifier() };
}

/** What one page of rows gave: the named rows, the summed parts, the drops and the filers withheld. */
export type SfParsed = {
  readonly named: StateContributionRow[];
  readonly parts: IndividualPart[];
  readonly dropped: Record<string, number>;
  /** Filers with a dropped row the summary counts: their summaries are withheld in the window. */
  readonly withheld: Set<string>;
};

/** A dropped row's reason, and whether the summary counts what was dropped. */
type Drop = { readonly reason: string; readonly withholds: boolean };

/**
 * The drop a row's form, type, memo flag and amount call for, or null for a contribution: another
 * schedule, a memo entry, a transfer in, a returned contribution (below zero) and a zero.
 */
function dropOf(row: Record<string, unknown>, cents: number | null): Drop | null {
  const form = text(row, 'form_type');
  if (form !== null && !(SF_CONTRIBUTION_FORMS as readonly string[]).includes(form)) {
    return { reason: 'schedule_other', withholds: false };
  }
  if (text(row, 'memo_code') === 'true') {
    return { reason: 'memo', withholds: false };
  }
  if (text(row, 'transaction_type') === SF_TRANSFER_TYPE) {
    return { reason: 'transfer', withholds: true };
  }
  if (cents !== null && cents < 0) {
    return { reason: 'refund', withholds: true };
  }
  if (cents === 0) {
    return { reason: 'zero_amount', withholds: false };
  }
  return null;
}

function emptyParsed(): SfParsed {
  return { named: [], parts: [], dropped: {}, withheld: new Set() };
}

/**
 * One page of the named query. A row of a committee no filer holds is dropped as
 * `filer_not_listed`; a dropped row (`dropOf`) is counted, and a transfer or a return withholds its
 * filer's summary; a row whose date, filing or amount cannot be read is dropped as `row_invalid` and
 * withholds it too. An organisation's or party's row yields its name, taken from the last-name
 * column, and the classifier's proposal; a name that holds an address, a phone or an email, or has
 * a person's `LAST, FIRST` shape, is withheld (`organisationName` null) and never classified.
 */
export function parseNamedRows(
  rows: readonly unknown[],
  filerOf: (committeeId: string) => string | null,
  reader: SfReader = defaultReader(),
): SfParsed {
  const out = emptyParsed();
  for (const raw of rows) {
    const row = asRecord(raw);
    const committeeId = row === null ? null : text(row, 'filer_nid');
    const filerId = committeeId === null ? null : filerOf(committeeId);
    if (row === null || filerId === null) {
      bump(out.dropped, row === null ? 'row_invalid' : 'filer_not_listed');
      continue;
    }
    const cents = amountOf(text(row, 'transaction_amount_1'));
    const drop = dropOf(row, cents);
    if (drop !== null) {
      bump(out.dropped, drop.reason);
      if (drop.withholds) out.withheld.add(filerId);
      continue;
    }
    const date = dateOf(text(row, 'transaction_date'));
    const reportId = text(row, 'filing_id_number');
    const code = text(row, 'entity_code') ?? '';
    if (cents === null || date === null || reportId === null || !FILING_ID.test(reportId)) {
      bump(out.dropped, 'row_invalid');
      out.withheld.add(filerId);
      continue;
    }
    const filed = text(row, 'transaction_last_name');
    const named = filed !== null && !looksPersonal(filed) && !looksLikePersonName(filed);
    if (filed !== null && !named) {
      bump(out.dropped, 'organisation_name_withheld');
    }
    const organisationName = named ? oneSpace(filed) : null;
    out.named.push({
      filerId,
      reportId,
      date,
      amountCents: cents,
      contributorClass: code,
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, cents),
      contributorsCapped: null,
    });
  }
  return out;
}

/**
 * One page of the server sums, one part per group: an individual's employer and occupation passed
 * to the classifier and dropped here; any other group (no code, or a non-individual code filed with
 * a first name) a part with no category. The drops are those of `parseNamedRows`; a sum's report is
 * its latest filing and its date its latest receipt.
 */
export function parseSumRows(
  rows: readonly unknown[],
  filerOf: (committeeId: string) => string | null,
  reader: SfReader = defaultReader(),
): SfParsed {
  const out = emptyParsed();
  for (const raw of rows) {
    const row = asRecord(raw);
    const committeeId = row === null ? null : text(row, 'filer_nid');
    const filerId = committeeId === null ? null : filerOf(committeeId);
    const count = row === null ? 1 : Math.max(rowCount(row), 1);
    if (row === null || filerId === null) {
      bump(out.dropped, row === null ? 'row_invalid' : 'filer_not_listed', count);
      continue;
    }
    const cents = amountOf(text(row, 'amount_sum'));
    // A group not above zero sums returned contributions (below zero) or zeros.
    const positive = text(row, 'positive');
    const drop = dropOf(row, cents);
    if (drop !== null) {
      bump(out.dropped, drop.reason, count);
      if (drop.withholds) out.withheld.add(filerId);
      continue;
    }
    const date = dateOf(text(row, 'last_date'));
    const reportId = text(row, 'last_report');
    if (
      cents === null ||
      positive !== 'true' ||
      date === null ||
      reportId === null ||
      !FILING_ID.test(reportId)
    ) {
      bump(out.dropped, 'row_invalid', count);
      out.withheld.add(filerId);
      continue;
    }
    const code = text(row, 'entity_code') ?? '';
    const individual = CLASSES[code] === 'individual';
    const category = individual
      ? reader.classifier.classify(
          {
            kind: 'individual',
            employer: text(row, 'transaction_employer'),
            occupation: text(row, 'transaction_occupation'),
          },
          null,
          cents,
        )
      : NO_CATEGORY;
    out.parts.push({
      filerId,
      contributorClass: code,
      reportId,
      date,
      amountCents: cents,
      category,
      classified: individual,
      contributor: null,
      counted: false,
    });
  }
  return out;
}

/**
 * The summary pages as summary rows. A row of a committee no filer holds is dropped; a row whose
 * filing, period or lines cannot be read withholds its filer. A filer in `withheld` gets no row
 * (`summary_withheld`). Contributions are the monetary and non-monetary lines; the unitemised
 * cents the two schedules' unitemised lines.
 */
export function parseSummaryRows(
  rows: readonly unknown[],
  filerOf: (committeeId: string) => string | null,
  withheld: ReadonlySet<string>,
): { rows: StateSummaryRow[]; dropped: Record<string, number> } {
  const dropped: Record<string, number> = {};
  const kept: StateSummaryRow[] = [];
  const unreadable = new Set<string>();
  for (const raw of rows) {
    const row = asRecord(raw);
    const committeeId = row === null ? null : text(row, 'filer_nid');
    const filerId = committeeId === null ? null : filerOf(committeeId);
    if (row === null || filerId === null) {
      bump(dropped, 'summary_filer_not_listed');
      continue;
    }
    const reportId = text(row, 'filing_id_number');
    const periodFrom = dateOf(text(row, 'start_date'));
    const periodTo = dateOf(text(row, 'end_date'));
    const lines = SF_SUMMARY_CONTRIBUTIONS.map((line) => cleanAmount(text(row, line)));
    const unitemisedLines = SF_SUMMARY_UNITEMISED.map((line) => cleanAmount(text(row, line)));
    if (
      reportId === null ||
      !FILING_ID.test(reportId) ||
      periodFrom === null ||
      periodTo === null ||
      lines.some((cents) => cents === null) ||
      unitemisedLines.some((cents) => cents === null)
    ) {
      bump(dropped, 'summary_invalid');
      unreadable.add(filerId);
      continue;
    }
    kept.push({
      filerId,
      reportId,
      periodFrom,
      periodTo,
      contributionsCents: lines.reduce<number>((sum, cents) => sum + (cents ?? 0), 0),
      unitemisedCents: unitemisedLines.reduce<number>((sum, cents) => sum + (cents ?? 0), 0),
    });
  }
  const out: StateSummaryRow[] = [];
  for (const row of kept) {
    if (withheld.has(row.filerId) || unreadable.has(row.filerId)) {
      bump(dropped, 'summary_withheld');
      continue;
    }
    out.push(row);
  }
  return { rows: out.sort((a, b) => byteOrder(a.reportId, b.reportId)), dropped };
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
    if (bytes > SF_RESPONSE_MAX_BYTES) {
      body.destroy();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function refused(result: Exclude<StreamResult, { kind: 'streamed' }>): CaSfethicsError {
  const why =
    result.kind === 'disallowed'
      ? result.reason
      : result.kind === 'error'
        ? result.reason
        : result.kind;
  return new CaSfethicsError(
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
    throw new CaSfethicsError('response_too_large');
  }
  if (result.kind !== 'streamed') {
    throw refused(result);
  }
  if (result.status < 200 || result.status > 299) {
    throw new CaSfethicsError('request_failed', `status ${String(result.status)}`);
  }
  if (got.bad || got.json === undefined) {
    throw new CaSfethicsError('response_invalid', 'not JSON');
  }
  return { json: got.json, lastModified: got.lastModified };
}

/** Each dataset's recorded `fields` list in data/sources.yaml, null when its entry has none. */
export type SfRecordedFields = Readonly<Record<SfDatasetId, readonly string[] | null>>;

async function recordedFieldsFromRegister(): Promise<SfRecordedFields> {
  const sources = await loadSources();
  const fieldsOf = (id: string): readonly string[] | null =>
    sources.find((entry) => entry.id === id)?.fields ?? null;
  return {
    'pitq-e56w': fieldsOf(SF_CF_DATASET),
    '9ggq-m8hp': fieldsOf(SF_SUMMARY_DATASET),
    '4c8t-ngau': fieldsOf(SF_FILERS_DATASET),
  };
}

export type CaSfethicsAdapterOptions = {
  /** The datasets' recorded `fields` lists; read from data/sources.yaml when absent. */
  readonly recordedFields?: () => Promise<SfRecordedFields>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type CaSfethicsAdapter = StateMoneyAdapter & { report(): AdapterReport };

/** What a window's read gave: its rows, and the filers whose summaries it withholds. */
type WindowRead = { readonly rows: StateContributionRow[]; readonly withheld: ReadonlySet<string> };

/** One fresh `ca-sfethics` adapter: it remembers its field checks, its filers and its counts. */
export function createCaSfethicsAdapter(options: CaSfethicsAdapterOptions = {}): CaSfethicsAdapter {
  const loadFields = options.recordedFields ?? recordedFieldsFromRegister;
  const reader: SfReader = { classifier: options.classifier ?? unclassifiedStateClassifier() };
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  const editions = new Map<SfDatasetId, string | null>();
  const reads = new Map<string, Promise<WindowRead>>();
  let fieldsChecked: Promise<void> | null = null;
  let filerList: Promise<SfFiler[]> | null = null;
  let today: string | null = null;
  let rowsRead = 0;
  let requests = 0;

  const addDropped = (counts: Readonly<Record<string, number>>): void => {
    for (const [reason, count] of Object.entries(counts)) bump(dropped, reason, count);
  };

  const request = async (
    ctx: RunContext,
    url: string,
    dataset: SfDatasetId | null,
  ): Promise<unknown> => {
    today = ctx.today;
    requests += 1;
    const answer = await streamJson(ctx, url);
    if (dataset !== null && !editions.has(dataset)) {
      editions.set(dataset, headerDate(answer.lastModified));
    }
    return answer.json;
  };

  /** 08's field check: every column named is in the metadata and in the recorded field list. */
  const checkFields = async (ctx: RunContext): Promise<void> => {
    const recorded = await loadFields();
    for (const datasetId of [SF_FILERS_ID, SF_CF_ID, SF_SUMMARY_ID]) {
      const json = asRecord(await request(ctx, SF_METADATA(datasetId), null));
      const columns = json?.['columns'];
      if (!Array.isArray(columns)) {
        throw new CaSfethicsError('response_invalid', `${datasetId} metadata`);
      }
      const present = new Set(
        columns
          .map((column) => asRecord(column)?.['fieldName'])
          .filter((name): name is string => typeof name === 'string'),
      );
      const listed = recorded[datasetId];
      if (listed === null) {
        bump(dropped, 'fields_unrecorded');
      }
      const known = listed === null ? null : new Set(listed);
      for (const column of SF_COLUMNS[datasetId]) {
        if (!present.has(column) || (known !== null && !known.has(column))) {
          throw new CaSfethicsFieldsChanged(datasetId, column);
        }
      }
    }
  };

  const ensureFields = (ctx: RunContext): Promise<void> => {
    fieldsChecked ??= checkFields(ctx);
    return fieldsChecked;
  };

  /** Every page of a query: a page of exactly SOCRATA_PAGE_ROWS rows asks for the next. */
  async function* pages(
    ctx: RunContext,
    dataset: SfDatasetId,
    params: Readonly<Record<string, string>>,
  ): AsyncIterable<unknown[]> {
    for (let offset = 0; ; offset += SOCRATA_PAGE_ROWS) {
      const json = await request(
        ctx,
        buildSoqlUrl(SF_RESOURCE[dataset], {
          ...params,
          $limit: String(SOCRATA_PAGE_ROWS),
          $offset: String(offset),
        }),
        dataset,
      );
      if (!Array.isArray(json)) {
        throw new CaSfethicsError('response_invalid', 'not a row set');
      }
      rowsRead += json.length;
      yield json;
      if (json.length < SOCRATA_PAGE_ROWS) {
        return;
      }
    }
  }

  async function all(
    ctx: RunContext,
    dataset: SfDatasetId,
    params: Readonly<Record<string, string>>,
  ): Promise<unknown[]> {
    const rows: unknown[] = [];
    for await (const page of pages(ctx, dataset, params)) {
      for (const row of page) rows.push(row);
    }
    return rows;
  }

  /**
   * The candidates' committees with a contribution dated from the floor's year to the run's year
   * (no window reaches past the run's year), as filers.
   */
  const readFilers = (ctx: RunContext): Promise<SfFiler[]> => {
    filerList ??= (async () => {
      await ensureFields(ctx);
      const lastYear = ctx.today.slice(0, 4);
      const active = parseActiveRows(
        await all(ctx, SF_CF_ID, {
          $select: ACTIVE_SELECT.join(','),
          $where: `${CANDIDATE_WHERE} AND ${CONTRIBUTION_WHERE} AND ${datesWhere('transaction_date', `${String(STATE_MONEY_FIRST_YEAR)}-01-01`, `${lastYear}-12-31`)}`,
          $group: ACTIVE_GROUP.join(','),
          $order: ACTIVE_GROUP.join(','),
        }),
      );
      const parsed = parseFilerRows(
        await all(ctx, SF_FILERS_ID, {
          $select: FILER_SELECT.join(','),
          $where: `filer_type=${quoted([SF_CANDIDATE_FILER_TYPE])}`,
          $order: 'filer_nid',
        }),
        active,
      );
      addDropped(parsed.dropped);
      ctx.log.info('ca_sfethics.filers', {
        filers: parsed.filers.length,
        not_covered: parsed.dropped['office_not_covered'] ?? 0,
        dropped: Object.values(parsed.dropped).reduce((a, b) => a + b, 0),
      });
      return parsed.filers;
    })();
    return filerList;
  };

  /** The window's filers, their committees and the committee-to-filer map. */
  const windowFilers = async (
    ctx: RunContext,
    window: StateWindow,
  ): Promise<{ committees: string[]; filerOf: (committeeId: string) => string | null }> => {
    const wanted = new Set(window.filerIds);
    const byCommittee = new Map<string, string>();
    for (const filer of await readFilers(ctx)) {
      if (!wanted.has(filer.filerId)) continue;
      for (const id of filer.committeeIds) byCommittee.set(id, filer.filerId);
    }
    return {
      committees: [...byCommittee.keys()].sort(byteOrder),
      filerOf: (committeeId) => byCommittee.get(committeeId) ?? null,
    };
  };

  /** One read per window: the named rows and the server sums of the window's committees. */
  const readWindow = (ctx: RunContext, window: StateWindow): Promise<WindowRead> => {
    if (window.rule === 'latest_campaign') {
      return Promise.reject(new CaSfethicsError('window_rule_unsupported'));
    }
    const key = `${window.from}|${window.to}|${window.filerIds.join(',')}`;
    let read = reads.get(key);
    if (read === undefined) {
      read = (async () => {
        const dates = windowDates(window, ctx.today);
        if (dates === null) {
          return { rows: [], withheld: new Set<string>() };
        }
        const { committees, filerOf } = await windowFilers(ctx, window);
        const named: StateContributionRow[] = [];
        const sums = new IndividualSums(tally, reportOrder);
        const withheld = new Set<string>();
        const take = (parsed: SfParsed): void => {
          addDropped(parsed.dropped);
          for (const row of parsed.named) named.push(row);
          for (const part of parsed.parts) sums.add(part);
          for (const filerId of parsed.withheld) withheld.add(filerId);
        };
        const inWindow = datesWhere('transaction_date', dates.from, dates.to);
        for (let at = 0; at < committees.length; at += COMMITTEE_CHUNK) {
          const ids = committeeList(committees.slice(at, at + COMMITTEE_CHUNK));
          const where = `${CANDIDATE_WHERE} AND filer_nid in(${ids}) AND ${CONTRIBUTION_WHERE} AND ${inWindow}`;
          for await (const page of pages(ctx, SF_CF_ID, {
            $select: ORG_SELECT.join(','),
            $where: `${where} AND ${NAMED_WHERE}`,
            $order: 'filer_nid,filing_id_number,transaction_date,transaction_amount_1',
          })) {
            take(parseNamedRows(page, filerOf, reader));
          }
          for await (const page of pages(ctx, SF_CF_ID, {
            $select: SUM_SELECT.join(','),
            $where: `${where} AND ${SUMMED_WHERE}`,
            $group: SUM_GROUP.join(','),
            $order: SUM_GROUP.join(','),
          })) {
            take(parseSumRows(page, filerOf, reader));
          }
        }
        const rows = [...named, ...sums.rows()].sort(
          (a, b) => byteOrder(a.filerId, b.filerId) || byteOrder(a.reportId, b.reportId),
        );
        return { rows, withheld };
      })();
      reads.set(key, read);
    }
    return read;
  };

  const adapter: CaSfethicsAdapter = {
    id: 'ca-sfethics',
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
      yield* (await readWindow(ctx, window)).rows;
    },

    async *summaries(ctx, window: StateWindow) {
      const { withheld } = await readWindow(ctx, window);
      const dates = windowDates(window, ctx.today);
      if (dates === null) {
        return;
      }
      const { committees, filerOf } = await windowFilers(ctx, window);
      const rows: unknown[] = [];
      for (let at = 0; at < committees.length; at += COMMITTEE_CHUNK) {
        const ids = committeeList(committees.slice(at, at + COMMITTEE_CHUNK));
        for await (const page of pages(ctx, SF_SUMMARY_ID, {
          $select: SUMMARY_SELECT.join(','),
          $where: `form_type=${quoted([SF_SUMMARY_FORM])} AND filer_nid in(${ids}) AND ${datesWhere('end_date', dates.from, dates.to)}`,
          $order: 'filer_nid,end_date,filing_id_number',
        })) {
          for (const row of page) rows.push(row);
        }
      }
      const parsed = parseSummaryRows(rows, filerOf, withheld);
      addDropped(parsed.dropped);
      yield* parsed.rows;
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        for (const [datasetId, edition] of editions) {
          datasets[SF_DATASET_SOURCE[datasetId]] = {
            edition: edition ?? today,
            downloaded_on: today,
            source_url: SF_RESOURCE[datasetId],
          };
        }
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

export const caSfethicsEntry: StateAdapterEntry = {
  id: 'ca-sfethics',
  state: 'CA',
  scope: SF_SCOPE,
  profile: caSfethicsProfile,
  create: (classifier) => createCaSfethicsAdapter({ classifier }),
};
