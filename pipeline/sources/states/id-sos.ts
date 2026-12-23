// Idaho Secretary of State: the `id-sos` state funding adapter. The Sunshine campaign finance
// portal serves a public JSON API (`api-sunshine.voteidaho.gov`) for registered candidate details
// (including office and legislative district), available bulk download years, and yearly CSV
// exports of contributions and loans. The adapter fetches the candidate list, discovers the
// available contribution years from the floor cycle's start year through today's year, and streams
// each yearly CSV in memory through the fetcher without writing raw bytes to disk or bucket.
//
// Each candidate contribution row carries a transaction ID, transaction type and subtype (itemized,
// unitemized, in-kind, anonymous, interest, loans, returns), contributor type, contributor names
// and ZIP code, date, amount, and regular or timed report metadata. Loans, returns, interest,
// transfers and non-positive amounts are dropped by reason. Organisation and party rows keep their
// filed company/organisation name unless it looks like personal contact data or a person's name;
// individual, candidate and self contributor names and ZIP codes are hashed in memory to count
// contributors and dropped immediately. When a transaction ID appears on multiple filings, only
// the latest filing is kept. The export carries no report summary or per-report link.
import { Transform, pipeline } from 'node:stream';
import type { Readable, TransformCallback } from 'node:stream';
import { parse } from 'csv-parse';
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

export const ID_DATASET_ID = 'id-sos-cf';
export const SOURCE_IDS = ['id-sos-cf'] as const;
export const ID_STATE_CODE = 'ID';

/** The public bulk downloads page on the Sunshine portal. */
export const ID_DOWNLOADS_PAGE = 'https://sunshine.voteidaho.gov/public/cf/downloads';
const ID_API = 'https://api-sunshine.voteidaho.gov/api';
/** Registered candidates list endpoint (POST with pageNumber and pageSize). */
export const ID_CANDIDATES_URL = `${ID_API}/PublicFilerDetails/GetCandidateDetails`;
/** Available bulk download years metadata endpoint (POST with pageNumber and pageSize). */
export const ID_DOWNLOAD_LIST_URL = `${ID_API}/PublicFiledReportAndDownload/GetDataDownloadDetails`;
/** Yearly bulk CSV export endpoint (POST with transactionTypeCode, type, filingYear). */
export const ID_EXPORT_URL = `${ID_API}/ExportData/GetExportPublicDownloadData`;
export const ID_CONTRIBUTION_CODE = 'TCON';
export const ID_PAGE_SIZE = 5000;
export const ID_PAGES_MAX = 20;
export const ID_LIST_MAX_BYTES = 50_000_000;
export const ID_MAX_BYTES = 500_000_000;

/** One covered Idaho office: either a legislative chamber or a statewide office type. */
export type IdOffice = { readonly chamber: Chamber | null; readonly officeType: string | null };

/**
 * Covered Idaho offices mapped from the Sunshine candidates list: both legislative chambers and
 * the modeled statewide executive and appellate court offices.
 */
export const ID_OFFICES: Readonly<Record<string, IdOffice>> = {
  'State Representative': { chamber: 'house', officeType: null },
  'State Senator': { chamber: 'senate', officeType: null },
  Governor: { chamber: null, officeType: 'governor' },
  'Lieutenant Governor': { chamber: null, officeType: 'statewide-executive-other' },
  'Secretary of State': { chamber: null, officeType: 'secretary-of-state' },
  'State Controller': { chamber: null, officeType: 'state-treasurer' },
  'State Treasurer': { chamber: null, officeType: 'state-treasurer' },
  'Attorney General': { chamber: null, officeType: 'attorney-general' },
  'Supreme Court Justice': { chamber: null, officeType: 'state-appellate-judge' },
  'Appellate Court Judge': { chamber: null, officeType: 'state-appellate-judge' },
};

/** Keys read from each candidate-list item. */
export const ID_CANDIDATE_KEYS = [
  'filerEntityID',
  'filerName',
  'office',
  'cityDistrict',
  'jurisdiction',
] as const;

