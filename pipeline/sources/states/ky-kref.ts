// Kentucky Registry of Election Finance (PIPE-money-state): the `ky-kref` state funding adapter.
// The Registry's public search lists, for each election date and election type, the offices whose
// candidates filed, and its contributions search exports the contributions to the candidates of one
// office in one election as a comma-separated file, with a plain GET of the search's fields. The
// adapter reads the election dates, each date's election types and each type's offices from the
// page's own lists, then asks once per run for the export of each covered office (both chambers of
// the legislature and the statewide offices), each through the fetcher's `stream()` under the crawl
// policy's host lock and pace, and reads it in memory: the bytes are never written to the bucket or
// the disk.
//
// A row names the candidate (family and given name), the office sought and its district, the
// election, the contributor's class as filed (`Contribution Type`), how it was given (`Contribution
// Mode`: direct, at an event, a loan, a transfer), the contributor's name, address, occupation and
// employer, the amount, the date received and the statement it was filed on. Loans, transfers,
// interest and carried-forward balances are dropped by reason; unitemised, anonymous and cash
// receipts and the classes that name no kind of contributor count in the total only
// (`unclassified`). An organisation's or party's row keeps its name as filed; an individual's name
// and ZIP code are hashed inside the reading function to count contributors, the employer and
// occupation go to the contributor classifier there when the register records those columns, and
// all of them are dropped (12b invariant 6; D-946). The export carries no candidate id: a filer is
// the candidate's name with the office and district sought. It names no amendment and carries no
// report summary, so every person cycle reads `no_second_source` (D-944), and no row carries a
// per-report link (D-583). Only the columns named below are read (INV-75, INV-86).
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream';
import type { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import { parse as parseCsvSync } from 'csv-parse/sync';
import { IsoDateSchema, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import { cycleOfDate, cycleOfYear } from '../../money/period.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  countColumnReadable,
  organisationProposal,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import {
  KY_EXEMPTION_HOLD_THRESHOLD_CENTS,
  STATE_MONEY_FIRST_YEAR,
  validateNoReportMark,
} from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  HeldNoReportMark,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateFiler,
  StateMoneyAdapter,
  StateNoReportRegisterMark,
} from '../../money/state/types.ts';

export const KY_DATASET_ID = 'ky-kref-cf';
export const SOURCE_IDS = ['ky-kref-cf'] as const;
export const KY_STATE_CODE = 'KY';

const KY_BASE = 'https://secure.kentucky.gov/kref/publicsearch';
/** The contributions search page (the register's entry URL). */
export const KY_SEARCH_PAGE = `${KY_BASE}/AllContributors`;
/** The page's list of election dates. */
export const KY_ELECTION_DATES_URL = `${KY_BASE}/GetAllElectionDates`;
/** The address the page's Export control requests. */
export const KY_EXPORT_URL = `${KY_BASE}/ExportContributors`;
/** Candidate search export (includes `Exemption Status`, raised, spent; DN-231). */
export const KY_EXPORT_SEARCH_URL = `${KY_BASE}/ExportSearch`;
/** Statutory Kentucky KREF exemption threshold in cents ($5,000, KRS 121.180; DN-231). */
export const KY_EXEMPTION_THRESHOLD_CENTS = KY_EXEMPTION_HOLD_THRESHOLD_CENTS;
/** A list of the page's is a few kilobytes; an export of one office measured up to 2.6 MB on 2026-12-21. */
export const KY_LIST_MAX_BYTES = 1_000_000;
export const KY_MAX_BYTES = 500_000_000;
/**
 * Retries when `secure.kentucky.gov` times out before sending headers (slow server-side query
 * preparation); never retried once any byte has been delivered so no row can be double-counted.
 */
export const KY_TIMEOUT_RETRIES = 2;
/** Extended pre-answer headers timeout for slow list endpoints on secure.kentucky.gov. */
export const KY_LIST_HEADERS_TIMEOUT_MS = 45_000;
/** Extended pre-answer headers timeout for slow general-election CSV exports on secure.kentucky.gov. */
export const KY_EXPORT_HEADERS_TIMEOUT_MS = 120_000;
/** Closed 2019 elections whose KREF exports persistently answer 500/504 are not retried. */
export function isClosedUnavailableKyElection(electionDate: string): boolean {
  return electionDate.startsWith('2019-');
}

/** One covered office: its code in the filer id, and its chamber or statewide office type. */
export type KyOffice = {
  readonly code: string;
  readonly chamber: Chamber | null;
  readonly officeType: string | null;
};

/**
 * The offices the adapter asks for, by the page's office text: both chambers (the Senate's even-
 * and odd-year halves) and the statewide offices the templates model (data/templates/ky: governor,
 * attorney general, secretary of state, treasurer, auditor, commissioner of agriculture, the
 * appellate courts). The governor's slate files as the governor.
 */
export const KY_OFFICES: Readonly<Record<string, KyOffice>> = {
  'STATE REPRESENTATIVE': { code: 'H', chamber: 'house', officeType: null },
  'STATE SENATOR': { code: 'S', chamber: 'senate', officeType: null },
  'STATE SENATOR (EVEN)': { code: 'S', chamber: 'senate', officeType: null },
  'STATE SENATOR (ODD)': { code: 'S', chamber: 'senate', officeType: null },
  GOVERNOR: { code: 'GOV', chamber: null, officeType: 'governor' },
  SLATE: { code: 'GOV', chamber: null, officeType: 'governor' },
  'ATTORNEY GENERAL': { code: 'AG', chamber: null, officeType: 'attorney-general' },
  'SECRETARY OF STATE': { code: 'SOS', chamber: null, officeType: 'secretary-of-state' },
  'STATE TREASURER': { code: 'TRE', chamber: null, officeType: 'state-treasurer' },
  'AUDITOR OF PUBLIC ACCOUNTS': {
    code: 'AUD',
    chamber: null,
    officeType: 'statewide-executive-other',
  },
  'COMMISSIONER OF AGRICULTURE': {
    code: 'AGR',
    chamber: null,
    officeType: 'statewide-executive-other',
  },
  'SUPREME COURT JUDGE': { code: 'SCJ', chamber: null, officeType: 'state-appellate-judge' },
  'SUPREME COURT JUSTICE': { code: 'SCJ', chamber: null, officeType: 'state-appellate-judge' },
  'COURT OF APPEALS JUDGE': { code: 'COA', chamber: null, officeType: 'state-appellate-judge' },
};

/** Specific office keys that disambiguate Kentucky statewide offices sharing one office type. */
const KY_STATEWIDE_OFFICE_KEYS: Readonly<Record<string, string>> = {
  'AUDITOR OF PUBLIC ACCOUNTS': 'auditor',
  'COMMISSIONER OF AGRICULTURE': 'agriculture-commissioner',
  'SUPREME COURT JUDGE': 'supreme-court',
  'SUPREME COURT JUSTICE': 'supreme-court',
  'COURT OF APPEALS JUDGE': 'court-of-appeals',
};

/** Every column read from every row; the contributor's name only as an organisation's or for the count. */
export const KY_EXPORT_COLUMNS = [
  'From Organization Name',
  'Recipient Last Name',
  'Recipient First Name',
  'Office Sought',
  'Location',
  'Election Date',
  'Election Type',
  'Amount',
  'Contribution Type',
  'Contribution Mode',
  'Receipt Date',
  'Statement Type',
] as const;
/** An individual's employer and occupation, passed to the classifier and dropped. */
export const KY_TEXT_COLUMNS = { employer: 'Employer', occupation: 'Occupation' } as const;
/** An individual's name and ZIP code, hashed to count contributors and dropped. */
export const KY_COUNT_COLUMNS = {
  first: 'Contributor First Name',
  last: 'Contributor Last Name',
  zip: 'Zip',
} as const;

/** The class a row with no filed class is given: its dollars count in the total only. */
export const KY_UNCLASSIFIED = 'UNCLASSIFIED';

/** The contribution types the page lists, each the contributor's class as filed (INV-76). */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  INDIVIDUAL: 'individual',
  CANDIDATE: 'self',
  CANDIDATE_DEBT_ASSUMPTION: 'self',
  KYPAC: 'organisation',
  FEDERALPAC: 'organisation',
  OUT_OF_STATE_PACS: 'organisation',
  CONTRIBUTINGORGANIZATION: 'organisation',
  AFFILIATE: 'organisation',
  AUTHORIZED_ENTITY: 'organisation',
  OTHER_CANDIDATES: 'organisation',
  OTHER_CAMP_COMM: 'organisation',
  CAUCUS_CAMP_COMM: 'party_caucus',
  CAUCUS_CAMP_CASH: 'party_caucus',
  CAUCUS_CAMP_UNITEM: 'party_caucus',
  EXECUTIVECOMM: 'party_caucus',
  EXEC_COMM_CASH: 'party_caucus',
  EXEC_COMM_UNITEM: 'party_caucus',
  NATIONAL_EXECUTIVE_COMMITTEE: 'party_caucus',
  // Receipts the filer could not or need not attribute, and types that name no kind of contributor.
  UNITEMIZED: 'unclassified',
  ANONYMOUS: 'unclassified',
  CASH: 'unclassified',
  OTHER: 'unclassified',
  GOVERNOR: 'unclassified',
  LT_GOVERNOR: 'unclassified',
  GENERAL_FUNDS: 'unclassified',
  COLLECTIONS: 'unclassified',
  DUES: 'unclassified',
  [KY_UNCLASSIFIED]: 'unclassified',
};

