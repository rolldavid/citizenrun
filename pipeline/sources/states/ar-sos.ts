// Arkansas Secretary of State (PIPE-money-state): the `ar-sos` state funding adapter. The Public
// Disclosure and Filing Portal's Download Data page offers the contributions and loans received
// by every filer as one comma-separated file per filing year, each given only by pressing the
// year's control on the page (a script download, form export, D-325 class b). The adapter presses
// each year's control once per run in the pipeline's form session and reads the file in memory:
// the bytes are never written to the bucket or the disk.
//
// A row names its filer (the filing entity's id, name and type), the transaction's type and sub
// type, the contributor's class as filed (`Funding Source / Loan Source Type`), the contributor's
// name, address, employer and occupation, the date and amount, and the report it was filed on
// (name and filed date). The file names no office or district: every filer is a candidate's
// committee with no office text, so the join reads full names only and a candidate for any
// office is listed (proposals are queued for review, never linked unreviewed). Only candidates'
// committees are filers. An organisation's row keeps its name as filed; an individual's name and
// ZIP code are hashed inside the reading function to count contributors, the employer and
// occupation go to the contributor classifier there, and all of them are dropped (12b invariant
// 6; D-946). A transaction filed again (its Transaction ID on a later filing) replaces its earlier
// filing's row (`superseded_original`); a row whose transaction is on one filing only is kept, so a
// later filing that adds rows to a report drops none of the report's earlier rows. The file
// carries no report summary, so every person cycle reads `no_second_source` (D-944), and no row
// carries a per-report link: every Arkansas row links to the scope's `state_site_url` (D-583).
// Only the columns named below are read (INV-75, INV-86).
import { Readable, Transform, pipeline } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { parse } from 'csv-parse';
import { IsoDateSchema, looksLikePersonName, looksPersonal, parseName } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { FormExportError, openFormSession, pacing } from '../../lib/fetch/form-export.ts';
import type { FormSession } from '../../lib/fetch/form-export.ts';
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
import type {
  AdapterReport,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateFiler,
  StateMoneyAdapter,
} from '../../money/state/types.ts';

export const AR_DATASET_ID = 'ar-sos-cf';
export const SOURCE_IDS = ['ar-sos-cf'] as const;
const AR_STATE = 'AR';

/** The portal's Download Data page (the register's entry URL). */
export const AR_DOWNLOADS_PAGE = 'https://ethics-disclosures.sos.arkansas.gov/public/cf/downloads';
/** The first filing year the page offers a file for (2022 to 2026 on 2026-12-21). */
export const AR_FIRST_FILE_YEAR = 2022;
/**
 * The first complete two-year dated cycle covered by the portal's files: 2021 has no download file
 * and 2022 only holds partial filings from late in the year, so cycles before 2024 are omitted
 * rather than reported as complete.
 */
export const AR_FIRST_COMPLETE_CYCLE =
  AR_FIRST_FILE_YEAR % 2 === 0 ? AR_FIRST_FILE_YEAR + 2 : AR_FIRST_FILE_YEAR + 1;
/** The page's own control for a filing year's contributions and loans file. */
export function arExportSelector(year: number): string {
  return `tr:has-text("Contributions") a:text-is("${String(year)}")`;
}
export const AR_EXPORT_VISIBLE_TIMEOUT_MS = 60_000;
/** The 2026 file (154,070,730 bytes) took 73 seconds to arrive on 2026-12-21. */
export const AR_DOWNLOAD_TIMEOUT_MS = 900_000;
export const AR_MAX_BYTES = 1_500_000_000;

/** Every column read from every row; the contributor's name only as filed by a non-individual. */
export const AR_CONTRIBUTION_COLUMNS = [
  'Filing Entity ID',
  'Entity Name',
  'FilerType',
  'Transaction Type',
  'Transaction Sub Type',
  'Funding Source / Loan Source Type',
  'Source Name',
  'Transaction Date',
  'Transaction Amount',
  'Transaction ID',
  'Report Filed Date',
  'Report Name',
] as const;
/** An individual's employer and occupation, passed to the classifier and dropped. */
export const AR_TEXT_COLUMNS = { employer: 'Employer Name', occupation: 'Occupation' } as const;
/** An individual's address, read only for its ZIP code, hashed with the name and dropped. */
export const AR_COUNT_COLUMNS = { address: 'Source Address' } as const;