/** Keys read from each download-list item. */
export const ID_DOWNLOAD_KEYS = ['transactionTypeCode', 'year'] as const;

/** Required columns read from every contribution CSV row. */
export const ID_CONTRIBUTION_COLUMNS = [
  'Filing Entity ID',
  'Registration Type',
  'Transaction Id',
  'Transaction Type',
  'Transaction Sub Type',
  'Contributor Type',
  'Contributor Last Name',
  'Contributor First Name',
  'Contributor Company Name',
  'Transaction Date',
  'Transaction Amount',
  'Timed Report Name',
  'Timed Report Date',
  'Report Name',
  'Report Filed Date',
] as const;

/** Optional ZIP column hashed with individual names to count contributors and dropped immediately. */
export const ID_COUNT_COLUMNS = { zip: 'Contributor Address Zip Code' } as const;

/** Expected Registration Type for candidate rows. */
export const ID_CANDIDATE_REGISTRATION = 'Candidate';
/** Expected Transaction Type for contribution rows. */
export const ID_CONTRIBUTION_TYPE = 'Contribution';
/** Non-contribution Transaction Type values mapped to drop reasons. */
export const ID_NOT_CONTRIBUTION_TYPES: Readonly<Record<string, string>> = {
  'Loan Received': 'loan',
  'Loan Forgiven': 'loan',
  'Outstanding Loan': 'loan',
  'Return Contribution': 'refund',
};
/** Transaction Sub Type values counted as contributions received (including in-kind). */
export const ID_CONTRIBUTION_SUBTYPES: ReadonlySet<string> = new Set([
  'Itemized',
  'Unitemized',
  'In-Kind',
  'Anonymous',
]);
/** Non-contribution Transaction Sub Type values mapped to drop reasons. */
export const ID_NOT_CONTRIBUTION_SUBTYPES: Readonly<Record<string, string>> = {
  Interest: 'interest',
};
/** Fallback class for rows with an empty filed contributor type (unitemized / anonymous). */
export const ID_UNCLASSIFIED = 'UNCLASSIFIED';

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Person: 'individual',
  // Another candidate is a person as filed: summed in individuals, never named.
  Candidate: 'individual',
  Self: 'self',
  Company: 'organisation',
  'Political Committee': 'organisation',
  'Central Committee': 'party_caucus',
  [ID_UNCLASSIFIED]: 'unclassified',
};