/** The contribution types that are not contributions received, by the reason each is dropped. */
export const KY_NOT_CONTRIBUTION_TYPES: Readonly<Record<string, string>> = {
  INTEREST: 'interest',
  BALANCE_CARRYFORWARD: 'carry_forward',
  ECF_TRANSFER: 'transfer',
  INCOME_TAX_CHECKOFF: 'public_funding',
};
/** The contribution modes of a contribution received. */
export const KY_CONTRIBUTION_MODES: readonly string[] = [
  'DIRECT',
  'EVENT_FUNDRAISING',
  'FUNDRAISER_PERSON',
  'MISCELLANEOUS',
  '',
];
/** The contribution modes that are not contributions received, by the reason each is dropped. */
export const KY_NOT_CONTRIBUTION_MODES: Readonly<Record<string, string>> = {
  LOAN: 'loan',
  LOAN_REPAYMENT: 'loan',
  TRANSFER: 'transfer',
  CLOSE_OUT_ACCOUNT: 'transfer',
};

const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const DISTRICT = /^(\d{1,3})(?:ST|ND|RD|TH)?\b/u;
const FILER_ID_MAX = 64;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from an export's header, or a list is not a list. */
export class KyFieldsChanged extends Error {
  override readonly name = 'KyFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

/** The host refused a request (a policy refusal or a challenge); nothing is retried. */
export class KySourceRefused extends Error {
  override readonly name = 'KySourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The register does not clear the source; nothing is requested. */
export class KySourceNotCleared extends Error {
  override readonly name = 'KySourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: KySourceNotCleared['reason']) {
    super(`source_not_cleared: ${KY_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** A list or an export did not arrive (a status, a timeout, too large). */
export class KyExportFailed extends Error {
  override readonly name = 'KyExportFailed';
  readonly reason: string;
  readonly status: number | null;
  readonly answered: boolean;

  constructor(reason: string, status: number | null = null, answered = false) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
    this.status = status;
    this.answered = answered;
  }
}

/** The adapter was asked for something it does not do. */
export class KyKrefError extends Error {
  override readonly name = 'KyKrefError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: KyKrefError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

function officeOf(officeText: string | null): KyOffice | null {
  if (officeText === null) {
    return null;
  }
  const text = officeText.replace(/\s+/gu, ' ').trim().toUpperCase();
  return Object.hasOwn(KY_OFFICES, text) ? (KY_OFFICES[text] ?? null) : null;
}

export const kyKrefProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'office_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    return officeOf(officeText)?.chamber ?? null;
  },
  termYears: null,
  statewideOfficeOf(officeText): string | null {
    return officeOf(officeText)?.officeType ?? null;
  },
  statewideOfficeKeyOf(officeText): string | null {
    if (officeText === null) return null;
    const text = officeText.replace(/\s+/gu, ' ').trim().toUpperCase();
    return Object.hasOwn(KY_STATEWIDE_OFFICE_KEYS, text)
      ? (KY_STATEWIDE_OFFICE_KEYS[text] ?? null)
      : null;
  },
  // The export lists each item of each statement as last filed and marks no amendment.
  duplicateRule: 'none',
  reportUrl: () => null,
  nameFormat: 'first_last',
  stateNameTokens: ['KENTUCKY', 'KY'],
  datasets: [KY_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** The export's `M/D/YYYY` (a time may follow) as `YYYY-MM-DD`; null for a date that is not real. */
export function parseKyDate(text: string): string | null {
  const match = SOURCE_DATE.exec(text.trim());
  if (match === null) {
    return null;
  }
  const iso = `${match[3] ?? ''}-${(match[1] ?? '').padStart(2, '0')}-${(match[2] ?? '').padStart(2, '0')}`;
  if (!IsoDateSchema.safeParse(iso).success) {
    return null;
  }
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : null;
}

/** The export's amount (`1000.00`, `-50.00`, `1,000.00`) as `parseCents` reads it. */
export function cleanAmount(text: string): string {
  return text.trim().replace(/(?<=\d),(?=\d)/gu, '');
}

function centsOf(text: string): number | null {
  try {
    return parseCents(cleanAmount(text));
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

/** An election date as the page's lists take it: `M/D/YYYY`. */
export function kyListDate(iso: string): string {
  return `${String(Number(iso.slice(5, 7)))}/${String(Number(iso.slice(8, 10)))}/${iso.slice(0, 4)}`;
}

/** The address of an election date's list of election types. */
export function kyElectionTypesUrl(electionDate: string): string {
  return `${KY_BASE}/BallotSearch/GetElectionTypeByDate?electionDate=${encodeURIComponent(kyListDate(electionDate))}`;
}

/** The address of an election's list of offices sought. */
export function kyOfficesUrl(electionDate: string, electionType: string): string {
  return `${KY_BASE}/GetOfficeByDate_Type?electionDate=${encodeURIComponent(kyListDate(electionDate))}&electionType=${encodeURIComponent(electionType)}`;
}

/** One inclusive receipt-date window (`YYYY-MM-DD`) passed to KREF's MinimalDate / MaximalDate. */
export type KyDateRange = { readonly from: string; readonly to: string };

/** Format `YYYY-MM-DD` as `MM/DD/YYYY` for KREF's MinimalDate / MaximalDate query fields. */
function kyRangeDate(iso: string): string {
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
}

/** The export's address for one office in one election, optionally bounded by receipt date. */
export function kyExportUrl(
  electionDate: string,
  electionType: string,
  office: string,
  range?: KyDateRange,
): string {
  const date = `${electionDate.slice(5, 7)}/${electionDate.slice(8, 10)}/${electionDate.slice(0, 4)} 00:00:00`;
  const fields: [string, string][] = [
    ['ElectionDate', date],
    ['ElectionType', electionType],
    ['OfficeSought', office],
    ['ContributionSearchType', 'Candidate'],
  ];
  if (range !== undefined) {
    fields.push(['MinimalDate', kyRangeDate(range.from)], ['MaximalDate', kyRangeDate(range.to)]);
  }
  return `${KY_EXPORT_URL}?${fields
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')}`;
}

/** Initial non-overlapping inclusive date chunks for a huge office export that hits a gateway 504. */
export function kyInitialDateChunks(electionDate: string, runToday: string): KyDateRange[] {
  const year = electionDate.slice(0, 4);
  const floor = '2000-01-01';
  const ceiling = runToday > electionDate ? runToday : electionDate;
  const cuts = [
    { from: floor, to: `${year}-05-31` },
    { from: `${year}-06-01`, to: `${year}-09-30` },
    { from: `${year}-10-01`, to: `${year}-10-31` },
    { from: `${year}-11-01`, to: ceiling },
  ];
  const out: KyDateRange[] = [];
  for (const cut of cuts) {
    const to = cut.to > ceiling ? ceiling : cut.to;
    if (cut.from <= to) {
      out.push({ from: cut.from, to });
    }
  }
  return out;
}

/** Bisects an inclusive ISO date range into two non-overlapping adjacent halves; null if single-day. */
export function bisectKyDateRange(range: KyDateRange): [KyDateRange, KyDateRange] | null {
  const startMs = Date.parse(`${range.from}T00:00:00Z`);
  const endMs = Date.parse(`${range.to}T00:00:00Z`);
  const dayMs = 86_400_000;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }
  const midDays = Math.floor((endMs - startMs) / dayMs / 2);
  const leftEnd = new Date(startMs + midDays * dayMs).toISOString().slice(0, 10);
  const rightStart = new Date(startMs + (midDays + 1) * dayMs).toISOString().slice(0, 10);
  return [
    { from: range.from, to: leftEnd },
    { from: rightStart, to: range.to },
  ];
}

/** The first day the run reads: the floor's cycle's first day. */
export function kyFirstDay(): string {
  return `${String(cycleOfYear(STATE_MONEY_FIRST_YEAR) - 1)}-01-01`;
}

/** The election dates of the page's list the run reads: from the floor's first day, ascending. */
export function kyElectionDates(listed: readonly string[]): string[] {
  const first = kyFirstDay();
  const dates = new Set<string>();
  for (const text of listed) {
    const iso = parseKyDate(text);
    if (iso !== null && iso >= first) dates.add(iso);
  }
  return [...dates].sort(byteOrder);
}

function slug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((part) => part !== '')
    .join('-');
}

function boundFilerId(raw: string): string {
  const trimmed = raw.replace(/[.:-]+$/u, '');
  if (trimmed.length <= FILER_ID_MAX) {
    return trimmed;
  }
  const hash = createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 8);
  const prefix = trimmed.slice(0, FILER_ID_MAX - 9).replace(/[.:-]+$/u, '');
  return `${prefix}-${hash}`;
}

/** A filer as the export names it: the candidate, the office sought and the district. */
export type KyFilerKey = {
  readonly filerId: string;
  readonly officeText: string;
  readonly district: string | null;
  readonly candidateName: string;
};

/**
 * The filer of a row: the office's code and the district's digits, then the candidate's family and
 * given names, e.g. `H20:SMITH.JANE`. A chamber office's district is its digits as filed; a
 * statewide office has none. Null when the office is not covered or the candidate is unnamed.
 */
export function kyFilerOf(
  last: string,
  first: string,
  officeText: string,
  location: string,
): KyFilerKey | null {
  const office = officeOf(officeText);
  const family = oneSpace(last);
  const given = oneSpace(first);
  if (office === null || slug(family) === '') {
    return null;
  }
  const digits = DISTRICT.exec(oneSpace(location).toUpperCase())?.[1] ?? null;
  const district = office.chamber === null ? null : digits === null ? null : String(Number(digits));
  const place = digits === null ? '' : String(Number(digits));
  const filerId = boundFilerId(`${office.code}${place}:${slug(family)}.${slug(given)}`);
  return {
    filerId,
    officeText: oneSpace(officeText),
    district,
    candidateName: given === '' ? family : `${given} ${family}`,
  };
}

/** A file's column positions; the first named column the header lacks, or null. */
export type Columns = { readonly at: (column: string) => number; readonly missing: string | null };

export function columnsOf(header: readonly string[], named: readonly string[]): Columns {
  const positions = new Map<string, number>();
  header.forEach((column, i) => {
    const name = column.trim();
    if (!positions.has(name)) {
      positions.set(name, i);
    }
  });
  return {
    at: (column) => positions.get(column) ?? -1,
    missing: named.find((column) => !positions.has(column)) ?? null,
  };
}

function cell(record: readonly string[], index: number): string {
  return index < 0 ? '' : (record[index] ?? '').trim();
}

function optional(record: readonly string[], index: number): string | null {
  const value = cell(record, index);
  return value === '' ? null : value;
}

// ---------------------------------------------------------------------------------------------
// Reading an export

/** Counts of the lines the reader could not take. */
export type CsvCounts = { malformed: number; csvErrors: number };

/**
 * The records of one export: `onHeader` sees the header first and returns the column it lacks, or
 * null; a lacking column ends the read with that column. A record whose field count is not the
 * header's is counted and skipped, as is one the parser cannot read.
 */
export async function readKyCsv(
  body: Readable,
  counts: CsvCounts,
  onHeader: (header: readonly string[]) => string | null,
  onRecord: (record: readonly string[]) => void,
): Promise<string | null> {
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    relax_quotes: true,
    relax_column_count: true,
    skip_records_with_error: true,
    on_skip: () => {
      counts.csvErrors += 1;
      return undefined;
    },
  });
  const records = pipeline(body, parser, () => undefined);
  let width = -1;
  for await (const record of records as AsyncIterable<string[]>) {
    if (width < 0) {
      width = record.length;
      const missing = onHeader(record.map((column) => column.trim()));
      if (missing !== null) {
        body.destroy();
        return missing;
      }
      continue;
    }
    if (record.length !== width) {
      counts.malformed += 1;
      continue;
    }
    onRecord(record);
  }
  if (width < 0) {
    return KY_EXPORT_COLUMNS[0];
  }
  return null;
}

