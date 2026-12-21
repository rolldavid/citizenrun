// Texas Ethics Commission campaign finance (PIPE-money-state-tx): the `tx-tec` state funding
// adapter. It streams the commission's whole CSV zip through the fetcher without storing it, lists
// the officeholder and speaker accounts of state legislators and statewide officers and every
// specific-purpose committee from `filers.csv`, and reads their contributions from the
// `contribs_##.csv` entries: an organisation's row by its name as filed, an individual's row only
// into an in-memory total per filer, contributor class and category: the name and ZIP code are
// hashed and the employer and occupation classified inside the reading function, then dropped (12b
// invariant 6; D-946). Rows the commission marks information-only are dropped. No row carries a
// per-report link: every Texas row links to the scope's `state_site_url` (D-583). Only the columns
// named below are ever read from a row (INV-75, INV-86).
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { Transform } from 'node:stream';
import { parse } from 'csv-parse';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readZipSequential } from '../../lib/zip-stream.ts';
import type { ZipEntryAction } from '../../lib/zip-stream.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  countColumnReadable,
  organisationProposal,
  textColumnReadable,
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

export const TX_TEC_ZIP = 'https://prd.tecprd.ethicsefile.com/public/cf/public/TEC_CF_CSV.zip';
export const TX_DATASET_ID = 'tx-tec-cf';
export const SOURCE_IDS = ['tx-tec-cf'] as const;
export const TX_FILERS_ENTRY = 'filers.csv';
export const TX_CONTRIBS_ENTRY = /^contribs_\d+\.csv$/;
/** The file whose recorded header stands for every `contribs_##.csv` entry. */
export const TX_CONTRIBS_RECORDED = 'contribs_01.csv';
export const TX_CHAMBER_OFFICES: Readonly<Record<string, 'house' | 'senate'>> = {
  STATEREP: 'house',
  STATESEN: 'senate',
};
/**
 * The statewide office codes of `filers.csv` (as the capture's `office-codes.json` records them)
 * and the office type each names (STATE_SCOPE_STATEWIDE_TYPES).
 */
export const TX_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  GOVERNOR: 'governor',
  LTGOVERNOR: 'statewide-executive-other',
  ATTYGEN: 'attorney-general',
  COMPTROLLER: 'state-treasurer',
  LANDCOMM: 'oil-gas-land-commission',
  AGRICULTUR: 'statewide-executive-other',
  RRCOMM: 'oil-gas-land-commission',
  STATEEDU: 'state-education-board',
  CHIEFJUSTICE_SC: 'state-appellate-judge',
  JUSTICE_SC: 'state-appellate-judge',
  PRESIDINGJUDGE_COCA: 'state-appellate-judge',
  JUDGE_COCA: 'state-appellate-judge',
  CHIEFJUSTICE_COA: 'state-appellate-judge',
  JUSTICE_COA: 'state-appellate-judge',
};
/** Officeholder and speaker accounts (PIPE-money-state step 2). */
export const TX_JOIN_FILER_TYPES: readonly string[] = ['COH', 'SPK'];
/** Specific-purpose committees (PIPE-money-state step 2). */
export const TX_SPAC_FILER_TYPE = 'SPAC';
/** The zip measured about 1.09 GB. */
export const TX_ZIP_MAX_BYTES = 2_000_000_000;
export const TX_FILER_COLUMNS = [
  'filerIdent',
  'filerTypeCd',
  'filerName',
  'filerHoldOfficeCd',
  'filerHoldOfficeDistrict',
  'ctaSeekOfficeCd',
  'ctaSeekOfficeDistrict',
] as const;
export const TX_CONTRIB_COLUMNS = [
  'filerIdent',
  'reportInfoIdent',
  'contributionDt',
  'contributionAmount',
  'infoOnlyFlag',
  'contributorPersentTypeCd',
  'contributorNameOrganization',
] as const;
/** An individual's name and ZIP code, hashed in memory to count contributors and dropped. */
export const TX_COUNT_COLUMNS = {
  first: 'contributorNameFirst',
  last: 'contributorNameLast',
  zip: 'contributorStreetPostalCode',
} as const;
/** An individual's employer and occupation, read for the classifier only where recorded. */
export const TX_TEXT_COLUMNS = {
  employer: 'contributorEmployer',
  occupation: 'contributorOccupation',
} as const;

/** Which optional columns a read may take: the counting columns and the classifier's texts. */
export type TxReadable = {
  readonly count: boolean;
  readonly employer: boolean;
  readonly occupation: boolean;
};

