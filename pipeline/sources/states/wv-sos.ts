// West Virginia Secretary of State: the `wv-sos` state funding adapter. The Campaign Finance
// Reporting System exposes a public JSON API backing its Data Download and Candidates & Committees
// views. The adapter reads the registered candidates list (with office and district) and the list
// of yearly contribution files, resolves each year's CSV download address from the first covered
// cycle year through today's year, and streams every CSV in memory through the fetcher without
// writing raw bytes to disk or bucket.
//
// Each contribution row names the registrant, transaction type and category (monetary, in-kind,
// transfers of excess funds, returns, other income), contributor type, contributor name and
// address, employer, transaction date, amount and report filed date. Transfers of excess funds,
// returns, other income and non-positive amounts are dropped by reason. Organisation and party
// rows keep their filed names unless they look like personal contact data or a person's name;
// another candidate's row is kept unnamed. Individual names and ZIP codes are hashed in memory to
// count contributors, employers are passed to the contributor classifier when recorded in the
// source field list, and all personal text is dropped before leaving the row reader. Exact repeats
// filed across multiple reports are kept once. The export carries no report summary or per-report
// link.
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

export const WV_DATASET_ID = 'wv-sos-cf';
export const SOURCE_IDS = ['wv-sos-cf'] as const;
export const WV_STATE_CODE = 'WV';

/** The system's public home page. */
export const WV_HOME_PAGE = 'https://cfrs.wvsos.gov/public/home';
const WV_API = 'https://cfrs.wvsos.gov/api/Public-Service';
/** The Data Download file list endpoint (POST with pageNumber and pageSize). */
export const WV_DOWNLOAD_LIST_URL = `${WV_API}/AccessReport/getDataDownloadDataList`;
/** The Candidates & Committees list endpoint (POST with pageNumber and pageSize). */
export const WV_CANDIDATES_URL = `${WV_API}/Committee/getPublicCandidatesCommitteeDataList`;
/** The storage bucket host serving the agency's yearly contribution CSVs. */
export const WV_FILE_HOST = 'wv-cfs-prd-cfrs-sws2jwpi.s3.us-gov-east-1.amazonaws.com';
/** Page size requested per grid call; large enough to avoid server-side page overlap. */
export const WV_PAGE_SIZE = 5000;
/** Maximum number of grid pages fetched for one list. */
export const WV_PAGES_MAX = 20;
export const WV_LIST_MAX_BYTES = 50_000_000;
export const WV_MAX_BYTES = 500_000_000;
/** The dataType value identifying yearly contribution files. */
export const WV_CONTRIBUTIONS_TYPE = 'Contributions';

/** Endpoint that resolves one listed file ID to its signed download URL. */
export function wvDownloadFileUrl(id: number): string {
  return `${WV_API}/AccessReport/getDataDownloadfile/${String(id)}`;
}

/** One covered West Virginia office: either a legislative chamber or a statewide office type. */
export type WvOffice = { readonly chamber: Chamber | null; readonly officeType: string | null };

/**
 * Covered West Virginia offices mapped from the candidates list's office text: both legislative
 * chambers and the modeled statewide executive and appellate court offices.
 */
export const WV_OFFICES: Readonly<Record<string, WvOffice>> = {
  'House of Delegates': { chamber: 'house', officeType: null },
  'State Senator': { chamber: 'senate', officeType: null },
  Governor: { chamber: null, officeType: 'governor' },
  'Secretary of State': { chamber: null, officeType: 'secretary-of-state' },
  'Attorney General': { chamber: null, officeType: 'attorney-general' },
  'State Treasurer': { chamber: null, officeType: 'state-treasurer' },
  'State Auditor': { chamber: null, officeType: 'statewide-executive-other' },
  'Commissioner of Agriculture': { chamber: null, officeType: 'statewide-executive-other' },
  'Justice of the Supreme Court of Appeals': { chamber: null, officeType: 'state-appellate-judge' },
  'Judge of the Intermediate Court of Appeals': {
    chamber: null,
    officeType: 'state-appellate-judge',
  },
  'Intermediate Court of Appeals Judge': { chamber: null, officeType: 'state-appellate-judge' },
};

/** Keys read from each download-list item. */
export const WV_DOWNLOAD_KEYS = ['id', 'dataType', 'year'] as const;
/** Keys read from each candidate-list item. */
export const WV_CANDIDATE_KEYS = ['entityId', 'candidateName', 'office', 'district'] as const;

