// Maryland State Board of Elections: the `md-sbe` state funding adapter. MDCRIS's public API
// serves the list of registered Maryland State candidate committees (with office sought) and
// yearly comma-separated bulk exports of contributions and loans. The adapter reads the state
// candidate committee directory and available filing years, then streams each yearly contribution
// file once per run through the fetcher in memory without writing raw bytes to disk or the bucket.
//
// Only candidate committees for the General Assembly (House of Delegates and State Senate) and
// covered statewide offices (Governor, Lieutenant Governor, Attorney General and Comptroller) are
// listed as filers. Non-contribution receipts (loans, loan payments, loan forgiveness, returned
// contributions, public funding disbursements and transfers, including own-candidate committee
// transfers) are dropped by reason. In-kind contributions are counted in receipts. Organisation
// rows keep their company name as filed unless the row looks like a person or personal contact
// detail, or belongs to another candidate committee. Individual rows hash name and ZIP code in
// memory to count distinct contributors when the source register records those columns. Exact
// repeats across reports are deduplicated to keep the latest report.
import { Transform, pipeline } from 'node:stream';
import type { Readable, TransformCallback } from 'node:stream';
import { parse } from 'csv-parse';
import { IsoDateSchema, looksLikePersonName, looksPersonal, parseName } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { ContributorHash } from '../../money/categories/classify.ts';
import { cycleOfDate } from '../../money/period.ts';
import { dropRepeatsAcrossReports } from '../../money/state/rows.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  countColumnReadable,
  organisationProposal,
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

export const MD_DATASET_ID = 'md-sbe-cf';
export const SOURCE_IDS = ['md-sbe-cf'] as const;
export const MD_STATE_CODE = 'MD';

/** The public MDCRIS portal home URL. */
export const MD_HOME_PAGE = 'https://campaignfinance.maryland.gov/';
const MD_API = 'https://api-campaignfinance.maryland.gov/api';
/** Paginated list of candidate committees filtered to Maryland State jurisdiction. */
export const MD_COMMITTEES_URL = `${MD_API}/PublicGrid/GetCommitteeList`;
/** Endpoint listing available bulk download filing years. */
export const MD_YEARS_URL = `${MD_API}/PublicHomeScreen/GetAdditionalYears`;
/** Bulk CSV export endpoint for a filing year and transaction type code. */
export const MD_EXPORT_URL = `${MD_API}/ExportPublicData/GetExportPublicDownloadData`;
/** MDCRIS jurisdiction ID for Maryland State offices (legislative and statewide). */
export const MD_STATE_JURISDICTION_ID = 189;
/** MDCRIS committee type code for candidate committees. */
export const MD_CANDIDATE_COMMITTEE_CODE = 'CC';
/** Transaction type code for the contributions and loans bulk export. */
export const MD_CONTRIBUTION_EXPORT_CODE = 'TCON';

export const MD_PAGE_SIZE = 100;
export const MD_PAGES_MAX = 100;
export const MD_LIST_MAX_BYTES = 25_000_000;
export const MD_CSV_MAX_BYTES = 600_000_000;

/** One covered Maryland office: its legislative chamber, or its statewide office type. */
export type MdOffice = { readonly chamber: Chamber | null; readonly officeType: string | null };

/**
 * The offices covered by Maryland state templates: both chambers of the General Assembly and the
 * elected statewide executive offices.
 */
export const MD_OFFICES: Readonly<Record<string, MdOffice>> = {
  'House of Delegates': { chamber: 'house', officeType: null },
  'State Senator': { chamber: 'senate', officeType: null },
  Governor: { chamber: null, officeType: 'governor' },
  'Governor/Lieutenant Governor': { chamber: null, officeType: 'governor' },
  'Lieutenant Governor': { chamber: null, officeType: 'statewide-executive-other' },
  'Attorney General': { chamber: null, officeType: 'attorney-general' },
  Comptroller: { chamber: null, officeType: 'state-treasurer' },
};

/** Keys required on each committee item of the committee list response. */
export const MD_COMMITTEE_KEYS = ['filingEntityId', 'officeSought'] as const;

