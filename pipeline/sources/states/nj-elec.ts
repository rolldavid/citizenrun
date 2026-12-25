// New Jersey Election Law Enforcement Commission (ELEC): the `nj-elec` state funding adapter.
// ELEC's public search service (`www.njelecefilesearch.com`) generates per-query CSV extracts on
// the agency's Azure storage host for both registered state entities and contributions received by
// office and election year. For each election year from the floor year through today's year, the
// adapter queries the state entity list to see which covered state offices (Governor, Lieutenant
// Governor, State Senate, State Assembly) had candidates in that year, then streams each active
// office's contributions CSV once in memory through the fetcher without writing raw bytes to disk
// or bucket.
//
// Each contribution row carries an individual flag, contributor name parts or non-individual name,
// employer, occupation, contributor type, contribution type (monetary, in-kind, currency, loans,
// interest, adjustments, public funds), date, amount, recipient name, location (statewide or
// numbered legislative district), and election year. Non-contributions, transfers, loans,
// interest, adjustments, public funds and non-positive amounts are dropped by reason. Organisation
// and party rows read only NonIndName and keep it unless it looks like personal contact data or a
// person's name; candidate committee and campaign fund names are withheld. Individual names are
// hashed in memory to count contributors, employers and occupations are classified when recorded
// in the source field list, and all personal text is dropped before leaving the row reader.
import { createHash } from 'node:crypto';
import { Transform, pipeline } from 'node:stream';
import type { Readable, TransformCallback } from 'node:stream';
import { parse } from 'csv-parse';
import { IsoDateSchema, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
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

export const NJ_DATASET_ID = 'nj-elec-cf';
export const SOURCE_IDS = ['nj-elec-cf'] as const;
export const NJ_STATE_CODE = 'NJ';

/** The ELEC public contributions search page. */
export const NJ_SEARCH_PAGE = 'https://www.njelecefilesearch.com/SearchContributionToEntity';
const NJ_BASE = 'https://www.njelecefilesearch.com';
/** Endpoint returning a signed CSV URL for matching candidate entities. */
export const NJ_ENTITY_CSV_URL = `${NJ_BASE}/api/VWEntity/DownloadDataCSV`;
/** Endpoint returning a signed CSV URL for matching contribution rows (agency spelling). */
export const NJ_CONTRIB_CSV_URL = `${NJ_BASE}/api/VWContributionDetail/DownlodDataCSV`;
/** Azure Blob Storage host serving ELEC's generated CSV extracts. */
export const NJ_FILE_HOST = 'njelecefilestorage1.blob.core.windows.net';
export const NJ_URL_MAX_BYTES = 1_000_000;
export const NJ_MAX_BYTES = 500_000_000;

/** One covered New Jersey state office and its API filter code. */
export type NjOffice = {
  readonly code: string;
  readonly apiCode: string;
  readonly name: string;
  readonly chamber: Chamber | null;
  readonly officeType: string | null;
};

/** Covered New Jersey offices: both chambers and Governor / Lieutenant Governor. */
export const NJ_OFFICES: Readonly<Record<string, NjOffice>> = {
  GOVERNOR: {
    code: 'GOV',
    apiCode: '0',
    name: 'GOVERNOR',
    chamber: null,
    officeType: 'governor',
  },
  'LIEUTENANT GOVERNOR': {
    code: 'LTG',
    apiCode: '_',
    name: 'LIEUTENANT GOVERNOR',
    chamber: null,
    officeType: 'statewide-executive-other',
  },
  'STATE SENATE': {
    code: 'S',
    apiCode: '1',
    name: 'STATE SENATE',
    chamber: 'senate',
    officeType: null,
  },
  'STATE ASSEMBLY': {
    code: 'A',
    apiCode: '2',
    name: 'STATE ASSEMBLY',
    chamber: 'house',
    officeType: null,
  },
};

export const NJ_OFFICE_CODES_QUERY = Object.values(NJ_OFFICES)
  .map((o) => o.apiCode)
  .join(',');

/** Required columns read from the entity CSV. */
export const NJ_ENTITY_COLUMNS = ['OFFICE', 'LOCATION', 'ELECTIONYEAR'] as const;

/** Required columns read from every contribution CSV row. */
export const NJ_CONTRIBUTION_COLUMNS = [
  'IsIndividual',
  'FirstName',
  'MI',
  'LastName',
  'Suffix',
  'NonIndName',
  'ContributorType',
  'ContributionType',
  'ContributionDate',
  'ContributionAmount',
  'EntityName',
  'Location',
  'ElectionYear',
] as const;

/** Optional text columns read for individual classification when recorded in the source entry. */
export const NJ_TEXT_COLUMNS = {
  employer: 'EmpName',
  occupation: 'OccupationName',
} as const;

/** Optional name columns hashed in memory to count distinct individual contributors. */
export const NJ_COUNT_COLUMNS = {
  first: 'FirstName',
  last: 'LastName',
} as const;

/** ContributionType values counted as contributions received (monetary, in-kind, currency). */
export const NJ_CONTRIBUTION_TYPES: ReadonlySet<string> = new Set([
  'MONETARY',
  'IN-KIND',
  'CURRENCY',
]);

/** ContributionType values dropped with explicit reasons. */
export const NJ_NOT_CONTRIBUTION_TYPES: Readonly<Record<string, string>> = {
  ADJUSTMENTS: 'adjustment',
  INTEREST: 'interest',
  LOAN: 'loan',
  'LOAN PAY': 'loan',
  'CURRENCY LOAN': 'loan',
  'PUB FUNDS': 'public_funds',
  'NON-DEPOSITED': 'not_contribution',
  'CASH N/SUBM': 'not_contribution',
};

/** Contributor types whose names represent other candidates' committees and are withheld. */
export const NJ_WITHHELD_ORG_TYPES: ReadonlySet<string> = new Set([
  'CANDIDATE COMMITTEE',
  'CAMPAIGN FUND',
]);

export const NJ_INDIVIDUAL_CLASS = 'INDIVIDUAL';
export const NJ_UNCLASSIFIED = 'NOT PROVIDED';

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  [NJ_INDIVIDUAL_CLASS]: 'individual',
  'BUSINESS/CORP': 'organisation',
  UNION: 'organisation',
  'UNION PAC': 'organisation',
  'PROFESSIONAL PAC': 'organisation',
  'TRADE ASSOCIATION PAC': 'organisation',
  'BUSINESS/ CORP ASSOC/ PAC': 'organisation',
  'PROFESSIONAL/ TRADE ASSOC/ PAC': 'organisation',
  'IDEOLOGICAL ASSOC/ PAC': 'organisation',
  'REGULATED INDUSTRIES PAC': 'organisation',
  'POLITICAL CMTE': 'organisation',
  'POLITICAL CLUB': 'organisation',
  'CANDIDATE COMMITTEE': 'organisation',
  'CAMPAIGN FUND': 'organisation',
  'MISC/ OTHER': 'organisation',
  'POLITICAL PARTY CMTE': 'party_caucus',
  'LEGISLATIVE LEADERSHIP CMTE': 'party_caucus',
  [NJ_UNCLASSIFIED]: 'unclassified',
};

