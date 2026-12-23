// Connecticut State Elections Enforcement Commission: the `ct-seec` state funding adapter. The
// eCRIS bulk downloads page lists yearly CSV and XLSX files of receipts reported by candidate and
// exploratory committees, each carrying committee ID, candidate first and last name, office sought,
// legislative district, receipt type, contributor details, employer, occupation, transaction date,
// filing date, report ID and amendment status. The adapter reads the download index page once per
// run, selects one file per election year from the floor through the current year (preferring CSV
// when both formats are linked), and streams each file once in memory through the fetcher without
// writing raw bytes to disk or the bucket.
//
// Only candidate committees seeking a seat in the General Assembly or a covered statewide office
// are listed as filers. Non-contribution receipts (miscellaneous non-contribution receipts and
// transfers, public grants, loans, interest, reimbursements, tag sale and ad-book proceeds, and
// own-candidate committee transfers) are dropped by reason. In-kind contributions are counted in
// receipts. Organisation rows keep their name as filed unless a contributor first name is present
// or the text looks like a person or personal contact detail. Individual rows hash name and ZIP
// code in memory and pass employer and occupation to the classifier only when recorded in the
// source register. Exact repeats across original and amended reports are deduplicated to keep the
// latest filing.
import { Transform, pipeline } from 'node:stream';
import type { Readable, TransformCallback } from 'node:stream';
import { load } from 'cheerio';
import { parse } from 'csv-parse';
import { IsoDateSchema, looksLikePersonName, looksPersonal, parseName } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readXlsxSheets } from '../../lib/xlsx.ts';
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

export const CT_DATASET_ID = 'ct-seec-cf';
export const SOURCE_IDS = ['ct-seec-cf'] as const;
export const CT_STATE_CODE = 'CT';

/** The eCRIS current and previous years bulk download index page. */
export const CT_DOWNLOADS_PAGE = 'https://seec.ct.gov/Portal/eCRIS/CurPreYears';
/** The only host bulk receipt downloads may come from. */
export const CT_DOWNLOADS_HOST = 'seec.ct.gov';

export const CT_PAGE_MAX_BYTES = 2_000_000;
export const CT_FILE_MAX_BYTES = 500_000_000;

/** One covered Connecticut office: its legislative chamber, or its statewide office type. */
export type CtOffice = { readonly chamber: Chamber | null; readonly officeType: string | null };

/**
 * The offices covered by Connecticut state templates: both chambers of the General Assembly and
 * the six elected constitutional statewide executive offices.
 */
export const CT_OFFICES: Readonly<Record<string, CtOffice>> = {
  'State Representative': { chamber: 'house', officeType: null },
  'State Senator': { chamber: 'senate', officeType: null },
  Governor: { chamber: null, officeType: 'governor' },
  'Lieutenant Governor': { chamber: null, officeType: 'statewide-executive-other' },
  'Secretary of the State': { chamber: null, officeType: 'secretary-of-state' },
  'State Treasurer': { chamber: null, officeType: 'state-treasurer' },
  'State Comptroller': { chamber: null, officeType: 'state-treasurer' },
  'Attorney General': { chamber: null, officeType: 'attorney-general' },
};

/** Required columns read from each candidate/exploratory committee receipts file. */
export const CT_CONTRIBUTION_COLUMNS = [
  'Committee',
  'Contributor Name',
  'District',
  'Office Sought',
  'Receipt Type',
  'Committee Type',
  'Transaction Date',
  'File To State',
  'Amount',
  'Receipt State',
  'Committee ID',
  'Report ID',
  'Contributor First Name',
  'Contributor Last Name',
  'Candidate First Name',
  'Candidate Last Name',
] as const;

/** Optional individual employer and occupation columns, read only when recorded. */
export const CT_TEXT_COLUMNS = {
  employer: 'Employer',
  occupation: 'Occupation',
} as const;

/** Optional individual counting columns (name and ZIP code), hashed and dropped in memory. */
export const CT_COUNT_COLUMNS = {
  name: 'Contributor Name',
  zip: 'zip',
} as const;