/** The optional columns of a `contribs_##.csv` header the run may read, against the recorded one. */
export function txReadable(
  header: readonly string[],
  recorded: readonly string[] | null,
): TxReadable {
  const present = new Set(header);
  return {
    count:
      countColumnReadable(TX_COUNT_COLUMNS.last, present, recorded) &&
      countColumnReadable(TX_COUNT_COLUMNS.first, present, recorded) &&
      countColumnReadable(TX_COUNT_COLUMNS.zip, present, recorded),
    employer: textColumnReadable(TX_TEXT_COLUMNS.employer, present, recorded),
    occupation: textColumnReadable(TX_TEXT_COLUMNS.occupation, present, recorded),
  };
}

/** What the row parser classifies with: the run's classifier and the columns it may read. */
export type TxReader = { readonly classifier: StateClassifier; readonly readable: TxReadable };

const NOTHING_READABLE: TxReadable = { count: false, employer: false, occupation: false };

const FILER_ID = /^[0-9]{1,12}$/u;
const REPORT_ID = /^[0-9]{1,12}$/u;
const SOURCE_DATE = /^(\d{4})(\d{2})(\d{2})$/u;
const HONORIFICS: ReadonlySet<string> = new Set(['THE HONORABLE', 'HONORABLE', 'HON']);

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from a file's header or from its recorded header. */
export class TxFieldsChanged extends Error {
  override readonly name = 'TxFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

/** The host refused the request (a policy refusal or a challenge); nothing is retried. */
export class TxSourceRefused extends Error {
  override readonly name = 'TxSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The request failed (a network error, a timeout, a status that is not 2xx). */
export class TxFetchFailed extends Error {
  override readonly name = 'TxFetchFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`fetch_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do. */
export class TxTecError extends Error {
  override readonly name = 'TxTecError';
  readonly reason: 'window_rule_unsupported' | 'filers_entry_missing';

