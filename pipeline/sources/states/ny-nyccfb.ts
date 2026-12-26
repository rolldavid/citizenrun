// New York City Campaign Finance Board (PIPE-money-state): the `ny-nyccfb` funding adapter of the
// local scope NY-NYC (D-942). The Board's data library publishes one contributions file per
// citywide election (`<yyyy>_Contributions.csv`) and one financial analysis per election
// (`EC<yyyy>_FinancialAnalysis.csv`). The adapter reads the library page's own links, then streams,
// for each election from the floor's year to the run's, the analysis and the contributions file,
// each once per run through the fetcher's `stream()` under the crawl policy's host lock and pace,
// and reads them in memory: the bytes are never written to the bucket or the disk.
//
// A contribution row names the election (`ELECTION`), the office sought (`OFFICECD`), the
// candidate (`RECIPID`, `RECIPNAME`), the disclosure statement (`FILING`), the schedule, the
// contributor's class as filed (`C_CODE`), the contributor's name, address, occupation and
// employer, the date and the amount. A filer is one candidate in one election, its office the
// analysis's (else the office its rows name most), its council district or borough the analysis's
// `boro_dist`. Monetary (ABC) and in-kind (D) contributions are read (D-1057); transfers in (G),
// forgiven loans (K), receipt adjustments (M), outstanding liabilities (N) and the independent
// spenders' schedules are dropped by reason. An organisation's or party's row keeps its name as
// filed; an individual's name and ZIP code are hashed inside the reading function to count
// contributors, the employer and occupation go to the contributor classifier there when the
// register records those columns, and all of them are dropped (12b invariant 6; D-946). The
// intermediary columns name a person and are never read, nor are the matching-funds columns.
//
// The analysis's net contributions over the statements it covers is the second source (D-944): it
// is offered for a filer only when every row of that filer was read, none was dropped as a
// transfer, a forgiven loan or an adjustment (which the Board's figure counts), and every row lies
// on a statement the analysis covers. No row carries a per-report link (D-583). Only the columns
// named below are read (INV-75, INV-86).
import { pipeline } from 'node:stream';
import type { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import { IsoDateSchema, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import { readStageMeta } from '../../lib/runner.ts';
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
  CategoryCents,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateFiler,
  StateMoneyAdapter,
  StateSummaryRow,
} from '../../money/state/types.ts';

export const NYC_CONTRIBUTIONS_ID = 'ny-nyccfb-cf';
export const NYC_SUMMARY_ID = 'ny-nyccfb-cf-summary';
export const SOURCE_IDS = [NYC_CONTRIBUTIONS_ID, NYC_SUMMARY_ID] as const;
export const NYC_STATE_CODE = 'NY';
export const NYC_SCOPE = 'NY-NYC';
export const NYC_ADAPTER_ID = 'ny-nyccfb';

const NYC_HOST = 'www.nyccfb.info';
/** The data library page, whose links name each election's files. */
export const NYC_LIBRARY_PAGE = `https://${NYC_HOST}/follow-the-money/data-library/`;
/** The Board's contributions search (the scope's search page). */
export const NYC_SEARCH_PAGE = `https://${NYC_HOST}/FTMSearch/Home/FTMSearch`;
/** The page measured 65 KB on 2026-12-21. */
export const NYC_PAGE_MAX_BYTES = 5_000_000;
/** An analysis measured 39 KB and the 2025 contributions file 50 MB on 2026-12-21. */
export const NYC_SUMMARY_MAX_BYTES = 50_000_000;
export const NYC_MAX_BYTES = 1_000_000_000;

/**
 * The jurisdiction every office the Board's data covers belongs to, as B-jurisdictions names it:
 * the Board serves candidates for New York City office only, so the files name no jurisdiction.
 */
export const NYC_JURISDICTION_NAME = 'New York city';

/**
 * The office codes the files carry (`OFFICECD`, the analysis's `office`), each to its office type:
 * the 2021 "Program A" codes (11 to 55) as their offices. The public advocate and the comptroller
 * are city officers; a borough president is the borough's executive. Undeclared (6, 66) and
 * independent spenders (IS) name no office.
 */
export const NYC_OFFICES: Readonly<Record<string, string>> = {
  '1': 'mayor',
  '11': 'mayor',
  '2': 'city-officer',
  '22': 'city-officer',
  '3': 'city-officer',
  '33': 'city-officer',
  '4': 'county-executive',
  '44': 'county-executive',
  '5': 'city-council',
  '55': 'city-council',
};
/** The office codes whose `boro_dist` is a council district number. */
const COUNCIL_CODES: ReadonlySet<string> = new Set(['5', '55']);
/** The office codes whose `boro_dist` is a borough code. */
const BOROUGH_CODES: ReadonlySet<string> = new Set(['4', '44']);
/** The office code of an independent spender: its rows are no candidate's. */
export const NYC_INDEPENDENT_SPENDER = 'IS';

/** Every column read from a contributions row; the contributor's name only as an organisation's or for the count. */
export const NYC_CONTRIBUTION_COLUMNS = [
  'ELECTION',
  'OFFICECD',
  'RECIPID',
  'RECIPNAME',
  'FILING',
  'SCHEDULE',
  'DATE',
  'NAME',
  'C_CODE',
  'AMNT',
] as const;
/** An individual's employer and occupation, passed to the classifier and dropped. */
export const NYC_TEXT_COLUMNS = { employer: 'EMPNAME', occupation: 'OCCUPATION' } as const;
/** An individual's name and ZIP code, hashed to count contributors and dropped. */
export const NYC_COUNT_COLUMNS = { name: 'NAME', zip: 'ZIP' } as const;
/** Every column read from an analysis row. */
export const NYC_SUMMARY_COLUMNS = [
  'el_cycle',
  'from_stmt',
  'to_stmt',
  'office',
  'cand_name',
  'cand_id',
  'boro_dist',
  'net_cntns',
] as const;

/** The class a row with no filed class is given: its dollars count in the total only. */
export const NYC_UNCLASSIFIED = 'UNCLASSIFIED';

/** The contributor types of the Board's key (Key-Contribution.csv), each by its code (INV-76). */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  IND: 'individual',
  FAM: 'individual',
  SPO: 'individual',
  CAN: 'self',
  CORP: 'organisation',
  EMPO: 'organisation',
  LLC: 'organisation',
  PART: 'organisation',
  PCOMC: 'organisation',
  PCOMP: 'organisation',
  PCOMZ: 'party_caucus',
  // Classes that name no kind of contributor.
  OTHR: 'unclassified',
  UNKN: 'unclassified',
  [NYC_UNCLASSIFIED]: 'unclassified',
};