/** Committee type of candidate campaigns; exploratory committees with undetermined office are skipped. */
export const CT_CANDIDATE_COMMITTEE_TYPE = 'Candidate Committee';

/** Non-contribution receipt types dropped by reason. */
export const CT_NOT_CONTRIBUTION_TYPES: Readonly<Record<string, string>> = {
  'Misc. Monetary NCC': 'transfer',
  'Public Grants': 'public_funding',
  'Loans Received': 'loan',
  'Interest from Authorized Accounts': 'interest',
  'Reimbursements and Distribution of Surplus': 'reimbursement',
  'Tag Sale Proceeds': 'other_receipt',
  'Advertising Book Proceeds': 'other_receipt',
};

/** Contributor class for untyped, small-contributor or in-kind receipt rows without a donor class. */
export const CT_UNCLASSIFIED = 'UNCLASSIFIED';

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  'Itemized Contributions from Individuals': 'individual',
  'Personal Funds of Candidate': 'self',
  'Expenses Paid by Candidate': 'self',
  'Contributions from Other Committees': 'organisation',
  'In Kind Contribution': 'unclassified',
  'In Kind NCC': 'unclassified',
  'In Kind NCC Associated with a House Party': 'unclassified',
  'Total Contributions From Small Contributors': 'unclassified',
  [CT_UNCLASSIFIED]: 'unclassified',
};

const RECEIPTS_LINK =
  /\/ecrisreporting\/Data\/eCrisDownloads\/exportdatafiles\/Receipts(\d{4})ElectionYearCandidateExploratoryCommittees\.(csv|xlsx)$/iu;
const COMMITTEE_ID = /^\d{1,12}$/u;
const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const DISTRICT_NUM = /(\d{1,3})/u;
const ZIP_DIGITS = /(\d{5})/u;
const OWN_COMMITTEE_CUE =
  /\b(?:CAMPAIGN|CANDIDATE|CARRYOVER|COMMITTEE|ELECT|EXPLORATORY|FOR|FRIENDS|REELECT|RE-ELECT|TRANSFER)\b/u;
const BUSINESS_OR_PARTY_CUE =
  /\b(?:INC|LLC|LLP|CORP|CORPORATION|COMPANY|CO|ASSOCIATES|PARTNERS|GROUP|BANK|TRUST|INSURANCE|HOSPITAL|CLINIC|LAW|FIRM|COUNTY|PARTY|DEMOCRATIC|REPUBLICAN|PAC|UNION)\b/u;

// ---------------------------------------------------------------------------------------------
// Errors