  constructor(reason: TxTecError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

/** A field that cannot be read; the row is dropped as `row_invalid`. The message holds no value. */
export class TxRowInvalid extends Error {
  override readonly name = 'TxRowInvalid';
  readonly reason = 'row_invalid';

  constructor() {
    super('row_invalid');
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  INDIVIDUAL: 'individual',
  ENTITY: 'organisation',
};

export const txTecProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'office_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    if (officeText === null) {
      return null;
    }
    const code = officeText.trim().toUpperCase();
    return Object.hasOwn(TX_CHAMBER_OFFICES, code) ? (TX_CHAMBER_OFFICES[code] ?? null) : null;
  },
  statewideOfficeOf(officeText): string | null {
    if (officeText === null) {
      return null;
    }
    const code = officeText.trim().toUpperCase();
    return Object.hasOwn(TX_STATEWIDE_OFFICES, code) ? (TX_STATEWIDE_OFFICES[code] ?? null) : null;
  },
  termYears: null,
  duplicateRule: 'info_only_flag',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['TEXAS', 'TEX', 'TX'],
  datasets: [TX_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/** Trims, removes one leading `$` and every comma between two digits; `parseCents` reads the rest. */
export function cleanAmount(text: string): string {
  const trimmed = text.trim();
  const unsigned = trimmed.startsWith('$') ? trimmed.slice(1) : trimmed;
  return unsigned.replace(/(?<=\d),(?=\d)/gu, '');
}

/** `YYYYMMDD` as `YYYY-MM-DD`; null for an empty field; any other form, or no such day, throws. */
export function parseSourceDate(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === '') {
    return null;
  }
  const match = SOURCE_DATE.exec(trimmed);
  if (match === null) {
    throw new TxRowInvalid();
  }
  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);
  if (month < 1 || month > 12 || day < 1) {
    throw new TxRowInvalid();
  }
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > days) {
    throw new TxRowInvalid();
  }
  return `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
}

/** The filer's name with one trailing honorific in parentheses removed, trimmed. */
export function txCandidateName(filerName: string): string {
  const match = /\(([^()]*)\)\s*$/u.exec(filerName);
  if (match !== null) {
    const content = (match[1] ?? '').toUpperCase().replace(/\./gu, '').trim();
    if (HONORIFICS.has(content)) {
      return filerName.slice(0, match.index).trim();
    }
  }
  return filerName.trim();
}

function field(row: Readonly<Record<string, string>>, column: string): string | undefined {
  return Object.hasOwn(row, column) ? row[column] : undefined;
}

type FilerChoice = { readonly filer: StateFiler; readonly rank: number };

/** True for a House, Senate or statewide office code. */
function joinOffice(office: string): boolean {
  return Object.hasOwn(TX_CHAMBER_OFFICES, office) || Object.hasOwn(TX_STATEWIDE_OFFICES, office);
}

/**
 * The join role of a COH or SPK row: a House, Senate or statewide office held first, then one
 * sought; null for any other office.
 */
function joinRole(
  row: Readonly<Record<string, string>>,
): { office: string; district: string | null; rank: number } | null {
  for (const [officeColumn, districtColumn, rank] of [
    ['filerHoldOfficeCd', 'filerHoldOfficeDistrict', 0],
    ['ctaSeekOfficeCd', 'ctaSeekOfficeDistrict', 1],
  ] as const) {
    const office = (field(row, officeColumn) ?? '').trim();
    if (office !== '' && joinOffice(office)) {
      const district = (field(row, districtColumn) ?? '').trim();
      return { office, district: district === '' ? null : district, rank };
    }
  }
  return null;
}

/**
 * The filers of `filers.csv`: one per `filerIdent`, an officeholder or speaker account of a House
 * or Senate seat or a statewide office (hold office before seek office) before a specific-purpose
 * committee, the first row read on a tie. Every other role is dropped and counted. Ascending
 * `filerId`.
 */
export function parseTxFilerRows(rows: Iterable<Readonly<Record<string, string>>>): {
  filers: StateFiler[];
  dropped: Record<string, number>;
  variants: number;
} {
  const best = new Map<string, FilerChoice>();
  const dropped: Record<string, number> = {};
  let variants = 0;
  for (const row of rows) {
    const type = (field(row, 'filerTypeCd') ?? '').trim();
    let choice: FilerChoice;
    const filerId = (field(row, 'filerIdent') ?? '').trim();
    const filerName = field(row, 'filerName') ?? '';
    if (TX_JOIN_FILER_TYPES.includes(type)) {
      const role = joinRole(row);
      if (role === null) {
        bump(dropped, 'role_other_office');
        continue;
      }
      choice = {
        filer: {
          filerId,
          officeText: role.office,
          district: role.district,
          candidateName: txCandidateName(filerName),
          electionYear: null,
        },
        rank: role.rank,
      };
    } else if (type === TX_SPAC_FILER_TYPE) {
      choice = {
        filer: {
          filerId,
          officeText: null,
          district: null,
          candidateName: filerName,
          electionYear: null,
        },
        rank: 2,
      };
    } else {
      bump(dropped, `role:${type}`);
      continue;
    }
    if (!FILER_ID.test(filerId)) {
      bump(dropped, 'filer_id_invalid');
      continue;
    }
    const known = best.get(filerId);
    if (known === undefined) {
      best.set(filerId, choice);
      continue;
    }
    variants += 1;
    if (choice.rank < known.rank) {
      best.set(filerId, choice);
    }
  }
  const filers = [...best.values()]
    .map((choice) => choice.filer)
    .sort((a, b) => byteOrder(a.filerId, b.filerId));
  return { filers, dropped, variants };
}

export type TxRowOutcome =
  | { kind: 'named'; row: StateContributionRow }
  | {
      kind: 'individual';
      filerId: string;
      reportId: string;
      date: string;
      amountCents: number;
      contributorClass: string;
      category: CategoryResult;
      contributor: ContributorHash | null;
      counted: boolean;
    }
  | { kind: 'drop'; reason: string }
  | { kind: 'skip' };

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

function optional(row: Readonly<Record<string, string>>, column: string): string | null {
  const value = (field(row, column) ?? '').trim();
  return value === '' ? null : value;
}

/**
 * One contribution row: an unwanted filer or a date outside the window is skipped unread; an
 * information-only row is dropped; an organisation's row is named with the classifier's proposal,
 * an individual's is a total's part with no name: its name and ZIP code hashed and its employer and
 * occupation classified here, then dropped; any other class is yielded with no name, so the run
 * reports the code.
 */
export function parseTxContribution(
  row: Readonly<Record<string, string>>,
  window: StateWindow,
  wanted: ReadonlySet<string>,
  reader: TxReader = { classifier: unclassifiedStateClassifier(), readable: NOTHING_READABLE },
): TxRowOutcome {
  const filerIdText = field(row, 'filerIdent');
  if (filerIdText === undefined) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const filerId = filerIdText.trim();
  if (!wanted.has(filerId)) {
    return { kind: 'skip' };
  }
  const read: Record<string, string> = {};
  for (const column of TX_CONTRIB_COLUMNS) {
    const value = field(row, column);
    if (value === undefined) {
      return { kind: 'drop', reason: 'row_invalid' };
    }
    read[column] = value;
  }
  let date: string | null;
  try {
    date = parseSourceDate(read['contributionDt'] ?? '');
  } catch (error) {
    if (error instanceof TxRowInvalid) {
      return { kind: 'drop', reason: 'row_invalid' };
    }
    throw error;
  }
  if (date === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (date < window.from || date > window.to) {
    return { kind: 'skip' };
  }
  if ((read['infoOnlyFlag'] ?? '').trim() === 'Y') {
    return { kind: 'drop', reason: 'info_only' };
  }
  const reportId = (read['reportInfoIdent'] ?? '').trim();
  const amountCents = centsOf(read['contributionAmount'] ?? '');
  if (!REPORT_ID.test(reportId) || amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const contributorClass = (read['contributorPersentTypeCd'] ?? '').trim();
  const category = Object.hasOwn(CLASSES, contributorClass) ? CLASSES[contributorClass] : undefined;
  if (category === 'individual') {
    const { classifier, readable } = reader;
    let contributor: ContributorHash | null = null;
    if (readable.count) {
      const name = [optional(row, TX_COUNT_COLUMNS.first), optional(row, TX_COUNT_COLUMNS.last)]
        .filter((part): part is string => part !== null)
        .join(' ');
      contributor = name === '' ? null : classifier.hash(name, optional(row, TX_COUNT_COLUMNS.zip));
    }
    const result = classifier.classify(
      {
        kind: 'individual',
        employer: readable.employer ? optional(row, TX_TEXT_COLUMNS.employer) : null,
        occupation: readable.occupation ? optional(row, TX_TEXT_COLUMNS.occupation) : null,
      },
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
      category: result,
      contributor,
      counted: readable.count,
    };
  }
  let organisationName: string | null = null;
  if (category === 'organisation') {
    const name = (read['contributorNameOrganization'] ?? '').trim();
    organisationName = name === '' ? null : name;
  }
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
// Streaming the zip

/** Latin-1 bytes to text, chunk by chunk. */
function latin1Text(): Transform {
  const decoder = new TextDecoder('latin1');
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      callback(null, decoder.decode(chunk, { stream: true }));
    },
    flush(callback) {
      const tail = decoder.decode();
      callback(null, tail === '' ? undefined : tail);
    },
  });
}

type CsvCounts = { csvErrors: number };

/**
 * The records of one zip entry as objects keyed by its header. `onHeader` sees the header first
 * and returns the column it lacks, or null; a lacking column ends the read with that column.
 */
async function readEntry(
  entry: Readable,
  counts: CsvCounts,
  onHeader: (header: readonly string[]) => string | null,
  onRecord: (record: Readonly<Record<string, string>>) => void,
): Promise<string | null> {
  const header: { missing: string | null } = { missing: null };
  const parser = parse({
    columns: (columns: string[]) => {
      header.missing = onHeader(columns);
      return columns;
    },
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    skip_records_with_error: true,
    on_skip: () => {
      counts.csvErrors += 1;
      return undefined;
    },
  });
  const piping = pipeline(entry, latin1Text(), parser);
  piping.catch(() => undefined);
  for await (const record of parser as AsyncIterable<Record<string, string>>) {
    if (header.missing !== null) {
      break;
    }
    onRecord(record);
  }
  if (header.missing === null) {
    await piping;
  }
  return header.missing;
}

/**
 * `readZipSequential` over a response body. A body that fails (an idle timeout, a reset) ends the
 * entry being read with the same error, so no reader is left waiting on an entry that never ends.
 */
export async function readTxZip(
  body: Readable,
  onEntry: (name: string, open: () => Readable) => Promise<ZipEntryAction>,
): Promise<{ entries: number; stopped: boolean }> {
  const reading: { entry: Readable | null } = { entry: null };
  const onError = (error: Error): void => {
    reading.entry?.destroy(error);
  };
  body.on('error', onError);
  try {
    return await readZipSequential(body, (name, open) =>
      onEntry(name, () => {
        reading.entry = open();
        return reading.entry;
      }),
    );
  } finally {
    body.off('error', onError);
  }
}

/** The UTC date of an HTTP date header; null when absent or unreadable. */
function headerDate(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

function refusal(result: Exclude<StreamResult, { kind: 'streamed' }>): Error {
  switch (result.kind) {
    case 'disallowed':
      return new TxSourceRefused(TX_DATASET_ID, result.reason);
    case 'challenge':
      return new TxSourceRefused(TX_DATASET_ID, 'challenge');
    case 'error':
      return new TxFetchFailed(result.reason);
    case 'not_modified':
      return new TxFetchFailed('not_modified');
  }
}

export type TxAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type TxTecAdapter = StateMoneyAdapter & { report(): AdapterReport };

type Pass = {
  /** Called once per entry; returns what the reader does with it. */
  readonly onEntry: (name: string, open: () => Readable) => Promise<'consume' | 'skip' | 'stop'>;
};

/** One fresh `tx-tec` adapter: it remembers its header checks and its counts. */
export function makeTxTecAdapter(deps: TxAdapterDeps = {}): TxTecAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  let entry: Promise<SourceEntry | null> | null = null;
  const unrecordedLogged = new Set<string>();
  let today: string | null = null;
  let edition: string | null = null;
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;

  const sourceEntry = (): Promise<SourceEntry | null> => {
    entry ??= loadRegister().then((all) => all.find((item) => item.id === TX_DATASET_ID) ?? null);
    return entry;
  };

  /** The recorded header check of one file: each column read is in its recorded columns. */
  const checkRecorded = async (
    ctx: RunContext,
    fileName: string,
    columns: readonly string[],
  ): Promise<void> => {
    const recorded = (await sourceEntry())?.files?.find((file) => file.name === fileName) ?? null;
    if (recorded === null) {
      if (!unrecordedLogged.has(fileName)) {
        unrecordedLogged.add(fileName);
        ctx.log.info('tx_tec.fields_unrecorded', { dataset: TX_DATASET_ID, file: fileName });
      }
      return;
    }
    const listed = new Set(recorded.columns);
    for (const column of columns) {
      if (!listed.has(column)) {
        throw new TxFieldsChanged(TX_DATASET_ID, column);
      }
    }
  };

  const missingOf =
    (columns: readonly string[]) =>
    (header: readonly string[]): string | null =>
      columns.find((column) => !header.includes(column)) ?? null;

  /** One stream of the zip through the fetcher; nothing is stored. */
  const stream = async (ctx: RunContext, pass: Pass): Promise<{ entries: number }> => {
    today = ctx.today;
    requests += 1;
    const failure: { error: Error | null } = { error: null };
    let entries = 0;
    const result = await ctx.fetcher.stream(
      { url: TX_TEC_ZIP, class: 'dataset', maxBytes: TX_ZIP_MAX_BYTES },
      async (body, meta) => {
        if (meta.status < 200 || meta.status > 299) {
          failure.error = new TxFetchFailed(`status ${String(meta.status)}`);
          return 'abort';
        }
        edition ??= headerDate(meta.lastModified);
        try {
          const read = await readTxZip(body, pass.onEntry);
          entries = read.entries;
          return read.stopped ? 'abort' : 'done';
        } catch (error) {
          failure.error = error instanceof Error ? error : new TxFetchFailed('consumer');
          return 'abort';
        }
      },
    );
    if (failure.error !== null) {
      throw failure.error;
    }
    if (result.kind !== 'streamed') {
      throw refusal(result);
    }
    if (result.status < 200 || result.status > 299) {
      throw new TxFetchFailed(`status ${String(result.status)}`);
    }
    return { entries };
  };

  const readFilers = async (ctx: RunContext): Promise<StateFiler[]> => {
    await checkRecorded(ctx, TX_FILERS_ENTRY, TX_FILER_COLUMNS);
    const started = performance.now();
    const rows: Record<string, string>[] = [];
    const counts: CsvCounts = { csvErrors: 0 };
    const seen: { found: boolean; missing: string | null } = { found: false, missing: null };
    const { entries } = await stream(ctx, {
      onEntry: async (name, open) => {
        if (name !== TX_FILERS_ENTRY) {
          return 'skip';
        }
        seen.found = true;
        seen.missing = await readEntry(open(), counts, missingOf(TX_FILER_COLUMNS), (record) => {
          const slim: Record<string, string> = {};
          for (const column of TX_FILER_COLUMNS) {
            const value = field(record, column);
            if (value !== undefined) {
              slim[column] = value;
            }
          }
          rows.push(slim);
        });
        return 'stop';
      },
    });
    if (seen.missing !== null) {
      throw new TxFieldsChanged(TX_DATASET_ID, seen.missing);
    }
    if (!seen.found) {
      throw new TxTecError('filers_entry_missing');
    }
    bump(dropped, 'csv_error', counts.csvErrors);
    const parsed = parseTxFilerRows(rows);
    for (const [reason, count] of Object.entries(parsed.dropped)) {
      bump(dropped, reason, count);
    }
    ctx.log.info('tx_tec.pass', {
      dataset: TX_DATASET_ID,
      entries,
      contribution_entries: 0,
      rows_read: rows.length,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    ctx.log.info('tx_tec.filers', {
      filers: parsed.filers.length,
      variants: parsed.variants,
    });
    return parsed.filers;
  };

  const adapter: TxTecAdapter = {
    id: 'tx-tec',
    state: 'TX',

    async *filers(ctx) {
      yield* await readFilers(ctx);
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new TxTecError('window_rule_unsupported');
      }
      await checkRecorded(ctx, TX_CONTRIBS_RECORDED, TX_CONTRIB_COLUMNS);
      const recordedColumns =
        (await sourceEntry())?.files?.find((file) => file.name === TX_CONTRIBS_RECORDED)?.columns ??
        null;
      const started = performance.now();
      const wanted: ReadonlySet<string> = new Set(window.filerIds);
      const named: StateContributionRow[] = [];
      const sums = new IndividualSums(tally);
      const reader: { current: TxReader } = {
        current: { classifier, readable: NOTHING_READABLE },
      };
      const counts: CsvCounts = { csvErrors: 0 };
      const pass: { consumed: number; rows: number; missing: string | null } = {
        consumed: 0,
        rows: 0,
        missing: null,
      };
      const { entries } = await stream(ctx, {
        onEntry: async (name, open) => {
          if (!TX_CONTRIBS_ENTRY.test(name)) {
            return 'skip';
          }
          pass.consumed += 1;
          pass.missing = await readEntry(
            open(),
            counts,
            (header) => {
              reader.current = { classifier, readable: txReadable(header, recordedColumns) };
              return missingOf(TX_CONTRIB_COLUMNS)(header);
            },
            (record) => {
              const outcome = parseTxContribution(record, window, wanted, reader.current);
              if (outcome.kind === 'skip') {
                return;
              }
              pass.rows += 1;
              switch (outcome.kind) {
                case 'drop':
                  bump(dropped, outcome.reason);
                  if (outcome.reason === 'info_only') {
                    duplicatesRemoved += 1;
                  }
                  return;
                case 'named':
                  if (
                    outcome.row.organisationName === null &&
                    CLASSES[outcome.row.contributorClass] === 'organisation'
                  ) {
                    bump(dropped, 'entity_unnamed');
                  }
                  named.push(outcome.row);
                  return;
                case 'individual':
                  sums.add({
                    filerId: outcome.filerId,
                    contributorClass: outcome.contributorClass,
                    reportId: outcome.reportId,
                    date: outcome.date,
                    amountCents: outcome.amountCents,
                    category: outcome.category,
                    classified: true,
                    contributor: outcome.contributor,
                    counted: outcome.counted,
                  });
                  return;
              }
            },
          );
          return pass.missing === null ? 'consume' : 'stop';
        },
      });
      if (pass.missing !== null) {
        throw new TxFieldsChanged(TX_DATASET_ID, pass.missing);
      }
      rowsRead += pass.rows;
      bump(dropped, 'csv_error', counts.csvErrors);
      ctx.log.info('tx_tec.pass', {
        dataset: TX_DATASET_ID,
        entries,
        contribution_entries: pass.consumed,
        rows_read: pass.rows,
        seconds: Math.round((performance.now() - started) / 1000),
      });
      const listed = ((await sourceEntry())?.notes ?? '').match(/contribs_\d+\.csv/gu) ?? [];
      const listedCount = new Set(listed).size;
      if (listedCount > 0 && listedCount !== pass.consumed) {
        ctx.log.info('tx_tec.entries_differ', {
          dataset: TX_DATASET_ID,
          recorded: listedCount,
          streamed: pass.consumed,
        });
      }
      yield* named;
      yield* sums.rows();
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[TX_DATASET_ID] = {
          edition: edition ?? today,
          downloaded_on: today,
          source_url: TX_TEC_ZIP,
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

export const txTecEntry: StateAdapterEntry = {
  id: 'tx-tec',
  state: 'TX',
  profile: txTecProfile,
  create: (classifier) => makeTxTecAdapter({ classifier }),
};