const ENTITY_ID = /^\d{1,12}$/u;
const DISTRICT = /^(?:Legislative\s+)?District\s+(\d{1,2})$/iu;
const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const ZIP = /^(\d{5})(?:-?\d{4})?$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A required CSV column or JSON key is missing from an API response or file header. */
export class IdFieldsChanged extends Error {
  override readonly name = 'IdFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

/** The host refused a request via policy block or bot challenge. */
export class IdSourceRefused extends Error {
  override readonly name = 'IdSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The source register does not clear this dataset for automated reading. */
export class IdSourceNotCleared extends Error {
  override readonly name = 'IdSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: IdSourceNotCleared['reason']) {
    super(`source_not_cleared: ${ID_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** An API request or CSV download failed before completion. */
export class IdExportFailed extends Error {
  override readonly name = 'IdExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** Unsupported request passed to the adapter. */
export class IdSosError extends Error {
  override readonly name = 'IdSosError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: IdSosError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// Profile

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function officeOf(officeText: string | null): IdOffice | null {
  if (officeText === null) {
    return null;
  }
  const text = oneSpace(officeText);
  return Object.hasOwn(ID_OFFICES, text) ? (ID_OFFICES[text] ?? null) : null;
}

export const idSosProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'office_full_name', 'full_name'],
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
  stateNameTokens: ['IDAHO', 'ID'],
  datasets: [ID_DATASET_ID],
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

/** Parses `MM/DD/YYYY` or `YYYY-MM-DD` (with optional time suffix) into a validated ISO date. */
export function parseIdDate(text: string): string | null {
  const trimmed = text.trim();
  let iso: string | null = null;
  const slash = SOURCE_DATE.exec(trimmed);
  if (slash !== null) {
    iso = `${slash[3] ?? ''}-${(slash[1] ?? '').padStart(2, '0')}-${(slash[2] ?? '').padStart(2, '0')}`;
  } else {
    const dashed = ISO_DATE.exec(trimmed);
    if (dashed !== null) {
      iso = `${dashed[1] ?? ''}-${dashed[2] ?? ''}-${dashed[3] ?? ''}`;
    }
  }
  if (iso === null || !IsoDateSchema.safeParse(iso).success) {
    return null;
  }
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Normalises currency amounts (`$15,000.00`, `($50.00)`, `-25.00`) for `parseCents`. */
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
    rest = rest.slice(1).trim();
  }
  rest = rest.replace(/(?<=\d),(?=\d)/gu, '');
  return negative ? `-${rest}` : rest;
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

/** Extracts the leading five-digit ZIP code, or null. */
export function zipOf(text: string | null): string | null {
  return text === null ? null : (ZIP.exec(text.trim())?.[1] ?? null);
}

/** First and last filing years read: from the floor cycle's start year through today's year. */
export function idYearBounds(today: string): { first: number; last: number } {
  return { first: cycleOfYear(STATE_MONEY_FIRST_YEAR) - 1, last: Number(today.slice(0, 4)) };
}

/** Selects sorted available contribution years capped at today's year. */
export function idContributionYears(yearCsv: string, today: string): number[] {
  const { first, last } = idYearBounds(today);
  const years = new Set<number>();
  for (const part of yearCsv.split(',')) {
    const year = Number(part.trim());
    if (Number.isInteger(year) && year >= first && year <= last) {
      years.add(year);
    }
  }
  return [...years].sort((a, b) => a - b);
}

type Page = { readonly total: number; readonly items: readonly Record<string, unknown>[] };

/** Parses `{ data: { items: [...], totalItems }, succeeded }`, returning null if malformed. */
export function parseIdPage(text: string): Page | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const data = (value as { data?: unknown }).data;
  if (typeof data !== 'object' || data === null) return null;
  const { items, totalItems } = data as { items?: unknown; totalItems?: unknown };
  if (typeof totalItems !== 'number' || !Number.isInteger(totalItems) || !Array.isArray(items)) {
    return null;
  }
  const out: Record<string, unknown>[] = [];
  for (const item of items as unknown[]) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
    out.push(item as Record<string, unknown>);
  }
  return { total: totalItems, items: out };
}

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

/**
 * Converts one Sunshine candidate record into a StateFiler with electionYear null (entity IDs
 * span multiple election years). Returns null for non-state jurisdictions, uncovered offices,
 * missing legislative districts, invalid IDs, or unnamed candidates.
 */
export function idFilerOf(item: Record<string, unknown>): StateFiler | null {
  const jurisdiction = stringOf(item.jurisdiction);
  if (jurisdiction !== null && jurisdiction !== 'Idaho State') {
    return null;
  }
  const filerId = stringOf(item.filerEntityID);
  const officeText = stringOf(item.office);
  const candidateName = stringOf(item.filerName);
  const office = officeOf(officeText);
  if (filerId === null || !ENTITY_ID.test(filerId) || office === null || candidateName === null) {
    return null;
  }
  let district: string | null = null;
  if (office.chamber !== null) {
    const digits = DISTRICT.exec(stringOf(item.cityDistrict) ?? '')?.[1];
    if (digits === undefined) return null;
    district = String(Number(digits));
  }
  return { filerId, officeText, district, candidateName, electionYear: null };
}

/** Header column lookup; `missing` holds the first required column absent from the header. */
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
// CSV streaming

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

export async function readIdCsv(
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
  if (width < 0) {
    return ID_CONTRIBUTION_COLUMNS[0];
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Row parsing & amendment deduplication

export type IdReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
};

export type IdReport = { readonly name: string; readonly filed: string };

export type IdPart = {
  readonly filerId: string;
  readonly report: IdReport;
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

export type IdRowOutcome =
  { kind: 'part'; part: IdPart } | { kind: 'drop'; reason: string } | { kind: 'skip' };

export function idReportId(report: IdReport): string {
  return `${report.filed} ${report.name}`;
}

function personName(record: readonly string[], cols: Columns): string | null {
  const name = oneSpace(
    `${cell(record, cols.at('Contributor First Name'))} ${cell(record, cols.at('Contributor Last Name'))}`,
  );
  return name === '' ? null : name;
}

/**
 * Resolves a safe organisation name for non-individual contributor rows: prefers Contributor
 * Company Name, falling back to Contributor Last Name only when Contributor First Name is empty
 * or matches it, and rejects any personal contact data or person-shaped name.
 */
export function idOrganisationName(record: readonly string[], cols: Columns): string | null {
  const company = oneSpace(cell(record, cols.at('Contributor Company Name')));
  if (company !== '') {
    return looksPersonal(company) || looksLikePersonName(company) ? null : company;
  }
  const last = oneSpace(cell(record, cols.at('Contributor Last Name')));
  const first = oneSpace(cell(record, cols.at('Contributor First Name')));
  if (last === '' || looksPersonal(last) || looksLikePersonName(last)) {
    return null;
  }
  return first === '' || first.toUpperCase() === last.toUpperCase() ? last : null;
}

/**
 * Parses one row of a covered candidate registrant. Drops loans, returns, interest, transfers,
 * invalid rows and non-positive amounts. Hashes individual names and ZIPs in memory and drops all
 * personal text immediately.
 */
export function parseIdRow(
  record: readonly string[],
  cols: Columns,
  reader: IdReader,
): IdRowOutcome {
  if (oneSpace(cell(record, cols.at('Registration Type'))) !== ID_CANDIDATE_REGISTRATION) {
    return { kind: 'skip' };
  }
  const filerId = cell(record, cols.at('Filing Entity ID'));
  if (!ENTITY_ID.test(filerId)) {
    return { kind: 'skip' };
  }
  const txType = oneSpace(cell(record, cols.at('Transaction Type')));
  if (txType !== ID_CONTRIBUTION_TYPE) {
    if (Object.hasOwn(ID_NOT_CONTRIBUTION_TYPES, txType)) {
      return {
        kind: 'drop',
        reason: ID_NOT_CONTRIBUTION_TYPES[txType] ?? 'transaction_type_other',
      };
    }
    if (/transfer/iu.test(txType)) {
      return { kind: 'drop', reason: 'transfer' };
    }
    return { kind: 'drop', reason: 'transaction_type_other' };
  }
  const subType = oneSpace(cell(record, cols.at('Transaction Sub Type')));
  if (!ID_CONTRIBUTION_SUBTYPES.has(subType)) {
    if (Object.hasOwn(ID_NOT_CONTRIBUTION_SUBTYPES, subType)) {
      return { kind: 'drop', reason: ID_NOT_CONTRIBUTION_SUBTYPES[subType] ?? 'subtype_other' };
    }
    if (/transfer/iu.test(subType)) {
      return { kind: 'drop', reason: 'transfer' };
    }
    return { kind: 'drop', reason: 'subtype_other' };
  }
  const regular = oneSpace(cell(record, cols.at('Report Name')));
  const reportName =
    regular !== '' ? regular : oneSpace(cell(record, cols.at('Timed Report Name')));
  const filedText =
    regular !== ''
      ? cell(record, cols.at('Report Filed Date'))
      : cell(record, cols.at('Timed Report Date'));
  const date = parseIdDate(cell(record, cols.at('Transaction Date')));
  const filed = parseIdDate(filedText);
  const amountCents = centsOf(cell(record, cols.at('Transaction Amount')));
  if (date === null || filed === null || amountCents === null || reportName === '') {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (amountCents <= 0) {
    return { kind: 'drop', reason: 'refund' };
  }
  const report: IdReport = { name: reportName, filed };
  const transactionId = optional(record, cols.at('Transaction Id'));
  const filedClass = oneSpace(cell(record, cols.at('Contributor Type')));
  const contributorClass = filedClass === '' ? ID_UNCLASSIFIED : filedClass;
  const category = Object.hasOwn(CLASSES, contributorClass) ? CLASSES[contributorClass] : undefined;
  const base = { filerId, report, transactionId, date, amountCents, contributorClass };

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
    const name = personName(record, cols);
    const contributor =
      reader.count && name !== null
        ? reader.classifier.hash(name, zipOf(optional(record, cols.at(ID_COUNT_COLUMNS.zip))))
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
      { kind: 'individual', employer: null, occupation: null },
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
  const organisationName = idOrganisationName(record, cols);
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

function transactionKey(part: IdPart): string | null {
  return part.transactionId === null ? null : `${part.filerId}\u0000${part.transactionId}`;
}

/** Latest filing key per `(filerId, transactionId)` so amended earlier filings are superseded. */
export function latestFilings(parts: readonly IdPart[]): Map<string, string> {
  const latest = new Map<string, string>();
  for (const part of parts) {
    const key = transactionKey(part);
    if (key === null) continue;
    const stamp = idReportId(part.report);
    const known = latest.get(key);
    if (known === undefined || stamp > known) {
      latest.set(key, stamp);
    }
  }
  return latest;
}

/** True when the same transaction appears on a later filing. */
export function superseded(part: IdPart, latest: ReadonlyMap<string, string>): boolean {
  const key = transactionKey(part);
  const newest = key === null ? undefined : latest.get(key);
  return newest !== undefined && newest > idReportId(part.report);
}

// ---------------------------------------------------------------------------------------------
// Adapter

export type IdAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  readonly classifier?: StateClassifier;
};

type IdSosAdapter = StateMoneyAdapter & { report(): AdapterReport };

type CycleRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
};

type Index = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, CycleRows>;
};

/**
 * Builds one `id-sos` adapter instance. Fetches the registered candidates, discovers available
 * yearly contribution files, and streams each year's CSV once per run in memory.
 */
export function makeIdSosAdapter(deps: IdAdapterDeps = {}): IdSosAdapter {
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
    const entry = (await loadRegister()).find((item) => item.id === ID_DATASET_ID);
    if (entry === undefined) {
      throw new IdSourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new IdSourceNotCleared('forbidden');
    }
    return entry;
  };

  const streamPost = async (
    ctx: RunContext,
    url: string,
    payload: Record<string, unknown>,
    maxBytes: number,
    consume: (body: Readable) => Promise<void>,
  ): Promise<void> => {
    requests += 1;
    const result = await ctx.fetcher.stream(
      {
        url,
        class: 'dataset',
        state: ID_STATE_CODE,
        maxBytes,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: new TextEncoder().encode(JSON.stringify(payload)),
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
        throw new IdSourceRefused(ID_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new IdSourceRefused(ID_DATASET_ID, result.reason);
      case 'not_modified':
        throw new IdExportFailed('not_modified');
      case 'error':
        throw new IdExportFailed(result.reason);
    }
  };

  const postText = async (
    ctx: RunContext,
    url: string,
    payload: Record<string, unknown>,
  ): Promise<string> => {
    let out = '';
    await streamPost(ctx, url, payload, ID_LIST_MAX_BYTES, async (body) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
      out = Buffer.concat(chunks).toString('utf8');
    });
    return out;
  };

  const grid = async (
    ctx: RunContext,
    url: string,
    keys: readonly string[],
    what: string,
    pageSize: number,
  ): Promise<Record<string, unknown>[]> => {
    const items: Record<string, unknown>[] = [];
    for (let page = 1; page <= ID_PAGES_MAX; page += 1) {
      const parsed = parseIdPage(await postText(ctx, url, { pageNumber: page, pageSize }));
      if (parsed === null) {
        throw new IdFieldsChanged(ID_DATASET_ID, what);
      }
      for (const item of parsed.items) {
        const missing = missingKey(item, keys);
        if (missing !== null) throw new IdFieldsChanged(ID_DATASET_ID, `${what}.${missing}`);
        items.push(item);
      }
      if (parsed.items.length === 0 || items.length >= parsed.total) return items;
    }
    throw new IdExportFailed('too_many_pages');
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const filers = new Map<string, StateFiler>();
      for (const item of await grid(
        ctx,
        ID_CANDIDATES_URL,
        ID_CANDIDATE_KEYS,
        'candidates',
        ID_PAGE_SIZE,
      )) {
        const filer = idFilerOf(item);
        if (filer !== null && !filers.has(filer.filerId)) {
          filers.set(filer.filerId, filer);
        }
      }

      const downloads = await grid(ctx, ID_DOWNLOAD_LIST_URL, ID_DOWNLOAD_KEYS, 'downloads', 20);
      const contribEntry = downloads.find(
        (item) => stringOf(item.transactionTypeCode) === ID_CONTRIBUTION_CODE,
      );
      if (contribEntry === undefined) {
        throw new IdFieldsChanged(ID_DATASET_ID, 'downloads.TCON');
      }
      const years = idContributionYears(stringOf(contribEntry.year) ?? '', ctx.today);

      const parts: IdPart[] = [];
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
      for (const year of years) {
        const started = performance.now();
        let rows = 0;
        await streamPost(
          ctx,
          ID_EXPORT_URL,
          { transactionTypeCode: ID_CONTRIBUTION_CODE, type: 'CSV', filingYear: String(year) },
          ID_MAX_BYTES,
          async (body) => {
            let cols: Columns | null = null;
            let reader: IdReader | null = null;
            const missing = await readIdCsv(
              body,
              counts,
              (header) => {
                cols = columnsOf(header, ID_CONTRIBUTION_COLUMNS);
                const present = new Set(header);
                reader = {
                  classifier,
                  count: countColumnReadable(ID_COUNT_COLUMNS.zip, present, recorded),
                };
                return cols.missing;
              },
              (record) => {
                if (cols === null || reader === null) return;
                rows += 1;
                if (!filers.has(cell(record, cols.at('Filing Entity ID')))) {
                  bump(dropped, 'filer_not_covered');
                  return;
                }
                const outcome = parseIdRow(record, cols, reader);
                if (outcome.kind === 'skip') return;
                if (outcome.kind === 'drop') {
                  bump(dropped, outcome.reason);
                  return;
                }
                parts.push(outcome.part);
              },
            );
            if (missing !== null) {
              throw new IdFieldsChanged(ID_DATASET_ID, missing);
            }
          },
        );
        rowsRead += rows;
        ctx.log.info('id_sos.pass', {
          dataset: ID_DATASET_ID,
          year,
          rows_read: rows,
          seconds: Math.round((performance.now() - started) / 1000),
        });
      }

      bump(dropped, 'malformed_line', counts.malformed);
      bump(dropped, 'csv_error', counts.csvErrors);

      const latest = latestFilings(parts);
      const named = new Map<number, StateContributionRow[]>();
      const sums = new Map<number, IndividualSums>();
      for (const part of parts) {
        if (superseded(part, latest)) {
          duplicatesRemoved += 1;
          continue;
        }
        const rowCycle = cycleOfDate(part.date);
        const reportId = idReportId(part.report);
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
      ctx.log.info('id_sos.filers', { filers: listedFilers.length });
      return { filers: listedFilers, cycles };
    })();
    return index;
  };

  const adapter: IdSosAdapter = {
    id: 'id-sos',
    state: 'ID',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new IdSosError('window_rule_unsupported');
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
        datasets[ID_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: ID_DOWNLOADS_PAGE,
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

export const idSosEntry: StateAdapterEntry = {
  id: 'id-sos',
  state: 'ID',
  profile: idSosProfile,
  create: (classifier) => makeIdSosAdapter({ classifier }),
};
