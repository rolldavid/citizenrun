// Georgia Government Transparency and Campaign Finance Commission: the `ga-ethics` state funding
// adapter. PeachFile's public API serves the registered candidates list (with office sought and
// legislative district) and yearly comma-separated bulk exports of contributions, loans and
// interest earned. The adapter reads the candidate directory and available download years, then
// streams each yearly contribution file once per run through the fetcher in memory without writing
// raw bytes to disk or the bucket.
//
// Only candidates for the General Assembly and covered statewide offices are listed as filers.
// Non-contribution receipts (loans, loan payments, loan forgiveness, returned contributions,
// interest earned and transfers, including own-candidate committee transfers) are dropped by
// reason. In-kind contributions are counted in receipts. Organisation rows keep their name as
// filed unless the row carries a contributor first name or looks like a person or personal contact
// detail. Individual rows hash name and ZIP code in memory to count distinct contributors and pass
// employer and occupation to the classifier only when the source register records those columns.
// Amendments are resolved per filer and transaction ID by keeping the latest filing by filed date
// and amended flag.
import { Transform, pipeline } from 'node:stream';
import type { Readable, TransformCallback } from 'node:stream';
import { parse } from 'csv-parse';
import { IsoDateSchema, looksLikePersonName, looksPersonal, parseName } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import { cycleOfDate } from '../../money/period.ts';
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

export const GA_DATASET_ID = 'ga-ethics-cf';
export const SOURCE_IDS = ['ga-ethics-cf'] as const;
export const GA_STATE_CODE = 'GA';

/** The public PeachFile portal home URL. */
export const GA_HOME_PAGE = 'https://peachfile.ethics.ga.gov/';
const GA_API = 'https://api-peachfile.ethics.ga.gov/api';
/** Paginated list of candidate registrations (office sought, district, entity ID). */
export const GA_CANDIDATES_URL = `${GA_API}/PublicFilerDetails/GetCandidateDetails`;
/** Metadata list of available bulk download files and filing years. */
export const GA_DOWNLOAD_LIST_URL = `${GA_API}/PublicFiledReportAndDownload/GetDataDownloadDetails`;
/** Bulk CSV export endpoint for a filing year and transaction type code. */
export const GA_EXPORT_URL = `${GA_API}/ExportPublicData/GetExportPublicDownloadData`;
/** Transaction type code for the contributions, loans and interest bulk export. */
export const GA_CONTRIBUTION_EXPORT_CODE = 'TCON';

export const GA_PAGE_SIZE = 100;
export const GA_PAGES_MAX = 200;
export const GA_LIST_MAX_BYTES = 25_000_000;
export const GA_CSV_MAX_BYTES = 500_000_000;

/** One covered Georgia office: its legislative chamber, or its statewide office type. */
export type GaOffice = { readonly chamber: Chamber | null; readonly officeType: string | null };

/**
 * The offices covered by Georgia state templates: both chambers of the General Assembly and the
 * elected statewide executive and utility commission offices.
 */
export const GA_OFFICES: Readonly<Record<string, GaOffice>> = {
  'State Representative': { chamber: 'house', officeType: null },
  'State Senator': { chamber: 'senate', officeType: null },
  Governor: { chamber: null, officeType: 'governor' },
  'Lieutenant Governor': { chamber: null, officeType: 'statewide-executive-other' },
  'Secretary of State': { chamber: null, officeType: 'secretary-of-state' },
  'Attorney General': { chamber: null, officeType: 'attorney-general' },
  'Commissioner of Agriculture': { chamber: null, officeType: 'statewide-executive-other' },
  'Commissioner of Insurance': { chamber: null, officeType: 'insurance-commissioner' },
  'Commissioner of Labor': { chamber: null, officeType: 'labor-commissioner' },
  'Public Service Commissioner': { chamber: null, officeType: 'utility-commission' },
};

/** Candidate registration keys read from each item of the candidates grid. */
export const GA_CANDIDATE_KEYS = ['filerEntityId', 'office'] as const;

