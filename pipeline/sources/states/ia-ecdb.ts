// Iowa Ethics and Campaign Disclosure Board (PIPE-money-state): the `ia-ecdb` state funding
// adapter. The Board publishes its contributions received (Iowa Data Hub dataset 917) and its
// registered candidates and committees (dataset 704) on the state's data hub, which is not a
// query interface: each dataset page gives its rows only through the page's own Download control,
// which prepares a zip of comma-separated files and hands it to the browser (form export, D-325
// class b). The adapter presses that control in the pipeline's form session for each dataset once
// per run and reads the zip in memory: the bytes are never written to the bucket or the disk.
//
// The committee file gives each legislative or statewide committee's office (its committee
// type), district, election year and candidate; the contributions file gives the recipient
// committee's code and type, the date, the transaction type and amount, and the contributor as
// filed: a first and last name for an individual, an organisation's name, and a contributing
// committee's code. The file
// carries no contributor-type column, so a row's class is the form of contributor the filing
// recorded, read from which of those columns it fills, as the dataset's own column notes define
// them; a contributing committee registered as a party's central committee is a party. An
// organisation's or committee's row keeps its name as filed; an individual's name and ZIP code are
// hashed inside the reading function to count contributors and dropped (12b invariant 6; D-946).
// The file names no employer, occupation, report or amendment and publishes no report summary, so
// individuals are never classified, the row's report is its year, and every person cycle reads
// `no_second_source` (D-944). No row carries a per-report link: every Iowa row links to the
// scope's `state_site_url` (D-583). Only the columns named below are read (INV-75, INV-86).
import { Readable, Transform, pipeline } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { parse } from 'csv-parse';
import yauzl from 'yauzl';
import { IsoDateSchema } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { FormExportError, openFormSession, pacing } from '../../lib/fetch/form-export.ts';
import type { FormSession, FormStep } from '../../lib/fetch/form-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  countColumnReadable,
  organisationProposal,
  safeOrganisationName,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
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
  StateWindow,
} from '../../money/state/types.ts';

export const IA_DATASET_ID = 'ia-ecdb-cf';
export const IA_COMMITTEES_DATASET_ID = 'ia-ecdb-committees';
export const SOURCE_IDS = [IA_DATASET_ID, IA_COMMITTEES_DATASET_ID] as const;
const IA_STATE = 'IA';

/** The data hub page of the contributions received (dataset 917). */
export const IA_CONTRIBUTIONS_PAGE = 'https://data.iowa.gov/catalog/dataset/917';
/** The data hub page of the registered candidates, committees and entities (dataset 704). */
export const IA_COMMITTEES_PAGE = 'https://data.iowa.gov/catalog/dataset/704';
/** The page's own control that opens the download dialog. */
export const IA_DOWNLOAD_STEPS: readonly FormStep[] = [
  { kind: 'click', selector: 'button:text-is("Download")', waitForUrl: null },
];
/** The dialog's control that prepares the rows as comma-separated files. */
export const IA_EXPORT_SELECTOR = '[role=dialog] button:text-is("Download as CSV")';
export const IA_EXPORT_VISIBLE_TIMEOUT_MS = 60_000;
/** The hub prepared each file for 170 to 192 seconds before the download began on 2026-12-21. */
export const IA_DOWNLOAD_TIMEOUT_MS = 900_000;
/** The contributions zip measured 434,405,611 bytes on 2026-12-21. */
export const IA_CONTRIBUTIONS_MAX_BYTES = 1_500_000_000;
/** The committees zip measured 652,470 bytes on 2026-12-21. */
export const IA_COMMITTEES_MAX_BYTES = 50_000_000;

/** The committee types of the two chambers' candidate committees, as both files give them. */
export const IA_CHAMBER_TYPES: Readonly<Record<string, Chamber>> = {
  'State House': 'house',
  'State Senate': 'senate',
};
/**
 * The committee types of the statewide offices' candidate committees, as both files give them,
 * each with the office type the Iowa templates give the office (STATE_SCOPE_STATEWIDE_TYPES): the
 * Governor (whose committee the Lieutenant Governor shares), the Attorney General, the Secretary of
 * State, the Auditor of State, the Treasurer of State and the Secretary of Agriculture. The judges
 * of the appellate courts stand only for retention and register no candidate committee.
 */