/** Required columns read from every contribution CSV row. */
export const WV_CONTRIBUTION_COLUMNS = [
  'RegistrantID',
  'TransactionType',
  'TransactionCategory',
  'TransactionDate',
  'TransactionAmount',
  'ContributorPayeeType',
  'ContributorPayeeName',
  'FiledDate',
] as const;
/** Optional employer column read for individual classification when recorded in the source entry. */
export const WV_TEXT_COLUMNS = { employer: 'EmployerName' } as const;
/** Optional columns hashed in memory for individual contributor counts and dropped immediately. */
export const WV_COUNT_COLUMNS = {
  name: 'ContributorPayeeName',
  address: 'ContributorAddress',
} as const;

/** Fallback class for rows with an empty filed contributor type. */
export const WV_UNCLASSIFIED = 'UNCLASSIFIED';
/** Expected TransactionType for contribution rows. */
export const WV_CONTRIBUTION_TYPE = 'Contributions';
/** Contributor type for another candidate: counted as organisation class but never named. */
export const WV_CANDIDATE_TYPE = 'State Candidate';

/** Filed contributor types mapped to canonical contributor categories. */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  Self: 'self',
  [WV_CANDIDATE_TYPE]: 'organisation',
  'Business or Organization': 'organisation',
  'State Political Action Committee': 'organisation',
  'Independent Expenditure Committee': 'organisation',
  'Political Party Committee / Caucus Campaign Committee': 'party_caucus',
  [WV_UNCLASSIFIED]: 'unclassified',
};

/** TransactionCategory values counted as contributions received (monetary and in-kind). */
export const WV_CONTRIBUTION_CATEGORIES: readonly string[] = ['Monetary', 'In-Kind'];

/** TransactionCategory values excluded from contributions received, keyed by drop reason. */
export const WV_NOT_CONTRIBUTION_CATEGORIES: Readonly<Record<string, string>> = {
  'Receipt of Transfer of Excess Funds': 'transfer',
  Return: 'refund',
  'Other Income': 'other_income',
};

