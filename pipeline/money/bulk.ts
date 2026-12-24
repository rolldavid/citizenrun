// PIPE-money-bulk: the weekly FEC bulk files, downloaded keyless with conditional requests after
// the FEC's own status says the service is up, and written as text-free rows per dataset and cycle
// under `stage-out/s07-money-bulk/US/`. A dataset whose file has the wrong shape, or whose row count
// falls too far, keeps its previous parse; the RSS feed's new filings are appended to the filings
// log. Logs carry ids and counts only (INV-75).
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { CsvFormatError } from '../lib/csv.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import { loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageMeta, runStage } from '../lib/runner.ts';
import type {
  RunContext,
  StageId,
  StageMeta,
  StageModule,
  StageOutput,
  StageResult,
} from '../lib/runner.ts';
import { ZipStreamError, readZipSequential } from '../lib/zip-stream.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../sources/dataset.ts';
import type { EditionRecord } from '../sources/dataset.ts';
import { parseCcl } from '../sources/fec/ccl.ts';
import { parseCm } from '../sources/fec/cm.ts';
import { parseCn } from '../sources/fec/cn.ts';
import { parseCommCosts } from '../sources/fec/comm-costs.ts';
import { EcParsedRowSchema, parseElectioneering } from '../sources/fec/ec.ts';
import { parseIeNotices } from '../sources/fec/ie-csv.ts';
import { parseLeadership } from '../sources/fec/leadership.ts';
import {
  LOBBYIST_BUNDLE_COLUMNS,
  LobbyistBundleRowSchema,
  lobbyistBundleRecords,
  parseLobbyistBundle,
} from '../sources/fec/lobbyist-bundle.ts';
import type { LobbyistBundleColumns } from '../sources/fec/lobbyist-bundle.ts';
import { parseLobbyist } from '../sources/fec/lobbyist.ts';
import { parseCommitteeTxns } from '../sources/fec/oth.ts';
import { OppexpFilingRowSchema, parseOppexpFilings } from '../sources/fec/oppexp.ts';
import {
  RssUnavailableError,
  mergeFilingsLog,
  readFilingsFeed,
  rssGapOf,
} from '../sources/fec/rss.ts';
import { readFecStatus } from '../sources/fec/statuspage.ts';
import type { FecStatus } from '../sources/fec/statuspage.ts';
import { parseCandidateSummary, parseCommitteeSummary } from '../sources/fec/summaries.ts';
import { parseWebk } from '../sources/fec/webk.ts';
import { FieldCountError, HeaderMismatchError, csvRecords, newReadCounts } from './bulk-format.ts';
import type { ReadCounts } from './bulk-format.ts';
import { readStageRows, writeStageRows } from './inputs.ts';
import { cycleOfDate, isClosedCycle } from './period.ts';
import {
  CandidateSummaryRowSchema,
  CclRowSchema,
  CmRowSchema,
  CnRowSchema,
  CommCostRowSchema,
  CommitteeSummaryRowSchema,
  CommitteeTxnRowSchema,
  FilingLogEntrySchema,
  IeNoticeRowSchema,
  LeadershipRowSchema,
  LobbyistRowSchema,
  StatusCacheSchema,
  WebkRowSchema,
} from './types.ts';
import type { FilingLogEntry, StatusCache } from './types.ts';

export const MONEY_BULK_STAGE: StageId = 's07-money-bulk';
export const MONEY_BULK_SCOPE = 'US';

export type MoneyBulkOptions = {
  readonly datasets: readonly string[] | null;
  readonly cycle: number | null;
  /**
   * The columns `fec-lobbyist-bundle` is read with; LOBBYIST_BUNDLE_COLUMNS when absent. Null makes
   * no request for the dataset and reports it `columns_unrecorded`. Only the integration test sets it.
   */
  readonly lobbyistBundleColumns?: LobbyistBundleColumns | null;
};

/** Every bulk download stops at this size: `oth26.zip` is 219 MB, past the 200 MB default. */
export const BULK_MAX_BYTES = 1_000_000_000;

/** The blocking check of the run: the FEC says its downloads or API are not operational. */
export const FEC_OUTAGE_CHECK = 'fec_outage';

/** The datasets in run order; `pas2` comes before `oth` of the same cycle. */
export const MONEY_BULK_DATASETS = [
  'fec-cm',
  'fec-cn',
  'fec-ccl',
  'fec-pas2',
  'fec-oth',
  'fec-oppexp',
  'fec-webk',
  'fec-committee-summary',
  'fec-candidate-summary',
  'fec-weball',
  'fec-ie',
  'fec-comm-costs',
  'fec-ec',
  'fec-leadership',
  'fec-lobbyist',
  'fec-lobbyist-bundle',
] as const;
export type MoneyBulkDataset = (typeof MONEY_BULK_DATASETS)[number];

/** The datasets with no cycle: each read once per run. */
const UNCYCLED: readonly MoneyBulkDataset[] = ['fec-lobbyist', 'fec-lobbyist-bundle'];
/** The Form 3L report totals, read with the columns recorded for them (PIPE-money-3l). */
const LOBBYIST_BUNDLE = 'fec-lobbyist-bundle' as const;
/** 08's dataset: kept current with the same conditional request and not parsed here. */
const UNPARSED = 'fec-weball' as const;

/**
 * The file of 08's `fec-weball` per cycle: its source entry's URL is the file's description page,
 * so the file's pattern is the one 08's reader downloads.
 */