export const IA_STATEWIDE_TYPES: Readonly<Record<string, string>> = {
  Governor: 'governor',
  'Attorney General': 'attorney-general',
  'Secretary of State': 'secretary-of-state',
  'Auditor of State': 'statewide-executive-other',
  'Treasurer of State': 'state-treasurer',
  'Secretary of Agriculture': 'statewide-executive-other',
};
/** The committee types of a party's central committees. */
export const IA_PARTY_COMMITTEE_TYPES: readonly string[] = [
  'State Central Committee',
  'County Central Committee',
];
/** Contributions (CON) and in-kind contributions (INK); every other transaction type is dropped. */
export const IA_CONTRIBUTION_TYPES: readonly string[] = ['CON', 'INK'];
/** The transaction types that are not contributions, by the reason each is dropped. */
export const IA_NOT_CONTRIBUTION: Readonly<Record<string, string>> = { LOANREC: 'loan' };

/** Every column read from every contributions row; the contributor's columns only to tell its form. */
export const IA_CONTRIBUTION_COLUMNS = [
  'contribution_received_date',
  'committee_cd',
  'committee_type',
  'committee_nm',
  'transaction_type',
  'first_nm',
  'last_nm',
  'amount',
  'contr_committee_cd',
  'organization_nm',
] as const;
/** An individual's ZIP code, hashed in memory with the name to count contributors and dropped. */
export const IA_COUNT_COLUMNS = { zip: 'zip_code' } as const;
/** Every column read from the committees file. */
export const IA_COMMITTEE_COLUMNS = [
  'committee_number',
  'committee_type',
  'committee_name',
  'candidate_name',
  'district',
  'election_year',
] as const;

/** The contributor forms, as codes of the adapter's own (the file files no type column). */
export const IA_CLASS = {
  individual: 'INDIVIDUAL',
  organisation: 'ORGANIZATION',
  committee: 'COMMITTEE',
  party: 'PARTY_COMMITTEE',
  unclassified: 'UNCLASSIFIED',
} as const;