/** Required columns read from each row of a bulk contributions CSV export. */
export const MD_CONTRIBUTION_COLUMNS = [
  'Filing Entity Id',
  'Committee Name',
  'Committee Type',
  'Contributor Type',
  'Contributor Company Name',
  'Contributor Last Name',
  'Contributor First Name',
  'Transaction Type',
  'Transaction Date',
  'Transaction Amount',
  'Coordinated In-Kind',
  'Report Name',
] as const;

/** Optional individual counting columns (name and ZIP code), hashed and dropped in memory. */
export const MD_COUNT_COLUMNS = {
  last: 'Contributor Last Name',
  first: 'Contributor First Name',
  zip: 'Contributor ZipCode',
} as const;

/** Committee types belonging to candidate campaigns. */
export const MD_CANDIDATE_COMMITTEE_TYPES: ReadonlySet<string> = new Set([
  'Candidate',
  'Public Financing',
]);

/** Transaction types of contributions received (including coordinated in-kind). */
export const MD_CONTRIBUTION_TYPES: ReadonlySet<string> = new Set([
  'Contribution',
  'In-Kind Contribution',
]);

/** Non-contribution transaction types dropped by reason. */
export const MD_NOT_CONTRIBUTION_TYPES: Readonly<Record<string, string>> = {
  'Return Contribution': 'refund',
  'Loan Received': 'loan',
  'Loan Payment': 'loan',
  'Loan Forgiven': 'loan',
  'Public Funds Received': 'public_funding',
};

/** Contributor class for untyped contribution rows. */
export const MD_UNCLASSIFIED = 'UNCLASSIFIED';
/** Contributor type for another candidate's committee. */
export const MD_CANDIDATE_CONTRIBUTOR_TYPE = 'Candidate Committee';

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  Spouse: 'individual',
  'Person Responsible': 'individual',
  Self: 'self',
  'Business/Group/Organization': 'organisation',
  'Political Action Committee': 'organisation',
  [MD_CANDIDATE_CONTRIBUTOR_TYPE]: 'organisation',
  'Political Club': 'organisation',
  'Labor Union': 'organisation',
  'Federal Committee': 'organisation',
  'Registered Out-of-State (Non-Federal) Committee': 'organisation',
  'Unregistered Out-of-State (Non-Federal) Committee': 'organisation',
  'Participating Organization Committee': 'organisation',
  'Non-Profit Organization': 'organisation',
  'Slate Committee': 'organisation',
  'Ballot Issue Committee': 'organisation',
  'Accredited Financial Institution': 'organisation',
  'Party Central Committee': 'party_caucus',
  'Legislative Party Caucus Committee': 'party_caucus',
  [MD_UNCLASSIFIED]: 'unclassified',
};

const ENTITY_ID = /^\d{1,20}$/u;
const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const ZIP_DIGITS = /(\d{5})/u;
const OWN_COMMITTEE_CUE =
  /\b(?:CAMPAIGN|CANDIDATE|CARRYOVER|CITIZENS|COMMITTEE|ELECT|EXPLORATORY|FOR|FRIENDS|PEOPLE|REELECT|RE-ELECT|TRANSFER)\b/u;
const BUSINESS_OR_PARTY_CUE =
  /\b(?:INC|LLC|LLP|CORP|CORPORATION|COMPANY|CO|ASSOCIATES|PARTNERS|GROUP|BANK|TRUST|INSURANCE|HOSPITAL|CLINIC|LAW|FIRM|COUNTY|PARTY|DEMOCRATIC|REPUBLICAN|PAC|UNION)\b/u;

// ---------------------------------------------------------------------------------------------
// Errors

