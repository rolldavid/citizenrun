// Vermont Secretary of State (PIPE-money-state): the `vt-sos` state funding adapter. The Campaign
// Finance System's Download Data page offers the contributions and loans received by every filer
// as one comma-separated file per filing year, each given only by pressing the year's control on
// the page (a script download, form export, D-325 class b). The adapter presses each year's control
// once per run in the pipeline's form session and reads the file in memory: the bytes are never
// written to the bucket or the disk.
//
// A row names its filer (the filing entity's id and name and its registration type), the
// transaction's type and sub type, the contributor's class as filed (`Contributor Type`), the
// contributor's family and given names and address, the date and amount, and the report it was
// filed on (name and filed date). The file names no office or district and no employer or
// occupation: every filer is a candidate's committee with no office text, so the join reads full
// names only and a candidate for any office is listed (proposals are queued for review, never
// linked unreviewed). Only candidates' registrations are filers. An organisation's row keeps its
// name as filed (the system repeats it in the given-name column) unless the given-name column
// holds another name, when it is kept unnamed and unclassified;
// an individual's name and ZIP code are hashed inside the reading function to count contributors
// and dropped (12b invariant 6; D-946). A transaction filed again (its Transaction Id on a later
// filing) replaces its earlier filing's row (`superseded_original`); a row whose transaction is on
// one filing only is kept, so a later filing that adds rows to a report drops none of the report's
// earlier rows. The file carries no report summary, so every person cycle reads
// `no_second_source` (D-944), and no row carries a per-report link: every Vermont row links to the
// scope's `state_site_url` (D-583). Only the columns named below are read (INV-75, INV-86).
import { Readable, Transform, pipeline } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { parse } from 'csv-parse';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { FormExportError, openFormSession, pacing } from '../../lib/fetch/form-export.ts';
import type { FormSession } from '../../lib/fetch/form-export.ts';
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
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateFiler,
  StateMoneyAdapter,
} from '../../money/state/types.ts';

export const VT_DATASET_ID = 'vt-sos-cf';
export const SOURCE_IDS = ['vt-sos-cf'] as const;
const VT_STATE = 'VT';

/** The system's Download Data page (the register's entry URL). */
export const VT_DOWNLOADS_PAGE = 'https://campaignfinance.vermont.gov/public/cf/downloads';
/**
 * The first filing year read: the year before the first two-year cycle the money scopes cover
 * (the page offers files from 2014).
 */
export const VT_FIRST_FILE_YEAR = cycleOfYear(STATE_MONEY_FIRST_YEAR) - 1;
/** The page's own control for a filing year's contributions and loans file. */
export function vtExportSelector(year: number): string {
  return `tr:has-text("Contributions") a:text-is("${String(year)}")`;
}
export const VT_EXPORT_VISIBLE_TIMEOUT_MS = 60_000;
export const VT_DOWNLOAD_TIMEOUT_MS = 900_000;
export const VT_MAX_BYTES = 1_500_000_000;

/** Every column read from every row; the contributor's names only as the class allows. */
export const VT_CONTRIBUTION_COLUMNS = [
  'Filing Entity Id',
  'Filing Entity Name',
  'Registration Type',
  'Transaction Id',
  'Transaction Type',
  'Transaction Subtype',
  'Contributor Type',
  'Contributor Last Name',
  'Contributor First Name',
  'Transaction Date',
  'Transaction Amount',
  'Report Filed Date',
  'Report Name',
  'Timed Report Filed Date',
  'Timed Report Name',
] as const;
/** An individual's ZIP code, hashed with the name to count contributors and dropped. */
export const VT_COUNT_COLUMNS = { zip: 'Contributor Address Zip Code' } as const;

