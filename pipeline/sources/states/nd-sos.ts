// North Dakota Secretary of State (PIPE-money-state): the `nd-sos` state funding adapter. The
// Campaign Finance Reporting System's public pages are a script app over a public JSON service: its
// Data Download tab lists, per data type and year, a comma-separated file the service writes on
// request to the agency's storage bucket, and its Candidates & Committees tab lists every
// registered candidate with the office and district sought. The adapter asks the service for the
// list of files, then for the address of each year's contributions file since the floor's, and
// reads each file through the fetcher's `stream()` (every request under the crawl policy's host
// lock and pace) in memory: the bytes are never written to the bucket or the disk. The system
// holds the reports filed from 2025 on; earlier reports are in the agency's archive search, which
// this adapter does not read, so a person cycle before 2026 has no rows and reads "not known yet".
//
// A row names the registrant (the candidate or committee that received the money), the
// transaction's type and category as filed (monetary, in-kind, the unitemised totals of small
// gifts, reimbursements), the contributor's type as filed (individual, the candidate, another
// candidate, a committee or PAC, a federal PAC, a business or organisation, a party committee), the
// contributor's name and address, the employer, the date, the amount and the day the report was
// filed. Reimbursements of an expenditure are dropped by reason; the unitemised totals count in the
// total only (`unclassified`). An organisation's or party's row keeps its name as filed, unless
// the name reads as a person's; another candidate's row is never named (D-1060 item 2); an
// individual's name and the ZIP code at the end of the address are hashed inside the reading
// function to count contributors, the employer goes to the contributor classifier there when the
// register records that column, and all of them are dropped (12b invariant 6; D-946). The file
// carries the current version of each report, and a contribution listed again on a later report
// (a 48-hour notice and the regular report after it) is kept once. It carries no report summary, so
// every person cycle reads `no_second_source` (D-944), and no row carries a per-report link
// (D-583). Only the columns and keys named below are read (INV-75, INV-86).
import { pipeline } from 'node:stream';
import type { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import { IsoDateSchema, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import { cycleOfDate, cycleOfYear } from '../../money/period.ts';
import { dropRepeatsAcrossReports } from '../../money/state/rows.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  countColumnReadable,
  organisationProposal,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateFiler,
  StateMoneyAdapter,
} from '../../money/state/types.ts';

export const ND_DATASET_ID = 'nd-sos-cf';
export const SOURCE_IDS = ['nd-sos-cf'] as const;
export const ND_STATE_CODE = 'ND';

/** The system's public home (the register's entry URL). */
export const ND_HOME_PAGE = 'https://cfrs.sos.nd.gov/public/home';
const ND_API = 'https://cfrs.sos.nd.gov/api/Public-Service';
/** The Data Download tab's list of files (a POST of the grid's page). */
export const ND_DOWNLOAD_LIST_URL = `${ND_API}/AccessReport/getDataDownloadDataList`;
/** The Candidates & Committees tab's list (a POST of the grid's page). */
export const ND_CANDIDATES_URL = `${ND_API}/Committee/getPublicCandidatesCommitteeDataList`;
/** The host of the files' addresses the service gives, as read on 2026-12-21. */
export const ND_FILE_HOST = 'nd-cfs-prd-cfrs-p0s3z2da.s3.us-gov-west-1.amazonaws.com';
/** The grid page the adapter asks for: larger than either list measured on 2026-12-21 (19 files, 610 registrants). */
export const ND_PAGE_SIZE = 1000;
/** At most this many pages of a list are read. */
export const ND_PAGES_MAX = 20;
/** The candidates list measured 376 kB on 2026-12-21; a year's contributions 1.2 MB. */
export const ND_LIST_MAX_BYTES = 50_000_000;
export const ND_MAX_BYTES = 500_000_000;
/** The data type of the contributions files, as the list names it. */
export const ND_CONTRIBUTIONS_TYPE = 'Contributions';
/**
 * The first year the Campaign Finance Reporting System holds reports for; earlier years live only
 * in the agency's archive search and are never requested from the CFRS download list.
 */
export const ND_FIRST_YEAR = 2025;

/** The address of one listed file's download (a POST that answers with the file's address). */
export function ndDownloadFileUrl(id: number): string {
  return `${ND_API}/AccessReport/getDataDownloadfile/${String(id)}`;
}

/** One covered office: its chamber, or its statewide office type. */
export type NdOffice = { readonly chamber: Chamber | null; readonly officeType: string | null };

/**
 * The offices the adapter covers, by the list's office text: both chambers and the statewide
 * offices the templates model (data/templates/nd: governor, secretary of state, attorney general,
 * auditor, treasurer, tax, insurance and agriculture commissioners, the public service commission,
 * the supreme court). The governor and lieutenant governor file as one ticket. The superintendent
 * of public instruction is not an office the templates model, and district judges are trial
 * judges: neither is covered.
 */
export const ND_OFFICES: Readonly<Record<string, NdOffice>> = {
  'State Representative': { chamber: 'house', officeType: null },
  'State Senator': { chamber: 'senate', officeType: null },
  'Governor and Lt. Governor': { chamber: null, officeType: 'governor' },
  'Secretary of State': { chamber: null, officeType: 'secretary-of-state' },
  'Attorney General': { chamber: null, officeType: 'attorney-general' },
  'State Auditor': { chamber: null, officeType: 'statewide-executive-other' },
  'State Treasurer': { chamber: null, officeType: 'state-treasurer' },
  'Tax Commissioner': { chamber: null, officeType: 'statewide-executive-other' },
  'Insurance Commissioner': { chamber: null, officeType: 'insurance-commissioner' },
  'Agriculture Commissioner': { chamber: null, officeType: 'statewide-executive-other' },
  'Public Service Commissioner': { chamber: null, officeType: 'utility-commission' },
  'Supreme Court Justice': { chamber: null, officeType: 'state-appellate-judge' },
};

/** Specific office keys that disambiguate North Dakota statewide offices sharing one office type. */
const ND_STATEWIDE_OFFICE_KEYS: Readonly<Record<string, string>> = {
  'State Auditor': 'auditor',
  'Tax Commissioner': 'tax-commissioner',
  'Agriculture Commissioner': 'agriculture-commissioner',
};

/** Every key read from each item of the files list. */
export const ND_DOWNLOAD_KEYS = ['id', 'dataType', 'year'] as const;
/** Every key read from each item of the candidates list. */
export const ND_CANDIDATE_KEYS = ['entityId', 'candidateName', 'office', 'district'] as const;

/** Every column read from every contributions row; the contributor's name only as an organisation's or for the count. */
export const ND_CONTRIBUTION_COLUMNS = [
  'RegistrantID',
  'TransactionType',
  'TransactionCategory',
  'TransactionDate',
  'TransactionAmount',
  'ContributorPayeeType',
  'ContributorPayeeName',
  'FiledDate',
] as const;
/** An individual's employer, passed to the classifier and dropped. */
export const ND_TEXT_COLUMNS = { employer: 'EmployerName' } as const;
/** An individual's name and address (its ZIP code only), hashed to count contributors and dropped. */
export const ND_COUNT_COLUMNS = {
  name: 'ContributorPayeeName',
  address: 'ContributorAddress',
} as const;

/** The class a row with no filed contributor type is given: its dollars count in the total only. */
export const ND_UNCLASSIFIED = 'UNCLASSIFIED';
/** The transaction type of every contribution row. */
export const ND_CONTRIBUTION_TYPE = 'Contributions';
/** The contributor type of another candidate: its rows count by class and are never named. */
export const ND_CANDIDATE_TYPE = 'Candidate';

/** The contributor types the file lists, each the contributor's class as filed (INV-76). */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  Self: 'self',
  [ND_CANDIDATE_TYPE]: 'organisation',
  'Committee/PAC': 'organisation',
  'Federal PAC': 'organisation',
  'Business or Organization': 'organisation',
  'Party Committee': 'party_caucus',
  [ND_UNCLASSIFIED]: 'unclassified',
};