const SOURCE_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const DISTRICT = /^(?:District\s+)?(\d{1,3})$/iu;
const TRAILING_YEAR = /\s+\d{4}$/u;
const ZIP = /\b(\d{5})(?:-\d{4})?\s*$/u;
const ENTITY_ID = /^\d{1,20}$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A required CSV column or JSON key is missing from an API response or file header. */
export class WvFieldsChanged extends Error {
  override readonly name = 'WvFieldsChanged';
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
export class WvSourceRefused extends Error {
  override readonly name = 'WvSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The source register does not clear this dataset for automated reading. */
export class WvSourceNotCleared extends Error {
  override readonly name = 'WvSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: WvSourceNotCleared['reason']) {
    super(`source_not_cleared: ${WV_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** An API request or CSV download failed before completion. */
export class WvExportFailed extends Error {
  override readonly name = 'WvExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** Unsupported request passed to the adapter. */
export class WvSosError extends Error {
  override readonly name = 'WvSosError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: WvSosError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// Profile

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function officeOf(officeText: string | null): WvOffice | null {
  if (officeText === null) {
    return null;
  }
  const text = oneSpace(officeText);
  if (Object.hasOwn(WV_OFFICES, text)) {
    return WV_OFFICES[text] ?? null;
  }
  const withoutYear = text.replace(TRAILING_YEAR, '');
  return Object.hasOwn(WV_OFFICES, withoutYear) ? (WV_OFFICES[withoutYear] ?? null) : null;
}

export const wvSosProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'office_full_name', 'full_name'],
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
  stateNameTokens: ['WEST', 'VIRGINIA', 'WV'],
  datasets: [WV_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/** Parses an ISO date prefix (`YYYY-MM-DD`, optional time suffix) and validates the calendar day. */
export function parseWvDate(text: string): string | null {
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

/** Strips thousands commas and trailing zero digits beyond two decimal places. */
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

/** Extracts the trailing five-digit ZIP code from a filed address, or null. */
export function zipOf(address: string | null): string | null {
  return address === null ? null : (ZIP.exec(address)?.[1] ?? null);
}

/** First and last filing years read: from the floor cycle's start year through today's year. */
export function wvYears(today: string): { first: number; last: number } {
  return { first: cycleOfYear(STATE_MONEY_FIRST_YEAR) - 1, last: Number(today.slice(0, 4)) };
}

/** One entry from the agency's Data Download file list. */
export type WvDownload = { readonly id: number; readonly dataType: string; readonly year: number };

/**
 * Selects the contribution CSV files within the covered year range, capped at today's year. When a
 * year appears more than once, keeps the highest file ID.
 */
export function wvContributionFiles(listed: readonly WvDownload[], today: string): WvDownload[] {
  const { first, last } = wvYears(today);
  const byYear = new Map<number, WvDownload>();
  for (const item of listed) {
    if (item.dataType !== WV_CONTRIBUTIONS_TYPE || item.year < first || item.year > last) continue;
    const seen = byYear.get(item.year);
    if (seen === undefined || item.id > seen.id) byYear.set(item.year, item);
  }
  return [...byYear.values()].sort((a, b) => a.year - b.year);
}

type Page = { readonly total: number; readonly items: readonly Record<string, unknown>[] };

/** Parses `{ responseData: { totalRecords, data: [...] } }`, returning null if malformed. */
export function parseWvPage(text: string): Page | null {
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

/** Parses one download-list item, returning null if id, dataType or year is invalid. */
export function wvDownloadOf(item: Record<string, unknown>): WvDownload | null {
  const id = item.id;
  const dataType = stringOf(item.dataType);
  const year = Number(stringOf(item.year));
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0 || dataType === null) return null;
  if (!Number.isInteger(year)) return null;
  return { id, dataType, year };
}

/**
 * Converts one candidate-list item into a StateFiler with electionYear null (registrations span
 * cycles). Returns null for uncovered offices, missing legislative districts, invalid IDs, or
 * unnamed candidates.
 */
export function wvFilerOf(item: Record<string, unknown>): StateFiler | null {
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

/** Decodes UTF-8 non-fatally so legacy single-byte punctuation in older exports does not abort. */
class Utf8Decode extends Transform {
  private readonly decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false });

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    done(null, this.decoder.decode(chunk, { stream: true }));
  }

  override _flush(done: TransformCallback): void {
    done(null, this.decoder.decode());
  }
}

/** Malformed row counts recorded during CSV parsing. */
export type CsvCounts = { malformed: number; csvErrors: number };

/**
 * Streams a CSV response, validating the header first and skipping any record whose field count
 * differs from the header's width or that triggers a parser error.
 */
export async function readWvCsv(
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
    return WV_CONTRIBUTION_COLUMNS[0];
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Row parsing

/** Classifier handle and flags for optional columns permitted by the source field list. */
export type WvReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
  readonly text: boolean;
};

type WvRowBase = {
  filerId: string;
  reportId: string;
  date: string;
  amountCents: number;
  contributorClass: string;
  repeatKey: string;
};

export type WvRowOutcome =
  | (WvRowBase & {
      kind: 'named';
      organisationName: string | null;
      industryKey: string | null;
    })
  | (WvRowBase & {
      kind: 'individual';
      category: CategoryResult;
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
    })
  | { kind: 'drop'; reason: string };

/**
 * Whether a non-individual contributor's name may be emitted and sent to the organisation
 * classifier: never another candidate's name, never personal contact data, and never a person-
 * shaped `LAST, FIRST` name without an organisation keyword.
 */
export function wvOrganisationNamed(type: string, filedName: string): boolean {
  return type !== WV_CANDIDATE_TYPE && !looksPersonal(filedName) && !looksLikePersonName(filedName);
}

/**
 * Parses one contribution row of a covered registrant. Drops non-contributions, transfers,
 * returns, other income, invalid dates/amounts and non-positive amounts. Hashes individual names
 * and ZIPs in memory and drops all personal text before returning.
 */
export function parseWvRow(
  record: readonly string[],
  cols: Columns,
  reader: WvReader,
): WvRowOutcome {
  if (oneSpace(cell(record, cols.at('TransactionType'))) !== WV_CONTRIBUTION_TYPE) {
    return { kind: 'drop', reason: 'not_contribution' };
  }
  const category = oneSpace(cell(record, cols.at('TransactionCategory')));
  if (Object.hasOwn(WV_NOT_CONTRIBUTION_CATEGORIES, category)) {
    return {
      kind: 'drop',
      reason: WV_NOT_CONTRIBUTION_CATEGORIES[category] ?? 'not_contribution',
    };
  }
  if (/transfer/iu.test(category)) {
    return { kind: 'drop', reason: 'transfer' };
  }
  if (!WV_CONTRIBUTION_CATEGORIES.includes(category)) {
    return { kind: 'drop', reason: 'category_unknown' };
  }
  const filerId = cell(record, cols.at('RegistrantID'));
  const date = parseWvDate(cell(record, cols.at('TransactionDate')));
  const amountCents = centsOf(cell(record, cols.at('TransactionAmount')));
  const filed = parseWvDate(cell(record, cols.at('FiledDate')));
  if (!ENTITY_ID.test(filerId) || date === null || amountCents === null || filed === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (amountCents <= 0) {
    return { kind: 'drop', reason: 'refund' };
  }
  const filedType = oneSpace(cell(record, cols.at('ContributorPayeeType')));
  const type = filedType === '' ? WV_UNCLASSIFIED : filedType;
  const reportId = `filed ${filed}`;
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
    const name = optional(record, cols.at(WV_COUNT_COLUMNS.name));
    const zip = zipOf(optional(record, cols.at(WV_COUNT_COLUMNS.address)));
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
        employer: reader.text ? optional(record, cols.at(WV_TEXT_COLUMNS.employer)) : null,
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
  const filedName = optional(record, cols.at(WV_COUNT_COLUMNS.name));
  const organisationName =
    filedName === null || !wvOrganisationNamed(type, filedName) ? null : oneSpace(filedName);
  const withheld =
    organisationName === null && filedName !== null && reader.count
      ? reader.classifier.hash(
          oneSpace(filedName),
          zipOf(optional(record, cols.at(WV_COUNT_COLUMNS.address))),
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

// ---------------------------------------------------------------------------------------------
// Adapter

export type WvAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  readonly classifier?: StateClassifier;
  /** Pause between retries when a nightly S3 rotation temporarily removes a CSV file. */
  readonly retryDelayMs?: number;
};

type WvSosAdapter = StateMoneyAdapter & { report(): AdapterReport };

type CycleRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
};

type Index = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, CycleRows>;
};

type Kept = Exclude<WvRowOutcome, { kind: 'drop' }>;

/**
 * Builds one `wv-sos` adapter instance. Fetches the candidate list, file list and yearly
 * contribution CSVs once per run in a single pass, caching indexed results per two-year cycle.
 */
export function makeWvSosAdapter(deps: WvAdapterDeps = {}): WvSosAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const retryDelayMs = deps.retryDelayMs ?? 8_000;
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let today: string | null = null;
  let index: Promise<Index> | null = null;

  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === WV_DATASET_ID);
    if (entry === undefined) {
      throw new WvSourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new WvSourceNotCleared('forbidden');
    }
    return entry;
  };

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
        state: WV_STATE_CODE,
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
        throw new WvSourceRefused(WV_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new WvSourceRefused(WV_DATASET_ID, result.reason);
      case 'not_modified':
        throw new WvExportFailed('not_modified');
      case 'error':
        throw new WvExportFailed(result.reason);
    }
  };

  const text = async (ctx: RunContext, url: string, post: string): Promise<string> => {
    let out = '';
    await stream(ctx, { url, post }, WV_LIST_MAX_BYTES, async (body) => {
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
    idKey: string,
  ): Promise<Record<string, unknown>[]> => {
    const items: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= WV_PAGES_MAX; page += 1) {
      const parsed = parseWvPage(
        await text(ctx, url, JSON.stringify({ pageNumber: page, pageSize: WV_PAGE_SIZE })),
      );
      if (parsed === null) {
        throw new WvFieldsChanged(WV_DATASET_ID, what);
      }
      let added = 0;
      for (const item of parsed.items) {
        const missing = missingKey(item, keys);
        if (missing !== null) throw new WvFieldsChanged(WV_DATASET_ID, `${what}.${missing}`);
        const id = stringOf(item[idKey]);
        if (id !== null) {
          if (seen.has(id)) continue;
          seen.add(id);
        }
        items.push(item);
        added += 1;
      }
      if (parsed.items.length === 0 || added === 0 || items.length >= parsed.total) return items;
    }
    throw new WvExportFailed('too_many_pages');
  };

  const fileUrl = async (ctx: RunContext, id: number): Promise<string> => {
    const maxAttempts = 6;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let value: unknown;
      try {
        value = JSON.parse(await text(ctx, wvDownloadFileUrl(id), '{}'));
      } catch {
        throw new WvFieldsChanged(WV_DATASET_ID, 'file address');
      }
      const address =
        typeof value === 'object' && value !== null
          ? (value as { responseData?: { fileUrl?: unknown } }).responseData?.fileUrl
          : undefined;
      if (typeof address !== 'string') {
        const transient =
          typeof value === 'object' &&
          value !== null &&
          (value as { isSuccess?: unknown }).isSuccess === false;
        if (transient && attempt < maxAttempts) {
          if (retryDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
          }
          continue;
        }
        throw new WvFieldsChanged(WV_DATASET_ID, 'file address');
      }
      let url: URL;
      try {
        url = new URL(address);
      } catch {
        throw new WvFieldsChanged(WV_DATASET_ID, 'file address');
      }
      if (url.protocol !== 'https:' || url.hostname !== WV_FILE_HOST) {
        throw new WvFieldsChanged(WV_DATASET_ID, 'file host');
      }
      return url.toString();
    }
    throw new WvFieldsChanged(WV_DATASET_ID, 'file address');
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const filers = new Map<string, StateFiler>();
      for (const item of await grid(
        ctx,
        WV_CANDIDATES_URL,
        WV_CANDIDATE_KEYS,
        'candidates',
        'entityId',
      )) {
        const filer = wvFilerOf(item);
        if (filer !== null && !filers.has(filer.filerId)) filers.set(filer.filerId, filer);
      }
      const listed: WvDownload[] = [];
      for (const item of await grid(
        ctx,
        WV_DOWNLOAD_LIST_URL,
        WV_DOWNLOAD_KEYS,
        'downloads',
        'id',
      )) {
        const download = wvDownloadOf(item);
        if (download === null) throw new WvFieldsChanged(WV_DATASET_ID, 'downloads');
        listed.push(download);
      }
      const named = new Map<number, StateContributionRow[]>();
      const sums = new Map<number, IndividualSums>();
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
      for (const file of [...wvContributionFiles(listed, ctx.today)].reverse()) {
        const started = performance.now();
        const kept: Kept[] = [];
        let rows = 0;
        const maxStreamAttempts = 4;
        for (let attempt = 1; attempt <= maxStreamAttempts; attempt += 1) {
          const address = await fileUrl(ctx, file.id);
          kept.length = 0;
          rows = 0;
          try {
            await stream(ctx, { url: address }, WV_MAX_BYTES, async (body) => {
              let cols: Columns | null = null;
              let reader: WvReader | null = null;
              const missing = await readWvCsv(
                body,
                counts,
                (header) => {
                  cols = columnsOf(header, WV_CONTRIBUTION_COLUMNS);
                  const present = new Set(header);
                  reader = {
                    classifier,
                    count:
                      countColumnReadable(WV_COUNT_COLUMNS.name, present, recorded) &&
                      countColumnReadable(WV_COUNT_COLUMNS.address, present, recorded),
                    text: textColumnReadable(WV_TEXT_COLUMNS.employer, present, recorded),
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
                  const outcome = parseWvRow(record, cols, reader);
                  if (outcome.kind === 'drop') {
                    bump(dropped, outcome.reason);
                    return;
                  }
                  kept.push(outcome);
                },
              );
              if (missing !== null) {
                throw new WvFieldsChanged(WV_DATASET_ID, missing);
              }
            });
            break;
          } catch (error) {
            const rotated =
              error instanceof WvExportFailed &&
              error.reason === 'http_status' &&
              rows === 0 &&
              attempt < maxStreamAttempts;
            if (!rotated) throw error;
            if (retryDelayMs > 0) {
              await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
            }
          }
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
        rowsRead += rows;
        ctx.log.info('wv_sos.pass', {
          dataset: WV_DATASET_ID,
          year: file.year,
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
      const listedFilers = [...filers.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));
      ctx.log.info('wv_sos.filers', { filers: listedFilers.length });
      return { filers: listedFilers, cycles };
    })();
    return index;
  };

  const adapter: WvSosAdapter = {
    id: 'wv-sos',
    state: 'WV',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new WvSosError('window_rule_unsupported');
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
        datasets[WV_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: WV_HOME_PAGE,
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

export const wvSosEntry: StateAdapterEntry = {
  id: 'wv-sos',
  state: 'WV',
  profile: wvSosProfile,
  create: (classifier) => makeWvSosAdapter({ classifier }),
};