/** Required columns read from each row of a bulk contributions CSV export. */
export const GA_CONTRIBUTION_COLUMNS = [
  'Filing Entity ID',
  'Filing Entity Name',
  'Registration Type',
  'Transaction Id',
  'Transaction Type',
  'Transaction Sub Type',
  'Contributor Type',
  'Contributor Last Name',
  'Contributor First Name',
  'Transaction Date',
  'Transaction Amount',
  'Amended',
  'Disclosure Report Name',
  'Report Filed Date',
] as const;

/** Optional individual employer and occupation columns, read only when recorded. */
export const GA_TEXT_COLUMNS = {
  employer: 'Contributor/Person Responsible for Loan Employer',
  occupation: 'Contributor/Person Responsible for Loan Occupation',
} as const;

/** Optional individual counting columns (name and ZIP code), hashed and dropped in memory. */
export const GA_COUNT_COLUMNS = {
  last: 'Contributor Last Name',
  first: 'Contributor First Name',
  zip: 'Contributor Address Zip Code',
} as const;

/** Registration type of candidate campaigns; non-candidate committees are skipped. */
export const GA_CANDIDATE_REGISTRATION_TYPE = 'Candidate/Candidate Campaign Committee';
/** Transaction type of contributions received. */
export const GA_CONTRIBUTION_TYPE = 'Contribution';
/** Non-contribution transaction types dropped by reason. */
export const GA_NOT_CONTRIBUTION_TYPES: Readonly<Record<string, string>> = {
  'Return Contribution': 'refund',
  'Loan Received': 'loan',
  'Loan Payment': 'loan',
  'Loan Forgiven': 'loan',
  'Interest Earned (Non-Investment Account)': 'interest',
};
/** Kept contribution subtypes (monetary itemised, in-kind, unitemised, anonymous). */
export const GA_CONTRIBUTION_SUBTYPES: ReadonlySet<string> = new Set([
  'Itemized Contribution',
  'In-Kind Contribution',
  'Unitemized Contribution',
  'Anonymous Contribution',
  '',
]);
/** Subtypes counted as unclassified totals (no named donor). */
const UNCLASSIFIED_SUBTYPES: ReadonlySet<string> = new Set([
  'Unitemized Contribution',
  'Anonymous Contribution',
]);

/** Contributor class for unitemised, anonymous or untyped contribution rows. */
export const GA_UNCLASSIFIED = 'UNCLASSIFIED';
/** Contributor type for another candidate's committee. */
export const GA_CANDIDATE_CONTRIBUTOR_TYPE = 'Candidate / Candidate Committee';

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  Lobbyist: 'individual',
  'Spouse / Dependent Child': 'individual',
  Self: 'self',
  'Corporation / Business / Unregistered Committee': 'organisation',
  'Non-Candidate Committee': 'organisation',
  [GA_CANDIDATE_CONTRIBUTOR_TYPE]: 'organisation',
  'Financial Institution': 'organisation',
  [GA_UNCLASSIFIED]: 'unclassified',
};

const ENTITY_ID = /^\d{1,20}$/u;
const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const DISTRICT_NUM = /(\d{1,3})/u;
const ZIP_DIGITS = /(\d{5})/u;
const OWN_COMMITTEE_CUE =
  /\b(?:CAMPAIGN|CANDIDATE|CARRYOVER|COMMITTEE|ELECT|EXPLORATORY|FOR|FRIENDS|REELECT|RE-ELECT|TRANSFER)\b/u;
const BUSINESS_OR_PARTY_CUE =
  /\b(?:INC|LLC|LLP|CORP|CORPORATION|COMPANY|CO|ASSOCIATES|PARTNERS|GROUP|BANK|TRUST|INSURANCE|HOSPITAL|CLINIC|LAW|FIRM|COUNTY|PARTY|DEMOCRATIC|REPUBLICAN|PAC)\b/u;

// ---------------------------------------------------------------------------------------------
// Errors