/** A list the page's controls read: a JSON array of strings, else null. */
export function parseKyList(text: string): string[] | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(value)) {
    return null;
  }
  const items: string[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'string') {
      return null;
    }
    items.push(item);
  }
  return items;
}

// ---------------------------------------------------------------------------------------------
// One row

/** What the row parser classifies with: the run's classifier and the optional columns it may read. */
export type KyReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
  readonly text: boolean;
};

type KyRowBase = {
  filer: KyFilerKey;
  reportId: string;
  date: string;
  amountCents: number;
  contributorClass: string;
};

export type KyRowOutcome =
  | (KyRowBase & {
      kind: 'named';
      organisationName: string | null;
      industryKey: string | null;
    })
  | (KyRowBase & {
      kind: 'individual';
      category: CategoryResult;
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
    })
  | { kind: 'drop'; reason: string };

/**
 * One row: a loan, a transfer, interest, a carried-forward balance and public funding are dropped
 * by reason, and so is a mode the profile does not list, a row whose candidate, office, date or
 * amount is unreadable, and a return (an amount not above zero). An organisation's or party's row
 * is named with the classifier's proposal, unless its filed name is empty, reads as an address, a
 * phone number or an email, or comes with a person's given name, when it is kept unnamed and
 * unclassified. An individual's or the candidate's own row is a total's part with no name: the name
 * and ZIP code are hashed here, the individual's employer and occupation classified here, and all
 * dropped. An unclassified row is a total's part with no category. A type the profile does not hold
 * leaves with no name or category, and fails the run.
 */