/** The schedules of a contribution received: monetary and in-kind (D-1057). */
export const NYC_CONTRIBUTION_SCHEDULES: readonly string[] = ['ABC', 'D'];
/**
 * The schedules that are not a contribution received, by the reason each is dropped. A transfer,
 * a forgiven loan and an adjustment are in the Board's net contributions, so a filer with one is
 * offered no second source; a liability and an independent spender's schedule are not.
 */
export const NYC_NOT_CONTRIBUTION_SCHEDULES: Readonly<
  Record<string, { readonly reason: string; readonly withholds: boolean }>
> = {
  G: { reason: 'transfer', withholds: true },
  K: { reason: 'loan_forgiven', withholds: true },
  M: { reason: 'receipt_adjustment', withholds: true },
  N: { reason: 'liability', withholds: false },
  ICONT: { reason: 'independent_spender', withholds: false },
  IEXPF: { reason: 'independent_spender', withholds: false },
  IDISC: { reason: 'independent_spender', withholds: false },
  IREF: { reason: 'independent_spender', withholds: false },
};

const SLASH_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/u;
const YEAR = /^\d{4}$/u;
const RECIP_ID = /^[A-Za-z0-9]{1,20}$/u;
const STATEMENT = /^\d{1,3}$/u;
const BOROUGH = /^[A-Z]{1,2}$/u;
/** The analysis's candidate id suffix on a name: `Levine, Mark (ID:311-P)`. */
const ID_SUFFIX = /\s*\(ID:[^)]*\)\s*$/u;
const COUNCIL_DISTRICT = /^\d{1,2}$/u;
const CONTRIBUTIONS_FILE = /\/datalibrary\/(\d{4})_contributions\.csv$/iu;
const SUMMARY_FILE = /\/datalibrary\/ec(\d{4})_financialanalysis\.csv$/iu;
const HREF = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/giu;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from a file's header, or the page names no file. */
export class NycFieldsChanged extends Error {
  override readonly name = 'NycFieldsChanged';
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
export class NycSourceRefused extends Error {
  override readonly name = 'NycSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The register does not clear the contributions file; nothing is requested. */
export class NycSourceNotCleared extends Error {
  override readonly name = 'NycSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: NycSourceNotCleared['reason']) {
    super(`source_not_cleared: ${NYC_CONTRIBUTIONS_ID} ${reason}`);
    this.reason = reason;
  }
}

/** The page or a file did not arrive (a status, a timeout, too large). */
export class NycFetchFailed extends Error {
  override readonly name = 'NycFetchFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`fetch_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do. */
export class NycCfbError extends Error {
  override readonly name = 'NycCfbError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: NycCfbError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** The office type an office code names; null for undeclared, an independent spender or any other. */
export function nycOfficeType(officeText: string | null): string | null {
  if (officeText === null) {
    return null;
  }
  const code = oneSpace(officeText);
  return Object.hasOwn(NYC_OFFICES, code) ? (NYC_OFFICES[code] ?? null) : null;
}

export const nyNyccfbProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['jurisdiction_office_full_name', 'full_name'],
  // The Board's data names no state office.
  chamberOf: () => null,
  termYears: null,
  localOfficeOf(officeText) {
    const officeTypeId = nycOfficeType(officeText);
    // The office code names no seat: a council district or borough is the filer's district.
    return officeTypeId === null
      ? null
      : { officeTypeId, jurisdictionName: NYC_JURISDICTION_NAME, district: null };
  },
  // Each election's file holds every transaction once, as last filed.
  duplicateRule: 'none',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['NEW YORK CITY', 'NEW YORK', 'NYC', 'NY'],
  datasets: [NYC_CONTRIBUTIONS_ID, NYC_SUMMARY_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

function realDate(iso: string): string | null {
  if (!IsoDateSchema.safeParse(iso).success) {
    return null;
  }
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : null;
}

/** A file's date (`M/D/YYYY` or `YYYY-MM-DD`, a time may follow) as `YYYY-MM-DD`; null when not real. */
export function parseNycDate(text: string): string | null {
  const value = text.trim();
  const slash = SLASH_DATE.exec(value);
  if (slash !== null) {
    return realDate(
      `${slash[3] ?? ''}-${(slash[1] ?? '').padStart(2, '0')}-${(slash[2] ?? '').padStart(2, '0')}`,
    );
  }
  const iso = ISO_DATE.exec(value);
  return iso === null ? null : realDate(`${iso[1] ?? ''}-${iso[2] ?? ''}-${iso[3] ?? ''}`);
}

/** A file's amount (`1000`, `1000.00`, `-50.5`, `$1,000.00`) as `parseCents` reads it. */
export function cleanAmount(text: string): string {
  const value = text.trim().replace(/(?<=\d),(?=\d)/gu, '');
  return value.startsWith('$') ? value.slice(1) : value.replace(/^-\$/u, '-');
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

/** A filer's id: the election, then the Board's candidate id (`2025-1234`). */
export function nycFilerId(election: string, recipId: string): string {
  return `${election}-${recipId}`;
}

/**
 * The district of a filer of `officeCode` as the analysis's `boro_dist` gives it, in its
 * parentheses (`(04)`, `(K)`, `()`): a council district's number without leading zeros, a borough
 * president's borough code; null for a citywide office or a value that is neither.
 */
export function nycDistrict(officeCode: string, boroDist: string): string | null {
  const value = oneSpace(boroDist.trim().replace(/^\((.*)\)$/u, '$1')).toUpperCase();
  if (COUNCIL_CODES.has(officeCode) && COUNCIL_DISTRICT.test(value) && Number(value) > 0) {
    return String(Number(value));
  }
  if (BOROUGH_CODES.has(officeCode) && BOROUGH.test(value)) {
    return value;
  }
  return null;
}

/** One election's files as the library page links them. */
export type NycElectionFiles = {
  readonly year: number;
  readonly contributions: string;
  readonly summary: string | null;
};

/**
 * The elections whose files the run reads: every contributions file the page links whose year lies
 * between the floor's and `lastYear`, with that year's analysis when the page links one, ascending
 * by year. A link off the Board's host is ignored; a year linked twice keeps its first link.
 */
export function nycLibraryFiles(pageHtml: string, lastYear: number): NycElectionFiles[] {
  const contributions = new Map<number, string>();
  const summaries = new Map<number, string>();
  for (const match of pageHtml.matchAll(HREF)) {
    let url: URL;
    try {
      url = new URL((match[1] ?? match[2] ?? '').trim(), NYC_LIBRARY_PAGE);
    } catch {
      continue;
    }
    if (url.hostname.toLowerCase() !== NYC_HOST) {
      continue;
    }
    url.protocol = 'https:';
    url.search = '';
    url.hash = '';
    const contribution = CONTRIBUTIONS_FILE.exec(url.pathname);
    const summary = SUMMARY_FILE.exec(url.pathname);
    const year = Number((contribution ?? summary)?.[1] ?? Number.NaN);
    if (!Number.isInteger(year) || year < STATE_MONEY_FIRST_YEAR || year > lastYear) {
      continue;
    }
    const target = contribution !== null ? contributions : summaries;
    if (!target.has(year)) {
      target.set(year, url.href);
    }
  }
  return [...contributions]
    .sort(([a], [b]) => a - b)
    .map(([year, url]) => ({ year, contributions: url, summary: summaries.get(year) ?? null }));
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
export async function readNycCsv(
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
// One contribution row

/** What the row parser classifies with: the run's classifier and the optional columns it may read. */
export type NycReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
  readonly text: boolean;
};

/** A row's candidate in its election, and the office code and statement it was filed under. */
export type NycRowFiler = {
  readonly filerId: string;
  readonly election: number;
  readonly recipId: string;
  readonly officeCode: string;
  readonly candidateName: string;
  /** The disclosure statement's number; null when the row gives none. */
  readonly statement: number | null;
};

type NycRowBase = {
  filer: NycRowFiler;
  reportId: string;
  date: string;
  amountCents: number;
  contributorClass: string;
};

export type NycRowOutcome =
  | (NycRowBase & {
      kind: 'named';
      organisationName: string | null;
      industryKey: string | null;
    })
  | (NycRowBase & {
      kind: 'individual';
      category: CategoryResult;
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
    })
  | {
      kind: 'drop';
      reason: string;
      /** True when the drop leaves the filer's sum short of the Board's figure. */
      withholds: boolean;
      /** The row's filer when its election and candidate were read; null otherwise. */
      filerId: string | null;
    };

/** The row's candidate in its election; null when either is unreadable. */
function rowFiler(record: readonly string[], cols: Columns): NycRowFiler | null {
  const election = cell(record, cols.at('ELECTION'));
  const recipId = cell(record, cols.at('RECIPID'));
  if (!YEAR.test(election) || !RECIP_ID.test(recipId)) {
    return null;
  }
  const statement = cell(record, cols.at('FILING'));
  return {
    filerId: nycFilerId(election, recipId),
    election: Number(election),
    recipId,
    officeCode: oneSpace(cell(record, cols.at('OFFICECD'))).toUpperCase(),
    candidateName: oneSpace(cell(record, cols.at('RECIPNAME'))),
    statement: STATEMENT.test(statement) ? Number(statement) : null,
  };
}

/**
 * One row: an independent spender's row, a liability, a transfer, a forgiven loan and an
 * adjustment are dropped by reason, and so is a schedule the profile does not list, a row whose
 * election, candidate, date or amount is unreadable, and a return (an amount not above zero). An
 * organisation's or party's row is named with the classifier's proposal, unless its filed name is
 * empty, reads as an address, a phone number or an email, or has a person's `LAST, FIRST` shape,
 * when it is kept unnamed and unclassified. An individual's or the candidate's own row is a
 * total's part with no name: the name and ZIP code are hashed here, the individual's employer and
 * occupation classified here, and all dropped. An unclassified row is a total's part with no
 * category. A class the profile does not hold leaves with no name or category, and fails the run.
 */
export function parseNycRow(
  record: readonly string[],
  cols: Columns,
  reader: NycReader,
): NycRowOutcome {
  const filer = rowFiler(record, cols);
  const filerId = filer?.filerId ?? null;
  const officeCode = oneSpace(cell(record, cols.at('OFFICECD'))).toUpperCase();
  const schedule = oneSpace(cell(record, cols.at('SCHEDULE'))).toUpperCase();
  if (officeCode === NYC_INDEPENDENT_SPENDER) {
    return { kind: 'drop', reason: 'independent_spender', withholds: false, filerId };
  }
  if (Object.hasOwn(NYC_NOT_CONTRIBUTION_SCHEDULES, schedule)) {
    const known = NYC_NOT_CONTRIBUTION_SCHEDULES[schedule];
    return {
      kind: 'drop',
      reason: known?.reason ?? 'not_contribution',
      withholds: known?.withholds ?? true,
      filerId,
    };
  }
  if (!NYC_CONTRIBUTION_SCHEDULES.includes(schedule)) {
    return { kind: 'drop', reason: 'schedule_unknown', withholds: true, filerId };
  }
  const date = parseNycDate(cell(record, cols.at('DATE')));
  const amountCents = centsOf(cell(record, cols.at('AMNT')));
  if (filer === null || date === null || amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid', withholds: true, filerId };
  }
  if (amountCents <= 0) {
    return { kind: 'drop', reason: 'refund', withholds: true, filerId };
  }
  const filed = oneSpace(cell(record, cols.at('C_CODE'))).toUpperCase();
  const code = filed === '' ? NYC_UNCLASSIFIED : filed;
  const reportId = `${String(filer.election)}:${filer.recipId}:${
    filer.statement === null ? 'unknown' : String(filer.statement)
  }`;
  const base: NycRowBase = { filer, reportId, date, amountCents, contributorClass: code };
  const category = Object.hasOwn(CLASSES, code) ? CLASSES[code] : undefined;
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
    const name = optional(record, cols.at(NYC_COUNT_COLUMNS.name));
    const contributor =
      reader.count && name !== null
        ? reader.classifier.hash(name, optional(record, cols.at(NYC_COUNT_COLUMNS.zip)))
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
        employer: reader.text ? optional(record, cols.at(NYC_TEXT_COLUMNS.employer)) : null,
        occupation: reader.text ? optional(record, cols.at(NYC_TEXT_COLUMNS.occupation)) : null,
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
  const name = optional(record, cols.at('NAME'));
  const organisationName =
    name === null || looksPersonal(name) || looksLikePersonName(name) ? null : oneSpace(name);
  return {
    kind: 'named',
    ...base,
    organisationName,
    industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
  };
}

// ---------------------------------------------------------------------------------------------
// One analysis row

/** A candidate's row of an election's analysis: its office, district and net contributions. */
export type NycAnalysis = {
  readonly filerId: string;
  readonly election: number;
  readonly officeCode: string;
  readonly candidateName: string;
  readonly district: string | null;
  /** The statements the figure covers, both included; null when the row does not give them. */
  readonly fromStatement: number | null;
  readonly toStatement: number | null;
  /** The net contributions as filed; null when unreadable. */
  readonly netCents: number | null;
};

/** One analysis row; null when its election or candidate id is unreadable. */
export function parseNycAnalysis(record: readonly string[], cols: Columns): NycAnalysis | null {
  const election = cell(record, cols.at('el_cycle'));
  const recipId = cell(record, cols.at('cand_id'));
  if (!YEAR.test(election) || !RECIP_ID.test(recipId)) {
    return null;
  }
  const officeCode = oneSpace(cell(record, cols.at('office'))).toUpperCase();
  const from = cell(record, cols.at('from_stmt'));
  const to = cell(record, cols.at('to_stmt'));
  return {
    filerId: nycFilerId(election, recipId),
    election: Number(election),
    officeCode,
    candidateName: oneSpace(cell(record, cols.at('cand_name')).replace(ID_SUFFIX, '')),
    district: nycDistrict(officeCode, cell(record, cols.at('boro_dist'))),
    fromStatement: STATEMENT.test(from) ? Number(from) : null,
    toStatement: STATEMENT.test(to) ? Number(to) : null,
    netCents: centsOf(cell(record, cols.at('net_cntns'))),
  };
}

// ---------------------------------------------------------------------------------------------
// The filers

/** What the files say of one candidate in one election. */
export type NycFilerSeen = {
  readonly filerId: string;
  readonly election: number;
  /** Candidate names by rows. */
  readonly names: Map<string, number>;
  /** Office codes by rows. */
  readonly offices: Map<string, number>;
  /** The analysis's row, when it has one. */
  analysis: NycAnalysis | null;
};

function mostRows(counts: ReadonlyMap<string, number>): string | null {
  let chosen: { value: string; rows: number } | null = null;
  for (const [value, rows] of [...counts].sort(([a], [b]) => byteOrder(a, b))) {
    if (value !== '' && (chosen === null || rows > chosen.rows)) chosen = { value, rows };
  }
  return chosen?.value ?? null;
}

/**
 * A candidate's filer: the analysis's office when the analysis lists the candidate, else the
 * office code with most rows; the name with most rows (ties: byte order), else the analysis's; the
 * analysis's district; the election as its year. Null when the office names no covered office
 * type (L2).
 */
export function nycFilerOf(seen: NycFilerSeen): StateFiler | null {
  const officeText = seen.analysis?.officeCode ?? mostRows(seen.offices);
  const fromAnalysis = seen.analysis?.candidateName ?? '';
  const name = mostRows(seen.names) ?? (fromAnalysis === '' ? null : fromAnalysis);
  if (officeText === null || nycOfficeType(officeText) === null || name === null) {
    return null;
  }
  return {
    filerId: seen.filerId,
    officeText,
    district: seen.analysis?.district ?? null,
    candidateName: name,
    electionYear: seen.election,
    jurisdictionText: null,
  };
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type NycFileValidator = {
  readonly etag?: string | null;
  readonly lastModified?: string | null;
};

export type NycAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
  /** Optional HTTP validators keyed by file URL for conditional requests. */
  readonly previous?: Readonly<Record<string, NycFileValidator>>;
};

type NycCfbAdapter = StateMoneyAdapter & { report(): AdapterReport };

/** Per election, the rows a window yields, per-filer individual cents and the second sources offered. */
type ElectionRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
  readonly filerCategoryCents: ReadonlyMap<string, CategoryCents>;
  readonly summaries: StateSummaryRow[];
};

type Index = {
  readonly filers: StateFiler[];
  readonly elections: ReadonlyMap<number, ElectionRows>;
};

/** Per filer, what the second source needs: the rows' dates, statements and anything withheld. */
type FilerTally = {
  first: string | null;
  last: string | null;
  statements: Set<number | null>;
  withheld: boolean;
};

type Edition = { edition: string; url: string };

function headerDate(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

/**
 * One fresh `ny-nyccfb` adapter: it reads the library page, then for each election from the
 * floor's year to the run's the analysis and the contributions file, each once per run in one
 * pass, and keeps per election the rows and second sources the run's windows ask for.
 */
export function makeNyNyccfbAdapter(deps: NycAdapterDeps = {}): NycCfbAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  const talliedFilers = new Set<string>();
  const dropped: Record<string, number> = {};
  const editions = new Map<string, Edition>();
  let rowsRead = 0;
  let requests = 0;
  let today: string | null = null;
  let index: Promise<Index> | null = null;

  const clearance = async (): Promise<{ contributions: SourceEntry; summary: boolean }> => {
    const register = await loadRegister();
    const entry = register.find((item) => item.id === NYC_CONTRIBUTIONS_ID);
    if (entry === undefined) {
      throw new NycSourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new NycSourceNotCleared('forbidden');
    }
    const summary = register.find((item) => item.id === NYC_SUMMARY_ID);
    return {
      contributions: entry,
      summary: summary !== undefined && !summary.forbidden && summary.link_only !== true,
    };
  };

  /** Streams one answer through the fetcher; returns 'not_modified' when conditional validators match. */
  const stream = async (
    ctx: RunContext,
    datasetId: string,
    url: string,
    maxBytes: number,
    consume: (body: Readable) => Promise<void>,
    conditional?: NycFileValidator | null,
  ): Promise<'streamed' | 'not_modified'> => {
    requests += 1;
    const result = await ctx.fetcher.stream(
      {
        url,
        class: 'dataset',
        state: NYC_STATE_CODE,
        maxBytes,
        ...(conditional !== undefined &&
        conditional !== null &&
        ((conditional.etag ?? null) !== null || (conditional.lastModified ?? null) !== null)
          ? {
              conditional: {
                etag: conditional.etag ?? null,
                lastModified: conditional.lastModified ?? null,
              },
            }
          : {}),
      },
      async (body, meta) => {
        // The files are read by election, ascending: the latest election's file is the edition.
        editions.set(datasetId, { edition: headerDate(meta.lastModified) ?? ctx.today, url });
        await consume(body);
        return 'done';
      },
    );
    switch (result.kind) {
      case 'streamed':
        return 'streamed';
      case 'not_modified':
        ctx.log.info('ny_nyccfb.unchanged', { dataset: datasetId, reason: 'not_modified' });
        return 'not_modified';
      case 'challenge':
        throw new NycSourceRefused(datasetId, 'challenge');
      case 'disallowed':
        throw new NycSourceRefused(datasetId, result.reason);
      case 'error':
        throw new NycFetchFailed(result.reason);
    }
  };

  const readPage = async (ctx: RunContext): Promise<string> => {
    let text = '';
    requests += 1;
    const result = await ctx.fetcher.stream(
      {
        url: NYC_LIBRARY_PAGE,
        class: 'dataset',
        state: NYC_STATE_CODE,
        maxBytes: NYC_PAGE_MAX_BYTES,
      },
      async (body) => {
        const chunks: Buffer[] = [];
        for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
        text = Buffer.concat(chunks).toString('utf8');
        return 'done';
      },
    );
    switch (result.kind) {
      case 'streamed':
        return text;
      case 'challenge':
        throw new NycSourceRefused(NYC_CONTRIBUTIONS_ID, 'challenge');
      case 'disallowed':
        throw new NycSourceRefused(NYC_CONTRIBUTIONS_ID, result.reason);
      case 'not_modified':
        throw new NycFetchFailed('not_modified');
      case 'error':
        throw new NycFetchFailed(result.reason);
    }
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const cleared = await clearance();
      today = ctx.today;
      const recorded = cleared.contributions.fields ?? null;
      const runYear = Number(ctx.today.slice(0, 4));
      const files = nycLibraryFiles(await readPage(ctx), runYear);
      if (files.length === 0) {
        throw new NycFieldsChanged(
          NYC_CONTRIBUTIONS_ID,
          'the library page links no contributions file',
        );
      }
      const priorMeta =
        deps.previous === undefined
          ? await readStageMeta(ctx.bucket, 's07-money-state', NYC_SCOPE)
          : null;
      const validatorFor = (datasetId: string, url: string): NycFileValidator | null => {
        const explicit = deps.previous?.[url];
        if (explicit !== undefined) {
          return explicit;
        }
        const stored = priorMeta?.datasets[datasetId];
        if (
          stored !== undefined &&
          stored.source_url === url &&
          IsoDateSchema.safeParse(stored.edition).success
        ) {
          return { lastModified: new Date(`${stored.edition}T00:00:00.000Z`).toUTCString() };
        }
        return null;
      };
      const seen = new Map<string, NycFilerSeen>();
      const filerTallies = new Map<string, FilerTally>();
      const named = new Map<number, StateContributionRow[]>();
      const sums = new Map<number, IndividualSums>();
      const filerTallyByElection = new Map<number, Map<string, CategoryCentsTally>>();
      const unattributed = new Set<number>();
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
      const filerSeen = (filerId: string, election: number): NycFilerSeen => {
        let found = seen.get(filerId);
        if (found === undefined) {
          found = { filerId, election, names: new Map(), offices: new Map(), analysis: null };
          seen.set(filerId, found);
        }
        return found;
      };
      const tallyOf = (filerId: string): FilerTally => {
        let found = filerTallies.get(filerId);
        if (found === undefined) {
          found = { first: null, last: null, statements: new Set(), withheld: false };
          filerTallies.set(filerId, found);
        }
        return found;
      };

      for (const file of files) {
        const started = performance.now();
        let rows = 0;
        if (file.summary !== null && cleared.summary) {
          const summaryUrl = file.summary;
          await stream(
            ctx,
            NYC_SUMMARY_ID,
            summaryUrl,
            NYC_SUMMARY_MAX_BYTES,
            async (body) => {
              let cols: Columns | null = null;
              const missing = await readNycCsv(
                body,
                counts,
                (header) => {
                  cols = columnsOf(header, NYC_SUMMARY_COLUMNS);
                  return cols.missing;
                },
                (record) => {
                  if (cols === null) return;
                  const analysis = parseNycAnalysis(record, cols);
                  if (analysis === null || analysis.election !== file.year) {
                    bump(dropped, 'summary_invalid');
                    return;
                  }
                  filerSeen(analysis.filerId, analysis.election).analysis = analysis;
                },
              );
              if (missing !== null) {
                throw new NycFieldsChanged(NYC_SUMMARY_ID, missing);
              }
            },
            validatorFor(NYC_SUMMARY_ID, summaryUrl),
          );
        }
        await stream(
          ctx,
          NYC_CONTRIBUTIONS_ID,
          file.contributions,
          NYC_MAX_BYTES,
          async (body) => {
            let cols: Columns | null = null;
            let reader: NycReader | null = null;
            const missing = await readNycCsv(
              body,
              counts,
              (header) => {
                cols = columnsOf(header, NYC_CONTRIBUTION_COLUMNS);
                const present = new Set(header);
                reader = {
                  classifier,
                  count:
                    countColumnReadable(NYC_COUNT_COLUMNS.name, present, recorded) &&
                    countColumnReadable(NYC_COUNT_COLUMNS.zip, present, recorded),
                  text:
                    textColumnReadable(NYC_TEXT_COLUMNS.employer, present, recorded) &&
                    textColumnReadable(NYC_TEXT_COLUMNS.occupation, present, recorded),
                };
                return cols.missing;
              },
              (record) => {
                if (cols === null || reader === null) {
                  return;
                }
                rows += 1;
                const outcome = parseNycRow(record, cols, reader);
                if (outcome.kind === 'drop') {
                  bump(dropped, outcome.reason);
                  if (outcome.withholds) {
                    if (outcome.filerId === null) unattributed.add(file.year);
                    else tallyOf(outcome.filerId).withheld = true;
                  }
                  return;
                }
                const { filer } = outcome;
                if (filer.election !== file.year) {
                  // A row of another election than the file's is no row of this election.
                  bump(dropped, 'election_mismatch');
                  tallyOf(filer.filerId).withheld = true;
                  return;
                }
                const filerRecord = filerSeen(filer.filerId, filer.election);
                filerRecord.names.set(
                  filer.candidateName,
                  (filerRecord.names.get(filer.candidateName) ?? 0) + 1,
                );
                filerRecord.offices.set(
                  filer.officeCode,
                  (filerRecord.offices.get(filer.officeCode) ?? 0) + 1,
                );
                const filerTally = tallyOf(filer.filerId);
                filerTally.statements.add(filer.statement);
                if (filerTally.first === null || outcome.date < filerTally.first) {
                  filerTally.first = outcome.date;
                }
                if (filerTally.last === null || outcome.date > filerTally.last) {
                  filerTally.last = outcome.date;
                }
                if (outcome.kind === 'named') {
                  if (outcome.organisationName === null) {
                    bump(dropped, 'entity_unnamed');
                  }
                  const listed = named.get(filer.election) ?? [];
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
                  named.set(filer.election, listed);
                  return;
                }
                let sum = sums.get(filer.election);
                if (sum === undefined) {
                  sum = new IndividualSums(new CategoryCentsTally(), byteOrder);
                  sums.set(filer.election, sum);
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
                if (outcome.classified) {
                  let byFiler = filerTallyByElection.get(filer.election);
                  if (byFiler === undefined) {
                    byFiler = new Map();
                    filerTallyByElection.set(filer.election, byFiler);
                  }
                  let filerCents = byFiler.get(filer.filerId);
                  if (filerCents === undefined) {
                    filerCents = new CategoryCentsTally();
                    byFiler.set(filer.filerId, filerCents);
                  }
                  filerCents.add(outcome.category, outcome.amountCents);
                }
              },
            );
            if (missing !== null) {
              throw new NycFieldsChanged(NYC_CONTRIBUTIONS_ID, missing);
            }
          },
          validatorFor(NYC_CONTRIBUTIONS_ID, file.contributions),
        );
        rowsRead += rows;
        ctx.log.info('ny_nyccfb.pass', {
          dataset: NYC_CONTRIBUTIONS_ID,
          election: file.year,
          rows_read: rows,
          seconds: Math.round((performance.now() - started) / 1000),
        });
      }
      bump(dropped, 'malformed_line', counts.malformed);
      bump(dropped, 'csv_error', counts.csvErrors);

      // The filers whose office is covered; every other candidate's rows are counted and dropped.
      const filers: StateFiler[] = [];
      const listed = new Set<string>();
      let notCovered = 0;
      for (const record of [...seen.values()].sort((a, b) => byteOrder(a.filerId, b.filerId))) {
        const filer = nycFilerOf(record);
        if (filer === null) {
          notCovered += 1;
          continue;
        }
        filers.push(filer);
        listed.add(filer.filerId);
      }
      const elections = new Map<number, ElectionRows>();
      for (const year of new Set([...named.keys(), ...sums.keys(), ...files.map((f) => f.year)])) {
        const keep = (row: StateContributionRow): boolean => {
          if (listed.has(row.filerId)) return true;
          bump(dropped, 'office_not_covered');
          return false;
        };
        const filerCategoryCents = new Map<string, CategoryCents>();
        for (const [filerId, filerTally] of filerTallyByElection.get(year) ?? []) {
          if (listed.has(filerId)) {
            filerCategoryCents.set(filerId, filerTally.snapshot());
          }
        }
        elections.set(year, {
          named: (named.get(year) ?? []).filter(keep),
          individuals: (sums.get(year)?.rows() ?? []).filter(keep),
          filerCategoryCents,
          summaries: [],
        });
      }
      // The second source: the analysis's net contributions, for a filer every row of which was
      // read and lies on a statement the analysis covers.
      for (const record of seen.values()) {
        const analysis = record.analysis;
        const rows = elections.get(record.election);
        const filerTally = filerTallies.get(record.filerId);
        if (analysis === null || rows === undefined || !listed.has(record.filerId)) continue;
        if (
          filerTally === undefined ||
          filerTally.first === null ||
          filerTally.last === null ||
          analysis.netCents === null ||
          analysis.fromStatement === null ||
          analysis.toStatement === null
        ) {
          bump(dropped, 'summary_unusable');
          continue;
        }
        const from = analysis.fromStatement;
        const to = analysis.toStatement;
        const covered = [...filerTally.statements].every(
          (statement) => statement !== null && statement >= from && statement <= to,
        );
        if (filerTally.withheld || unattributed.has(record.election) || !covered) {
          bump(dropped, 'summary_withheld');
          continue;
        }
        rows.summaries.push({
          filerId: record.filerId,
          reportId: `EC${String(record.election)}:${analysis.filerId}:${String(from)}-${String(to)}`,
          periodFrom: filerTally.first,
          periodTo: filerTally.last,
          contributionsCents: analysis.netCents,
          unitemisedCents: null,
        });
      }
      for (const rows of elections.values()) {
        rows.summaries.sort((a, b) => byteOrder(a.filerId, b.filerId));
      }
      ctx.log.info('ny_nyccfb.filers', { filers: filers.length, not_covered: notCovered });
      return { filers, elections };
    })();
    return index;
  };

  const latestCampaign = (ctx: RunContext, rule: string, cycle: number): boolean => {
    if (rule !== 'latest_campaign') {
      throw new NycCfbError('window_rule_unsupported');
    }
    // A window after the run's year reads nothing.
    return cycle <= Number(ctx.today.slice(0, 4));
  };

  const adapter: NycCfbAdapter = {
    id: NYC_ADAPTER_ID,
    state: NYC_STATE_CODE,

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (!latestCampaign(ctx, window.rule, window.cycle)) {
        return;
      }
      const rows = (await indexed(ctx)).elections.get(window.cycle);
      if (rows === undefined) {
        return;
      }
      const wanted = new Set(window.filerIds);
      for (const filerId of wanted) {
        const key = `${String(window.cycle)}|${filerId}`;
        if (talliedFilers.has(key)) continue;
        talliedFilers.add(key);
        const cents = rows.filerCategoryCents.get(filerId);
        if (cents === undefined) continue;
        if (cents.rule !== 0) tally.add({ code: 'r', method: 'rule' }, cents.rule);
        if (cents.model !== 0) tally.add({ code: 'm', method: 'model' }, cents.model);
        if (cents.none !== 0) tally.add({ code: null, method: null }, cents.none);
      }
      yield* rows.named.filter((row) => wanted.has(row.filerId));
      yield* rows.individuals.filter((row) => wanted.has(row.filerId));
    },

    async *summaries(ctx, window) {
      if (!latestCampaign(ctx, window.rule, window.cycle)) {
        return;
      }
      const rows = (await indexed(ctx)).elections.get(window.cycle);
      if (rows === undefined) {
        return;
      }
      const wanted = new Set(window.filerIds);
      yield* rows.summaries.filter((row) => wanted.has(row.filerId));
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        for (const [datasetId, { edition, url }] of [...editions].sort(([a], [b]) =>
          byteOrder(a, b),
        )) {
          datasets[datasetId] = { edition, downloaded_on: today, source_url: url };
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

export const nyNyccfbEntry: StateAdapterEntry = {
  id: NYC_ADAPTER_ID,
  state: NYC_STATE_CODE,
  scope: NYC_SCOPE,
  profile: nyNyccfbProfile,
  create: (classifier) => makeNyNyccfbAdapter({ classifier }),
};