/** The registration type of a candidate; every other registration is not a filer. */
export const VT_CANDIDATE_REGISTRATION = 'Candidate';
/** The transaction type of a receipt; every other type (a refunded contribution) is dropped. */
export const VT_CONTRIBUTION_TYPE = 'Contribution';
/** The transaction types that are not contributions, by the reason each is dropped. */
export const VT_NOT_CONTRIBUTION: Readonly<Record<string, string>> = {
  'Refund Contribution': 'refund',
};
/** The sub types that are contributions (money and in kind, D-1057); every other sub type is dropped. */
export const VT_CONTRIBUTION_SUBTYPES: ReadonlySet<string> = new Set([
  'Monetary Contribution',
  'In-Kind (Non-Money) Contribution',
]);
/** The sub types that are not contributions, by the reason each is dropped. */
export const VT_NOT_CONTRIBUTION_SUBTYPES: Readonly<Record<string, string>> = {
  'Loan Received': 'loan',
  'Loan Forgiven': 'loan',
};
/** The class code a row with no filed class is given: its dollars count in the total only. */
export const VT_UNCLASSIFIED = 'UNCLASSIFIED';

/** The contributor classes the file records, by the filed text only (INV-76). */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  Family: 'individual',
  // A candidate other than the filer is a person as filed: summed, never named.
  Candidate: 'individual',
  Self: 'self',
  'Business/Group/Organization': 'organisation',
  PAC: 'organisation',
  'IE-Only PAC': 'organisation',
  'Public Question': 'organisation',
  'Legislative Leadership PAC': 'party_caucus',
  'Political Party': 'party_caucus',
  [VT_UNCLASSIFIED]: 'unclassified',
};