export const WEBALL_URL_PATTERN = 'https://www.fec.gov/files/bulk-downloads/<yyyy>/weball<yy>.zip';

/** A named dataset this command does not know. */
export class MoneyBulkUsageError extends Error {
  override readonly name = 'MoneyBulkUsageError';
}

/** A source entry this command needs that has no verified field list or URL pattern. */
export class MoneyBulkSourceError extends Error {
  override readonly name = 'MoneyBulkSourceError';
}

// ---------------------------------------------------------------------------------------------
// Pure rules

/**
 * The stage file of a dataset's parse: the dataset id with `-` as `_`, then `_<cycle>`
 * (`fec_cm_2026`, `fec_lobbyist`), because the runner's file names are `[a-z0-9_]` only.
 */
export function bulkFileName(dataset: string, cycle: number | null): string {
  return `${dataset.replaceAll('-', '_')}${cycle === null ? '' : `_${String(cycle)}`}`;
}

const BULK_CYCLE_FILE = /_(\d{4})$/;

/** Cycles that have at least one parsed bulk file in the `s07-money-bulk` output metadata. */
export function bulkMetaCycles(meta: StageMeta): Set<number> {
  const out = new Set<number>();
  for (const file of meta.files) {
    const match = BULK_CYCLE_FILE.exec(file.name);
    if (match?.[1] !== undefined) {
      out.add(Number(match[1]));
    }
  }
  return out;
}

/** The status cache's and the manifest's key of a parse: `<dataset id>@<cycle>`, or the id alone. */
export function datasetKey(dataset: string, cycle: number | null): string {
  return cycle === null ? dataset : `${dataset}@${String(cycle)}`;
}

/** The run report, a one-row file of the stage output. */
export const RUN_REPORT_FILE = 'run_report';

/**
 * True when a parse fell too far against the previous one: by more than 5% in a closed cycle and
 * more than 20% in the current one. Never true when there is no previous count.
 */
export function shrinkFails(previousRows: number, rows: number, closedCycle: boolean): boolean {
  if (previousRows <= 0) {
    return false;
  }
  return (previousRows - rows) * 100 > previousRows * (closedCycle ? 5 : 20);
}