/** The filer type of a candidate's committee; every other filer type is not a filer. */
export const AR_CANDIDATE_FILER_TYPE = 'Candidate';
/** The transaction type of a contribution; every other type is dropped. */
export const AR_CONTRIBUTION_TYPE = 'Contribution';
/** The transaction types that are not contributions, by the reason each is dropped. */
export const AR_NOT_CONTRIBUTION: Readonly<Record<string, string>> = {
  Loan: 'loan',
  'Return Contribution': 'refund',
};
/** The class code a row with no filed class is given: its dollars count in the total only. */
export const AR_UNCLASSIFIED = 'UNCLASSIFIED';

/** The contributor classes the file records, by the filed text only (INV-76). */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  Candidate: 'self',
  'Business/Organization/Unlisted PAC': 'organisation',
  'Political Action Committee': 'organisation',
  'Exploratory Committee': 'organisation',
  'Independent Expenditure Committee': 'organisation',
  'Political Party': 'party_caucus',
  'County Political Party Committee': 'party_caucus',
  [AR_UNCLASSIFIED]: 'unclassified',
};

const ID = /^[0-9]{1,12}$/u;
const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const ZIP = /(\d{5})(?:-\d{4})?\s*$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from the file's header, or a control from the page. */
export class ArFieldsChanged extends Error {
  override readonly name = 'ArFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

/** The host refused the session (a policy refusal or a challenge); nothing is retried. */
export class ArSourceRefused extends Error {
  override readonly name = 'ArSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The register does not clear the source; no session is opened. */
export class ArSourceNotCleared extends Error {
  override readonly name = 'ArSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: ArSourceNotCleared['reason']) {
    super(`source_not_cleared: ${AR_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** The export did not finish (a timeout, too large, a status). */
export class ArExportFailed extends Error {
  override readonly name = 'ArExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do. */
export class ArSosError extends Error {
  override readonly name = 'ArSosError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: ArSosError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

export const arSosProfile: StateAdapterProfile = {
  classes: CLASSES,
  // The file names no office: full names only (a candidate for any office is a filer).
  tiers: ['full_name'],
  chamberOf: () => null,
  termYears: null,
  // The file names no office, so no filer's office type is known: a statewide person is tried on
  // full_name alone (PIPE-money-state step 2).
  statewideOfficeOf: () => null,
  duplicateRule: 'superseded_original',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['ARKANSAS', 'AR', 'ARK'],
  datasets: [AR_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Numeric ids as numbers, compared without loss: a shorter id is smaller. */
function idOrder(a: string, b: string): number {
  return a.length - b.length || byteOrder(a, b);
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/**
 * Trims, reads a leading minus or enclosing parentheses as a negative sign, and removes one `$`
 * and every comma between two digits; `parseCents` reads the rest.
 */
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
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

/** The file's `MM/DD/YYYY` (a time after it is ignored); null for an empty field or a date that is not real. */
export function parseArDate(text: string): string | null {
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

/** The candidate's name as the filer's entity name gives it, without the committee's name in parentheses. */
export function arCandidateName(entityName: string): string {
  return oneSpace(entityName.replace(/\([^()]*\)\s*$/u, ''));
}

const OWN_COMMITTEE_CUE =
  /\b(?:CAMPAIGN|CANDIDATE|CARRYOVER|COMMITTEE|ELECT|EXPLORATORY|FOR|FRIENDS|REELECT|RE-ELECT|TRANSFER)\b/u;
const BUSINESS_OR_PARTY_CUE =
  /\b(?:INC|LLC|LLP|CORP|CORPORATION|COMPANY|CO|ASSOCIATES|PARTNERS|GROUP|BANK|TRUST|INSURANCE|HOSPITAL|CLINIC|LAW|FIRM|COUNTY|PARTY|DEMOCRATIC|REPUBLICAN)\b/u;

function normaliseWords(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, ' ')
    .trim();
}

/**
 * True when a non-individual contribution's source name is a committee of the recipient's own
 * candidate (an own-committee balance transfer, dropped as `transfer`).
 */
export function isOwnCandidateCommitteeTransfer(
  entityName: string,
  candidateName: string,
  sourceName: string,
): boolean {
  const normSource = normaliseWords(sourceName);
  if (normSource === '') {
    return false;
  }
  if (normSource === normaliseWords(entityName)) {
    return true;
  }
  const paren = /\(([^()]+)\)\s*$/u.exec(entityName)?.[1] ?? '';
  const normParen = normaliseWords(paren);
  if (normParen !== '' && normParen.split(' ').length >= 2 && normSource === normParen) {
    return true;
  }
  const parsed = parseName(candidateName, 'last_first');
  const lastWords = normaliseWords(parsed.last ?? '')
    .split(' ')
    .filter((word) => word.length >= 2);
  if (lastWords.length === 0) {
    return false;
  }
  const sourceTokens = new Set(normSource.split(' '));
  const hasLast = lastWords.every((word) => sourceTokens.has(word));
  return hasLast && OWN_COMMITTEE_CUE.test(normSource) && !BUSINESS_OR_PARTY_CUE.test(normSource);
}

/** The ZIP code at the end of a filed address; null when it ends in none. */
export function zipOfAddress(address: string | null): string | null {
  if (address === null) {
    return null;
  }
  return ZIP.exec(address)?.[1] ?? null;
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

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

// ---------------------------------------------------------------------------------------------
// Reading a file

/** UTF-8 with the byte-order mark removed and invalid bytes replaced. */
class Utf8Decode extends Transform {
  private readonly decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false });

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    done(null, this.decoder.decode(chunk, { stream: true }));
  }

  override _flush(done: TransformCallback): void {
    done(null, this.decoder.decode());
  }
}

/** Counts of the lines the reader could not take. */
export type CsvCounts = { malformed: number; csvErrors: number };

/**
 * The records of one comma-separated file: `onHeader` sees the header first and returns the column
 * it lacks, or null; a lacking column ends the read with that column. A record whose field count
 * is not the header's is counted and skipped, as is one the parser cannot read.
 */
export async function readArCsv(
  bytes: Uint8Array,
  counts: CsvCounts,
  onHeader: (header: readonly string[]) => string | null,
  onRecord: (record: readonly string[]) => void,
): Promise<string | null> {
  const body = Readable.from([Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length)]);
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
    return AR_CONTRIBUTION_COLUMNS[0];
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// One row

/** What the row parser classifies with: the run's classifier and the optional columns it may read. */
export type ArReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
  readonly text: boolean;
};

/** A row's report: its name and the date it was filed, the filing a later one supersedes. */
export type ArReport = { readonly name: string; readonly filed: string };

/** One contribution as the reading function leaves it: no individual's text. */
export type ArPart = {
  readonly filerId: string;
  readonly report: ArReport;
  /** The transaction's id as filed; null when the row has none. */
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

export type ArRowOutcome =
  | { kind: 'part'; part: ArPart; candidateName: string }
  | { kind: 'drop'; reason: string; filerId: string }
  | { kind: 'skip' };

/** The report id a row carries: the report's name and its filed date. */
export function arReportId(report: ArReport): string {
  return `${report.filed} ${report.name}`;
}

/**
 * One row: a row of a filer that is not a candidate's committee is skipped. A row whose date,
 * amount or report filed date is unreadable is dropped, and so is a transaction that is not a
 * contribution (a loan, a returned contribution) and a sub type of interest or a transfer, each by
 * its reason. A non-individual's row is named with the classifier's proposal, unless its filed name
 * reads as an address, a phone number or an email, when it is kept unnamed and unclassified. An
 * individual's or the candidate's own row is a total's part with no name: the individual's name
 * and ZIP code are hashed here and its employer and occupation classified here, then dropped. An
 * unclassified row is a total's part with no category.
 */
export function parseArRow(
  record: readonly string[],
  cols: Columns,
  reader: ArReader,
): ArRowOutcome {
  if (cell(record, cols.at('FilerType')) !== AR_CANDIDATE_FILER_TYPE) {
    return { kind: 'skip' };
  }
  const filerId = cell(record, cols.at('Filing Entity ID'));
  if (!ID.test(filerId)) {
    return { kind: 'skip' };
  }
  const transaction = cell(record, cols.at('Transaction Type'));
  if (transaction !== AR_CONTRIBUTION_TYPE) {
    return {
      kind: 'drop',
      filerId,
      reason: Object.hasOwn(AR_NOT_CONTRIBUTION, transaction)
        ? (AR_NOT_CONTRIBUTION[transaction] ?? 'transaction_type_other')
        : 'transaction_type_other',
    };
  }
  const subType = cell(record, cols.at('Transaction Sub Type'));
  if (/interest/iu.test(subType)) {
    return { kind: 'drop', filerId, reason: 'interest' };
  }
  if (/transfer/iu.test(subType)) {
    return { kind: 'drop', filerId, reason: 'transfer' };
  }
  const date = parseArDate(cell(record, cols.at('Transaction Date')));
  const filed = parseArDate(cell(record, cols.at('Report Filed Date')));
  const amountCents = centsOf(cell(record, cols.at('Transaction Amount')));
  if (date === null || filed === null || amountCents === null) {
    return { kind: 'drop', filerId, reason: 'row_invalid' };
  }
  const report: ArReport = { name: oneSpace(cell(record, cols.at('Report Name'))), filed };
  const transactionId = optional(record, cols.at('Transaction ID'));
  const entityName = cell(record, cols.at('Entity Name'));
  const candidateName = arCandidateName(entityName);
  const filedClass = cell(record, cols.at('Funding Source / Loan Source Type'));
  const contributorClass = filedClass === '' ? AR_UNCLASSIFIED : filedClass;
  const category = Object.hasOwn(arSosProfile.classes, contributorClass)
    ? arSosProfile.classes[contributorClass]
    : undefined;
  const base = { filerId, report, transactionId, date, amountCents, contributorClass };
  if (category === 'unclassified') {
    return {
      kind: 'part',
      candidateName,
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
    const name = optional(record, cols.at('Source Name'));
    const contributor =
      reader.count && name !== null
        ? reader.classifier.hash(
            name,
            zipOfAddress(optional(record, cols.at(AR_COUNT_COLUMNS.address))),
          )
        : null;
    if (category === 'self') {
      return {
        kind: 'part',
        candidateName,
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
        employer: reader.text ? optional(record, cols.at(AR_TEXT_COLUMNS.employer)) : null,
        occupation: reader.text ? optional(record, cols.at(AR_TEXT_COLUMNS.occupation)) : null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'part',
      candidateName,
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
    // A class the profile does not hold fails the run; its row leaves with no name or category.
    return {
      kind: 'part',
      candidateName,
      part: { ...base, kind: 'named', organisationName: null, industryKey: null },
    };
  }
  const filedName = optional(record, cols.at('Source Name'));
  if (
    category === 'organisation' &&
    filedName !== null &&
    isOwnCandidateCommitteeTransfer(entityName, candidateName, filedName)
  ) {
    return { kind: 'drop', filerId, reason: 'transfer' };
  }
  const organisationName =
    filedName === null || looksPersonal(filedName) || looksLikePersonName(filedName)
      ? null
      : oneSpace(filedName);
  return {
    kind: 'part',
    candidateName,
    part: {
      ...base,
      kind: 'named',
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Amendments and the filers

function transactionKey(part: ArPart): string | null {
  return part.transactionId === null ? null : `${part.filerId}\u0000${part.transactionId}`;
}

/**
 * The latest filed date of each filer's transaction, by its Transaction ID (`superseded_original`).
 * A row with no id is in no entry.
 */
export function latestFilings(parts: readonly ArPart[]): Map<string, string> {
  const latest = new Map<string, string>();
  for (const part of parts) {
    const key = transactionKey(part);
    if (key === null) {
      continue;
    }
    const known = latest.get(key);
    if (known === undefined || part.report.filed > known) {
      latest.set(key, part.report.filed);
    }
  }
  return latest;
}

/**
 * True when the same transaction is on a later filing, which supersedes this part's row. A row
 * with no id, and a row whose transaction is on no later filing, is never superseded.
 */
export function superseded(part: ArPart, latest: ReadonlyMap<string, string>): boolean {
  const key = transactionKey(part);
  const newest = key === null ? undefined : latest.get(key);
  return newest !== undefined && newest > part.report.filed;
}

/** The key with most rows; on a tie the first in byte order. */
function mostRows(counts: ReadonlyMap<string, number>): string | null {
  let chosen: { key: string; rows: number } | null = null;
  for (const [key, rows] of [...counts].sort(([a], [b]) => byteOrder(a, b))) {
    if (chosen === null || rows > chosen.rows) {
      chosen = { key, rows };
    }
  }
  return chosen?.key ?? null;
}

/**
 * The filers: every candidate's committee with a contribution row, named by the candidate name
 * with most rows, with no office, district or election year (the file gives none; a committee
 * files through every period it stays open). Ascending id.
 */
export function arFilersOf(names: ReadonlyMap<string, ReadonlyMap<string, number>>): StateFiler[] {
  const filers: StateFiler[] = [];
  for (const [filerId, counts] of names) {
    const candidateName = mostRows(counts);
    if (candidateName === null || candidateName === '') {
      continue;
    }
    filers.push({ filerId, officeText: null, district: null, candidateName, electionYear: null });
  }
  return filers.sort((a, b) => idOrder(a.filerId, b.filerId));
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type ArAdapterDeps = {
  readonly openSession?: (ctx: RunContext) => Promise<FormSession>;
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

function pipelineFetcherOf(fetcher: RunContext['fetcher']): PipelineFetcher {
  const candidate = fetcher as Partial<PipelineFetcher>;
  if (
    typeof candidate.robotsFor !== 'function' ||
    typeof candidate.acquireHostSlot !== 'function' ||
    typeof candidate.reportChallenge !== 'function'
  ) {
    throw new ArExportFailed('fetcher_without_browser_policy');
  }
  return fetcher as PipelineFetcher;
}

/** A form session's failure as the adapter's own error. */
function adapterError(error: unknown): unknown {
  if (!(error instanceof FormExportError)) {
    return error;
  }
  switch (error.reason) {
    case 'disallowed':
    case 'challenge':
      return new ArSourceRefused(AR_DATASET_ID, error.reason);
    case 'control_missing':
      return new ArFieldsChanged(AR_DATASET_ID, error.selector ?? 'control');
    case 'sign_in_form':
    case 'timeout':
    case 'too_large':
    case 'http_status':
      return new ArExportFailed(error.reason);
  }
}

type ArSosAdapter = StateMoneyAdapter & { report(): AdapterReport };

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
 * One fresh `ar-sos` adapter: it exports each filing year's file once per run in one form
 * session, reads each in one pass into the parts of candidates' committees, and keeps per
 * two-year cycle the rows the run's windows ask for.
 */
export function makeArSosAdapter(deps: ArAdapterDeps = {}): ArSosAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const openSession =
    deps.openSession ??
    ((ctx: RunContext) => openFormSession(pipelineFetcherOf(ctx.fetcher), ctx.log));
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let today: string | null = null;
  let index: Promise<Index> | null = null;

  /** The register's entry: a missing, forbidden or link-only entry opens no session. */
  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === AR_DATASET_ID);
    if (entry === undefined) {
      throw new ArSourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new ArSourceNotCleared('forbidden');
    }
    return entry;
  };

  /** Each filing year's file, from the first the page offers to the run's year, in one session. */
  const eachYear = async (
    ctx: RunContext,
    onFile: (year: number, bytes: Uint8Array) => Promise<void>,
  ): Promise<void> => {
    const lastYear = Number(ctx.today.slice(0, 4));
    const session = await openSession(ctx);
    try {
      for (let year = AR_FIRST_FILE_YEAR; year <= lastYear; year += 1) {
        let bytes: Uint8Array;
        try {
          ({ bytes } = await session.exportAfterForm({
            pageUrl: AR_DOWNLOADS_PAGE,
            state: AR_STATE,
            steps: [],
            exportSelector: arExportSelector(year),
            exportVisibleTimeoutMs: AR_EXPORT_VISIBLE_TIMEOUT_MS,
            downloadTimeoutMs: AR_DOWNLOAD_TIMEOUT_MS,
            maxBytes: AR_MAX_BYTES,
          }));
        } catch (error) {
          // The run's own year may have no file yet early in January: its rows are not yet filed.
          if (
            year === lastYear &&
            error instanceof FormExportError &&
            error.reason === 'control_missing'
          ) {
            ctx.log.info('ar_sos.year_not_offered', { datasetId: AR_DATASET_ID, year });
            continue;
          }
          throw adapterError(error);
        }
        await onFile(year, bytes);
      }
    } finally {
      const log = session.requestLog();
      requests += log.length;
      ctx.log.info('ar_sos.pacing', { datasetId: AR_DATASET_ID, hosts: pacing(log) });
      await session.close();
    }
  };

  /** One pass over every year's file: the filers, and per cycle each transaction's latest row. */
  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const parts: ArPart[] = [];
      const names = new Map<string, Map<string, number>>();
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
      await eachYear(ctx, async (year, bytes) => {
        const started = performance.now();
        let cols: Columns | null = null;
        let reader: ArReader | null = null;
        let rows = 0;
        const missing = await readArCsv(
          bytes,
          counts,
          (header) => {
            cols = columnsOf(header, AR_CONTRIBUTION_COLUMNS);
            const present = new Set(header);
            reader = {
              classifier,
              count:
                countColumnReadable('Source Name', present, recorded) &&
                countColumnReadable(AR_COUNT_COLUMNS.address, present, recorded),
              text:
                textColumnReadable(AR_TEXT_COLUMNS.employer, present, recorded) &&
                textColumnReadable(AR_TEXT_COLUMNS.occupation, present, recorded),
            };
            return cols.missing;
          },
          (record) => {
            if (cols === null || reader === null) {
              return;
            }
            const outcome = parseArRow(record, cols, reader);
            if (outcome.kind === 'skip') {
              return;
            }
            rows += 1;
            if (outcome.kind === 'drop') {
              bump(dropped, outcome.reason);
              return;
            }
            parts.push(outcome.part);
            const seen = names.get(outcome.part.filerId) ?? new Map<string, number>();
            seen.set(outcome.candidateName, (seen.get(outcome.candidateName) ?? 0) + 1);
            names.set(outcome.part.filerId, seen);
          },
        );
        if (missing !== null) {
          throw new ArFieldsChanged(AR_DATASET_ID, missing);
        }
        rowsRead += rows;
        ctx.log.info('ar_sos.pass', {
          dataset: AR_DATASET_ID,
          year,
          rows_read: rows,
          seconds: Math.round((performance.now() - started) / 1000),
        });
      });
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
        const cycle = cycleOfDate(part.date);
        const reportId = arReportId(part.report);
        if (part.kind === 'named') {
          if (part.organisationName === null) {
            bump(dropped, 'entity_unnamed');
          }
          const list = named.get(cycle) ?? [];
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
          named.set(cycle, list);
          continue;
        }
        let sum = sums.get(cycle);
        if (sum === undefined) {
          sum = new IndividualSums(tally, byteOrder);
          sums.set(cycle, sum);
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
      const filers = arFilersOf(names);
      ctx.log.info('ar_sos.filers', { filers: filers.length, superseded: duplicatesRemoved });
      return { filers, cycles };
    })();
    return index;
  };

  const adapter: ArSosAdapter = {
    id: 'ar-sos',
    state: 'AR',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new ArSosError('window_rule_unsupported');
      }
      if (window.cycle < AR_FIRST_COMPLETE_CYCLE) {
        return;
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
        datasets[AR_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: AR_DOWNLOADS_PAGE,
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

export const arSosEntry: StateAdapterEntry = {
  id: 'ar-sos',
  state: 'AR',
  profile: arSosProfile,
  create: (classifier) => makeArSosAdapter({ classifier }),
};