const ID = /^[0-9]{1,12}$/u;
const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const SOURCE_TIME = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/iu;
const ZIP = /^(\d{5})(?:-?\d{4})?$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from the file's header, or a control from the page. */
export class VtFieldsChanged extends Error {
  override readonly name = 'VtFieldsChanged';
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
export class VtSourceRefused extends Error {
  override readonly name = 'VtSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The register does not clear the source; no session is opened. */
export class VtSourceNotCleared extends Error {
  override readonly name = 'VtSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: VtSourceNotCleared['reason']) {
    super(`source_not_cleared: ${VT_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** The export did not finish (a timeout, too large, a status). */
export class VtExportFailed extends Error {
  override readonly name = 'VtExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do. */
export class VtSosError extends Error {
  override readonly name = 'VtSosError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: VtSosError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

export const vtSosProfile: StateAdapterProfile = {
  classes: CLASSES,
  // The file names no office: full names only (a candidate for any office is a filer).
  tiers: ['full_name'],
  chamberOf: () => null,
  termYears: null,
  // The file names no office, so no filer's office type is known: a statewide person is tried on
  // full_name alone (PIPE-money-state step 2). Vermont's two-year statewide terms need nothing
  // under two_year_dated.
  statewideOfficeOf: () => null,
  duplicateRule: 'superseded_original',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['VERMONT', 'VT'],
  datasets: [VT_DATASET_ID],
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
export function parseVtDate(text: string): string | null {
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

/**
 * A report's filed date and time, `YYYY-MM-DDTHH:MM:SS`, from the file's `M/D/YYYY h:mm:ss AM`; a
 * filed date with no time reads as midnight. Null when the date is unreadable.
 */
export function parseVtFiled(text: string): string | null {
  const trimmed = text.trim();
  const date = parseVtDate(trimmed);
  if (date === null) {
    return null;
  }
  const rest = trimmed.replace(/^\S+\s*/u, '');
  if (rest === '') {
    return `${date}T00:00:00`;
  }
  const time = SOURCE_TIME.exec(rest);
  if (time === null) {
    return null;
  }
  const hour12 = Number(time[1]);
  const minute = Number(time[2]);
  const second = Number(time[3] ?? '0');
  if (hour12 < 1 || hour12 > 12 || minute > 59 || second > 59) {
    return null;
  }
  const hour = (hour12 % 12) + (/^pm$/iu.test(time[4] ?? '') ? 12 : 0);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date}T${pad(hour)}:${pad(minute)}:${pad(second)}`;
}

/** The candidate's name as the filer's entity name gives it, without a committee's name in parentheses. */
export function vtCandidateName(entityName: string): string {
  return oneSpace(entityName.replace(/\([^()]*\)\s*$/u, ''));
}

/** The first five digits of a filed ZIP code; null when the field holds none. */
export function zipOf(text: string | null): string | null {
  if (text === null) {
    return null;
  }
  return ZIP.exec(text.trim())?.[1] ?? null;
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
export async function readVtCsv(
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
    return VT_CONTRIBUTION_COLUMNS[0];
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// One row

/** What the row parser classifies with: the run's classifier and whether it may count contributors. */
export type VtReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
};

/** A row's report: its name and the date and time it was filed, the filing a later one supersedes. */
export type VtReport = { readonly name: string; readonly filed: string };

/** One contribution as the reading function leaves it: no individual's text. */
export type VtPart = {
  readonly filerId: string;
  readonly report: VtReport;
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

export type VtRowOutcome =
  | { kind: 'part'; part: VtPart; candidateName: string }
  | { kind: 'drop'; reason: string; filerId: string }
  | { kind: 'skip' };

/** The report id a row carries: the report's name and its filed date. */
export function vtReportId(report: VtReport): string {
  return `${report.filed} ${report.name}`;
}

/** An individual's name as the hash reads it: the given and family names as filed. */
function personName(record: readonly string[], cols: Columns): string | null {
  const name = oneSpace(
    `${cell(record, cols.at('Contributor First Name'))} ${cell(record, cols.at('Contributor Last Name'))}`,
  );
  return name === '' ? null : name;
}

/**
 * One row: a row of a filer that is not a candidate's registration is skipped. A transaction that
 * is not a contribution (a refund) is dropped by its reason, as is a sub type that is not a
 * contribution (a loan received or forgiven, any other sub type), and a row whose date, amount or
 * report filed date is unreadable. A row filed on no regular report is on its timed report. A
 * non-individual's row is named with the classifier's proposal, unless its filed name reads as an
 * address, a phone number or an email or its given-name column holds a name of its own
 * (`vtOrganisationNamed`), when it is kept unnamed and unclassified. An individual's or the candidate's own row is a total's part
 * with no name: the individual's name and ZIP code are hashed here and dropped. An unclassified row
 * is a total's part with no category.
 */
export function parseVtRow(
  record: readonly string[],
  cols: Columns,
  reader: VtReader,
): VtRowOutcome {
  if (cell(record, cols.at('Registration Type')) !== VT_CANDIDATE_REGISTRATION) {
    return { kind: 'skip' };
  }
  const filerId = cell(record, cols.at('Filing Entity Id'));
  if (!ID.test(filerId)) {
    return { kind: 'skip' };
  }
  const transaction = cell(record, cols.at('Transaction Type'));
  if (transaction !== VT_CONTRIBUTION_TYPE) {
    return {
      kind: 'drop',
      filerId,
      reason: Object.hasOwn(VT_NOT_CONTRIBUTION, transaction)
        ? (VT_NOT_CONTRIBUTION[transaction] ?? 'transaction_type_other')
        : 'transaction_type_other',
    };
  }
  const subType = cell(record, cols.at('Transaction Subtype'));
  if (!VT_CONTRIBUTION_SUBTYPES.has(subType)) {
    let reason = 'subtype_other';
    if (Object.hasOwn(VT_NOT_CONTRIBUTION_SUBTYPES, subType)) {
      reason = VT_NOT_CONTRIBUTION_SUBTYPES[subType] ?? reason;
    } else if (/interest/iu.test(subType)) {
      reason = 'interest';
    } else if (/transfer/iu.test(subType)) {
      reason = 'transfer';
    }
    return { kind: 'drop', filerId, reason };
  }
  const regular = cell(record, cols.at('Report Name'));
  const reportName = regular !== '' ? regular : cell(record, cols.at('Timed Report Name'));
  const filedText =
    regular !== ''
      ? cell(record, cols.at('Report Filed Date'))
      : cell(record, cols.at('Timed Report Filed Date'));
  const date = parseVtDate(cell(record, cols.at('Transaction Date')));
  const filed = parseVtFiled(filedText);
  const amountCents = centsOf(cell(record, cols.at('Transaction Amount')));
  if (date === null || filed === null || amountCents === null || reportName === '') {
    return { kind: 'drop', filerId, reason: 'row_invalid' };
  }
  const report: VtReport = { name: oneSpace(reportName), filed };
  const transactionId = optional(record, cols.at('Transaction Id'));
  const candidateName = vtCandidateName(cell(record, cols.at('Filing Entity Name')));
  const filedClass = cell(record, cols.at('Contributor Type'));
  const contributorClass = filedClass === '' ? VT_UNCLASSIFIED : filedClass;
  const category = Object.hasOwn(vtSosProfile.classes, contributorClass)
    ? vtSosProfile.classes[contributorClass]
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
    const name = personName(record, cols);
    const contributor =
      reader.count && name !== null
        ? reader.classifier.hash(name, zipOf(optional(record, cols.at(VT_COUNT_COLUMNS.zip))))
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
    // The file has no employer or occupation column: the classifier is given nothing to read.
    const classified = reader.classifier.classify(
      { kind: 'individual', employer: null, occupation: null },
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
  const filedName = optional(record, cols.at('Contributor Last Name'));
  const organisationName =
    filedName === null || !vtOrganisationNamed(record, cols) ? null : oneSpace(filedName);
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

/**
 * Whether a non-individual's filed name may be named: the system files an organisation's name in
 * both name columns, so a given name that is filled and differs from the family-name column reads
 * as a person's, and so does a name that reads as an address, a phone number or an email.
 */
export function vtOrganisationNamed(record: readonly string[], cols: Columns): boolean {
  const last = oneSpace(cell(record, cols.at('Contributor Last Name')));
  const first = oneSpace(cell(record, cols.at('Contributor First Name')));
  if (last === '' || looksPersonal(last)) {
    return false;
  }
  return first === '' || first.toUpperCase() === last.toUpperCase();
}

// ---------------------------------------------------------------------------------------------
// Amendments and the filers

function transactionKey(part: VtPart): string | null {
  return part.transactionId === null ? null : `${part.filerId}\u0000${part.transactionId}`;
}

/**
 * The latest filed time of each filer's transaction, by its Transaction Id (`superseded_original`).
 * A row with no id is in no entry.
 */
export function latestFilings(parts: readonly VtPart[]): Map<string, string> {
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
export function superseded(part: VtPart, latest: ReadonlyMap<string, string>): boolean {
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
 * The filers: every candidate's registration with a contribution row, named by the candidate name
 * with most rows, with no office, district or election year (the file gives no office, and a
 * registration files through every period it stays open). Ascending id.
 */
export function vtFilersOf(names: ReadonlyMap<string, ReadonlyMap<string, number>>): StateFiler[] {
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

export type VtAdapterDeps = {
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
    throw new VtExportFailed('fetcher_without_browser_policy');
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
      return new VtSourceRefused(VT_DATASET_ID, error.reason);
    case 'control_missing':
      return new VtFieldsChanged(VT_DATASET_ID, error.selector ?? 'control');
    case 'sign_in_form':
    case 'timeout':
    case 'too_large':
    case 'http_status':
      return new VtExportFailed(error.reason);
  }
}

type VtSosAdapter = StateMoneyAdapter & { report(): AdapterReport };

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
 * One fresh `vt-sos` adapter: it exports each filing year's file once per run in one form
 * session, reads each in one pass into the parts of candidates' registrations, and keeps per
 * two-year cycle the rows the run's windows ask for.
 */
export function makeVtSosAdapter(deps: VtAdapterDeps = {}): VtSosAdapter {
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
    const entry = (await loadRegister()).find((item) => item.id === VT_DATASET_ID);
    if (entry === undefined) {
      throw new VtSourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new VtSourceNotCleared('forbidden');
    }
    return entry;
  };

  /** Each filing year's file, from the first read to the run's year, in one session. */
  const eachYear = async (
    ctx: RunContext,
    onFile: (year: number, bytes: Uint8Array) => Promise<void>,
  ): Promise<void> => {
    const lastYear = Number(ctx.today.slice(0, 4));
    const session = await openSession(ctx);
    try {
      for (let year = VT_FIRST_FILE_YEAR; year <= lastYear; year += 1) {
        let bytes: Uint8Array;
        try {
          ({ bytes } = await session.exportAfterForm({
            pageUrl: VT_DOWNLOADS_PAGE,
            state: VT_STATE,
            steps: [],
            exportSelector: vtExportSelector(year),
            exportVisibleTimeoutMs: VT_EXPORT_VISIBLE_TIMEOUT_MS,
            downloadTimeoutMs: VT_DOWNLOAD_TIMEOUT_MS,
            maxBytes: VT_MAX_BYTES,
          }));
        } catch (error) {
          // The run's own year may have no file yet (the page listed none for 2026 in December):
          // its rows are not yet offered.
          if (
            year === lastYear &&
            error instanceof FormExportError &&
            error.reason === 'control_missing'
          ) {
            ctx.log.info('vt_sos.year_not_offered', { datasetId: VT_DATASET_ID, year });
            continue;
          }
          throw adapterError(error);
        }
        await onFile(year, bytes);
      }
    } finally {
      const log = session.requestLog();
      requests += log.length;
      ctx.log.info('vt_sos.pacing', { datasetId: VT_DATASET_ID, hosts: pacing(log) });
      await session.close();
    }
  };

  /** One pass over every year's file: the filers, and per cycle each transaction's latest row. */
  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const parts: VtPart[] = [];
      const names = new Map<string, Map<string, number>>();
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
      await eachYear(ctx, async (year, bytes) => {
        const started = performance.now();
        let cols: Columns | null = null;
        let reader: VtReader | null = null;
        let rows = 0;
        const missing = await readVtCsv(
          bytes,
          counts,
          (header) => {
            cols = columnsOf(header, VT_CONTRIBUTION_COLUMNS);
            const present = new Set(header);
            reader = {
              classifier,
              count:
                countColumnReadable('Contributor Last Name', present, recorded) &&
                countColumnReadable('Contributor First Name', present, recorded) &&
                countColumnReadable(VT_COUNT_COLUMNS.zip, present, recorded),
            };
            return cols.missing;
          },
          (record) => {
            if (cols === null || reader === null) {
              return;
            }
            const outcome = parseVtRow(record, cols, reader);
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
          throw new VtFieldsChanged(VT_DATASET_ID, missing);
        }
        rowsRead += rows;
        ctx.log.info('vt_sos.pass', {
          dataset: VT_DATASET_ID,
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
        const reportId = vtReportId(part.report);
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
      const filers = vtFilersOf(names);
      ctx.log.info('vt_sos.filers', { filers: filers.length, superseded: duplicatesRemoved });
      return { filers, cycles };
    })();
    return index;
  };

  const adapter: VtSosAdapter = {
    id: 'vt-sos',
    state: 'VT',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new VtSosError('window_rule_unsupported');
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
        datasets[VT_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: VT_DOWNLOADS_PAGE,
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

export const vtSosEntry: StateAdapterEntry = {
  id: 'vt-sos',
  state: 'VT',
  profile: vtSosProfile,
  create: (classifier) => makeVtSosAdapter({ classifier }),
};