const CODE = /^[A-Za-z0-9]{1,16}$/u;
const DISTRICT = /^[0-9]{1,3}$/u;
const YEAR = /^[0-9]{4}$/u;
const SOURCE_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from a file's header, or a control from the page. */
export class IaFieldsChanged extends Error {
  override readonly name = 'IaFieldsChanged';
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
export class IaSourceRefused extends Error {
  override readonly name = 'IaSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The register does not clear the source; no session is opened. */
export class IaSourceNotCleared extends Error {
  override readonly name = 'IaSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: IaSourceNotCleared['reason']) {
    super(`source_not_cleared: ${IA_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** The export did not finish (a timeout, too large, a status, an unreadable zip). */
export class IaExportFailed extends Error {
  override readonly name = 'IaExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do. */
export class IaEcdbError extends Error {
  override readonly name = 'IaEcdbError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: IaEcdbError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

/**
 * The contributor forms (INV-76): an individual's name; an organisation's name with no committee
 * code; a contributing committee's code, a party when it is a central committee's; and a row that
 * fills none, or both a person's and an organisation's columns, `unclassified`: its dollars count
 * in the total only and are never named.
 */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  [IA_CLASS.individual]: 'individual',
  [IA_CLASS.organisation]: 'organisation',
  [IA_CLASS.committee]: 'organisation',
  [IA_CLASS.party]: 'party_caucus',
  [IA_CLASS.unclassified]: 'unclassified',
};

export const iaEcdbProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    if (officeText === null) {
      return null;
    }
    const text = officeText.trim();
    return Object.hasOwn(IA_CHAMBER_TYPES, text) ? (IA_CHAMBER_TYPES[text] ?? null) : null;
  },
  statewideOfficeOf(officeText): string | null {
    if (officeText === null) {
      return null;
    }
    const text = officeText.trim();
    return Object.hasOwn(IA_STATEWIDE_TYPES, text) ? (IA_STATEWIDE_TYPES[text] ?? null) : null;
  },
  termYears: null,
  // The file lists each report's rows as last filed and names no report or amendment.
  duplicateRule: 'none',
  reportUrl: () => null,
  nameFormat: 'first_last',
  stateNameTokens: ['IOWA', 'IA'],
  datasets: [IA_DATASET_ID, IA_COMMITTEES_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Numeric codes as numbers, compared without loss: a shorter code is smaller. */
function codeOrder(a: string, b: string): number {
  return a.length - b.length || byteOrder(a, b);
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/** Trims and removes one leading `$` and every comma between two digits; `parseCents` reads the rest. */
export function cleanAmount(text: string): string {
  const trimmed = text.trim();
  const unsigned = trimmed.startsWith('$') ? trimmed.slice(1) : trimmed;
  return unsigned.replace(/(?<=\d),(?=\d)/gu, '');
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

/** The file's `YYYY-MM-DD` (a time after it is ignored); null for an empty field or a date that is not real. */
export function parseIaDate(text: string): string | null {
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

/** The contributor form a row records, from which of its contributor columns it fills. */
export function iaContributorClass(
  filled: { readonly person: boolean; readonly organisation: boolean; readonly committee: string },
  partyCommittees: ReadonlySet<string>,
): string {
  if (filled.committee !== '' && !filled.person) {
    return partyCommittees.has(filled.committee) ? IA_CLASS.party : IA_CLASS.committee;
  }
  if (filled.organisation && !filled.person && filled.committee === '') {
    return IA_CLASS.organisation;
  }
  if (filled.person && !filled.organisation && filled.committee === '') {
    return IA_CLASS.individual;
  }
  return IA_CLASS.unclassified;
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
// Reading an export: a zip of comma-separated files, or one file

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
export async function readIaCsv(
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

function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

/**
 * Every comma-separated file of an export in order: each member of a zip whose name ends in
 * `.csv` (the hub splits a large dataset into numbered parts, each with its header), or the bytes
 * themselves when they are not a zip. The zip is read from its central directory, in memory.
 */
export async function eachExportFile(
  bytes: Uint8Array,
  onFile: (name: string, body: Readable) => Promise<void>,
): Promise<number> {
  if (!isZip(bytes)) {
    await onFile('', Readable.from([Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length)]));
    return 1;
  }
  let zip: yauzl.ZipFile;
  try {
    zip = await yauzl.fromBufferPromise(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length), {
      lazyEntries: true,
    });
  } catch {
    throw new IaExportFailed('zip_unreadable');
  }
  try {
    const entries = await new Promise<yauzl.Entry[]>((resolvePromise, reject) => {
      const seen: yauzl.Entry[] = [];
      zip.on('error', reject);
      zip.on('end', () => {
        resolvePromise(seen);
      });
      zip.on('entry', (entry: yauzl.Entry) => {
        seen.push(entry);
        zip.readEntry();
      });
      zip.readEntry();
    });
    const csvEntries = entries
      .filter((entry) => entry.fileName.toLowerCase().endsWith('.csv'))
      .sort((a, b) => byteOrder(a.fileName, b.fileName));
    for (const entry of csvEntries) {
      await onFile(entry.fileName, await zip.openReadStreamPromise(entry));
    }
    return csvEntries.length;
  } finally {
    zip.close();
  }
}

// ---------------------------------------------------------------------------------------------
// The committees file

/** True when a committee type is a chamber's or a statewide office's candidate committee's. */
export function iaSeatType(type: string | null): boolean {
  return (
    iaEcdbProfile.chamberOf(type) !== null ||
    (iaEcdbProfile.statewideOfficeOf?.(type) ?? null) !== null
  );
}

/** One committee of the committees file, with only the columns read. */
export type IaCommittee = {
  readonly code: string;
  readonly type: string;
  readonly name: string;
  readonly candidateName: string | null;
  readonly district: string | null;
  readonly electionYear: number | null;
};

/** One committees row; null when it has no readable code. */
export function parseIaCommittee(record: readonly string[], cols: Columns): IaCommittee | null {
  const code = cell(record, cols.at('committee_number'));
  if (!CODE.test(code)) {
    return null;
  }
  const district = cell(record, cols.at('district'));
  const year = cell(record, cols.at('election_year'));
  const candidate = optional(record, cols.at('candidate_name'));
  return {
    code,
    type: oneSpace(cell(record, cols.at('committee_type'))),
    name: oneSpace(cell(record, cols.at('committee_name'))),
    candidateName: candidate === null ? null : oneSpace(candidate),
    district: DISTRICT.test(district) ? district : null,
    electionYear: YEAR.test(year) ? Number.parseInt(year, 10) : null,
  };
}

/** Per code the registration with the latest election year (then the first in the file). */
export function latestCommittees(rows: readonly IaCommittee[]): Map<string, IaCommittee> {
  const out = new Map<string, IaCommittee>();
  for (const row of rows) {
    const known = out.get(row.code);
    if (known === undefined || (row.electionYear ?? 0) > (known.electionYear ?? 0)) {
      out.set(row.code, row);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The filers

/** Each recipient code's names and type as the contributions file files them: rows per name. */
export type RecipientIndex = Map<
  string,
  { types: Map<string, number>; names: Map<string, number> }
>;

export function addRecipient(
  index: RecipientIndex,
  code: string,
  type: string,
  name: string,
): void {
  const seen = index.get(code) ?? {
    types: new Map<string, number>(),
    names: new Map<string, number>(),
  };
  seen.types.set(type, (seen.types.get(type) ?? 0) + 1);
  if (name !== '') {
    seen.names.set(name, (seen.names.get(name) ?? 0) + 1);
  }
  index.set(code, seen);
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
 * The chamber and statewide filers: every committee the committees file registers with a chamber's
 * or a statewide office's type (`iaSeatType`), with its candidate and district, and every recipient
 * of the contributions file filed with such a type that the committees file does not hold, named by the committee name with most rows (it is
 * filed under that name; no district). No filer carries an election year: an Iowa committee files
 * through every two-year period it stays open, so its registration's year (which only picks the
 * latest registration, `latestCommittees`) would link it to one period alone (PIPE-money-state step
 * 3, `two_year_dated`). A committee the committees file registers for another office is not a
 * filer, whatever its older rows say. Ascending code.
 */
export function iaFilersOf(
  committees: ReadonlyMap<string, IaCommittee>,
  recipients: RecipientIndex,
): { filers: StateFiler[]; fromRegister: number; fromContributions: number } {
  const filers: StateFiler[] = [];
  let fromRegister = 0;
  let fromContributions = 0;
  const codes = new Set([...committees.keys(), ...recipients.keys()]);
  for (const code of codes) {
    const registered = committees.get(code);
    if (registered !== undefined) {
      if (!iaSeatType(registered.type)) {
        continue;
      }
      const filed = recipients.get(code);
      const candidateName =
        registered.candidateName ??
        (filed === undefined ? null : mostRows(filed.names)) ??
        (registered.name === '' ? null : registered.name);
      if (candidateName === null) {
        continue;
      }
      fromRegister += 1;
      filers.push({
        filerId: code,
        officeText: registered.type,
        district: registered.district,
        candidateName,
        electionYear: null,
      });
      continue;
    }
    const filed = recipients.get(code);
    const type = filed === undefined ? null : mostRows(filed.types);
    const name = filed === undefined ? null : mostRows(filed.names);
    if (type === null || name === null || !iaSeatType(type)) {
      continue;
    }
    fromContributions += 1;
    filers.push({
      filerId: code,
      officeText: type,
      district: null,
      candidateName: name,
      electionYear: null,
    });
  }
  filers.sort((a, b) => codeOrder(a.filerId, b.filerId));
  return { filers, fromRegister, fromContributions };
}

// ---------------------------------------------------------------------------------------------
// The contributions rows

/** What the row parser classifies with: the run's classifier and whether it may count contributors. */
export type IaReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
  readonly partyCommittees: ReadonlySet<string>;
};

export type IaRowOutcome =
  | { kind: 'named'; row: StateContributionRow }
  | {
      kind: 'individual';
      filerId: string;
      reportId: string;
      date: string;
      amountCents: number;
      contributorClass: string;
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
      category: CategoryResult;
    }
  | { kind: 'drop'; reason: string }
  | { kind: 'skip' };

/**
 * One contributions row: a row of a filer the window does not want, or dated outside the window,
 * is skipped; a row whose date or amount is unreadable is dropped, and so is a transaction that is
 * not a contribution (a loan received), each by its reason. The row's report is its year, since
 * the file names no report. An organisation's, committee's or party's row is named with the
 * classifier's proposal; an individual's is a total's part with no name: its name and ZIP code are
 * hashed here and dropped, and it is classified on no text (the file holds no employer or
 * occupation); an unclassified row is a total's part with no category.
 */
export function parseIaRow(
  record: readonly string[],
  cols: Columns,
  window: StateWindow,
  wanted: ReadonlySet<string>,
  reader: IaReader,
): IaRowOutcome {
  const filerId = cell(record, cols.at('committee_cd'));
  if (!wanted.has(filerId)) {
    return { kind: 'skip' };
  }
  const date = parseIaDate(cell(record, cols.at('contribution_received_date')));
  if (date === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (date < window.from || date > window.to) {
    return { kind: 'skip' };
  }
  const transaction = cell(record, cols.at('transaction_type'));
  if (!IA_CONTRIBUTION_TYPES.includes(transaction)) {
    return {
      kind: 'drop',
      reason: Object.hasOwn(IA_NOT_CONTRIBUTION, transaction)
        ? (IA_NOT_CONTRIBUTION[transaction] ?? 'transaction_type_other')
        : 'transaction_type_other',
    };
  }
  const amountCents = centsOf(cell(record, cols.at('amount')));
  if (amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const reportId = date.slice(0, 4);
  const first = optional(record, cols.at('first_nm'));
  const last = optional(record, cols.at('last_nm'));
  const organisation = optional(record, cols.at('organization_nm'));
  const contributorClass = iaContributorClass(
    {
      person: first !== null || last !== null,
      organisation: organisation !== null,
      committee: cell(record, cols.at('contr_committee_cd')),
    },
    reader.partyCommittees,
  );
  if (contributorClass === IA_CLASS.unclassified) {
    return {
      kind: 'individual',
      filerId,
      reportId,
      date,
      amountCents,
      contributorClass,
      category: NO_CATEGORY,
      classified: false,
      contributor: null,
      counted: false,
    };
  }
  if (contributorClass === IA_CLASS.individual) {
    const { classifier } = reader;
    const contributor = reader.count
      ? classifier.hash(
          [first, last].filter((part) => part !== null).join(' '),
          optional(record, cols.at(IA_COUNT_COLUMNS.zip)),
        )
      : null;
    const category = classifier.classify(
      { kind: 'individual', employer: null, occupation: null },
      contributor,
      amountCents,
    );
    return {
      kind: 'individual',
      filerId,
      reportId,
      date,
      amountCents,
      contributorClass,
      category,
      classified: true,
      contributor,
      counted: reader.count,
    };
  }
  const organisationName = safeOrganisationName(
    organisation === null ? null : oneSpace(organisation),
  );
  return {
    kind: 'named',
    row: {
      filerId,
      reportId,
      date,
      amountCents,
      contributorClass,
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
      contributorsCapped: null,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type IaAdapterDeps = {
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
    throw new IaExportFailed('fetcher_without_browser_policy');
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
      return new IaSourceRefused(IA_DATASET_ID, error.reason);
    case 'control_missing':
      return new IaFieldsChanged(IA_DATASET_ID, error.selector ?? 'control');
    case 'sign_in_form':
    case 'timeout':
    case 'too_large':
    case 'http_status':
      return new IaExportFailed(error.reason);
  }
}

type IaEcdbAdapter = StateMoneyAdapter & { report(): AdapterReport };

type Index = {
  readonly filers: StateFiler[];
  readonly partyCommittees: ReadonlySet<string>;
};

/**
 * One fresh `ia-ecdb` adapter: it exports each dataset once per run in one form session, keeps the
 * contributions export in memory for the run's windows, and remembers its filers and counts.
 */
export function makeIaEcdbAdapter(deps: IaAdapterDeps = {}): IaEcdbAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const openSession =
    deps.openSession ??
    ((ctx: RunContext) => openFormSession(pipelineFetcherOf(ctx.fetcher), ctx.log));
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let today: string | null = null;
  let exports: Promise<{ contributions: Uint8Array; committees: Uint8Array }> | null = null;
  let index: Promise<Index> | null = null;
  let cleared: Promise<{ contributions: SourceEntry; committees: SourceEntry }> | null = null;
  let countReadable: boolean | null = null;

  const assertRecordedFields = (
    datasetId: string,
    recorded: readonly string[] | undefined,
    required: readonly string[],
  ): void => {
    const listed = new Set(recorded ?? []);
    for (const column of required) {
      if (!listed.has(column)) {
        throw new IaFieldsChanged(datasetId, column);
      }
    }
  };

  /**
   * Both register entries (datasets 917 and 704), read once: a missing, forbidden or link-only
   * entry opens no session, and any required column missing from either entry's recorded fields
   * fails closed before opening a session.
   */
  const clearance = (): Promise<{ contributions: SourceEntry; committees: SourceEntry }> => {
    cleared ??= (async () => {
      const entries = await loadRegister();
      const contributions = entries.find((item) => item.id === IA_DATASET_ID);
      const committees = entries.find((item) => item.id === IA_COMMITTEES_DATASET_ID);
      if (contributions === undefined || committees === undefined) {
        throw new IaSourceNotCleared('not_registered');
      }
      if (
        contributions.forbidden ||
        contributions.link_only === true ||
        committees.forbidden ||
        committees.link_only === true
      ) {
        throw new IaSourceNotCleared('forbidden');
      }
      assertRecordedFields(IA_DATASET_ID, contributions.fields, IA_CONTRIBUTION_COLUMNS);
      assertRecordedFields(IA_COMMITTEES_DATASET_ID, committees.fields, IA_COMMITTEE_COLUMNS);
      return { contributions, committees };
    })();
    return cleared;
  };

  /** Both exports, in one session, once per adapter. */
  const exported = (
    ctx: RunContext,
  ): Promise<{ contributions: Uint8Array; committees: Uint8Array }> => {
    exports ??= (async () => {
      await clearance();
      today = ctx.today;
      const session = await openSession(ctx);
      try {
        const one = async (pageUrl: string, maxBytes: number): Promise<Uint8Array> => {
          try {
            const { bytes } = await session.exportAfterForm({
              pageUrl,
              state: IA_STATE,
              steps: IA_DOWNLOAD_STEPS,
              exportSelector: IA_EXPORT_SELECTOR,
              exportVisibleTimeoutMs: IA_EXPORT_VISIBLE_TIMEOUT_MS,
              downloadTimeoutMs: IA_DOWNLOAD_TIMEOUT_MS,
              maxBytes,
            });
            return bytes;
          } catch (error) {
            throw adapterError(error);
          }
        };
        const committees = await one(IA_COMMITTEES_PAGE, IA_COMMITTEES_MAX_BYTES);
        const contributions = await one(IA_CONTRIBUTIONS_PAGE, IA_CONTRIBUTIONS_MAX_BYTES);
        return { contributions, committees };
      } finally {
        const log = session.requestLog();
        requests += log.length;
        ctx.log.info('ia_ecdb.pacing', { datasetId: IA_DATASET_ID, hosts: pacing(log) });
        await session.close();
      }
    })();
    return exports;
  };

  /** Each record of the contributions export, after each file's header check. */
  const readContributions = async (
    ctx: RunContext,
    onRecord: (record: readonly string[], cols: Columns) => void,
  ): Promise<void> => {
    const { contributions: entry } = await clearance();
    const { contributions } = await exported(ctx);
    const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
    const files = await eachExportFile(contributions, async (_name, body) => {
      let cols: Columns | null = null;
      const missing = await readIaCsv(
        body,
        counts,
        (header) => {
          cols = columnsOf(header, IA_CONTRIBUTION_COLUMNS);
          const present = new Set(header);
          const readable = countColumnReadable(IA_COUNT_COLUMNS.zip, present, entry.fields ?? null);
          countReadable = countReadable === null ? readable : countReadable && readable;
          return cols.missing;
        },
        (record) => {
          if (cols !== null) {
            onRecord(record, cols);
          }
        },
      );
      if (missing !== null) {
        throw new IaFieldsChanged(IA_DATASET_ID, missing);
      }
    });
    if (files === 0) {
      throw new IaExportFailed('no_csv_in_export');
    }
    bump(dropped, 'malformed_line', counts.malformed);
    bump(dropped, 'csv_error', counts.csvErrors);
  };

  /** The committees file's registrations, after its header check. */
  const readCommittees = async (ctx: RunContext): Promise<IaCommittee[]> => {
    const { committees } = await exported(ctx);
    const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
    const rows: IaCommittee[] = [];
    const files = await eachExportFile(committees, async (_name, body) => {
      let cols: Columns | null = null;
      const missing = await readIaCsv(
        body,
        counts,
        (header) => {
          cols = columnsOf(header, IA_COMMITTEE_COLUMNS);
          return cols.missing;
        },
        (record) => {
          const row = cols === null ? null : parseIaCommittee(record, cols);
          if (row !== null) {
            rows.push(row);
          }
        },
      );
      if (missing !== null) {
        throw new IaFieldsChanged(IA_COMMITTEES_DATASET_ID, missing);
      }
    });
    if (files === 0) {
      throw new IaExportFailed('no_csv_in_export');
    }
    return rows;
  };

  /** One pass over both files: the filers and the party committees' codes. */
  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const started = performance.now();
      const registered = await readCommittees(ctx);
      const committees = latestCommittees(registered);
      const recipients: RecipientIndex = new Map();
      const party = new Set<string>();
      for (const row of registered) {
        if (IA_PARTY_COMMITTEE_TYPES.includes(row.type)) {
          party.add(row.code);
        }
      }
      let rows = 0;
      await readContributions(ctx, (record, cols) => {
        rows += 1;
        const code = cell(record, cols.at('committee_cd'));
        if (!CODE.test(code)) {
          return;
        }
        const type = oneSpace(cell(record, cols.at('committee_type')));
        if (IA_PARTY_COMMITTEE_TYPES.includes(type)) {
          party.add(code);
        }
        if (iaSeatType(type)) {
          addRecipient(recipients, code, type, oneSpace(cell(record, cols.at('committee_nm'))));
        }
      });
      const built = iaFilersOf(committees, recipients);
      ctx.log.info('ia_ecdb.pass', {
        dataset: IA_DATASET_ID,
        rows_read: rows,
        seconds: Math.round((performance.now() - started) / 1000),
      });
      ctx.log.info('ia_ecdb.filers', {
        filers: built.filers.length,
        from_register: built.fromRegister,
        from_contributions: built.fromContributions,
        party_committees: party.size,
      });
      return { filers: built.filers, partyCommittees: party };
    })();
    return index;
  };

  /** The window's rows: organisations' as filed, individuals' as totals. */
  const readWindow = async (
    ctx: RunContext,
    window: StateWindow,
  ): Promise<{ named: StateContributionRow[]; individuals: StateContributionRow[] }> => {
    const { partyCommittees } = await indexed(ctx);
    const reader: IaReader = { classifier, count: countReadable === true, partyCommittees };
    const wanted = new Set(window.filerIds);
    const started = performance.now();
    const named: StateContributionRow[] = [];
    const sums = new IndividualSums(tally, byteOrder);
    let rows = 0;
    await readContributions(ctx, (record, cols) => {
      const outcome = parseIaRow(record, cols, window, wanted, reader);
      if (outcome.kind === 'skip') {
        return;
      }
      rows += 1;
      switch (outcome.kind) {
        case 'drop':
          bump(dropped, outcome.reason);
          break;
        case 'named':
          if (outcome.row.organisationName === null) {
            bump(dropped, 'entity_unnamed');
          }
          named.push(outcome.row);
          break;
        case 'individual':
          sums.add({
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
          break;
      }
    });
    rowsRead += rows;
    ctx.log.info('ia_ecdb.pass', {
      dataset: IA_DATASET_ID,
      rows_read: rows,
      cycle: window.cycle,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    return { named, individuals: sums.rows() };
  };

  const adapter: IaEcdbAdapter = {
    id: 'ia-ecdb',
    state: 'IA',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new IaEcdbError('window_rule_unsupported');
      }
      const { named, individuals } = await readWindow(ctx, window);
      yield* named;
      yield* individuals;
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[IA_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: IA_CONTRIBUTIONS_PAGE,
        };
        datasets[IA_COMMITTEES_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: IA_COMMITTEES_PAGE,
        };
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

export const iaEcdbEntry: StateAdapterEntry = {
  id: 'ia-ecdb',
  state: 'IA',
  profile: iaEcdbProfile,
  create: (classifier) => makeIaEcdbAdapter({ classifier }),
};