const MONTHS: Readonly<Record<string, string>> = {
  Jan: '01',
  Feb: '02',
  Mar: '03',
  Apr: '04',
  May: '05',
  Jun: '06',
  Jul: '07',
  Aug: '08',
  Sep: '09',
  Oct: '10',
  Nov: '11',
  Dec: '12',
};
const HTTP_DATE = /^[A-Za-z]{3}, (\d{2}) ([A-Za-z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;

/** A file's edition: its `Last-Modified` as `YYYYMMDDTHHMMSSZ`; the download instant when the answer has none. */
export function editionOf(lastModified: string | null, now: Date): string {
  const match = lastModified === null ? null : HTTP_DATE.exec(lastModified.trim());
  const month = match === null ? undefined : MONTHS[match[2] ?? ''];
  if (match !== null && month !== undefined) {
    const [, day = '', , year = '', hh = '', mm = '', ss = ''] = match;
    return `${year}${month}${day}T${hh}${mm}${ss}Z`;
  }
  return `${now.toISOString().slice(0, 19).replaceAll('-', '').replaceAll(':', '')}Z`;
}

/** The URL of a cycle's file from the entry's `<yyyy>` and `<yy>` pattern. */
export function sourceUrlOf(pattern: string, cycle: number | null): string {
  if (cycle === null) {
    return pattern;
  }
  return pattern
    .replaceAll('<yyyy>', String(cycle))
    .replaceAll('<yy>', String(cycle % 100).padStart(2, '0'));
}

/** 1 when the run stopped on an FEC outage; dataset-level failures exit 0. */
export function moneyBulkExitCode(result: StageResult): 0 | 1 {
  return result.checks.some((check) => check.name === FEC_OUTAGE_CHECK && !check.passed) ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------
// The run report

const CountMap = z.record(z.string().regex(/^[a-z0-9-]+(@\d{4})?$/), z.int().min(0));

export const MoneyBulkRunReportSchema = z.strictObject({
  version: z.literal(1),
  fec_status: z.enum(['operational', 'outage', 'unreadable']),
  stale: z.boolean(),
  last_good: IsoDateSchema.nullable(),
  rows: CountMap,
  memo_dropped: CountMap,
  dup_sub_id: CountMap,
  bad_rows: CountMap,
  bad_dates: CountMap,
  bad_position: CountMap,
  not_modified: z.array(z.string().max(60)).max(100),
  carried_over: z.array(z.string().max(60)).max(100),
  /** A dataset this run did not request, and why: `fec-lobbyist-bundle` with no recorded columns. */
  datasets_skipped: z.record(z.string().regex(/^[a-z0-9-]+$/), z.enum(['columns_unrecorded'])),
  failures: z
    .array(
      z.strictObject({
        dataset: z.string().max(60),
        cycle: z.int().nullable(),
        reason: z.string().max(60),
      }),
    )
    .max(100),
  rss_read: z.boolean(),
  rss_items: z.int().min(0),
  rss_appended: z.int().min(0),
  rss_gap: z.strictObject({ from: IsoInstantSchema, to: IsoInstantSchema }).nullable(),
});
export type MoneyBulkRunReport = z.infer<typeof MoneyBulkRunReportSchema>;

// ---------------------------------------------------------------------------------------------
// Parsing a stored file into a temporary NDJSON file, so a failed or shrunk parse never reaches
// the stage output.

class TempRows {
  private readonly gzip = createGzip({ level: 1 });
  private readonly done: Promise<void>;
  readonly path: string;
  rows = 0;

  private constructor(path: string) {
    this.path = path;
    this.done = pipeline(this.gzip, createWriteStream(path));
  }

  static create(dir: string, name: string): TempRows {
    return new TempRows(join(dir, `${name}.ndjson.gz`));
  }

  async write(row: Readonly<Record<string, unknown>>): Promise<void> {
    this.rows += 1;
    if (!this.gzip.write(`${JSON.stringify(row)}\n`)) {
      await once(this.gzip, 'drain');
    }
  }

  async end(): Promise<void> {
    this.gzip.end();
    await this.done;
  }

  abort(): void {
    this.gzip.destroy();
    this.done.catch(() => undefined);
  }

  async *read(): AsyncIterable<Record<string, unknown>> {
    const lines = createInterface({
      input: createReadStream(this.path).pipe(createGunzip()),
      crlfDelay: Infinity,
    });
    for await (const line of lines) {
      if (line !== '') {
        yield JSON.parse(line) as Record<string, unknown>;
      }
    }
  }
}

type ParseInput = { readonly body: Readable; readonly fields: readonly string[] };

type ParseFn = (
  input: ParseInput,
  cycle: number | null,
  counts: ReadCounts,
  sink: (row: Readonly<Record<string, unknown>>) => Promise<void>,
  extra: { onSubId?: (subId: string) => void; skipSubIds?: ReadonlySet<string> },
) => Promise<void>;

type Spec = {
  readonly schema: z.ZodType<Readonly<Record<string, unknown>>>;
  readonly parse: ParseFn;
};

/** The lines of the one `.txt` member of a bulk zip, streamed from the bucket and never stored whole. */
async function zipLines(
  body: Readable,
  each: (lines: AsyncIterable<string>) => Promise<void>,
): Promise<void> {
  const seen = { read: false };
  await readZipSequential(body, async (name, open) => {
    if (seen.read || !name.toLowerCase().endsWith('.txt')) {
      return 'skip';
    }
    seen.read = true;
    const lines = createInterface({ input: open(), crlfDelay: Infinity });
    try {
      await each(lines);
    } finally {
      lines.close();
    }
    return 'consume';
  });
  if (!seen.read) {
    throw new ZipStreamError('zip_bad_signature');
  }
}

function pipeSpec<T extends Readonly<Record<string, unknown>>>(
  schema: z.ZodType<T>,
  rowsOf: (
    lines: AsyncIterable<string>,
    cycle: number,
    fields: readonly string[],
    counts: ReadCounts,
    extra: { onSubId?: (subId: string) => void; skipSubIds?: ReadonlySet<string> },
  ) => AsyncIterable<T>,
): Spec {
  return {
    schema,
    parse: async (input, cycle, counts, sink, extra) => {
      await zipLines(input.body, async (lines) => {
        for await (const row of rowsOf(lines, cycle ?? 0, input.fields, counts, extra)) {
          await sink(row);
        }
      });
    },
  };
}

function csvSpec<T extends Readonly<Record<string, unknown>>>(
  schema: z.ZodType<T>,
  rowsOf: (
    rows: AsyncIterable<Record<string, string>>,
    cycle: number | null,
    counts: ReadCounts,
  ) => AsyncIterable<T>,
): Spec {
  return {
    schema,
    parse: async (input, cycle, counts, sink) => {
      for await (const row of rowsOf(csvRecords(input.body, input.fields), cycle, counts)) {
        await sink(row);
      }
    },
  };
}

/** `fec-lobbyist-bundle` with its columns; the header must equal `recordedFields` when it is not null. */
function lobbyistBundleSpec(
  columns: LobbyistBundleColumns,
  recordedFields: readonly string[] | null,
): Spec {
  return {
    schema: LobbyistBundleRowSchema,
    parse: async (input, _cycle, counts, sink) => {
      for await (const row of parseLobbyistBundle(
        lobbyistBundleRecords(input.body),
        columns,
        recordedFields,
        counts,
      )) {
        await sink(row);
      }
    },
  };
}

type ParsedDataset = Exclude<MoneyBulkDataset, 'fec-weball'>;

const SPECS: Readonly<Record<Exclude<ParsedDataset, typeof LOBBYIST_BUNDLE>, Spec>> = {
  'fec-cm': pipeSpec(CmRowSchema, (lines, cycle, fields, counts) =>
    parseCm(lines, cycle, fields, counts),
  ),
  'fec-cn': pipeSpec(CnRowSchema, (lines, cycle, fields, counts) =>
    parseCn(lines, cycle, fields, counts),
  ),
  'fec-ccl': pipeSpec(CclRowSchema, (lines, cycle, fields, counts) =>
    parseCcl(lines, cycle, fields, counts),
  ),
  'fec-pas2': pipeSpec(CommitteeTxnRowSchema, (lines, cycle, fields, counts, extra) =>
    parseCommitteeTxns(lines, 'pas2', cycle, fields, { counts, ...extra }),
  ),
  'fec-oth': pipeSpec(CommitteeTxnRowSchema, (lines, cycle, fields, counts, extra) =>
    parseCommitteeTxns(lines, 'oth', cycle, fields, { counts, ...extra }),
  ),
  // The operating expenditures file: its reports, text-free; the build reads its rows (D-942 O-O).
  'fec-oppexp': pipeSpec(OppexpFilingRowSchema, (lines, cycle, fields, counts) =>
    parseOppexpFilings(lines, cycle, fields, counts),
  ),
  'fec-webk': pipeSpec(WebkRowSchema, (lines, cycle, fields, counts) =>
    parseWebk(lines, cycle, fields, counts),
  ),
  'fec-committee-summary': csvSpec(CommitteeSummaryRowSchema, (rows, cycle, counts) =>
    parseCommitteeSummary(rows, cycle ?? 0, counts),
  ),
  'fec-candidate-summary': csvSpec(CandidateSummaryRowSchema, (rows, cycle, counts) =>
    parseCandidateSummary(rows, cycle ?? 0, counts),
  ),
  'fec-ie': csvSpec(IeNoticeRowSchema, (rows, cycle, counts) =>
    parseIeNotices(rows, cycle ?? 0, counts),
  ),
  'fec-comm-costs': csvSpec(CommCostRowSchema, (rows, cycle, counts) =>
    parseCommCosts(rows, cycle ?? 0, counts),
  ),
  'fec-ec': csvSpec(EcParsedRowSchema, (rows, cycle, counts) =>
    parseElectioneering(rows, cycle ?? 0, counts),
  ),
  'fec-leadership': csvSpec(LeadershipRowSchema, (rows, cycle, counts) =>
    parseLeadership(rows, cycle ?? 0, counts),
  ),
  'fec-lobbyist': csvSpec(LobbyistRowSchema, (rows, _cycle, counts) => parseLobbyist(rows, counts)),
};

/** A file of the wrong shape: its dataset fails and keeps its previous parse. */
function shapeFailure(error: unknown): string | null {
  if (error instanceof FieldCountError) return 'field_count';
  if (error instanceof HeaderMismatchError) return 'header_mismatch';
  if (error instanceof CsvFormatError) return 'csv_format';
  if (error instanceof ZipStreamError) return 'bulk_archive';
  return null;
}

// ---------------------------------------------------------------------------------------------
// The run

type Check = { name: string; passed: boolean; detail: string };

type RunState = {
  readonly ctx: RunContext;
  readonly out: StageOutput;
  readonly sources: ReadonlyMap<string, SourceEntry>;
  readonly previousMeta: StageMeta | null;
  readonly previousCache: StatusCache;
  readonly cache: StatusCache['datasets'];
  readonly checks: Check[];
  readonly report: MoneyBulkRunReport;
  readonly files: { name: string; rows: number; sha256: string }[];
  readonly tempDir: string;
  readonly currentCycle: number;
  /** The `fec-lobbyist-bundle` reader of this run; null when its columns are not recorded. */
  readonly lobbyistBundle: Spec | null;
  /** The SUB_IDs of each cycle's `pas2` parse accepted this run. */
  readonly pas2SubIds: Map<number, Set<string>>;
};

function emptyCache(): StatusCache {
  return { version: 1, fec_status: null, rss_read_at: null, datasets: {} };
}

function emptyReport(): MoneyBulkRunReport {
  return {
    version: 1,
    fec_status: 'operational',
    stale: false,
    last_good: null,
    rows: {},
    memo_dropped: {},
    dup_sub_id: {},
    bad_rows: {},
    bad_dates: {},
    bad_position: {},
    not_modified: [],
    carried_over: [],
    datasets_skipped: {},
    failures: [],
    rss_read: false,
    rss_items: 0,
    rss_appended: 0,
    rss_gap: null,
  };
}

/** The date of the newest accepted parse in the status cache, or null. */
function lastGoodDate(cache: StatusCache): string | null {
  let latest: string | null = null;
  for (const entry of Object.values(cache.datasets)) {
    if (latest === null || entry.parsed_at > latest) {
      latest = entry.parsed_at;
    }
  }
  return latest?.slice(0, 10) ?? null;
}

function fileNameOfUrl(url: string): string {
  const path = new URL(url).pathname;
  return path.slice(path.lastIndexOf('/') + 1);
}

function failure(state: RunState, dataset: string, cycle: number | null, reason: string): void {
  state.report.failures.push({ dataset, cycle, reason });
  state.ctx.log.warn('money.bulk_failed', { dataset, cycle, reason });
}

/** The reader of a parsed dataset in this run; undefined for one this run does not parse. */
function specOf(state: RunState, dataset: string): Spec | undefined {
  if (dataset === LOBBYIST_BUNDLE) {
    return state.lobbyistBundle ?? undefined;
  }
  return (SPECS as Readonly<Record<string, Spec | undefined>>)[dataset];
}

/** Rewrites a dataset's previous parse, unchanged, into this run's output; false when there is none. */
async function carryOver(state: RunState, dataset: string, cycle: number | null): Promise<boolean> {
  const name = bulkFileName(dataset, cycle);
  const listed = state.previousMeta?.files.find((file) => file.name === name);
  const spec = specOf(state, dataset);
  if (listed === undefined || spec === undefined) {
    return false;
  }
  const written = await writeStageRows(
    state.out,
    name,
    spec.schema,
    readStageRows(state.ctx, MONEY_BULK_STAGE, MONEY_BULK_SCOPE, name, spec.schema),
  );
  state.files.push(written);
  state.report.carried_over.push(datasetKey(dataset, cycle));
  state.report.rows[datasetKey(dataset, cycle)] = written.rows;
  const previous = state.previousCache.datasets[datasetKey(dataset, cycle)];
  if (previous !== undefined) {
    state.cache[datasetKey(dataset, cycle)] = previous;
  }
  return true;
}

/** Writes the edition record beside a downloaded file, merged with what the edition already lists. */
async function recordEdition(
  ctx: RunContext,
  where: { dataset: string; edition: string; file: string; url: string },
  written: { sha256: string; bytes: number },
  answer: { finalUrl: string; etag: string | null; lastModified: string | null },
): Promise<void> {
  const key = bucketKeys.dataset(where.dataset, where.edition, EDITION_RECORD_FILE);
  const existing = await ctx.bucket.getJson(key, EditionRecordSchema);
  const files: EditionRecord['files'] = (existing?.files ?? []).filter(
    (file) => file.name !== where.file,
  );
  files.push({
    name: where.file,
    url: answer.finalUrl.startsWith('https://') ? answer.finalUrl : where.url,
    sha256: written.sha256,
    bytes: written.bytes,
    etag: answer.etag,
    last_modified: answer.lastModified,
  });
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  await ctx.bucket.putJson(
    key,
    {
      dataset: where.dataset,
      edition: where.edition,
      downloaded_on: ctx.today,
      source_url: existing?.source_url ?? where.url,
      seeded: false,
      files,
    },
    EditionRecordSchema,
  );
}

type Downloaded =
  | {
      kind: 'new';
      key: string;
      edition: string;
      etag: string | null;
      lastModified: string | null;
    }
  | { kind: 'not_modified'; key: string }
  | { kind: 'failed'; reason: string };

/** The conditional download of one file into `datasets/<id>/<edition>/<file>`. */
async function download(
  state: RunState,
  dataset: string,
  cycle: number | null,
  url: string,
): Promise<Downloaded> {
  const { ctx } = state;
  const file = fileNameOfUrl(url);
  const cached = state.previousCache.datasets[datasetKey(dataset, cycle)];
  const storedKey = cached === undefined ? null : bucketKeys.dataset(dataset, cached.edition, file);
  const stored = storedKey !== null && (await ctx.bucket.head(storedKey)) !== null;
  const partKey = bucketKeys.dataset(dataset, 'incoming', `${file}.part-${ctx.runId}`);
  const conditional =
    stored && cached !== undefined
      ? { etag: cached.etag, lastModified: cached.last_modified }
      : undefined;
  let result;
  try {
    result = await ctx.fetcher.download(
      {
        url,
        class: 'dataset',
        maxBytes: BULK_MAX_BYTES,
        ...(conditional === undefined ? {} : { conditional }),
      },
      partKey,
    );
  } catch (error) {
    await ctx.bucket.delete([partKey]);
    throw error;
  }
  if (result.kind === 'not_modified') {
    await ctx.bucket.delete([partKey]);
    return storedKey !== null && stored
      ? { kind: 'not_modified', key: storedKey }
      : { kind: 'failed', reason: 'not_modified_without_file' };
  }
  if (result.kind !== 'ok') {
    await ctx.bucket.delete([partKey]);
    return {
      kind: 'failed',
      reason: result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    };
  }
  const edition = editionOf(result.lastModified, ctx.now);
  const key = bucketKeys.dataset(dataset, edition, file);
  const part = await ctx.bucket.getStream(partKey);
  if (part === null) {
    return { kind: 'failed', reason: 'part_missing' };
  }
  const written = await ctx.bucket.putStream(
    key,
    part.body,
    result.contentType ?? 'application/octet-stream',
  );
  await ctx.bucket.delete([partKey]);
  await recordEdition(ctx, { dataset, edition, file, url }, written, {
    finalUrl: result.finalUrl,
    etag: result.etag,
    lastModified: result.lastModified,
  });
  return { kind: 'new', key, edition, etag: result.etag, lastModified: result.lastModified };
}

type Parsed = { rows: TempRows; counts: ReadCounts } | { failed: string };

/** Parses a stored file into a temporary file; a file of the wrong shape is a failure, never rows. */
async function parseStored(
  state: RunState,
  dataset: ParsedDataset,
  cycle: number | null,
  key: string,
  extra: { onSubId?: (subId: string) => void; skipSubIds?: ReadonlySet<string> },
): Promise<Parsed> {
  const spec = specOf(state, dataset);
  // The Form 3L report totals are read by their recorded columns; their `fields` may be absent.
  const fields =
    state.sources.get(dataset)?.fields ?? (dataset === LOBBYIST_BUNDLE ? [] : undefined);
  if (fields === undefined || spec === undefined) {
    throw new MoneyBulkSourceError(`no verified field list for ${dataset}`);
  }
  const found = await state.ctx.bucket.getStream(key);
  if (found === null) {
    return { failed: 'file_missing' };
  }
  const rows = TempRows.create(state.tempDir, bulkFileName(dataset, cycle));
  const counts = newReadCounts();
  try {
    await spec.parse({ body: found.body, fields }, cycle, counts, (row) => rows.write(row), extra);
    await rows.end();
    return { rows, counts };
  } catch (error) {
    rows.abort();
    const reason = shapeFailure(error);
    if (reason === null) {
      throw error;
    }
    return { failed: reason };
  } finally {
    found.body.destroy();
  }
}

/** The SUB_IDs of a cycle's stored `pas2` file, for an `oth` parse when `pas2` was not parsed this run. */
async function storedPas2SubIds(state: RunState, cycle: number): Promise<Set<string>> {
  const ids = new Set<string>();
  const cached = state.previousCache.datasets[datasetKey('fec-pas2', cycle)];
  const entry = state.sources.get('fec-pas2');
  if (cached === undefined || entry === undefined) {
    state.ctx.log.warn('money.pas2_sub_ids_missing', { cycle });
    return ids;
  }
  const key = bucketKeys.dataset(
    'fec-pas2',
    cached.edition,
    fileNameOfUrl(sourceUrlOf(entry.url, cycle)),
  );
  const parsed = await parseStored(state, 'fec-pas2', cycle, key, {
    onSubId: (subId) => ids.add(subId),
  });
  if ('failed' in parsed) {
    state.ctx.log.warn('money.pas2_sub_ids_missing', { cycle });
  } else {
    await rm(parsed.rows.path, { force: true });
  }
  return ids;
}

/** Downloads, parses and checks one dataset of one cycle, or carries its previous parse over. */
async function runDataset(
  state: RunState,
  dataset: MoneyBulkDataset,
  cycle: number | null,
  selected: boolean,
): Promise<void> {
  const { ctx } = state;
  const key = datasetKey(dataset, cycle);
  if (!selected) {
    if (dataset !== UNPARSED) {
      await carryOver(state, dataset, cycle);
    } else {
      const previous = state.previousCache.datasets[key];
      if (previous !== undefined) state.cache[key] = previous;
    }
    return;
  }
  const entry = state.sources.get(dataset);
  if (entry === undefined) {
    throw new MoneyBulkSourceError(`no source entry for ${dataset}`);
  }
  const url = sourceUrlOf(dataset === UNPARSED ? WEBALL_URL_PATTERN : entry.url, cycle);
  const got = await download(state, dataset, cycle, url);
  if (got.kind === 'failed') {
    state.checks.push({
      name: `download:${dataset}:${String(cycle ?? 'all')}`,
      passed: false,
      detail: got.reason,
    });
    failure(state, dataset, cycle, got.reason);
    if (dataset !== UNPARSED) await carryOver(state, dataset, cycle);
    else if (state.previousCache.datasets[key] !== undefined)
      state.cache[key] = state.previousCache.datasets[key];
    return;
  }
  if (dataset === UNPARSED) {
    // 08's dataset: kept current, never parsed here.
    if (got.kind === 'new') {
      state.cache[key] = {
        etag: got.etag,
        last_modified: got.lastModified,
        edition: got.edition,
        downloaded_on: ctx.today,
        source_url: url,
        rows: 0,
        parsed_at: ctx.now.toISOString(),
      };
    } else {
      state.report.not_modified.push(key);
      const previous = state.previousCache.datasets[key];
      if (previous !== undefined) state.cache[key] = previous;
    }
    return;
  }
  const pas2Changed = cycle !== null && state.pas2SubIds.has(cycle);
  if (got.kind === 'not_modified' && !(dataset === 'fec-oth' && pas2Changed)) {
    state.report.not_modified.push(key);
    if (!(await carryOver(state, dataset, cycle))) {
      // No previous parse to keep: parse the stored file.
      await parseAndWrite(state, dataset, cycle, got.key, url, null);
    }
    return;
  }
  if (got.kind === 'not_modified') {
    state.report.not_modified.push(key);
  }
  await parseAndWrite(state, dataset, cycle, got.key, url, got.kind === 'new' ? got : null);
}

async function parseAndWrite(
  state: RunState,
  dataset: ParsedDataset,
  cycle: number | null,
  fileKey: string,
  url: string,
  fresh: { edition: string; etag: string | null; lastModified: string | null } | null,
): Promise<void> {
  const { ctx } = state;
  const key = datasetKey(dataset, cycle);
  const subIds = new Set<string>();
  const extra: { onSubId?: (subId: string) => void; skipSubIds?: ReadonlySet<string> } = {};
  if (dataset === 'fec-pas2') {
    extra.onSubId = (subId) => subIds.add(subId);
  }
  if (dataset === 'fec-oth' && cycle !== null) {
    extra.skipSubIds = state.pas2SubIds.get(cycle) ?? (await storedPas2SubIds(state, cycle));
  }
  const parsed = await parseStored(state, dataset, cycle, fileKey, extra);
  const label = `${dataset}:${String(cycle ?? 'all')}`;
  if ('failed' in parsed) {
    state.checks.push({ name: `fields:${label}`, passed: false, detail: parsed.failed });
    failure(state, dataset, cycle, parsed.failed);
    await carryOver(state, dataset, cycle);
    return;
  }
  state.checks.push({
    name: `fields:${label}`,
    passed: true,
    detail: `${String(parsed.counts.lines)} lines`,
  });
  const previous = state.previousCache.datasets[key];
  const closed = cycle !== null && isClosedCycle(cycle, state.currentCycle);
  const rows = parsed.rows.rows;
  if (previous !== undefined && shrinkFails(previous.rows, rows, closed)) {
    state.checks.push({
      name: `bulk_shrink:${label}`,
      passed: false,
      detail: `${String(rows)} rows after ${String(previous.rows)}`,
    });
    failure(state, dataset, cycle, 'bulk_shrink');
    await rm(parsed.rows.path, { force: true });
    await carryOver(state, dataset, cycle);
    return;
  }
  state.checks.push({
    name: `bulk_shrink:${label}`,
    passed: true,
    detail: `${String(rows)} rows after ${String(previous?.rows ?? 0)}`,
  });
  const spec = specOf(state, dataset);
  if (spec === undefined) {
    throw new MoneyBulkSourceError(`no reader for ${dataset}`);
  }
  const written = await writeStageRows(
    state.out,
    bulkFileName(dataset, cycle),
    spec.schema,
    parsed.rows.read(),
  );
  await rm(parsed.rows.path, { force: true });
  state.files.push(written);
  if (dataset === 'fec-pas2' && cycle !== null) {
    state.pas2SubIds.set(cycle, subIds);
  }
  const counts = parsed.counts;
  state.report.rows[key] = written.rows;
  if (counts.memoDropped > 0) state.report.memo_dropped[key] = counts.memoDropped;
  if (counts.badRows > 0) state.report.bad_rows[key] = counts.badRows;
  if (counts.badDates > 0) state.report.bad_dates[key] = counts.badDates;
  if (counts.badPosition > 0) state.report.bad_position[key] = counts.badPosition;
  if (dataset === 'fec-oth' && cycle !== null) {
    state.report.dup_sub_id[String(cycle)] = counts.dupSubId;
    state.checks.push({
      name: `dup_sub_id:${String(cycle)}`,
      passed: true,
      detail: String(counts.dupSubId),
    });
  }
  const before = previous ?? null;
  state.cache[key] = {
    etag: fresh?.etag ?? before?.etag ?? null,
    last_modified: fresh?.lastModified ?? before?.last_modified ?? null,
    edition: fresh?.edition ?? before?.edition ?? editionOf(null, ctx.now),
    downloaded_on: fresh === null ? (before?.downloaded_on ?? ctx.today) : ctx.today,
    source_url: url,
    rows: written.rows,
    parsed_at: ctx.now.toISOString(),
  };
  ctx.log.info('money.bulk_parsed', { dataset, cycle, rows: written.rows });
}

/** Appends the feed's new filings to the filings log; a feed that cannot be read is a failed, non-blocking check. */
async function updateFilingsLog(state: RunState): Promise<string | null> {
  const { ctx } = state;
  let feed;
  try {
    feed = await readFilingsFeed(ctx);
  } catch (error) {
    if (!(error instanceof RssUnavailableError)) throw error;
    state.checks.push({ name: 'rss_feed', passed: false, detail: error.reason.slice(0, 200) });
    ctx.log.warn('money.rss_unavailable', { reason: error.reason });
    return state.previousCache.rss_read_at;
  }
  const logKey = bucketKeys.fundingStateKey('filings.ndjson.gz');
  const existing: FilingLogEntry[] = [];
  const found = await ctx.bucket.getStream(logKey);
  if (found !== null) {
    for await (const entry of readNdjsonGz(found.body, FilingLogEntrySchema)) {
      existing.push(entry);
    }
  }
  const merged = mergeFilingsLog(existing, feed.filings, ctx.now.toISOString());
  await ctx.bucket.putBytes(logKey, encodeNdjsonGz(merged.entries), 'application/gzip');
  state.report.rss_read = true;
  state.report.rss_items = feed.filings.length;
  state.report.rss_appended = merged.appended;
  state.report.rss_gap = rssGapOf(state.previousCache.rss_read_at, feed.oldestPublishedAt);
  state.checks.push({
    name: 'rss_feed',
    passed: true,
    detail: `${String(merged.appended)} appended`,
  });
  if (state.report.rss_gap !== null) {
    ctx.log.warn('money.rss_gap', { from: state.report.rss_gap.from, to: state.report.rss_gap.to });
  }
  return ctx.now.toISOString();
}

/** What one run decided: the stage result and the status cache to write once the output is in place. */
type Outcome = { result: StageResult; cache: StatusCache | null };

async function runBulk(
  ctx: RunContext,
  opts: MoneyBulkOptions,
  out: StageOutput,
): Promise<Outcome> {
  const known: ReadonlySet<string> = new Set(MONEY_BULK_DATASETS);
  for (const id of opts.datasets ?? []) {
    if (!known.has(id)) {
      throw new MoneyBulkUsageError(`unknown dataset: ${id}`);
    }
  }
  const selected: ReadonlySet<string> = new Set(opts.datasets ?? MONEY_BULK_DATASETS);
  const loaded = [
    ...loadFundingFiles(repoRoot()).scopes.flatMap((scope) =>
      scope.scope === 'federal' ? scope.cycles : [],
    ),
  ].sort((a, b) => a - b);
  const runCycles: ReadonlySet<number> = new Set(
    opts.cycle === null ? loaded : loaded.filter((cycle) => cycle === opts.cycle),
  );
  if (opts.cycle !== null && runCycles.size === 0) {
    ctx.log.warn('money.cycle_not_loaded', { cycle: opts.cycle });
  }
  const previousCache =
    (await ctx.bucket.getJson(
      bucketKeys.fundingStateKey('status-cache.json'),
      StatusCacheSchema,
    )) ?? emptyCache();
  const report = emptyReport();
  const checks: Check[] = [];

  const status: FecStatus = await readFecStatus(ctx);
  report.fec_status = status.kind;
  const statusRecord = {
    checked_at: ctx.now.toISOString(),
    kind: status.kind,
    components: status.kind === 'outage' ? status.components : [],
  };
  if (status.kind === 'outage') {
    const lastGood = lastGoodDate(previousCache);
    ctx.log.warn('money.fec_outage', { components: status.components, lastGood });
    return {
      result: {
        files: [],
        checks: [
          {
            name: FEC_OUTAGE_CHECK,
            passed: false,
            detail: JSON.stringify({
              components: status.components,
              stale: true,
              last_good: lastGood,
            }).slice(0, 2000),
          },
        ],
        datasets: {},
      },
      cache: null,
    };
  }
  if (status.kind === 'unreadable') {
    ctx.log.warn('fec.status_unknown', { reason: status.reason });
  }
  checks.push({
    name: FEC_OUTAGE_CHECK,
    passed: true,
    detail: status.kind === 'operational' ? 'operational' : `status unknown: ${status.reason}`,
  });

  const sources = new Map((await loadSources()).map((entry) => [entry.id, entry] as const));
  const bundleColumns =
    opts.lobbyistBundleColumns === undefined ? LOBBYIST_BUNDLE_COLUMNS : opts.lobbyistBundleColumns;
  const bundleFields = sources.get(LOBBYIST_BUNDLE)?.fields;
  const tempDir = await mkdtemp(join(tmpdir(), 'money-bulk-'));
  const state: RunState = {
    ctx,
    out,
    sources,
    previousMeta: await readStageMeta(ctx.bucket, MONEY_BULK_STAGE, MONEY_BULK_SCOPE),
    previousCache,
    cache: {},
    checks,
    report,
    files: [],
    tempDir,
    currentCycle: cycleOfDate(ctx.today),
    pas2SubIds: new Map(),
    lobbyistBundle:
      bundleColumns === null
        ? null
        : lobbyistBundleSpec(bundleColumns, bundleFields === undefined ? null : [...bundleFields]),
  };
  try {
    for (const cycle of loaded) {
      for (const dataset of MONEY_BULK_DATASETS) {
        if (UNCYCLED.includes(dataset)) continue;
        await runDataset(state, dataset, cycle, selected.has(dataset) && runCycles.has(cycle));
      }
    }
    for (const dataset of UNCYCLED) {
      if (dataset === LOBBYIST_BUNDLE && state.lobbyistBundle === null) {
        // No recorded columns: no request, no parse and no datasets entry (PIPE-money-3l).
        report.datasets_skipped[LOBBYIST_BUNDLE] = 'columns_unrecorded';
        ctx.log.warn('money.bulk_skipped', { dataset, reason: 'columns_unrecorded' });
        continue;
      }
      await runDataset(state, dataset, null, selected.has(dataset));
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }

  const rssReadAt = await updateFilingsLog(state);
  report.last_good = lastGoodDate({ ...previousCache, datasets: state.cache });
  const reportFile = await writeStageRows(out, RUN_REPORT_FILE, MoneyBulkRunReportSchema, [report]);
  state.files.push(reportFile);

  const datasets: Record<string, { edition: string; downloaded_on: string; source_url: string }> =
    {};
  for (const [key, entry] of Object.entries(state.cache)) {
    if (key.startsWith(`${UNPARSED}@`)) continue;
    const listed = state.files.some((file) => {
      const [id = '', cycle] = key.split('@');
      return file.name === bulkFileName(id, cycle === undefined ? null : Number(cycle));
    });
    if (listed) {
      datasets[key] = {
        edition: entry.edition,
        downloaded_on: entry.downloaded_on,
        source_url: entry.source_url,
      };
    }
  }
  return {
    result: { files: state.files, checks, datasets },
    cache: { version: 1, fec_status: statusRecord, rss_read_at: rssReadAt, datasets: state.cache },
  };
}

/**
 * The stage module of `money-bulk` (stage `s07-money-bulk`, scope `US`). Only `fec_outage` is
 * blocking: a dataset that fails keeps its previous parse and the others proceed. `onOutcome`
 * receives the status cache to write once the output is in place.
 */
export function moneyBulkStage(
  opts: MoneyBulkOptions,
  onOutcome: (outcome: Outcome) => void = () => undefined,
): StageModule {
  return {
    id: MONEY_BULK_STAGE,
    milestone: 14,
    blockingChecks: [FEC_OUTAGE_CHECK],
    states: () => Promise.resolve([MONEY_BULK_SCOPE]),
    async run(ctx, state, stageOpts) {
      if (state !== MONEY_BULK_SCOPE) {
        throw new MoneyBulkUsageError('money-bulk runs for scope US only');
      }
      const outcome = await runBulk(ctx, opts, stageOpts.out);
      onOutcome(outcome);
      return outcome.result;
    },
  };
}

/**
 * Runs PIPE-money-bulk through the stage runner and returns its result; `moneyBulkExitCode` gives
 * the command's exit code. The status cache is written only when the output was written.
 */
export async function runMoneyBulk(ctx: RunContext, opts: MoneyBulkOptions): Promise<StageResult> {
  let outcome: Outcome | null = null;
  let thrown: unknown = null;
  const inner = moneyBulkStage(opts, (value) => {
    outcome = value;
  });
  const module: StageModule = {
    ...inner,
    async run(runCtx, state, stageOpts) {
      try {
        return await inner.run(runCtx, state, stageOpts);
      } catch (error) {
        thrown = error;
        throw error;
      }
    },
  };
  const run = await runStage(module, ctx, [MONEY_BULK_SCOPE], { dryRun: ctx.bucket.dryRun });
  const done = outcome as Outcome | null;
  if (done === null) {
    // The runner kept the last good output and logged the failure; the caller sees the error.
    throw thrown instanceof Error ? thrown : new Error('money-bulk stopped before it decided');
  }
  if (run.exitCode === 0 && done.cache !== null && !ctx.bucket.dryRun) {
    await ctx.bucket.putJson(
      bucketKeys.fundingStateKey('status-cache.json'),
      done.cache,
      StatusCacheSchema,
    );
  }
  return done.result;
}