export class CtFieldsChanged extends Error {
  override readonly name = 'CtFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

export class CtSourceRefused extends Error {
  override readonly name = 'CtSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

export class CtSourceNotCleared extends Error {
  override readonly name = 'CtSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: CtSourceNotCleared['reason']) {
    super(`source_not_cleared: ${CT_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

export class CtExportFailed extends Error {
  override readonly name = 'CtExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

export class CtSeecError extends Error {
  override readonly name = 'CtSeecError';
  readonly reason: 'window_rule_unsupported' | 'download_link_missing';

  constructor(reason: CtSeecError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// Profile

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function officeOf(officeText: string | null): CtOffice | null {
  if (officeText === null) return null;
  const text = oneSpace(officeText);
  return Object.hasOwn(CT_OFFICES, text) ? (CT_OFFICES[text] ?? null) : null;
}

export const ctSeecProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'office_full_name'],
  chamberOf(officeText): Chamber | null {
    return officeOf(officeText)?.chamber ?? null;
  },
  termYears: null,
  statewideOfficeOf(officeText): string | null {
    return officeOf(officeText)?.officeType ?? null;
  },
  duplicateRule: 'exact_repeat_other_report',
  reportUrl: () => null,
  nameFormat: 'first_last',
  stateNameTokens: ['CONNECTICUT', 'CT', 'CONN'],
  datasets: [CT_DATASET_ID],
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

/** Parses `MM/DD/YYYY`, `YYYY-MM-DD`, or Excel serial day numbers into a valid ISO date. */
export function parseCtDate(text: string): string | null {
  const trimmed = text.trim();
  let iso: string | null = null;
  const mdy = SOURCE_DATE.exec(trimmed);
  if (mdy !== null) {
    iso = `${mdy[3] ?? ''}-${(mdy[1] ?? '').padStart(2, '0')}-${(mdy[2] ?? '').padStart(2, '0')}`;
  } else {
    const ymd = ISO_DATE.exec(trimmed);
    if (ymd !== null) {
      iso = `${ymd[1] ?? ''}-${ymd[2] ?? ''}-${ymd[3] ?? ''}`;
    } else if (/^\d{5}(?:\.\d+)?$/u.test(trimmed)) {
      const serial = Math.floor(Number(trimmed));
      if (serial >= 30_000 && serial <= 80_000) {
        const utcMs = Date.UTC(1899, 11, 30) + serial * 86_400_000;
        iso = new Date(utcMs).toISOString().slice(0, 10);
      }
    }
  }
  if (iso === null || !IsoDateSchema.safeParse(iso).success) return null;
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Extracts a five-digit ZIP code from values like `06268-` or `06268-1234`. */
export function zipOf(text: string | null): string | null {
  if (text === null) return null;
  return ZIP_DIGITS.exec(text)?.[1] ?? null;
}

/** Extracts a legislative district number when the office is in the General Assembly. */
export function ctDistrictOf(office: CtOffice, districtText: string | null): string | null {
  if (office.chamber === null || districtText === null) return null;
  const match = DISTRICT_NUM.exec(districtText);
  return match === null ? null : String(Number(match[1]));
}

export type CtDownloadFile = {
  readonly year: number;
  readonly format: 'csv' | 'xlsx';
  readonly url: string;
};

/**
 * Extracts yearly candidate/exploratory committee receipt links from the eCRIS `CurPreYears` page,
 * capped at today's year and floored at `STATE_MONEY_FIRST_YEAR`, preferring CSV over XLSX when
 * both exist for a year.
 */
export function ctReceiptDownloads(html: string, today: string): CtDownloadFile[] {
  const maxYear = Number(today.slice(0, 4));
  const $ = load(html);
  const byYear = new Map<number, CtDownloadFile>();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (href === undefined || href === '') return;
    let url: URL;
    try {
      url = new URL(href, CT_DOWNLOADS_PAGE);
    } catch {
      return;
    }
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== CT_DOWNLOADS_HOST) return;
    const match = RECEIPTS_LINK.exec(url.pathname);
    if (match === null) return;
    const year = Number(match[1]);
    const format = (match[2]?.toLowerCase() ?? 'csv') as 'csv' | 'xlsx';
    if (!Number.isInteger(year) || year < STATE_MONEY_FIRST_YEAR || year > maxYear) return;
    const existing = byYear.get(year);
    if (existing === undefined || (existing.format === 'xlsx' && format === 'csv')) {
      byYear.set(year, { year, format, url: url.toString() });
    }
  });
  return [...byYear.values()].sort((a, b) => a.year - b.year);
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
  const parsed = parseName(candidateName, 'first_last');
  const lastWords = normaliseWords(parsed.last ?? '')
    .split(' ')
    .filter((word) => word.length >= 2);
  if (lastWords.length === 0) return false;
  const sourceTokens = new Set(normSource.split(' '));
  const hasLast = lastWords.every((word) => sourceTokens.has(word));
  return hasLast && OWN_COMMITTEE_CUE.test(normSource) && !BUSINESS_OR_PARTY_CUE.test(normSource);
}

/**
 * Whether a non-individual contributor name may be kept and sent to the organisation classifier:
 * never when a contributor first name is populated or when the text looks like personal contact
 * data or a person's name.
 */
export function ctOrganisationNamed(filedName: string, firstName: string | null): boolean {
  return firstName === null && !looksPersonal(filedName) && !looksLikePersonName(filedName);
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
// Streaming CSV & XLSX readers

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

export async function readCtCsv(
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
  if (width < 0) return CT_CONTRIBUTION_COLUMNS[0];
  return null;
}

export async function readCtXlsx(
  body: Readable,
  onHeader: (header: readonly string[]) => string | null,
  onRecord: (record: readonly string[]) => void,
): Promise<string | null> {
  let firstSheet: string | null = null;
  let width = -1;
  for await (const row of readXlsxSheets(body, {})) {
    if (firstSheet === null) firstSheet = row.sheet;
    if (row.sheet !== firstSheet) break;
    const cells = row.values.map((v) => (v === null ? '' : String(v).trim()));
    if (cells.every((c) => c === '')) continue;
    if (width < 0) {
      width = cells.length;
      const missing = onHeader(cells);
      if (missing !== null) return missing;
      continue;
    }
    onRecord(cells);
  }
  if (width < 0) return CT_CONTRIBUTION_COLUMNS[0];
  return null;
}

// ---------------------------------------------------------------------------------------------
// Row parsing

export type CtReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
  readonly text: boolean;
};

export type CtPart = {
  readonly filerId: string;
  readonly filer: StateFiler;
  readonly reportId: string;
  readonly reportOrderKey: string;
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
      readonly category: CategoryResult;
      readonly classified: boolean;
      readonly contributor: ContributorHash | null;
      readonly counted: boolean;
    }
);

export type CtRowOutcome =
  | { readonly kind: 'part'; readonly part: CtPart }
  | { readonly kind: 'drop'; readonly reason: string }
  | { readonly kind: 'skip' };

export function parseCtRow(
  record: readonly string[],
  cols: Columns,
  reader: CtReader,
  electionYear: number | null = null,
): CtRowOutcome {
  if (oneSpace(cell(record, cols.at('Committee Type'))) !== CT_CANDIDATE_COMMITTEE_TYPE) {
    return { kind: 'skip' };
  }
  const filerId = cell(record, cols.at('Committee ID'));
  if (!COMMITTEE_ID.test(filerId)) {
    return { kind: 'skip' };
  }
  const rawOffice = oneSpace(cell(record, cols.at('Office Sought')));
  const office = officeOf(rawOffice);
  if (office === null) {
    return { kind: 'skip' };
  }
  const district = ctDistrictOf(office, optional(record, cols.at('District')));
  if (office.chamber !== null && district === null) {
    return { kind: 'skip' };
  }
  const candFirst = oneSpace(cell(record, cols.at('Candidate First Name')));
  const candLast = oneSpace(cell(record, cols.at('Candidate Last Name')));
  const candidateName = oneSpace(`${candFirst} ${candLast}`);
  if (candidateName === '' || looksPersonal(candidateName)) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const receiptType = oneSpace(cell(record, cols.at('Receipt Type')));
  if (Object.hasOwn(CT_NOT_CONTRIBUTION_TYPES, receiptType)) {
    return {
      kind: 'drop',
      reason: CT_NOT_CONTRIBUTION_TYPES[receiptType] ?? 'not_contribution',
    };
  }
  if (/transfer/iu.test(receiptType)) {
    return { kind: 'drop', reason: 'transfer' };
  }
  const date = parseCtDate(cell(record, cols.at('Transaction Date')));
  const filedDate = parseCtDate(cell(record, cols.at('File To State')));
  const amountCents = centsOf(cell(record, cols.at('Amount')));
  if (date === null || filedDate === null || amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (amountCents <= 0) {
    return { kind: 'drop', reason: 'refund' };
  }
  const rawReportId = oneSpace(cell(record, cols.at('Report ID')));
  const reportId = rawReportId === '' ? filedDate : rawReportId;
  const amended = oneSpace(cell(record, cols.at('Receipt State'))).toLowerCase() === 'amended';
  const reportOrderKey = `${filedDate}|${amended ? '1' : '0'}|${reportId}`;
  const contributorClass = receiptType === '' ? CT_UNCLASSIFIED : receiptType;
  const category = Object.hasOwn(ctSeecProfile.classes, contributorClass)
    ? ctSeecProfile.classes[contributorClass]
    : undefined;
  const filer: StateFiler = {
    filerId,
    officeText: rawOffice,
    district,
    candidateName,
    electionYear,
  };
  const repeatOf = (who: string): string =>
    `${filerId}\u0000${contributorClass}\u0000${date}\u0000${String(amountCents)}\u0000${who}`;
  const base = { filerId, filer, reportId, reportOrderKey, date, amountCents, contributorClass };

  if (category === 'unclassified') {
    const rawName = optional(record, cols.at(CT_COUNT_COLUMNS.name));
    const anonHash =
      rawName !== null && reader.count
        ? reader.classifier.hash(
            oneSpace(rawName),
            zipOf(optional(record, cols.at(CT_COUNT_COLUMNS.zip))),
          )
        : null;
    return {
      kind: 'part',
      part: {
        ...base,
        kind: 'individual',
        repeatKey: repeatOf(anonHash ?? ''),
        category: NO_CATEGORY,
        classified: false,
        contributor: null,
        counted: false,
      },
    };
  }
  if (category === 'individual' || category === 'self') {
    const fullName = optional(record, cols.at(CT_COUNT_COLUMNS.name));
    const contributor =
      reader.count && fullName !== null
        ? reader.classifier.hash(
            oneSpace(fullName),
            zipOf(optional(record, cols.at(CT_COUNT_COLUMNS.zip))),
          )
        : null;
    if (category === 'self') {
      return {
        kind: 'part',
        part: {
          ...base,
          kind: 'individual',
          repeatKey: repeatOf(contributor ?? ''),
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
        employer: reader.text ? optional(record, cols.at(CT_TEXT_COLUMNS.employer)) : null,
        occupation: reader.text ? optional(record, cols.at(CT_TEXT_COLUMNS.occupation)) : null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'part',
      part: {
        ...base,
        kind: 'individual',
        repeatKey: repeatOf(contributor ?? ''),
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
      part: {
        ...base,
        kind: 'named',
        repeatKey: repeatOf(''),
        organisationName: null,
        industryKey: null,
      },
    };
  }
  const committeeName = cell(record, cols.at('Committee'));
  const filedName = optional(record, cols.at('Contributor Name'));
  const firstName = optional(record, cols.at('Contributor First Name'));
  if (
    filedName !== null &&
    isOwnCandidateCommitteeTransfer(committeeName, candidateName, filedName)
  ) {
    return { kind: 'drop', reason: 'transfer' };
  }
  const organisationName =
    filedName === null || !ctOrganisationNamed(filedName, firstName) ? null : oneSpace(filedName);
  const withheldHash =
    organisationName === null && filedName !== null && reader.count
      ? reader.classifier.hash(
          oneSpace(filedName),
          zipOf(optional(record, cols.at(CT_COUNT_COLUMNS.zip))),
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

export type CtAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  readonly classifier?: StateClassifier;
};

type CtSeecAdapter = StateMoneyAdapter & { report(): AdapterReport };

type CycleRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
};

type Index = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, CycleRows>;
};

export function makeCtSeecAdapter(deps: CtAdapterDeps = {}): CtSeecAdapter {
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
    const entry = (await loadRegister()).find((item) => item.id === CT_DATASET_ID);
    if (entry === undefined) throw new CtSourceNotCleared('not_registered');
    if (entry.forbidden || entry.link_only === true) throw new CtSourceNotCleared('forbidden');
    return entry;
  };

  const stream = async (
    ctx: RunContext,
    url: string,
    maxBytes: number,
    consume: (body: Readable) => Promise<void>,
  ): Promise<void> => {
    requests += 1;
    const result = await ctx.fetcher.stream(
      {
        url,
        class: 'dataset',
        state: CT_STATE_CODE,
        maxBytes,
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
        throw new CtSourceRefused(CT_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new CtSourceRefused(CT_DATASET_ID, result.reason);
      case 'not_modified':
        throw new CtExportFailed('not_modified');
      case 'error':
        throw new CtExportFailed(result.reason);
    }
  };

  const fetchIndexHtml = async (ctx: RunContext): Promise<string> => {
    let html = '';
    await stream(ctx, CT_DOWNLOADS_PAGE, CT_PAGE_MAX_BYTES, async (body) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
      html = Buffer.concat(chunks).toString('utf8');
    });
    return html;
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const html = await fetchIndexHtml(ctx);
      const files = ctReceiptDownloads(html, ctx.today);
      if (files.length === 0) {
        throw new CtSeecError('download_link_missing');
      }

      const allParts: CtPart[] = [];
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };

      for (const file of files) {
        const started = performance.now();
        let rows = 0;
        await stream(ctx, file.url, CT_FILE_MAX_BYTES, async (body) => {
          let cols: Columns | null = null;
          let reader: CtReader | null = null;
          const onHeader = (header: readonly string[]): string | null => {
            cols = columnsOf(header, CT_CONTRIBUTION_COLUMNS);
            const present = new Set(header);
            reader = {
              classifier,
              count:
                countColumnReadable(CT_COUNT_COLUMNS.name, present, recorded) &&
                countColumnReadable(CT_COUNT_COLUMNS.zip, present, recorded),
              text:
                textColumnReadable(CT_TEXT_COLUMNS.employer, present, recorded) &&
                textColumnReadable(CT_TEXT_COLUMNS.occupation, present, recorded),
            };
            return cols.missing;
          };
          const onRecord = (record: readonly string[]): void => {
            if (cols === null || reader === null) return;
            rows += 1;
            const outcome = parseCtRow(record, cols, reader, file.year);
            if (outcome.kind === 'skip') return;
            if (outcome.kind === 'drop') {
              bump(dropped, outcome.reason);
              return;
            }
            allParts.push(outcome.part);
          };
          const missing =
            file.format === 'csv'
              ? await readCtCsv(body, counts, onHeader, onRecord)
              : await readCtXlsx(body, onHeader, onRecord);
          if (missing !== null) throw new CtFieldsChanged(CT_DATASET_ID, missing);
        });
        rowsRead += rows;
        ctx.log.info('ct_seec.pass', {
          dataset: CT_DATASET_ID,
          year: file.year,
          format: file.format,
          rows_read: rows,
          seconds: Math.round((performance.now() - started) / 1000),
        });
      }

      bump(dropped, 'malformed_line', counts.malformed);
      bump(dropped, 'csv_error', counts.csvErrors);

      const groups = new Map<string, number[]>();
      allParts.forEach((part, idx) => {
        const list = groups.get(part.repeatKey);
        if (list === undefined) groups.set(part.repeatKey, [idx]);
        else list.push(idx);
      });
      const keep = new Set<number>();
      let droppedRepeats = 0;
      for (const indexes of groups.values()) {
        const reports = new Set(indexes.map((i) => allParts[i]?.reportOrderKey ?? ''));
        if (reports.size < 2) {
          for (const i of indexes) keep.add(i);
          continue;
        }
        let newest = indexes[0] ?? 0;
        for (const i of indexes) {
          if (
            byteOrder(allParts[i]?.reportOrderKey ?? '', allParts[newest]?.reportOrderKey ?? '') > 0
          ) {
            newest = i;
          }
        }
        keep.add(newest);
        droppedRepeats += indexes.length - 1;
      }
      duplicatesRemoved += droppedRepeats;
      const keptParts = allParts.filter((_, i) => keep.has(i));

      const filersById = new Map<string, StateFiler>();
      const named = new Map<number, StateContributionRow[]>();
      const sums = new Map<number, IndividualSums>();
      for (const part of keptParts) {
        const existing = filersById.get(part.filerId);
        if (
          existing === undefined ||
          (part.filer.electionYear !== null &&
            (existing.electionYear === null || part.filer.electionYear > existing.electionYear))
        ) {
          filersById.set(part.filerId, part.filer);
        }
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
      const listedFilers = [...filersById.values()].sort((a, b) => idOrder(a.filerId, b.filerId));
      ctx.log.info('ct_seec.filers', { filers: listedFilers.length });
      return { filers: listedFilers, cycles };
    })();
    return index;
  };

  const adapter: CtSeecAdapter = {
    id: 'ct-seec',
    state: 'CT',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new CtSeecError('window_rule_unsupported');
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
        datasets[CT_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: CT_DOWNLOADS_PAGE,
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

export const ctSeecEntry: StateAdapterEntry = {
  id: 'ct-seec',
  state: 'CT',
  profile: ctSeecProfile,
  create: (classifier) => makeCtSeecAdapter({ classifier }),
};