/** The transaction categories of a contribution received. */
export const ND_CONTRIBUTION_CATEGORIES: readonly string[] = [
  'Monetary',
  'In-Kind',
  'Total - $200 or less',
  'Total - $100 or less',
];
/** The transaction categories that are not contributions received, by the reason each is dropped. */
export const ND_NOT_CONTRIBUTION_CATEGORIES: Readonly<Record<string, string>> = {
  'Reimbursement of Expenditure': 'reimbursement',
};

const SOURCE_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const DISTRICT = /^District (\d{1,2})$/u;
const ZIP = /\b(\d{5})(?:-\d{4})?\s*$/u;
const ENTITY_ID = /^\d{1,20}$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column or key the adapter reads is missing from a file or a list, or a list is not a list. */
export class NdFieldsChanged extends Error {
  override readonly name = 'NdFieldsChanged';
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
export class NdSourceRefused extends Error {
  override readonly name = 'NdSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The register does not clear the source; nothing is requested. */
export class NdSourceNotCleared extends Error {
  override readonly name = 'NdSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: NdSourceNotCleared['reason']) {
    super(`source_not_cleared: ${ND_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** A list or a file did not arrive (a status, a timeout, too large). */
export class NdExportFailed extends Error {
  override readonly name = 'NdExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do. */
export class NdSosError extends Error {
  override readonly name = 'NdSosError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: NdSosError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function officeOf(officeText: string | null): NdOffice | null {
  if (officeText === null) {
    return null;
  }
  const text = oneSpace(officeText);
  return Object.hasOwn(ND_OFFICES, text) ? (ND_OFFICES[text] ?? null) : null;
}

export const ndSosProfile: StateAdapterProfile = {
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
    const text = oneSpace(officeText);
    return Object.hasOwn(ND_STATEWIDE_OFFICE_KEYS, text)
      ? (ND_STATEWIDE_OFFICE_KEYS[text] ?? null)
      : null;
  },
  // The file lists each report as last filed; a contribution listed on two reports is kept once.
  duplicateRule: 'exact_repeat_other_report',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['NORTH', 'DAKOTA', 'ND'],
  datasets: [ND_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/** The file's `YYYY-MM-DD` (a time may follow) as `YYYY-MM-DD`; null for a date that is not real. */
export function parseNdDate(text: string): string | null {
  const match = SOURCE_DATE.exec(text.trim());
  if (match === null) {
    return null;
  }
  const iso = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  if (!IsoDateSchema.safeParse(iso).success) {
    return null;
  }
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * The file's amount (`500.0000`, `1,000.50`) as `parseCents` reads it: thousands separators
 * dropped, and the zeros the file writes past the cents. A non-zero digit past the cents stays, so
 * the amount is unreadable rather than rounded.
 */
export function cleanAmount(text: string): string {
  return text
    .trim()
    .replace(/(?<=\d),(?=\d)/gu, '')
    .replace(/(\.\d{2})0+$/u, '$1');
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

/** The ZIP code at the end of a filed address, or null. */
export function zipOf(address: string | null): string | null {
  return address === null ? null : (ZIP.exec(address)?.[1] ?? null);
}

/**
 * The years of contributions the run reads: from the 2025 system floor (or the global floor's
 * cycle's first year, if later) to today's year.
 */
export function ndYears(today: string): { first: number; last: number } {
  return {
    first: Math.max(ND_FIRST_YEAR, cycleOfYear(STATE_MONEY_FIRST_YEAR) - 1),
    last: Number(today.slice(0, 4)),
  };
}

/** One listed file. */
export type NdDownload = { readonly id: number; readonly dataType: string; readonly year: number };

/**
 * The contributions files of the list the run reads, by year ascending: years from the 2025
 * system floor to today's year, never earlier (prior years live only in the archive search) and
 * never later (a year the list shows ahead of today has no contributions).
 */
export function ndContributionFiles(listed: readonly NdDownload[], today: string): NdDownload[] {
  const { first, last } = ndYears(today);
  const byYear = new Map<number, NdDownload>();
  for (const item of listed) {
    if (item.dataType !== ND_CONTRIBUTIONS_TYPE || item.year < first || item.year > last) continue;
    const seen = byYear.get(item.year);
    if (seen === undefined || item.id > seen.id) byYear.set(item.year, item);
  }
  return [...byYear.values()].sort((a, b) => a.year - b.year);
}

type Page = { readonly total: number; readonly items: readonly Record<string, unknown>[] };

/** A grid page of the service: `{ responseData: { totalRecords, data: [...] } }`, else null. */
export function parseNdPage(text: string): Page | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const response = (value as { responseData?: unknown }).responseData;
  if (typeof response !== 'object' || response === null) return null;
  const { totalRecords, data } = response as { totalRecords?: unknown; data?: unknown };
  if (typeof totalRecords !== 'number' || !Number.isInteger(totalRecords) || !Array.isArray(data)) {
    return null;
  }
  const items: Record<string, unknown>[] = [];
  for (const item of data as unknown[]) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
    items.push(item as Record<string, unknown>);
  }
  return { total: totalRecords, items };
}

/** The first of `keys` an item lacks, or null. */
function missingKey(item: Record<string, unknown>, keys: readonly string[]): string | null {
  return keys.find((key) => !Object.hasOwn(item, key)) ?? null;
}

function stringOf(value: unknown): string | null {
  if (typeof value === 'string') {
    const text = oneSpace(value);
    return text === '' ? null : text;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/** A files list item; null when its id, type or year is not one. */
export function ndDownloadOf(item: Record<string, unknown>): NdDownload | null {
  const id = item.id;
  const dataType = stringOf(item.dataType);
  const year = Number(stringOf(item.year));
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0 || dataType === null) return null;
  if (!Number.isInteger(year)) return null;
  return { id, dataType, year };
}

/**
 * The filer a candidates list item names: the registrant's id, the office text, the district's
 * digits for a chamber office, and the candidate's name as listed (family name first). Null when
 * the office is not covered, the id is not one, or the candidate is unnamed.
 */
export function ndFilerOf(item: Record<string, unknown>): StateFiler | null {
  const filerId = stringOf(item.entityId);
  const officeText = stringOf(item.office);
  const candidateName = stringOf(item.candidateName);
  const office = officeOf(officeText);
  if (filerId === null || !ENTITY_ID.test(filerId) || office === null || candidateName === null) {
    return null;
  }
  let district: string | null = null;
  if (office.chamber !== null) {
    const digits = DISTRICT.exec(stringOf(item.district) ?? '')?.[1];
    if (digits === undefined) return null;
    district = String(Number(digits));
  }
  return { filerId, officeText, district, candidateName, electionYear: null };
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
// Reading a file

/** Counts of the lines the reader could not take. */
export type CsvCounts = { malformed: number; csvErrors: number };

/**
 * The records of one file: `onHeader` sees the header first and returns the column it lacks, or
 * null; a lacking column ends the read with that column. A record whose field count is not the
 * header's is counted and skipped, as is one the parser cannot read.
 */
export async function readNdCsv(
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
  return width < 0 ? onHeader([]) : null;
}

// ---------------------------------------------------------------------------------------------
// One row

/** What the row parser classifies with: the run's classifier and the optional columns it may read. */
export type NdReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
  readonly text: boolean;
};

type NdRowBase = {
  filerId: string;
  reportId: string;
  date: string;
  amountCents: number;
  contributorClass: string;
  /** The row's key among the rows of other reports: no name, only the contributor's hash. */
  repeatKey: string;
};

export type NdRowOutcome =
  | (NdRowBase & {
      kind: 'named';
      organisationName: string | null;
      industryKey: string | null;
    })
  | (NdRowBase & {
      kind: 'individual';
      category: CategoryResult;
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
    })
  | { kind: 'drop'; reason: string };

/**
 * One row of a covered registrant: a row that is not a contribution, a reimbursement of an
 * expenditure and a category the profile does not list are dropped by reason, and so is a row
 * whose date or amount is unreadable and a return (an amount not above zero). An organisation's or
 * party's row is named with the classifier's proposal, unless its filed name is empty or fails
 * `ndOrganisationNamed` (another candidate, an address, a phone number, an email or a person's
 * name), when it is kept unnamed and unclassified and its repeats are keyed by the name's hash. An
 * individual's or the candidate's own row is a total's part with no name: the name and ZIP code
 * are hashed here, the individual's employer classified here, and all dropped. An unclassified row
 * is a total's part with no category. A type the profile does not hold leaves with no name or
 * category, and fails the run.
 */
export function parseNdRow(
  record: readonly string[],
  cols: Columns,
  reader: NdReader,
  fileYear?: number,
): NdRowOutcome {
  if (oneSpace(cell(record, cols.at('TransactionType'))) !== ND_CONTRIBUTION_TYPE) {
    return { kind: 'drop', reason: 'not_contribution' };
  }
  const category = oneSpace(cell(record, cols.at('TransactionCategory')));
  if (Object.hasOwn(ND_NOT_CONTRIBUTION_CATEGORIES, category)) {
    return {
      kind: 'drop',
      reason: ND_NOT_CONTRIBUTION_CATEGORIES[category] ?? 'not_contribution',
    };
  }
  if (!ND_CONTRIBUTION_CATEGORIES.includes(category)) {
    return { kind: 'drop', reason: 'category_unknown' };
  }
  const filerId = cell(record, cols.at('RegistrantID'));
  const date = parseNdDate(cell(record, cols.at('TransactionDate')));
  const amountCents = centsOf(cell(record, cols.at('TransactionAmount')));
  const filed = parseNdDate(cell(record, cols.at('FiledDate')));
  if (!ENTITY_ID.test(filerId) || date === null || amountCents === null || filed === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (amountCents <= 0) {
    return { kind: 'drop', reason: 'refund' };
  }
  const filedType = oneSpace(cell(record, cols.at('ContributorPayeeType')));
  const type = filedType === '' ? ND_UNCLASSIFIED : filedType;
  // The Contributions export contains 12 columns (RegistrantID, CommitteeName, CandidateName,
  // TransactionType, TransactionCategory, TransactionDate, TransactionAmount,
  // ContributorPayeeType, ContributorPayeeName, ContributorAddress, EmployerName, FiledDate)
  // with no report id or filing-period column; key each report by export year, registrant id and
  // filed date so distinct registrants and yearly exports stay separate.
  const reportYear = fileYear ?? Number(filed.slice(0, 4));
  const reportId = `${String(reportYear)}:${filerId}:${filed}`;
  const repeatOf = (who: string): string =>
    [filerId, date, String(amountCents), category, type, who].join('\u0000');
  const contributorClass = Object.hasOwn(CLASSES, type) ? CLASSES[type] : undefined;
  const base = { filerId, reportId, date, amountCents, contributorClass: type };
  if (contributorClass === 'unclassified') {
    return {
      kind: 'individual',
      ...base,
      repeatKey: repeatOf(''),
      category: NO_CATEGORY,
      classified: false,
      contributor: null,
      counted: false,
    };
  }
  if (contributorClass === 'individual' || contributorClass === 'self') {
    const name = optional(record, cols.at(ND_COUNT_COLUMNS.name));
    const zip = zipOf(optional(record, cols.at(ND_COUNT_COLUMNS.address)));
    const contributor =
      reader.count && name !== null ? reader.classifier.hash(oneSpace(name), zip) : null;
    const repeatKey = repeatOf(contributor ?? '');
    if (contributorClass === 'self') {
      return {
        kind: 'individual',
        ...base,
        repeatKey,
        category: NO_CATEGORY,
        classified: false,
        contributor,
        counted: reader.count,
      };
    }
    const classified = reader.classifier.classify(
      {
        kind: 'individual',
        employer: reader.text ? optional(record, cols.at(ND_TEXT_COLUMNS.employer)) : null,
        occupation: null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'individual',
      ...base,
      repeatKey,
      category: classified,
      classified: true,
      contributor,
      counted: reader.count,
    };
  }
  if (contributorClass === undefined) {
    return {
      kind: 'named',
      ...base,
      repeatKey: repeatOf(''),
      organisationName: null,
      industryKey: null,
    };
  }
  const filedName = optional(record, cols.at(ND_COUNT_COLUMNS.name));
  const organisationName =
    filedName === null || !ndOrganisationNamed(type, filedName) ? null : oneSpace(filedName);
  // A withheld name keys its repeats by the contributor's hash, as an individual's does.
  const withheld =
    organisationName === null && filedName !== null && reader.count
      ? reader.classifier.hash(
          oneSpace(filedName),
          zipOf(optional(record, cols.at(ND_COUNT_COLUMNS.address))),
        )
      : null;
  return {
    kind: 'named',
    ...base,
    repeatKey: repeatOf(organisationName ?? withheld ?? ''),
    organisationName,
    industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
  };
}

/**
 * Whether a non-individual's filed name may be named and classified: never another candidate's
 * (its class is kept), nor a name that reads as an address, a phone number or an email, nor one
 * with a person's `LAST, FIRST` shape and no organisation word (D-1060 item 2).
 */
export function ndOrganisationNamed(type: string, filedName: string): boolean {
  return type !== ND_CANDIDATE_TYPE && !looksPersonal(filedName) && !looksLikePersonName(filedName);
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type NdAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type NdSosAdapter = StateMoneyAdapter & { report(): AdapterReport };

/** Per two-year cycle, the rows a window yields: organisations' as filed, individuals' as totals. */
type CycleRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
};

type Index = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, CycleRows>;
};

type Kept = Exclude<NdRowOutcome, { kind: 'drop' }>;

/**
 * One fresh `nd-sos` adapter: it reads the candidates list and the files list, asks once per run
 * for each contributions file since the floor's year, reads each in one pass, and keeps per
 * two-year cycle the rows of the covered registrants the run's windows ask for.
 */
export function makeNdSosAdapter(deps: NdAdapterDeps = {}): NdSosAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let today: string | null = null;
  let index: Promise<Index> | null = null;

  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === ND_DATASET_ID);
    if (entry === undefined) {
      throw new NdSourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new NdSourceNotCleared('forbidden');
    }
    return entry;
  };

  /** Streams one answer through the fetcher; any answer but a stream ends the run's read. */
  const stream = async (
    ctx: RunContext,
    request: { url: string; post?: string },
    maxBytes: number,
    consume: (body: Readable) => Promise<void>,
  ): Promise<void> => {
    requests += 1;
    const result = await ctx.fetcher.stream(
      {
        url: request.url,
        class: 'dataset',
        state: ND_STATE_CODE,
        maxBytes,
        ...(request.post === undefined
          ? {}
          : {
              method: 'POST' as const,
              headers: { 'Content-Type': 'application/json' },
              body: new TextEncoder().encode(request.post),
            }),
      },
      async (body) => {
        await consume(body);
        return 'done';
      },
    );
    switch (result.kind) {
      case 'streamed':
        return;
      case 'challenge':
        throw new NdSourceRefused(ND_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new NdSourceRefused(ND_DATASET_ID, result.reason);
      case 'not_modified':
        throw new NdExportFailed('not_modified');
      case 'error':
        throw new NdExportFailed(result.reason);
    }
  };

  const text = async (ctx: RunContext, url: string, post: string): Promise<string> => {
    let out = '';
    await stream(ctx, { url, post }, ND_LIST_MAX_BYTES, async (body) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
      out = Buffer.concat(chunks).toString('utf8');
    });
    return out;
  };

  /** Every item of a grid, page by page; an answer that is not a page, or an item lacking a key, fails. */
  const grid = async (
    ctx: RunContext,
    url: string,
    keys: readonly string[],
    what: string,
  ): Promise<Record<string, unknown>[]> => {
    const items: Record<string, unknown>[] = [];
    for (let page = 1; page <= ND_PAGES_MAX; page += 1) {
      const parsed = parseNdPage(
        await text(ctx, url, JSON.stringify({ pageNumber: page, pageSize: ND_PAGE_SIZE })),
      );
      if (parsed === null) {
        throw new NdFieldsChanged(ND_DATASET_ID, what);
      }
      for (const item of parsed.items) {
        const missing = missingKey(item, keys);
        if (missing !== null) throw new NdFieldsChanged(ND_DATASET_ID, `${what}.${missing}`);
        items.push(item);
      }
      if (parsed.items.length === 0 || items.length >= parsed.total) return items;
    }
    throw new NdExportFailed('too_many_pages');
  };

  /** The address the service gives for a listed file; one on another host fails. */
  const fileUrl = async (ctx: RunContext, id: number): Promise<string> => {
    let value: unknown;
    try {
      value = JSON.parse(await text(ctx, ndDownloadFileUrl(id), ''));
    } catch {
      throw new NdFieldsChanged(ND_DATASET_ID, 'file address');
    }
    const address =
      typeof value === 'object' && value !== null
        ? (value as { responseData?: { fileUrl?: unknown } }).responseData?.fileUrl
        : undefined;
    if (typeof address !== 'string') {
      throw new NdFieldsChanged(ND_DATASET_ID, 'file address');
    }
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      throw new NdFieldsChanged(ND_DATASET_ID, 'file address');
    }
    if (url.protocol !== 'https:' || url.hostname !== ND_FILE_HOST) {
      throw new NdFieldsChanged(ND_DATASET_ID, 'file host');
    }
    return url.toString();
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const filers = new Map<string, StateFiler>();
      for (const item of await grid(ctx, ND_CANDIDATES_URL, ND_CANDIDATE_KEYS, 'candidates')) {
        const filer = ndFilerOf(item);
        if (filer !== null && !filers.has(filer.filerId)) filers.set(filer.filerId, filer);
      }
      const listed: NdDownload[] = [];
      for (const item of await grid(ctx, ND_DOWNLOAD_LIST_URL, ND_DOWNLOAD_KEYS, 'downloads')) {
        const download = ndDownloadOf(item);
        if (download === null) throw new NdFieldsChanged(ND_DATASET_ID, 'downloads');
        listed.push(download);
      }
      const named = new Map<number, StateContributionRow[]>();
      const sums = new Map<number, IndividualSums>();
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
      const kept: Kept[] = [];
      for (const file of ndContributionFiles(listed, ctx.today)) {
        const started = performance.now();
        const address = await fileUrl(ctx, file.id);
        let rows = 0;
        await stream(ctx, { url: address }, ND_MAX_BYTES, async (body) => {
          let cols: Columns | null = null;
          let reader: NdReader | null = null;
          const missing = await readNdCsv(
            body,
            counts,
            (header) => {
              cols = columnsOf(header, ND_CONTRIBUTION_COLUMNS);
              const present = new Set(header);
              reader = {
                classifier,
                count:
                  countColumnReadable(ND_COUNT_COLUMNS.name, present, recorded) &&
                  countColumnReadable(ND_COUNT_COLUMNS.address, present, recorded),
                text: textColumnReadable(ND_TEXT_COLUMNS.employer, present, recorded),
              };
              return cols.missing;
            },
            (record) => {
              if (cols === null || reader === null) return;
              rows += 1;
              if (!filers.has(cell(record, cols.at('RegistrantID')))) {
                bump(dropped, 'filer_not_covered');
                return;
              }
              const outcome = parseNdRow(record, cols, reader, file.year);
              if (outcome.kind === 'drop') {
                bump(dropped, outcome.reason);
                return;
              }
              kept.push(outcome);
            },
          );
          if (missing !== null) {
            throw new NdFieldsChanged(ND_DATASET_ID, missing);
          }
        });
        rowsRead += rows;
        ctx.log.info('nd_sos.pass', {
          dataset: ND_DATASET_ID,
          year: file.year,
          rows_read: rows,
          seconds: Math.round((performance.now() - started) / 1000),
        });
      }
      const once = dropRepeatsAcrossReports(
        kept,
        (row) => row.repeatKey,
        (row) => row.reportId,
      );
      duplicatesRemoved += once.dropped;
      for (const outcome of once.kept) {
        const rowCycle = cycleOfDate(outcome.date);
        if (outcome.kind === 'named') {
          if (outcome.organisationName === null) bump(dropped, 'entity_unnamed');
          const list = named.get(rowCycle) ?? [];
          list.push({
            filerId: outcome.filerId,
            reportId: outcome.reportId,
            date: outcome.date,
            amountCents: outcome.amountCents,
            contributorClass: outcome.contributorClass,
            organisationName: outcome.organisationName,
            industryKey: outcome.industryKey,
            contributorsCapped: null,
          });
          named.set(rowCycle, list);
          continue;
        }
        let sum = sums.get(rowCycle);
        if (sum === undefined) {
          sum = new IndividualSums(tally, byteOrder);
          sums.set(rowCycle, sum);
        }
        sum.add({
          filerId: outcome.filerId,
          contributorClass: outcome.contributorClass,
          reportId: outcome.reportId,
          date: outcome.date,
          amountCents: outcome.amountCents,
          category: outcome.category,
          classified: outcome.classified,
          contributor: outcome.contributor,
          counted: outcome.counted,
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
      const listedFilers = [...filers.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));
      ctx.log.info('nd_sos.filers', { filers: listedFilers.length });
      return { filers: listedFilers, cycles };
    })();
    return index;
  };

  const adapter: NdSosAdapter = {
    id: 'nd-sos',
    state: 'ND',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new NdSosError('window_rule_unsupported');
      }
      const { cycles } = await indexed(ctx);
      if (window.cycle < cycleOfYear(ND_FIRST_YEAR)) {
        return;
      }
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
        datasets[ND_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: ND_HOME_PAGE,
        };
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved,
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

export const ndSosEntry: StateAdapterEntry = {
  id: 'nd-sos',
  state: 'ND',
  profile: ndSosProfile,
  create: (classifier) => makeNdSosAdapter({ classifier }),
};