const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const DISTRICT = /^(\d{1,2})(?:ST|ND|RD|TH)?\s+LEGISLATIVE\s+DISTRICT$/iu;
const FILER_ID_MAX = 64;

// ---------------------------------------------------------------------------------------------
// Errors

/** A required CSV column or download URL is missing or malformed. */
export class NjFieldsChanged extends Error {
  override readonly name = 'NjFieldsChanged';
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
export class NjSourceRefused extends Error {
  override readonly name = 'NjSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The source register does not clear this dataset for automated reading. */
export class NjSourceNotCleared extends Error {
  override readonly name = 'NjSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: NjSourceNotCleared['reason']) {
    super(`source_not_cleared: ${NJ_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** An API request or CSV download failed before completion. */
export class NjExportFailed extends Error {
  override readonly name = 'NjExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** Unsupported request passed to the adapter. */
export class NjElecError extends Error {
  override readonly name = 'NjElecError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: NjElecError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// Profile

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function officeOf(officeText: string | null): NjOffice | null {
  if (officeText === null) return null;
  const key = oneSpace(officeText).toUpperCase();
  return Object.hasOwn(NJ_OFFICES, key) ? (NJ_OFFICES[key] ?? null) : null;
}

export const njElecProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'office_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    return officeOf(officeText)?.chamber ?? null;
  },
  termYears: null,
  statewideOfficeOf(officeText): string | null {
    return officeOf(officeText)?.officeType ?? null;
  },
  duplicateRule: 'none',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['NEW', 'JERSEY', 'NJ'],
  datasets: [NJ_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/** Parses `MM/DD/YYYY` (with optional time suffix) into a validated ISO date. */
export function parseNjDate(text: string): string | null {
  const match = SOURCE_DATE.exec(text.trim());
  if (match === null) return null;
  const iso = `${match[3] ?? ''}-${(match[1] ?? '').padStart(2, '0')}-${(match[2] ?? '').padStart(2, '0')}`;
  if (!IsoDateSchema.safeParse(iso).success) return null;
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Strips thousands commas and leading `$` for `parseCents`. */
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
    if (error instanceof AmountFormatError) return null;
    throw error;
  }
}

/** Election years queried: every year from STATE_MONEY_FIRST_YEAR through today's year. */
export function njElectionYears(today: string): number[] {
  const last = Number(today.slice(0, 4));
  const years: number[] = [];
  for (let year = STATE_MONEY_FIRST_YEAR; year <= last; year += 1) {
    years.push(year);
  }
  return years;
}

function slug(text: string): string {
  return oneSpace(text)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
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

/**
 * Builds a deterministic StateFiler from a contribution row's recipient name, queried office,
 * location text, and election year. Returns null for uncovered offices, missing legislative
 * district numbers, or blank candidate names.
 */
export function njFilerOf(
  entityName: string,
  office: NjOffice,
  location: string,
  electionYear: number,
): StateFiler | null {
  const cleaned = oneSpace(entityName).replace(/\s+,/gu, ',');
  if (cleaned === '') return null;
  let district: string | null = null;
  if (office.chamber !== null) {
    const digits = DISTRICT.exec(oneSpace(location))?.[1];
    if (digits === undefined) return null;
    district = String(Number(digits));
  }
  const comma = cleaned.indexOf(',');
  const family = comma >= 0 ? cleaned.slice(0, comma) : cleaned;
  const given = comma >= 0 ? cleaned.slice(comma + 1) : '';
  if (slug(family) === '') return null;
  const place = district ?? 'SW';
  const filerId = boundFilerId(
    `${office.code}${place}:${String(electionYear)}:${slug(family)}.${slug(given)}`,
  );
  return {
    filerId,
    officeText: office.name,
    district,
    candidateName: cleaned,
    electionYear,
  };
}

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

export async function readNjCsv(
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
  return width < 0 ? onHeader([]) : null;
}

// ---------------------------------------------------------------------------------------------
// Row parsing

export type NjReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
  readonly employer: boolean;
  readonly occupation: boolean;
};

type NjRowBase = {
  readonly filer: StateFiler;
  readonly reportId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly contributorClass: string;
};

export type NjRowOutcome =
  | (NjRowBase & {
      readonly kind: 'named';
      readonly organisationName: string | null;
      readonly industryKey: string | null;
    })
  | (NjRowBase & {
      readonly kind: 'individual';
      readonly category: CategoryResult;
      readonly classified: boolean;
      readonly contributor: ContributorHash | null;
      readonly counted: boolean;
    })
  | { readonly kind: 'drop'; readonly reason: string };

/**
 * Whether a non-individual contributor's NonIndName may be emitted and sent to the organisation
 * classifier: never candidate committees / campaign funds, never personal contact data, and never
 * a person-shaped `LAST, FIRST` name without an organisation keyword.
 */
export function njOrganisationNamed(type: string, filedName: string): boolean {
  return (
    !NJ_WITHHELD_ORG_TYPES.has(type) && !looksPersonal(filedName) && !looksLikePersonName(filedName)
  );
}

function individualName(record: readonly string[], cols: Columns): string | null {
  const parts = [
    cell(record, cols.at('FirstName')),
    cell(record, cols.at('MI')),
    cell(record, cols.at('LastName')),
    cell(record, cols.at('Suffix')),
  ].filter((part) => part !== '');
  const full = oneSpace(parts.join(' '));
  return full === '' ? null : full;
}

/**
 * Parses one contribution row for a known queried office and election year. Drops adjustments,
 * interest, loans, public funds, transfers, invalid dates/amounts and non-positive amounts.
 * Forces any row with `IsIndividual === 'Y'` into the individual path so personal names never
 * reach the organisation classifier.
 */
export function parseNjRow(
  record: readonly string[],
  cols: Columns,
  office: NjOffice,
  expectedYear: number,
  reader: NjReader,
): NjRowOutcome {
  const contribType = oneSpace(cell(record, cols.at('ContributionType'))).toUpperCase();
  if (!NJ_CONTRIBUTION_TYPES.has(contribType)) {
    if (Object.hasOwn(NJ_NOT_CONTRIBUTION_TYPES, contribType)) {
      return {
        kind: 'drop',
        reason: NJ_NOT_CONTRIBUTION_TYPES[contribType] ?? 'not_contribution',
      };
    }
    if (/transfer/iu.test(contribType)) {
      return { kind: 'drop', reason: 'transfer' };
    }
    return { kind: 'drop', reason: 'contribution_type_other' };
  }
  const rowYear = Number(cell(record, cols.at('ElectionYear')));
  if (!Number.isInteger(rowYear) || rowYear !== expectedYear) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const filer = njFilerOf(
    cell(record, cols.at('EntityName')),
    office,
    cell(record, cols.at('Location')),
    expectedYear,
  );
  if (filer === null) {
    return { kind: 'drop', reason: 'filer_invalid' };
  }
  const date = parseNjDate(cell(record, cols.at('ContributionDate')));
  const amountCents = centsOf(cell(record, cols.at('ContributionAmount')));
  if (date === null || amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (amountCents <= 0) {
    return { kind: 'drop', reason: 'refund' };
  }
  const isInd = oneSpace(cell(record, cols.at('IsIndividual'))).toUpperCase() === 'Y';
  const rawClass = oneSpace(cell(record, cols.at('ContributorType'))).toUpperCase();
  if (rawClass === 'INTEREST') {
    return { kind: 'drop', reason: 'interest' };
  }
  const contributorClass = isInd
    ? NJ_INDIVIDUAL_CLASS
    : rawClass === ''
      ? NJ_UNCLASSIFIED
      : rawClass;
  const category = Object.hasOwn(CLASSES, contributorClass) ? CLASSES[contributorClass] : undefined;
  const reportId = `election ${String(expectedYear)}`;
  const base: NjRowBase = { filer, reportId, date, amountCents, contributorClass };

  if (category === 'unclassified') {
    return {
      ...base,
      kind: 'individual',
      category: NO_CATEGORY,
      classified: false,
      contributor: null,
      counted: false,
    };
  }
  if (category === 'individual') {
    const name = individualName(record, cols);
    const contributor = reader.count && name !== null ? reader.classifier.hash(name, null) : null;
    const classified = reader.classifier.classify(
      {
        kind: 'individual',
        employer: reader.employer ? optional(record, cols.at(NJ_TEXT_COLUMNS.employer)) : null,
        occupation: reader.occupation
          ? optional(record, cols.at(NJ_TEXT_COLUMNS.occupation))
          : null,
      },
      contributor,
      amountCents,
    );
    return {
      ...base,
      kind: 'individual',
      category: classified,
      classified: true,
      contributor,
      counted: reader.count,
    };
  }
  if (category === undefined) {
    return {
      ...base,
      kind: 'named',
      organisationName: null,
      industryKey: null,
    };
  }
  const filedName = optional(record, cols.at('NonIndName'));
  const organisationName =
    filedName === null || !njOrganisationNamed(contributorClass, filedName)
      ? null
      : oneSpace(filedName);
  return {
    ...base,
    kind: 'named',
    organisationName,
    industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
  };
}

// ---------------------------------------------------------------------------------------------
// Adapter

export type NjAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  readonly classifier?: StateClassifier;
};

type NjElecAdapter = StateMoneyAdapter & { report(): AdapterReport };

type CycleRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
};

type Index = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, CycleRows>;
};

/**
 * Builds one `nj-elec` adapter instance. Queries the entity export per covered year to discover
 * active state offices, then streams each active office's contributions CSV once per run.
 */
export function makeNjElecAdapter(deps: NjAdapterDeps = {}): NjElecAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  const duplicatesRemoved = 0;
  let today: string | null = null;
  let index: Promise<Index> | null = null;

  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === NJ_DATASET_ID);
    if (entry === undefined) {
      throw new NjSourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new NjSourceNotCleared('forbidden');
    }
    return entry;
  };

  const stream = async (
    ctx: RunContext,
    request: { url: string; form?: string },
    maxBytes: number,
    consume: (body: Readable) => Promise<void>,
  ): Promise<void> => {
    requests += 1;
    const result = await ctx.fetcher.stream(
      {
        url: request.url,
        class: 'dataset',
        state: NJ_STATE_CODE,
        maxBytes,
        ...(request.form === undefined
          ? {}
          : {
              method: 'POST' as const,
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new TextEncoder().encode(request.form),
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
        throw new NjSourceRefused(NJ_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new NjSourceRefused(NJ_DATASET_ID, result.reason);
      case 'not_modified':
        throw new NjExportFailed('not_modified');
      case 'error':
        throw new NjExportFailed(result.reason);
    }
  };

  const requestCsvUrl = async (
    ctx: RunContext,
    endpoint: string,
    form: string,
  ): Promise<string> => {
    let raw = '';
    await stream(ctx, { url: endpoint, form }, NJ_URL_MAX_BYTES, async (body) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
      raw = Buffer.concat(chunks).toString('utf8');
    });
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new NjFieldsChanged(NJ_DATASET_ID, 'download url');
    }
    if (typeof value !== 'string') {
      throw new NjFieldsChanged(NJ_DATASET_ID, 'download url');
    }
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new NjFieldsChanged(NJ_DATASET_ID, 'download url');
    }
    if (url.protocol !== 'https:' || url.hostname !== NJ_FILE_HOST) {
      throw new NjFieldsChanged(NJ_DATASET_ID, 'download host');
    }
    return url.toString();
  };

  const activeOfficesForYear = async (
    ctx: RunContext,
    year: number,
    counts: CsvCounts,
  ): Promise<NjOffice[]> => {
    const csvUrl = await requestCsvUrl(
      ctx,
      NJ_ENTITY_CSV_URL,
      `ElectionYears=${String(year)}&OfficeCodes=${encodeURIComponent(NJ_OFFICE_CODES_QUERY)}`,
    );
    const seen = new Set<string>();
    await stream(ctx, { url: csvUrl }, NJ_MAX_BYTES, async (body) => {
      let cols: Columns | null = null;
      const missing = await readNjCsv(
        body,
        counts,
        (header) => {
          cols = columnsOf(header, NJ_ENTITY_COLUMNS);
          return cols.missing;
        },
        (record) => {
          if (cols === null) return;
          const office = officeOf(cell(record, cols.at('OFFICE')));
          if (office !== null) seen.add(office.name);
        },
      );
      if (missing !== null) {
        throw new NjFieldsChanged(NJ_DATASET_ID, missing);
      }
    });
    return Object.values(NJ_OFFICES).filter((office) => seen.has(office.name));
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const filers = new Map<string, StateFiler>();
      const named = new Map<number, StateContributionRow[]>();
      const sums = new Map<number, IndividualSums>();
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };

      for (const year of njElectionYears(ctx.today)) {
        const offices = await activeOfficesForYear(ctx, year, counts);
        for (const office of offices) {
          const started = performance.now();
          const csvUrl = await requestCsvUrl(
            ctx,
            NJ_CONTRIB_CSV_URL,
            `NONPACOnly=true&ElectionYears=${String(year)}&OfficeCodes=${encodeURIComponent(office.apiCode)}`,
          );
          let rows = 0;
          await stream(ctx, { url: csvUrl }, NJ_MAX_BYTES, async (body) => {
            let cols: Columns | null = null;
            let reader: NjReader | null = null;
            const missing = await readNjCsv(
              body,
              counts,
              (header) => {
                cols = columnsOf(header, NJ_CONTRIBUTION_COLUMNS);
                const present = new Set(header);
                reader = {
                  classifier,
                  count:
                    countColumnReadable(NJ_COUNT_COLUMNS.first, present, recorded) &&
                    countColumnReadable(NJ_COUNT_COLUMNS.last, present, recorded),
                  employer: textColumnReadable(NJ_TEXT_COLUMNS.employer, present, recorded),
                  occupation: textColumnReadable(NJ_TEXT_COLUMNS.occupation, present, recorded),
                };
                return cols.missing;
              },
              (record) => {
                if (cols === null || reader === null) return;
                rows += 1;
                const outcome = parseNjRow(record, cols, office, year, reader);
                if (outcome.kind === 'drop') {
                  bump(dropped, outcome.reason);
                  return;
                }
                if (!filers.has(outcome.filer.filerId)) {
                  filers.set(outcome.filer.filerId, outcome.filer);
                }
                if (outcome.kind === 'named') {
                  if (outcome.organisationName === null) bump(dropped, 'entity_unnamed');
                  const list = named.get(year) ?? [];
                  list.push({
                    filerId: outcome.filer.filerId,
                    reportId: outcome.reportId,
                    date: outcome.date,
                    amountCents: outcome.amountCents,
                    contributorClass: outcome.contributorClass,
                    organisationName: outcome.organisationName,
                    industryKey: outcome.industryKey,
                    contributorsCapped: null,
                  });
                  named.set(year, list);
                  return;
                }
                let sum = sums.get(year);
                if (sum === undefined) {
                  sum = new IndividualSums(tally, byteOrder);
                  sums.set(year, sum);
                }
                sum.add({
                  filerId: outcome.filer.filerId,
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
              throw new NjFieldsChanged(NJ_DATASET_ID, missing);
            }
          });
          rowsRead += rows;
          ctx.log.info('nj_elec.pass', {
            dataset: NJ_DATASET_ID,
            year,
            office: office.code,
            rows_read: rows,
            seconds: Math.round((performance.now() - started) / 1000),
          });
        }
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
      ctx.log.info('nj_elec.filers', { filers: listedFilers.length });
      return { filers: listedFilers, cycles };
    })();
    return index;
  };

  const adapter: NjElecAdapter = {
    id: 'nj-elec',
    state: 'NJ',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'latest_campaign') {
        throw new NjElecError('window_rule_unsupported');
      }
      const { cycles } = await indexed(ctx);
      const wanted = new Set(window.filerIds);
      const rows = cycles.get(window.cycle);
      if (rows === undefined) {
        return;
      }
      const matches = (row: StateContributionRow): boolean => wanted.has(row.filerId);
      yield* rows.named.filter(matches);
      yield* rows.individuals.filter(matches);
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[NJ_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: NJ_SEARCH_PAGE,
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

export const njElecEntry: StateAdapterEntry = {
  id: 'nj-elec',
  state: 'NJ',
  profile: njElecProfile,
  create: (classifier) => makeNjElecAdapter({ classifier }),
};