export function parseKyRow(
  record: readonly string[],
  cols: Columns,
  reader: KyReader,
): KyRowOutcome {
  const mode = oneSpace(cell(record, cols.at('Contribution Mode')));
  if (Object.hasOwn(KY_NOT_CONTRIBUTION_MODES, mode)) {
    return { kind: 'drop', reason: KY_NOT_CONTRIBUTION_MODES[mode] ?? 'not_contribution' };
  }
  if (!KY_CONTRIBUTION_MODES.includes(mode)) {
    return { kind: 'drop', reason: 'mode_unknown' };
  }
  const filedType = oneSpace(cell(record, cols.at('Contribution Type')));
  const type = filedType === '' ? KY_UNCLASSIFIED : filedType;
  if (Object.hasOwn(KY_NOT_CONTRIBUTION_TYPES, type)) {
    return { kind: 'drop', reason: KY_NOT_CONTRIBUTION_TYPES[type] ?? 'not_contribution' };
  }
  const filer = kyFilerOf(
    cell(record, cols.at('Recipient Last Name')),
    cell(record, cols.at('Recipient First Name')),
    cell(record, cols.at('Office Sought')),
    cell(record, cols.at('Location')),
  );
  const date = parseKyDate(cell(record, cols.at('Receipt Date')));
  const election = parseKyDate(cell(record, cols.at('Election Date')));
  const amountCents = centsOf(cell(record, cols.at('Amount')));
  if (filer === null || date === null || election === null || amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (amountCents <= 0) {
    return { kind: 'drop', reason: 'refund' };
  }
  const reportId = `${election} ${oneSpace(cell(record, cols.at('Election Type')))} ${oneSpace(
    cell(record, cols.at('Statement Type')),
  )}`;
  const base: KyRowBase = { filer, reportId, date, amountCents, contributorClass: type };
  const category = Object.hasOwn(CLASSES, type) ? CLASSES[type] : undefined;
  if (category === 'unclassified') {
    return {
      kind: 'individual',
      ...base,
      category: NO_CATEGORY,
      classified: false,
      contributor: null,
      counted: false,
    };
  }
  if (category === 'individual' || category === 'self') {
    const name = [KY_COUNT_COLUMNS.first, KY_COUNT_COLUMNS.last]
      .map((column) => optional(record, cols.at(column)))
      .filter((part): part is string => part !== null)
      .join(' ');
    const contributor =
      reader.count && name !== ''
        ? reader.classifier.hash(name, optional(record, cols.at(KY_COUNT_COLUMNS.zip)))
        : null;
    if (category === 'self') {
      return {
        kind: 'individual',
        ...base,
        category: NO_CATEGORY,
        classified: false,
        contributor,
        counted: reader.count,
      };
    }
    const classified = reader.classifier.classify(
      {
        kind: 'individual',
        employer: reader.text ? optional(record, cols.at(KY_TEXT_COLUMNS.employer)) : null,
        occupation: reader.text ? optional(record, cols.at(KY_TEXT_COLUMNS.occupation)) : null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'individual',
      ...base,
      category: classified,
      classified: true,
      contributor,
      counted: reader.count,
    };
  }
  if (category === undefined) {
    return { kind: 'named', ...base, organisationName: null, industryKey: null };
  }
  const filed = optional(record, cols.at('From Organization Name'));
  const given = optional(record, cols.at(KY_COUNT_COLUMNS.first));
  const organisationName =
    filed === null || given !== null || looksPersonal(filed) || looksLikePersonName(filed)
      ? null
      : oneSpace(filed);
  return {
    kind: 'named',
    ...base,
    organisationName,
    industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
  };
}

// ---------------------------------------------------------------------------------------------
// The filers

/** What the exports say of one filer: its key, and its candidate names by rows. */
export type FilerSeen = { readonly key: KyFilerKey; readonly names: Map<string, number> };

/**
 * The filers: one per candidate, office and district, named by the spelling with most rows (ties:
 * byte order), with no election year (a candidate files for every election it stands in, so its
 * proposals cover every period since the floor's). Ascending id.
 */
export function kyFilersOf(seen: ReadonlyMap<string, FilerSeen>): StateFiler[] {
  const filers: StateFiler[] = [];
  for (const [filerId, filer] of seen) {
    let chosen: { name: string; rows: number } | null = null;
    for (const [name, rows] of [...filer.names].sort(([a], [b]) => byteOrder(a, b))) {
      if (chosen === null || rows > chosen.rows) chosen = { name, rows };
    }
    if (chosen === null) continue;
    filers.push({
      filerId,
      officeText: filer.key.officeText,
      district: filer.key.district,
      candidateName: chosen.name,
      electionYear: null,
    });
  }
  return filers.sort((a, b) => byteOrder(a.filerId, b.filerId));
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type KyAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type KyKrefAdapter = StateMoneyAdapter & { report(): AdapterReport };

/** Per two-year cycle, the rows a window yields: organisations' as filed, individuals' as totals. */
type CycleRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
};

type Index = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, CycleRows>;
};

/**
 * One fresh `ky-kref` adapter: it reads the page's election dates, types and offices, asks once per
 * run for each covered office's export of each election since the floor's, reads each in one pass,
 * and keeps per two-year cycle the rows the run's windows ask for.
 */
export function makeKyKrefAdapter(deps: KyAdapterDeps = {}): KyKrefAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let today: string | null = null;
  let index: Promise<Index> | null = null;

  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === KY_DATASET_ID);
    if (entry === undefined) {
      throw new KySourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new KySourceNotCleared('forbidden');
    }
    return entry;
  };

  /** Streams one answer through the fetcher; retries pre-answer timeouts up to KY_TIMEOUT_RETRIES. */
  const stream = async (
    ctx: RunContext,
    url: string,
    maxBytes: number,
    consume: (body: Readable) => Promise<void>,
    headersTimeoutMs?: number,
    maxRetries = KY_TIMEOUT_RETRIES,
  ): Promise<void> => {
    const state = { answered: false };
    let result: Awaited<ReturnType<RunContext['fetcher']['stream']>> | null = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      requests += 1;
      result = await ctx.fetcher.stream(
        {
          url,
          class: 'dataset',
          state: KY_STATE_CODE,
          maxBytes,
          ...(headersTimeoutMs === undefined ? {} : { headersTimeoutMs }),
        },
        async (body) => {
          state.answered = true;
          await consume(body);
          return 'done';
        },
      );
      if (state.answered || result.kind !== 'error' || result.reason !== 'timeout') {
        break;
      }
      ctx.log.info('ky_kref.timeout_retry', { dataset: KY_DATASET_ID, attempt: attempt + 1 });
    }
    if (result === null) {
      throw new KyExportFailed('no_request');
    }
    switch (result.kind) {
      case 'streamed':
        return;
      case 'challenge':
        throw new KySourceRefused(KY_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new KySourceRefused(KY_DATASET_ID, result.reason);
      case 'not_modified':
        throw new KyExportFailed('not_modified');
      case 'error':
        throw new KyExportFailed(result.reason, result.status, state.answered);
    }
  };

  /** One of the page's lists; a body that is not a list of strings fails with KyFieldsChanged. */
  const list = async (ctx: RunContext, url: string, what: string): Promise<string[]> => {
    let text = '';
    await stream(
      ctx,
      url,
      KY_LIST_MAX_BYTES,
      async (body) => {
        const chunks: Buffer[] = [];
        for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
        text = Buffer.concat(chunks).toString('utf8');
      },
      KY_LIST_HEADERS_TIMEOUT_MS,
    );
    const items = parseKyList(text);
    if (items === null) {
      throw new KyFieldsChanged(KY_DATASET_ID, what);
    }
    return items.map(oneSpace);
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const seen = new Map<string, FilerSeen>();
      const named = new Map<number, StateContributionRow[]>();
      const sums = new Map<number, IndividualSums>();
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
      const dates = kyElectionDates(await list(ctx, KY_ELECTION_DATES_URL, 'election dates'));
      for (const electionDate of dates) {
        const started = performance.now();
        let rows = 0;
        let exports = 0;
        for (const electionType of await list(
          ctx,
          kyElectionTypesUrl(electionDate),
          'election types',
        )) {
          const listedOffices = await list(
            ctx,
            kyOfficesUrl(electionDate, electionType),
            'offices',
          );
          const uncoveredOffices = listedOffices.filter((office) => officeOf(office) === null);
          if (uncoveredOffices.length > 0) {
            ctx.log.info('ky_kref.offices_uncovered', {
              dataset: KY_DATASET_ID,
              election: electionDate,
              electionType,
              offices: uncoveredOffices,
            });
          }
          const offices = listedOffices.filter((office) => officeOf(office) !== null);
          for (const office of offices) {
            const consumeExport = async (body: Readable): Promise<void> => {
              let cols: Columns | null = null;
              let reader: KyReader | null = null;
              const missing = await readKyCsv(
                body,
                counts,
                (header) => {
                  cols = columnsOf(header, KY_EXPORT_COLUMNS);
                  const present = new Set(header);
                  reader = {
                    classifier,
                    count:
                      countColumnReadable(KY_COUNT_COLUMNS.first, present, recorded) &&
                      countColumnReadable(KY_COUNT_COLUMNS.last, present, recorded) &&
                      countColumnReadable(KY_COUNT_COLUMNS.zip, present, recorded),
                    text:
                      textColumnReadable(KY_TEXT_COLUMNS.employer, present, recorded) &&
                      textColumnReadable(KY_TEXT_COLUMNS.occupation, present, recorded),
                  };
                  return cols.missing;
                },
                (record) => {
                  if (cols === null || reader === null) {
                    return;
                  }
                  rows += 1;
                  const outcome = parseKyRow(record, cols, reader);
                  if (outcome.kind === 'drop') {
                    bump(dropped, outcome.reason);
                    return;
                  }
                  const { filer } = outcome;
                  const filerSeen = seen.get(filer.filerId) ?? {
                    key: filer,
                    names: new Map<string, number>(),
                  };
                  filerSeen.names.set(
                    filer.candidateName,
                    (filerSeen.names.get(filer.candidateName) ?? 0) + 1,
                  );
                  seen.set(filer.filerId, filerSeen);
                  const rowCycle = cycleOfDate(outcome.date);
                  if (outcome.kind === 'named') {
                    if (outcome.organisationName === null) {
                      bump(dropped, 'entity_unnamed');
                    }
                    const listed = named.get(rowCycle) ?? [];
                    listed.push({
                      filerId: filer.filerId,
                      reportId: outcome.reportId,
                      date: outcome.date,
                      amountCents: outcome.amountCents,
                      contributorClass: outcome.contributorClass,
                      organisationName: outcome.organisationName,
                      industryKey: outcome.industryKey,
                      contributorsCapped: null,
                    });
                    named.set(rowCycle, listed);
                    return;
                  }
                  let sum = sums.get(rowCycle);
                  if (sum === undefined) {
                    sum = new IndividualSums(tally, byteOrder);
                    sums.set(rowCycle, sum);
                  }
                  sum.add({
                    filerId: filer.filerId,
                    contributorClass: outcome.contributorClass,
                    reportId: outcome.reportId,
                    date: outcome.date,
                    amountCents: outcome.amountCents,
                    category: outcome.category,
                    classified: outcome.classified,
                    contributor: outcome.contributor,
                    counted: outcome.counted,
                  });
                },
              );
              if (missing !== null) {
                throw new KyFieldsChanged(KY_DATASET_ID, missing);
              }
            };
            const isGatewayTimeout = (error: unknown): boolean =>
              error instanceof KyExportFailed &&
              !error.answered &&
              (error.status === 504 || error.reason === 'timeout');
            const streamChunk = async (range: KyDateRange): Promise<void> => {
              exports += 1;
              try {
                await stream(
                  ctx,
                  kyExportUrl(electionDate, electionType, office, range),
                  KY_MAX_BYTES,
                  consumeExport,
                  KY_EXPORT_HEADERS_TIMEOUT_MS,
                );
              } catch (error) {
                if (!isGatewayTimeout(error)) {
                  throw error;
                }
                const halves = bisectKyDateRange(range);
                if (halves === null) {
                  throw error;
                }
                ctx.log.info('ky_kref.chunk_bisect', {
                  dataset: KY_DATASET_ID,
                  election: electionDate,
                  electionType,
                  office,
                  from: range.from,
                  to: range.to,
                });
                await streamChunk(halves[0]);
                await streamChunk(halves[1]);
              }
            };
            const closedUnavailable = isClosedUnavailableKyElection(electionDate);
            exports += 1;
            try {
              await stream(
                ctx,
                kyExportUrl(electionDate, electionType, office),
                KY_MAX_BYTES,
                consumeExport,
                KY_EXPORT_HEADERS_TIMEOUT_MS,
                closedUnavailable ? 0 : KY_TIMEOUT_RETRIES,
              );
            } catch (error) {
              if (
                closedUnavailable &&
                error instanceof KyExportFailed &&
                !error.answered &&
                (error.status === 500 || error.status === 504 || error.reason === 'timeout')
              ) {
                ctx.log.info('ky_kref.closed_export_skipped', {
                  dataset: KY_DATASET_ID,
                  election: electionDate,
                  electionType,
                  office,
                  reason: error.reason,
                  status: error.status ?? null,
                });
                continue;
              }
              if (!isGatewayTimeout(error)) {
                throw error;
              }
              ctx.log.info('ky_kref.chunk_fallback', {
                dataset: KY_DATASET_ID,
                election: electionDate,
                electionType,
                office,
              });
              for (const chunk of kyInitialDateChunks(electionDate, ctx.today)) {
                await streamChunk(chunk);
              }
            }
          }
        }
        rowsRead += rows;
        ctx.log.info('ky_kref.pass', {
          dataset: KY_DATASET_ID,
          election: electionDate,
          exports,
          rows_read: rows,
          seconds: Math.round((performance.now() - started) / 1000),
        });
      }
      bump(dropped, 'malformed_line', counts.malformed);
      bump(dropped, 'csv_error', counts.csvErrors);
      const cycles = new Map<number, CycleRows>();
      for (const cycle of new Set([...named.keys(), ...sums.keys()])) {
        cycles.set(cycle, {
          named: named.get(cycle) ?? [],
          individuals: sums.get(cycle)?.rows() ?? [],
        });
      }
      const filers = kyFilersOf(seen);
      ctx.log.info('ky_kref.filers', { filers: filers.length });
      return { filers, cycles };
    })();
    return index;
  };

  const adapter: KyKrefAdapter = {
    id: 'ky-kref',
    state: 'KY',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new KyKrefError('window_rule_unsupported');
      }
      const { cycles } = await indexed(ctx);
      const wanted = new Set(window.filerIds);
      const rows = cycles.get(window.cycle);
      if (rows === undefined) {
        return;
      }
      const inWindow = (row: StateContributionRow): boolean =>
        wanted.has(row.filerId) && row.date >= window.from && row.date <= window.to;
      yield* rows.named.filter(inWindow);
      yield* rows.individuals.filter(inWindow);
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[KY_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: KY_SEARCH_PAGE,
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

export const kyKrefEntry: StateAdapterEntry = {
  id: 'ky-kref',
  state: 'KY',
  profile: kyKrefProfile,
  create: (classifier) => makeKyKrefAdapter({ classifier }),
};

// ---------------------------------------------------------------------------------------------
// Per-person no-report marks from KREF ExportSearch (DN-231)

/** A raw KREF candidate export row containing `Exemption Status` and optional totals. */
export type KyKrefExportRow = Readonly<Record<string, string | number | null | undefined>>;

function kyCell(row: KyKrefExportRow, ...keys: readonly string[]): string {
  for (const key of keys) {
    if (Object.hasOwn(row, key)) {
      const value = row[key];
      if (value !== null && value !== undefined) {
        const text = String(value).trim();
        if (text !== '') return text;
      }
    }
  }
  return '';
}

function kyCentsOpt(text: string): number | null {
  if (text === '') return null;
  const cleaned = text
    .trim()
    .replace(/^\$/u, '')
    .replace(/(?<=\d),(?=\d)/gu, '');
  try {
    return parseCents(cleaned);
  } catch (error) {
    if (error instanceof AmountFormatError) return null;
    throw error;
  }
}

/** True when a KREF `Exemption Status` cell indicates the candidate declared exempt (< $5,000). */
export function isKyExemptStatus(status: string): boolean {
  const norm = status.trim().toUpperCase();
  if (norm === '' || norm === 'N' || norm === 'NO' || norm === 'FALSE' || norm === 'NONE') {
    return false;
  }
  if (/\b(?:NOT|NON)[\s-]*EXEMPT\b/u.test(norm) || /\bFULL\b/u.test(norm)) {
    return false;
  }
  return norm === 'Y' || norm === 'YES' || norm === 'TRUE' || norm.includes('EXEMPT');
}

/**
 * Parses Kentucky KREF candidate export rows (`ExportSearch` / `Exemption Status`, DN-231).
 * CRITICAL TRAP: Any exempt candidate showing more than $5,000 (`> 500_000` cents) in either
 * raised or spent totals is HELD (`reason: 'ky_exempt_over_threshold'`) and NEVER returned in
 * `marks`. Valid exempt candidates produce structured per-person register marks with source URL
 * and date (`precedence: 'person_register'`).
 */
export function parseKyKrefExemptionMarks(
  rows: readonly KyKrefExportRow[],
  opts: { readonly asOfDate: string; readonly sourceUrl?: string } = { asOfDate: '' },
): {
  readonly marks: StateNoReportRegisterMark[];
  readonly held: HeldNoReportMark[];
  readonly notExempt: number;
} {
  const marks: StateNoReportRegisterMark[] = [];
  const held: HeldNoReportMark[] = [];
  let notExempt = 0;
  const sourceUrl = opts.sourceUrl ?? KY_EXPORT_SEARCH_URL;

  for (const row of rows) {
    const status = kyCell(row, 'Exemption Status', 'ExemptionStatus', 'exemption_status');
    if (!isKyExemptStatus(status)) {
      notExempt += 1;
      continue;
    }
    const fullName = kyCell(row, 'Candidate Name', 'CandidateName', 'Name');
    const first = kyCell(row, 'Candidate First Name', 'Recipient First Name', 'First Name');
    const last = kyCell(row, 'Candidate Last Name', 'Recipient Last Name', 'Last Name');
    const candidateName = oneSpace(fullName !== '' ? fullName : `${first} ${last}`);
    if (candidateName === '') continue;

    const electionDateRaw = kyCell(row, 'Election Date', 'ElectionDate', 'election_date');
    const electionDate =
      parseKyDate(electionDateRaw) ??
      (IsoDateSchema.safeParse(electionDateRaw).success ? electionDateRaw : null);
    const electionYearRaw = kyCell(row, 'Election Year', 'ElectionYear', 'Cycle');
    const cycle =
      electionDate !== null
        ? Number.parseInt(electionDate.slice(0, 4), 10)
        : /^\d{4}$/u.test(electionYearRaw)
          ? Number.parseInt(electionYearRaw, 10)
          : 0;
    if (cycle < 1976 || cycle > 2100) continue;

    const raisedCents = kyCentsOpt(
      kyCell(row, 'Total Receipts', 'Total Raised', 'Receipts', 'Amount', 'TotalReceipts'),
    );
    const spentCents = kyCentsOpt(
      kyCell(row, 'Total Expenditures', 'Total Spent', 'Disbursements', 'TotalExpenditures'),
    );
    const reportedAmountCents =
      raisedCents === null && spentCents === null
        ? null
        : Math.max(raisedCents ?? 0, spentCents ?? 0);

    const markDateRaw = kyCell(row, 'Filed Date', 'Date', 'As Of Date');
    const markDate =
      parseKyDate(markDateRaw) ??
      (IsoDateSchema.safeParse(markDateRaw).success ? markDateRaw : null) ??
      opts.asOfDate;

    const officeText = oneSpace(kyCell(row, 'Office Sought', 'Office', 'OfficeSought')) || null;
    const district = oneSpace(kyCell(row, 'Location', 'District')) || null;
    const filerId = oneSpace(kyCell(row, 'Candidate ID', 'Filer ID', 'ID')) || null;

    const mark: StateNoReportRegisterMark = {
      state: 'KY',
      kind: 'ky_kref_exemption',
      filerId,
      candidateName,
      officeText,
      district,
      cycle,
      reason: 'declared_under',
      thresholdCents: KY_EXEMPTION_THRESHOLD_CENTS,
      sourceUrl,
      markDate,
      printedMark: status,
      precedence: 'person_register',
      reportedAmountCents,
    };

    const verdict = validateNoReportMark(mark);
    if (verdict.ok) {
      marks.push(verdict.mark);
    } else {
      held.push(verdict.held);
    }
  }
  return { marks, held, notExempt };
}

/**
 * Fetches Kentucky KREF candidate search export CSV in memory via `ctx.fetcher` and parses
 * per-person exemption marks (`Exemption Status`), holding any exempt row showing > $5,000.
 */
export async function fetchKyKrefExemptionMarks(
  ctx: RunContext,
  opts: { readonly electionYear?: number; readonly url?: string } = {},
): Promise<{
  readonly marks: StateNoReportRegisterMark[];
  readonly held: HeldNoReportMark[];
  readonly notExempt: number;
}> {
  const url =
    opts.url ??
    (opts.electionYear !== undefined
      ? `${KY_EXPORT_SEARCH_URL}?ElectionYear=${String(opts.electionYear)}`
      : KY_EXPORT_SEARCH_URL);
  let body = '';
  const maxBytes = KY_LIST_MAX_BYTES * 16;
  const result = await ctx.fetcher.stream(
    { url, class: 'adapter', state: 'KY' },
    async (stream) => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of stream) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        bytes += buf.length;
        if (bytes > maxBytes) {
          stream.destroy();
          return 'abort';
        }
        chunks.push(buf);
      }
      body = Buffer.concat(chunks).toString('utf8');
      return 'done';
    },
  );
  if (
    result.kind !== 'streamed' ||
    result.status < 200 ||
    result.status > 299 ||
    body.trim() === ''
  ) {
    return { marks: [], held: [], notExempt: 0 };
  }
  let rows: KyKrefExportRow[];
  try {
    rows = parseCsvSync<Record<string, string>>(body, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
  } catch {
    return { marks: [], held: [], notExempt: 0 };
  }
  return parseKyKrefExemptionMarks(rows, { asOfDate: ctx.today, sourceUrl: url });
}