export class MdFieldsChanged extends Error {
  override readonly name = 'MdFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

export class MdSourceRefused extends Error {
  override readonly name = 'MdSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

export class MdSourceNotCleared extends Error {
  override readonly name = 'MdSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: MdSourceNotCleared['reason']) {
    super(`source_not_cleared: ${MD_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

export class MdExportFailed extends Error {
  override readonly name = 'MdExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

export class MdSbeError extends Error {
  override readonly name = 'MdSbeError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: MdSbeError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// Profile

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function officeOf(officeText: string | null): MdOffice | null {
  if (officeText === null) return null;
  const text = oneSpace(officeText);
  return Object.hasOwn(MD_OFFICES, text) ? (MD_OFFICES[text] ?? null) : null;
}

export const mdSbeProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_full_name', 'office_full_name'],
  chamberOf(officeText): Chamber | null {
    return officeOf(officeText)?.chamber ?? null;
  },
  termYears: null,
  statewideOfficeOf(officeText): string | null {
    return officeOf(officeText)?.officeType ?? null;
  },
  duplicateRule: 'exact_repeat_other_report',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['MARYLAND', 'MD'],
  datasets: [MD_DATASET_ID],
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

/** Parses currency strings like `$1,250.00`, `($10.00)` or `-25.00` into `parseCents` input. */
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
export function parseMdDate(text: string): string | null {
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

/** Extracts a five-digit ZIP code, stripping Excel formula wrappers like `="20613"`. */
export function zipOf(text: string | null): string | null {
  if (text === null) return null;
  const cleaned = text.replace(/^="?|"?$/gu, '').trim();
  return ZIP_DIGITS.exec(cleaned)?.[1] ?? null;
}

/** Builds a `StateFiler` from a Maryland State committee entry, or null for uncovered offices. */
export function mdFilerOf(item: Record<string, unknown>): StateFiler | null {
  const rawId = item['filingEntityId'];
  const filerId =
    typeof rawId === 'number' && Number.isInteger(rawId) && rawId > 0
      ? String(rawId)
      : typeof rawId === 'string'
        ? rawId.trim()
        : '';
  if (!ENTITY_ID.test(filerId)) return null;
  const rawOffice = typeof item['officeSought'] === 'string' ? oneSpace(item['officeSought']) : '';
  const office = officeOf(rawOffice);
  if (office === null) return null;
  const rawCandidate =
    typeof item['candidateName'] === 'string' ? oneSpace(item['candidateName']) : '';
  if (rawCandidate === '' || looksPersonal(rawCandidate)) return null;
  return {
    filerId,
    officeText: rawOffice,
    district: null,
    candidateName: rawCandidate,
    electionYear: null,
  };
}

/** True when a contributor name represents a transfer from the recipient candidate's own committee. */
export function isOwnCandidateCommitteeTransfer(
  committeeName: string,
  candidateName: string,
  sourceName: string,
): boolean {
  const normSource = normaliseWords(sourceName);
  if (normSource === '') return false;
  if (normSource === normaliseWords(committeeName)) return true;
  const parsed = parseName(candidateName, 'last_first');
  const lastWords = normaliseWords(parsed.last ?? '')
    .split(' ')
    .filter((word) => word.length >= 2);
  if (lastWords.length === 0) return false;
  const sourceTokens = new Set(normSource.split(' '));
  const hasLast = lastWords.every((word) => sourceTokens.has(word));
  return hasLast && OWN_COMMITTEE_CUE.test(normSource) && !BUSINESS_OR_PARTY_CUE.test(normSource);
}

/** Parses MDCRIS `GetAdditionalYears` into ascending years capped at today's year. */
export function mdFilingYears(text: string, today: string): number[] | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const data = (value as { data?: unknown }).data;
  if (typeof data !== 'object' || data === null) return null;
  const rawYears = (data as { filingYears?: unknown }).filingYears;
  if (!Array.isArray(rawYears)) return null;
  const maxYear = Number(today.slice(0, 4));
  const years = new Set<number>();
  for (const raw of rawYears) {
    const yr = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
    if (Number.isInteger(yr) && yr >= STATE_MONEY_FIRST_YEAR && yr <= maxYear) {
      years.add(yr);
    }
  }
  return [...years].sort((a, b) => a - b);
}

/** Parses a paginated MDCRIS grid response `{ data: { items, totalItems } }`. */
export function parseMdPage(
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

/**
 * Streams an MDCRIS bulk CSV export, skipping the leading `"Contributions and Loan Download as of"`
 * banner row when present before the real column header.
 */
export async function readMdCsv(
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
  let sawBanner = false;
  for await (const record of records as AsyncIterable<string[]>) {
    if (width < 0) {
      const trimmed = record.map((column) => column.trim());
      if (
        !sawBanner &&
        trimmed.length <= 2 &&
        /^Contributions and Loan Download\b/iu.test(trimmed[0] ?? '')
      ) {
        sawBanner = true;
        continue;
      }
      width = trimmed.length;
      const missing = onHeader(trimmed);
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
  if (width < 0) return sawBanner || counts.csvErrors > 0 ? MD_CONTRIBUTION_COLUMNS[0] : null;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Row parsing

export type MdReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
};

export type MdPart = {
  readonly filerId: string;
  readonly reportId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly contributorClass: string;
  readonly repeatKey: string;
} & (
  | {
      readonly kind: 'named';
      readonly organisationName: string | null;
      readonly industryKey: string | null;
    }
  | {
      readonly kind: 'individual';
      readonly contributor: ContributorHash | null;
      readonly counted: boolean;
    }
);

export type MdRowOutcome =
  | { readonly kind: 'part'; readonly part: MdPart }
  | { readonly kind: 'drop'; readonly reason: string }
  | { readonly kind: 'skip' };

/**
 * Resolves a safe organisation name from a non-individual row: prefers `Contributor Company Name`;
 * falls back to `Contributor Last Name` only when `Contributor First Name` is blank; rejects
 * another candidate committee and any name matching personal contact data or a person's name.
 */
export function mdOrganisationName(
  contributorType: string,
  companyName: string | null,
  lastName: string | null,
  firstName: string | null,
): string | null {
  if (contributorType === MD_CANDIDATE_CONTRIBUTOR_TYPE) return null;
  const candidate =
    companyName !== null ? companyName : firstName === null && lastName !== null ? lastName : null;
  if (candidate === null) return null;
  const cleaned = oneSpace(candidate);
  if (cleaned === '' || looksPersonal(cleaned) || looksLikePersonName(cleaned)) return null;
  return cleaned;
}

export function parseMdRow(
  record: readonly string[],
  cols: Columns,
  reader: MdReader,
  filer: StateFiler,
  filingYear: number,
): MdRowOutcome {
  const committeeType = oneSpace(cell(record, cols.at('Committee Type')));
  if (!MD_CANDIDATE_COMMITTEE_TYPES.has(committeeType)) {
    return { kind: 'skip' };
  }
  const txType = oneSpace(cell(record, cols.at('Transaction Type')));
  if (!MD_CONTRIBUTION_TYPES.has(txType)) {
    return {
      kind: 'drop',
      reason: Object.hasOwn(MD_NOT_CONTRIBUTION_TYPES, txType)
        ? (MD_NOT_CONTRIBUTION_TYPES[txType] ?? 'transaction_type_other')
        : /transfer/iu.test(txType)
          ? 'transfer'
          : 'transaction_type_other',
    };
  }
  const date = parseMdDate(cell(record, cols.at('Transaction Date')));
  const amountCents = centsOf(cell(record, cols.at('Transaction Amount')));
  if (date === null || amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (amountCents <= 0) {
    return { kind: 'drop', reason: 'refund' };
  }
  const rawReport = oneSpace(cell(record, cols.at('Report Name')));
  const reportId = rawReport === '' ? String(filingYear) : `${String(filingYear)} ${rawReport}`;
  const rawType = oneSpace(cell(record, cols.at('Contributor Type')));
  const contributorClass = rawType === '' ? MD_UNCLASSIFIED : rawType;
  const category = Object.hasOwn(mdSbeProfile.classes, contributorClass)
    ? mdSbeProfile.classes[contributorClass]
    : undefined;
  const repeatOf = (who: string): string =>
    `${filer.filerId}\u0000${contributorClass}\u0000${date}\u0000${String(amountCents)}\u0000${who}`;
  const base = { filerId: filer.filerId, reportId, date, amountCents, contributorClass };

  if (category === 'unclassified') {
    return {
      kind: 'part',
      part: {
        ...base,
        kind: 'individual',
        repeatKey: repeatOf(''),
        contributor: null,
        counted: false,
      },
    };
  }
  if (category === 'individual' || category === 'self') {
    const first = optional(record, cols.at(MD_COUNT_COLUMNS.first));
    const last = optional(record, cols.at(MD_COUNT_COLUMNS.last));
    const fullName = [first, last]
      .filter((p): p is string => p !== null)
      .join(' ')
      .trim();
    const contributor =
      reader.count && fullName !== ''
        ? reader.classifier.hash(fullName, zipOf(optional(record, cols.at(MD_COUNT_COLUMNS.zip))))
        : null;
    return {
      kind: 'part',
      part: {
        ...base,
        kind: 'individual',
        repeatKey: repeatOf(contributor ?? ''),
        contributor,
        counted: reader.count,
      },
    };
  }
  if (category === undefined) {
    return {
      kind: 'part',
      part: {
        ...base,
        kind: 'named',
        repeatKey: repeatOf(''),
        organisationName: null,
        industryKey: null,
      },
    };
  }
  const committeeName = cell(record, cols.at('Committee Name'));
  const companyName = optional(record, cols.at('Contributor Company Name'));
  const lastName = optional(record, cols.at('Contributor Last Name'));
  const firstName = optional(record, cols.at('Contributor First Name'));
  const sourceNameForTransfer = companyName ?? lastName;
  if (
    sourceNameForTransfer !== null &&
    isOwnCandidateCommitteeTransfer(committeeName, filer.candidateName, sourceNameForTransfer)
  ) {
    return { kind: 'drop', reason: 'transfer' };
  }
  const organisationName = mdOrganisationName(contributorClass, companyName, lastName, firstName);
  const withheldHash =
    organisationName === null && sourceNameForTransfer !== null && reader.count
      ? reader.classifier.hash(
          oneSpace(sourceNameForTransfer),
          zipOf(optional(record, cols.at(MD_COUNT_COLUMNS.zip))),
        )
      : null;
  return {
    kind: 'part',
    part: {
      ...base,
      kind: 'named',
      repeatKey: repeatOf(organisationName ?? withheldHash ?? ''),
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Adapter

export type MdAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  readonly classifier?: StateClassifier;
};

type MdSbeAdapter = StateMoneyAdapter & { report(): AdapterReport };

type CycleRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
};

type Index = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, CycleRows>;
};

export function makeMdSbeAdapter(deps: MdAdapterDeps = {}): MdSbeAdapter {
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
    const entry = (await loadRegister()).find((item) => item.id === MD_DATASET_ID);
    if (entry === undefined) throw new MdSourceNotCleared('not_registered');
    if (entry.forbidden || entry.link_only === true) throw new MdSourceNotCleared('forbidden');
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
        state: MD_STATE_CODE,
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
        throw new MdSourceRefused(MD_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new MdSourceRefused(MD_DATASET_ID, result.reason);
      case 'not_modified':
        throw new MdExportFailed('not_modified');
      case 'error':
        throw new MdExportFailed(result.reason);
    }
  };

  const postText = async (ctx: RunContext, url: string, body: unknown): Promise<string> => {
    let out = '';
    await stream(ctx, url, JSON.stringify(body), MD_LIST_MAX_BYTES, async (readable) => {
      const chunks: Buffer[] = [];
      for await (const chunk of readable as AsyncIterable<Buffer>) chunks.push(chunk);
      out = Buffer.concat(chunks).toString('utf8');
    });
    return out;
  };

  const loadCommittees = async (ctx: RunContext): Promise<Map<string, StateFiler>> => {
    const filers = new Map<string, StateFiler>();
    let seen = 0;
    for (let page = 1; page <= MD_PAGES_MAX; page += 1) {
      const parsed = parseMdPage(
        await postText(ctx, MD_COMMITTEES_URL, {
          pageNumber: page,
          pageSize: MD_PAGE_SIZE,
          jurisdictionId: MD_STATE_JURISDICTION_ID,
          committeeTypeCode: MD_CANDIDATE_COMMITTEE_CODE,
        }),
      );
      if (parsed === null) throw new MdFieldsChanged(MD_DATASET_ID, 'committees');
      for (const item of parsed.items) {
        const missing = missingKey(item, MD_COMMITTEE_KEYS);
        if (missing !== null) throw new MdFieldsChanged(MD_DATASET_ID, `committees.${missing}`);
        const filer = mdFilerOf(item);
        if (filer !== null && !filers.has(filer.filerId)) {
          filers.set(filer.filerId, filer);
        }
      }
      seen += parsed.items.length;
      if (parsed.items.length === 0 || seen >= parsed.total) return filers;
    }
    throw new MdExportFailed('too_many_pages');
  };

  const loadYears = async (ctx: RunContext): Promise<number[]> => {
    const years = mdFilingYears(await postText(ctx, MD_YEARS_URL, {}), ctx.today);
    if (years === null) throw new MdFieldsChanged(MD_DATASET_ID, 'filingYears');
    return years;
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const filers = await loadCommittees(ctx);
      const years = await loadYears(ctx);
      const allParts: MdPart[] = [];
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };

      for (const year of years) {
        const started = performance.now();
        let rows = 0;
        await stream(
          ctx,
          MD_EXPORT_URL,
          JSON.stringify({
            Type: 'CSV',
            FilingYear: String(year),
            TransactionTypeCode: MD_CONTRIBUTION_EXPORT_CODE,
          }),
          MD_CSV_MAX_BYTES,
          async (body) => {
            let cols: Columns | null = null;
            let reader: MdReader | null = null;
            const missing = await readMdCsv(
              body,
              counts,
              (header) => {
                cols = columnsOf(header, MD_CONTRIBUTION_COLUMNS);
                const present = new Set(header);
                reader = {
                  classifier,
                  count:
                    countColumnReadable(MD_COUNT_COLUMNS.last, present, recorded) &&
                    countColumnReadable(MD_COUNT_COLUMNS.first, present, recorded) &&
                    countColumnReadable(MD_COUNT_COLUMNS.zip, present, recorded),
                };
                return cols.missing;
              },
              (record) => {
                if (cols === null || reader === null) return;
                rows += 1;
                const filerId = cell(record, cols.at('Filing Entity Id'));
                const filer = filers.get(filerId);
                if (filer === undefined) {
                  bump(dropped, 'filer_not_covered');
                  return;
                }
                const outcome = parseMdRow(record, cols, reader, filer, year);
                if (outcome.kind === 'skip') return;
                if (outcome.kind === 'drop') {
                  bump(dropped, outcome.reason);
                  return;
                }
                allParts.push(outcome.part);
              },
            );
            if (missing !== null) throw new MdFieldsChanged(MD_DATASET_ID, missing);
          },
        );
        rowsRead += rows;
        ctx.log.info('md_sbe.pass', {
          dataset: MD_DATASET_ID,
          year,
          rows_read: rows,
          seconds: Math.round((performance.now() - started) / 1000),
        });
      }

      bump(dropped, 'malformed_line', counts.malformed);
      bump(dropped, 'csv_error', counts.csvErrors);

      const once = dropRepeatsAcrossReports(
        allParts,
        (part) => part.repeatKey,
        (part) => part.reportId,
      );
      duplicatesRemoved += once.dropped;

      const named = new Map<number, StateContributionRow[]>();
      const sums = new Map<number, IndividualSums>();
      for (const part of once.kept) {
        const rowCycle = cycleOfDate(part.date);
        if (part.kind === 'named') {
          if (part.organisationName === null) bump(dropped, 'entity_unnamed');
          const list = named.get(rowCycle) ?? [];
          list.push({
            filerId: part.filerId,
            reportId: part.reportId,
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
          reportId: part.reportId,
          date: part.date,
          amountCents: part.amountCents,
          category: NO_CATEGORY,
          classified: false,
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
      ctx.log.info('md_sbe.filers', { filers: listedFilers.length });
      return { filers: listedFilers, cycles };
    })();
    return index;
  };

  const adapter: MdSbeAdapter = {
    id: 'md-sbe',
    state: 'MD',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new MdSbeError('window_rule_unsupported');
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
        datasets[MD_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: MD_HOME_PAGE,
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

export const mdSbeEntry: StateAdapterEntry = {
  id: 'md-sbe',
  state: 'MD',
  profile: mdSbeProfile,
  create: (classifier) => makeMdSbeAdapter({ classifier }),
};