export class GaFieldsChanged extends Error {
  override readonly name = 'GaFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

export class GaSourceRefused extends Error {
  override readonly name = 'GaSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

export class GaSourceNotCleared extends Error {
  override readonly name = 'GaSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: GaSourceNotCleared['reason']) {
    super(`source_not_cleared: ${GA_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

export class GaExportFailed extends Error {
  override readonly name = 'GaExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

export class GaEthicsError extends Error {
  override readonly name = 'GaEthicsError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: GaEthicsError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// Profile

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function officeOf(officeText: string | null): GaOffice | null {
  if (officeText === null) return null;
  const text = oneSpace(officeText);
  return Object.hasOwn(GA_OFFICES, text) ? (GA_OFFICES[text] ?? null) : null;
}

export const gaEthicsProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'office_full_name'],
  chamberOf(officeText): Chamber | null {
    return officeOf(officeText)?.chamber ?? null;
  },
  termYears: null,
  statewideOfficeOf(officeText): string | null {
    return officeOf(officeText)?.officeType ?? null;
  },
  duplicateRule: 'superseded_original',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['GEORGIA', 'GA'],
  datasets: [GA_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function idOrder(a: string, b: string): number {
  return a.length - b.length || byteOrder(a, b);
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

function normaliseWords(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, ' ')
    .trim();
}

/** Parses currency strings like `$1,000.00`, `($25.00)` or `-50.00` into `parseCents` input. */
export function cleanAmount(text: string): string {
  let rest = text.trim();
  let negative = false;
  if (rest.startsWith('(') && rest.endsWith(')')) {
    negative = true;
    rest = rest.slice(1, -1).trim();
  }
  if (rest.startsWith('-')) {
    negative = !negative;
    rest = rest.slice(1).trim();
  }
  if (rest.startsWith('$')) {
    rest = rest.slice(1);
  }
  rest = rest.replace(/(?<=\d),(?=\d)/gu, '');
  return negative ? `-${rest}` : rest;
}

function centsOf(text: string): number | null {
  try {
    return parseCents(cleanAmount(text));
  } catch (error) {
    if (error instanceof AmountFormatError) return null;
    throw error;
  }
}

/** Parses `MM/DD/YYYY` or `YYYY-MM-DD` (with optional time) into a valid ISO date. */
export function parseGaDate(text: string): string | null {
  const trimmed = text.trim();
  let iso: string | null = null;
  const mdy = SOURCE_DATE.exec(trimmed);
  if (mdy !== null) {
    iso = `${mdy[3] ?? ''}-${(mdy[1] ?? '').padStart(2, '0')}-${(mdy[2] ?? '').padStart(2, '0')}`;
  } else {
    const ymd = ISO_DATE.exec(trimmed);
    if (ymd !== null) {
      iso = `${ymd[1] ?? ''}-${ymd[2] ?? ''}-${ymd[3] ?? ''}`;
    }
  }
  if (iso === null || !IsoDateSchema.safeParse(iso).success) return null;
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Extracts a five-digit ZIP code, stripping Excel formula wrappers like `="30026"`. */
export function zipOf(text: string | null): string | null {
  if (text === null) return null;
  const cleaned = text.replace(/^="?|"?$/gu, '').trim();
  return ZIP_DIGITS.exec(cleaned)?.[1] ?? null;
}

/** Extracts a legislative district number from PeachFile's `districtName`. */
export function gaDistrictOf(office: GaOffice, districtName: string | null): string | null {
  if (office.chamber === null || districtName === null) return null;
  const match = DISTRICT_NUM.exec(districtName);
  return match === null ? null : String(Number(match[1]));
}

/** Builds a `StateFiler` from a candidate directory entry, or null for uncovered offices. */
export function gaFilerOf(item: Record<string, unknown>): StateFiler | null {
  const rawId = item['filerEntityId'];
  const filerId =
    typeof rawId === 'number' && Number.isInteger(rawId) && rawId > 0
      ? String(rawId)
      : typeof rawId === 'string'
        ? rawId.trim()
        : '';
  if (!ENTITY_ID.test(filerId)) return null;
  const rawOffice = typeof item['office'] === 'string' ? oneSpace(item['office']) : '';
  const office = officeOf(rawOffice);
  if (office === null) return null;
  const first =
    typeof item['candidateFirstName'] === 'string' ? oneSpace(item['candidateFirstName']) : '';
  const last =
    typeof item['candidateLastName'] === 'string' ? oneSpace(item['candidateLastName']) : '';
  const filerName = typeof item['filerName'] === 'string' ? oneSpace(item['filerName']) : '';
  const candidateName = last !== '' && first !== '' ? `${last}, ${first}` : filerName;
  if (candidateName === '' || looksPersonal(candidateName)) return null;
  const rawDistrict =
    typeof item['districtName'] === 'string' ? oneSpace(item['districtName']) : null;
  const district = gaDistrictOf(office, rawDistrict);
  if (office.chamber !== null && district === null) return null;
  return {
    filerId,
    officeText: rawOffice,
    district,
    candidateName,
    electionYear: null,
  };
}

/** True when a contributor name represents a transfer from the recipient candidate's own committee. */
export function isOwnCandidateCommitteeTransfer(
  entityName: string,
  candidateName: string,
  sourceName: string,
): boolean {
  const normSource = normaliseWords(sourceName);
  if (normSource === '') return false;
  if (normSource === normaliseWords(entityName)) return true;
  const parsed = parseName(candidateName, 'last_first');
  const lastWords = normaliseWords(parsed.last ?? '')
    .split(' ')
    .filter((word) => word.length >= 2);
  if (lastWords.length === 0) return false;
  const sourceTokens = new Set(normSource.split(' '));
  const hasLast = lastWords.every((word) => sourceTokens.has(word));
  return hasLast && OWN_COMMITTEE_CUE.test(normSource) && !BUSINESS_OR_PARTY_CUE.test(normSource);
}

/**
 * Extracts valid contribution filing years from PeachFile's `GetDataDownloadDetails` response,
 * bounded to `[STATE_MONEY_FIRST_YEAR, currentYear]` in ascending order.
 */
export function gaContributionYears(
  items: readonly Record<string, unknown>[],
  today: string,
): number[] {
  const maxYear = Number(today.slice(0, 4));
  const years = new Set<number>();
  for (const item of items) {
    if (item['transactionTypeCode'] !== GA_CONTRIBUTION_EXPORT_CODE) continue;
    const rawYears = typeof item['year'] === 'string' ? item['year'] : '';
    for (const part of rawYears.split(',')) {
      const yr = Number(part.trim());
      if (Number.isInteger(yr) && yr >= STATE_MONEY_FIRST_YEAR && yr <= maxYear) {
        years.add(yr);
      }
    }
  }
  return [...years].sort((a, b) => a - b);
}

/** Parses a paginated PeachFile grid response `{ data: { items, totalItems } }`. */
export function parseGaPage(
  text: string,
): { readonly items: readonly Record<string, unknown>[]; readonly total: number } | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const data = (value as { data?: unknown }).data;
  if (typeof data !== 'object' || data === null) return null;
  const items = (data as { items?: unknown }).items;
  const total = (data as { totalItems?: unknown }).totalItems;
  if (!Array.isArray(items)) return null;
  const records: Record<string, unknown>[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
    records.push(item as Record<string, unknown>);
  }
  const totalCount =
    typeof total === 'number' && Number.isInteger(total) && total >= 0 ? total : records.length;
  return { items: records, total: totalCount };
}

function missingKey(item: Record<string, unknown>, keys: readonly string[]): string | null {
  return keys.find((key) => !Object.hasOwn(item, key)) ?? null;
}

export type Columns = { readonly at: (column: string) => number; readonly missing: string | null };

export function columnsOf(header: readonly string[], named: readonly string[]): Columns {
  const positions = new Map<string, number>();
  header.forEach((column, i) => {
    const name = column.trim();
    if (!positions.has(name)) positions.set(name, i);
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
// Streaming CSV reader

class Utf8Decode extends Transform {
  private readonly decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false });

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    done(null, this.decoder.decode(chunk, { stream: true }));
  }

  override _flush(done: TransformCallback): void {
    done(null, this.decoder.decode());
  }
}

export type CsvCounts = { malformed: number; csvErrors: number };

export async function readGaCsv(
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
  const records = pipeline(body, new Utf8Decode(), parser, () => undefined);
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
  if (width < 0) return GA_CONTRIBUTION_COLUMNS[0];
  return null;
}

// ---------------------------------------------------------------------------------------------
// Row parsing and amendment resolution

export type GaReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
  readonly text: boolean;
};

export type GaReport = {
  readonly name: string;
  readonly filed: string;
  readonly amended: boolean;
};

export type GaPart = {
  readonly filerId: string;
  readonly report: GaReport;
  readonly transactionId: string | null;
  readonly date: string;
  readonly amountCents: number;
  readonly contributorClass: string;
} & (
  | {
      readonly kind: 'named';
      readonly organisationName: string | null;
      readonly industryKey: string | null;
    }
  | {
      readonly kind: 'individual';
      readonly category: CategoryResult;
      readonly classified: boolean;
      readonly contributor: ContributorHash | null;
      readonly counted: boolean;
    }
);

export type GaRowOutcome =
  | { readonly kind: 'part'; readonly part: GaPart }
  | { readonly kind: 'drop'; readonly reason: string }
  | { readonly kind: 'skip' };

export function gaReportId(report: GaReport): string {
  return report.name === '' ? report.filed : `${report.filed} ${report.name}`;
}

/**
 * Whether a non-individual row's filed name may be kept and sent to the organisation classifier:
 * never when a contributor first name is populated, never for another candidate's committee, and
 * never when the text looks like personal contact data or a person's name.
 */
export function gaOrganisationNamed(
  contributorType: string,
  filedName: string,
  firstName: string | null,
): boolean {
  return (
    firstName === null &&
    contributorType !== GA_CANDIDATE_CONTRIBUTOR_TYPE &&
    !looksPersonal(filedName) &&
    !looksLikePersonName(filedName)
  );
}

export function parseGaRow(
  record: readonly string[],
  cols: Columns,
  reader: GaReader,
  filer: StateFiler,
): GaRowOutcome {
  if (cell(record, cols.at('Registration Type')) !== GA_CANDIDATE_REGISTRATION_TYPE) {
    return { kind: 'skip' };
  }
  const txType = oneSpace(cell(record, cols.at('Transaction Type')));
  if (txType !== GA_CONTRIBUTION_TYPE) {
    return {
      kind: 'drop',
      reason: Object.hasOwn(GA_NOT_CONTRIBUTION_TYPES, txType)
        ? (GA_NOT_CONTRIBUTION_TYPES[txType] ?? 'transaction_type_other')
        : /transfer/iu.test(txType)
          ? 'transfer'
          : 'transaction_type_other',
    };
  }
  const subType = oneSpace(cell(record, cols.at('Transaction Sub Type')));
  if (/transfer/iu.test(subType)) {
    return { kind: 'drop', reason: 'transfer' };
  }
  if (/interest/iu.test(subType)) {
    return { kind: 'drop', reason: 'interest' };
  }
  if (!GA_CONTRIBUTION_SUBTYPES.has(subType)) {
    return { kind: 'drop', reason: 'transaction_subtype_other' };
  }
  const date = parseGaDate(cell(record, cols.at('Transaction Date')));
  const filed = parseGaDate(cell(record, cols.at('Report Filed Date')));
  const amountCents = centsOf(cell(record, cols.at('Transaction Amount')));
  if (date === null || filed === null || amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (amountCents <= 0) {
    return { kind: 'drop', reason: 'refund' };
  }
  const report: GaReport = {
    name: oneSpace(cell(record, cols.at('Disclosure Report Name'))),
    filed,
    amended: cell(record, cols.at('Amended')).toUpperCase() === 'Y',
  };
  const transactionId = optional(record, cols.at('Transaction Id'));
  const rawType = oneSpace(cell(record, cols.at('Contributor Type')));
  const contributorClass =
    UNCLASSIFIED_SUBTYPES.has(subType) || rawType === '' ? GA_UNCLASSIFIED : rawType;
  const category = Object.hasOwn(gaEthicsProfile.classes, contributorClass)
    ? gaEthicsProfile.classes[contributorClass]
    : undefined;
  const base = {
    filerId: filer.filerId,
    report,
    transactionId,
    date,
    amountCents,
    contributorClass,
  };

  if (category === 'unclassified') {
    return {
      kind: 'part',
      part: {
        ...base,
        kind: 'individual',
        category: NO_CATEGORY,
        classified: false,
        contributor: null,
        counted: false,
      },
    };
  }
  if (category === 'individual' || category === 'self') {
    const first = optional(record, cols.at(GA_COUNT_COLUMNS.first));
    const last = optional(record, cols.at(GA_COUNT_COLUMNS.last));
    const fullName = [first, last]
      .filter((p): p is string => p !== null)
      .join(' ')
      .trim();
    const contributor =
      reader.count && fullName !== ''
        ? reader.classifier.hash(fullName, zipOf(optional(record, cols.at(GA_COUNT_COLUMNS.zip))))
        : null;
    if (category === 'self') {
      return {
        kind: 'part',
        part: {
          ...base,
          kind: 'individual',
          category: NO_CATEGORY,
          classified: false,
          contributor,
          counted: reader.count,
        },
      };
    }
    const classified = reader.classifier.classify(
      {
        kind: 'individual',
        employer: reader.text ? optional(record, cols.at(GA_TEXT_COLUMNS.employer)) : null,
        occupation: reader.text ? optional(record, cols.at(GA_TEXT_COLUMNS.occupation)) : null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'part',
      part: {
        ...base,
        kind: 'individual',
        category: classified,
        classified: true,
        contributor,
        counted: reader.count,
      },
    };
  }
  if (category === undefined) {
    return {
      kind: 'part',
      part: { ...base, kind: 'named', organisationName: null, industryKey: null },
    };
  }
  const entityName = cell(record, cols.at('Filing Entity Name'));
  const filedName = optional(record, cols.at('Contributor Last Name'));
  const firstName = optional(record, cols.at('Contributor First Name'));
  if (
    filedName !== null &&
    isOwnCandidateCommitteeTransfer(entityName, filer.candidateName, filedName)
  ) {
    return { kind: 'drop', reason: 'transfer' };
  }
  const organisationName =
    filedName === null || !gaOrganisationNamed(contributorClass, filedName, firstName)
      ? null
      : oneSpace(filedName);
  return {
    kind: 'part',
    part: {
      ...base,
      kind: 'named',
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
    },
  };
}

/** Ordering key for amendment comparison: later filed date wins, amended beats original on ties. */
function filingVersion(report: GaReport): string {
  return `${report.filed}|${report.amended ? '1' : '0'}`;
}

function transactionKey(part: GaPart): string | null {
  return part.transactionId === null ? null : `${part.filerId}\u0000${part.transactionId}`;
}

/** Resolves amendments per `(filerId, transactionId)`, keeping only the latest filing. */
export function resolveGaAmendments(parts: readonly GaPart[]): {
  readonly kept: GaPart[];
  readonly dropped: number;
} {
  const latest = new Map<string, string>();
  for (const part of parts) {
    const key = transactionKey(part);
    if (key === null) continue;
    const version = filingVersion(part.report);
    const known = latest.get(key);
    if (known === undefined || version > known) {
      latest.set(key, version);
    }
  }
  const kept: GaPart[] = [];
  const keptIds = new Set<string>();
  let dropped = 0;
  for (const part of parts) {
    const key = transactionKey(part);
    if (key === null) {
      kept.push(part);
      continue;
    }
    if (filingVersion(part.report) < (latest.get(key) ?? '') || keptIds.has(key)) {
      dropped += 1;
      continue;
    }
    keptIds.add(key);
    kept.push(part);
  }
  return { kept, dropped };
}

// ---------------------------------------------------------------------------------------------
// Adapter

export type GaAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  readonly classifier?: StateClassifier;
};

type GaEthicsAdapter = StateMoneyAdapter & { report(): AdapterReport };

type CycleRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
};

type Index = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, CycleRows>;
};

export function makeGaEthicsAdapter(deps: GaAdapterDeps = {}): GaEthicsAdapter {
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
    const entry = (await loadRegister()).find((item) => item.id === GA_DATASET_ID);
    if (entry === undefined) throw new GaSourceNotCleared('not_registered');
    if (entry.forbidden || entry.link_only === true) throw new GaSourceNotCleared('forbidden');
    return entry;
  };

  const stream = async (
    ctx: RunContext,
    url: string,
    postBody: string,
    maxBytes: number,
    consume: (body: Readable) => Promise<void>,
  ): Promise<void> => {
    requests += 1;
    const result = await ctx.fetcher.stream(
      {
        url,
        class: 'dataset',
        state: GA_STATE_CODE,
        maxBytes,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: new TextEncoder().encode(postBody),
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
        throw new GaSourceRefused(GA_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new GaSourceRefused(GA_DATASET_ID, result.reason);
      case 'not_modified':
        throw new GaExportFailed('not_modified');
      case 'error':
        throw new GaExportFailed(result.reason);
    }
  };

  const postText = async (ctx: RunContext, url: string, body: unknown): Promise<string> => {
    let out = '';
    await stream(ctx, url, JSON.stringify(body), GA_LIST_MAX_BYTES, async (readable) => {
      const chunks: Buffer[] = [];
      for await (const chunk of readable as AsyncIterable<Buffer>) chunks.push(chunk);
      out = Buffer.concat(chunks).toString('utf8');
    });
    return out;
  };

  const loadCandidates = async (ctx: RunContext): Promise<Map<string, StateFiler>> => {
    const filers = new Map<string, StateFiler>();
    let seen = 0;
    for (let page = 1; page <= GA_PAGES_MAX; page += 1) {
      const parsed = parseGaPage(
        await postText(ctx, GA_CANDIDATES_URL, { pageNumber: page, pageSize: GA_PAGE_SIZE }),
      );
      if (parsed === null) throw new GaFieldsChanged(GA_DATASET_ID, 'candidates');
      for (const item of parsed.items) {
        const missing = missingKey(item, GA_CANDIDATE_KEYS);
        if (missing !== null) throw new GaFieldsChanged(GA_DATASET_ID, `candidates.${missing}`);
        const filer = gaFilerOf(item);
        if (filer !== null && !filers.has(filer.filerId)) {
          filers.set(filer.filerId, filer);
        }
      }
      seen += parsed.items.length;
      if (parsed.items.length === 0 || seen >= parsed.total) return filers;
    }
    throw new GaExportFailed('too_many_pages');
  };

  const loadYears = async (ctx: RunContext): Promise<number[]> => {
    const parsed = parseGaPage(
      await postText(ctx, GA_DOWNLOAD_LIST_URL, { pageNumber: 1, pageSize: 50 }),
    );
    if (parsed === null) throw new GaFieldsChanged(GA_DATASET_ID, 'downloads');
    return gaContributionYears(parsed.items, ctx.today);
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const filers = await loadCandidates(ctx);
      const years = await loadYears(ctx);
      const allParts: GaPart[] = [];
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };

      for (const year of years) {
        const started = performance.now();
        let rows = 0;
        await stream(
          ctx,
          GA_EXPORT_URL,
          JSON.stringify({
            Type: 'CSV',
            FilingYear: String(year),
            TransactionTypeCode: GA_CONTRIBUTION_EXPORT_CODE,
          }),
          GA_CSV_MAX_BYTES,
          async (body) => {
            let cols: Columns | null = null;
            let reader: GaReader | null = null;
            const missing = await readGaCsv(
              body,
              counts,
              (header) => {
                cols = columnsOf(header, GA_CONTRIBUTION_COLUMNS);
                const present = new Set(header);
                reader = {
                  classifier,
                  count:
                    countColumnReadable(GA_COUNT_COLUMNS.last, present, recorded) &&
                    countColumnReadable(GA_COUNT_COLUMNS.first, present, recorded) &&
                    countColumnReadable(GA_COUNT_COLUMNS.zip, present, recorded),
                  text:
                    textColumnReadable(GA_TEXT_COLUMNS.employer, present, recorded) &&
                    textColumnReadable(GA_TEXT_COLUMNS.occupation, present, recorded),
                };
                return cols.missing;
              },
              (record) => {
                if (cols === null || reader === null) return;
                rows += 1;
                const filerId = cell(record, cols.at('Filing Entity ID'));
                const filer = filers.get(filerId);
                if (filer === undefined) {
                  bump(dropped, 'filer_not_covered');
                  return;
                }
                const outcome = parseGaRow(record, cols, reader, filer);
                if (outcome.kind === 'skip') return;
                if (outcome.kind === 'drop') {
                  bump(dropped, outcome.reason);
                  return;
                }
                allParts.push(outcome.part);
              },
            );
            if (missing !== null) throw new GaFieldsChanged(GA_DATASET_ID, missing);
          },
        );
        rowsRead += rows;
        ctx.log.info('ga_ethics.pass', {
          dataset: GA_DATASET_ID,
          year,
          rows_read: rows,
          seconds: Math.round((performance.now() - started) / 1000),
        });
      }

      bump(dropped, 'malformed_line', counts.malformed);
      bump(dropped, 'csv_error', counts.csvErrors);

      const resolved = resolveGaAmendments(allParts);
      duplicatesRemoved += resolved.dropped;

      const named = new Map<number, StateContributionRow[]>();
      const sums = new Map<number, IndividualSums>();
      for (const part of resolved.kept) {
        const rowCycle = cycleOfDate(part.date);
        const reportId = gaReportId(part.report);
        if (part.kind === 'named') {
          if (part.organisationName === null) bump(dropped, 'entity_unnamed');
          const list = named.get(rowCycle) ?? [];
          list.push({
            filerId: part.filerId,
            reportId,
            date: part.date,
            amountCents: part.amountCents,
            contributorClass: part.contributorClass,
            organisationName: part.organisationName,
            industryKey: part.industryKey,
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
          filerId: part.filerId,
          contributorClass: part.contributorClass,
          reportId,
          date: part.date,
          amountCents: part.amountCents,
          category: part.category,
          classified: part.classified,
          contributor: part.contributor,
          counted: part.counted,
        });
      }

      const cycles = new Map<number, CycleRows>();
      for (const cycle of new Set([...named.keys(), ...sums.keys()])) {
        cycles.set(cycle, {
          named: named.get(cycle) ?? [],
          individuals: sums.get(cycle)?.rows() ?? [],
        });
      }
      const listedFilers = [...filers.values()].sort((a, b) => idOrder(a.filerId, b.filerId));
      ctx.log.info('ga_ethics.filers', { filers: listedFilers.length });
      return { filers: listedFilers, cycles };
    })();
    return index;
  };

  const adapter: GaEthicsAdapter = {
    id: 'ga-ethics',
    state: 'GA',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new GaEthicsError('window_rule_unsupported');
      }
      const { cycles } = await indexed(ctx);
      const wanted = new Set(window.filerIds);
      const rows = cycles.get(window.cycle);
      if (rows === undefined) return;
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
        datasets[GA_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: GA_HOME_PAGE,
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

export const gaEthicsEntry: StateAdapterEntry = {
  id: 'ga-ethics',
  state: 'GA',
  profile: gaEthicsProfile,
  create: (classifier) => makeGaEthicsAdapter({ classifier }),
};
