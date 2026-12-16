import type { Logger } from '@citizenrun/shared';
import {
  BMoneyScopeSchema,
  KindManifestSchema,
  KindPointerSchema,
  Sha256Schema,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import {
  BucketJsonError,
  MONEY_PREFIXES,
  RECORDS_PREFIXES,
  bucketKeyParts,
  bucketKeys,
  recordsStateKey,
  versionMapPrefix,
} from './bucket.ts';
import type { DataBucket, ObjectInfo } from './bucket.ts';
import { loadFundingFiles } from './data-files-funding.ts';
import type { FundingFiles } from './data-files-funding.ts';
import { NdjsonLineError, readNdjsonGz } from './ndjson.ts';
import { repoRoot } from './paths.ts';
import { readStageMeta, readStageRows } from './runner.ts';
import type { RunContext } from './runner.ts';
import { appendAll } from './arrays.ts';
import { PAY_REGISTERS } from '../sources/pay/index.ts';
import { CA_GCC_RAW_DATASET } from '../sources/state-payrolls.ts';
import { YEAR_EDITION_DATASETS as PAST_LAYER_DATASETS } from '../sources/tiger-past.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Raw snapshots and unreferenced cache objects are kept 400 days (D-327). */
const KEEP_DAYS = 400;
const KEEP_EDITIONS = 2;
/** The edition of a dataset whose editions are data years: the year it holds. */
const YEAR_EDITION = /^\d{4}$/;

/**
 * The datasets whose edition is the data year it holds, each year edition of which is kept
 * (D-1024): the past boundary layers and plans an election year reads, every pay register whose
 * register id is its dataset id, and the hand-seeded California raw export that several registers
 * read.
 */
export function yearEditionDatasets(): ReadonlySet<string> {
  return new Set([
    ...PAST_LAYER_DATASETS,
    ...PAY_REGISTERS.map((register) => register.id),
    CA_GCC_RAW_DATASET,
  ]);
}
/** The edition record beside a dataset edition's files (`EDITION_RECORD_FILE` of sources/dataset.ts). */
export const EDITION_RECORD = '_edition.json';
/** A partial download a stopped run leaves (`<file>.part-<run id>`): no reader reads it. */
const PART_FILE = /\.part-[^/]+$/;
/** The one field housekeeping reads of an edition record: `true` for an edition `datasets seed` stored. */
const SeededRecordSchema = z.looseObject({ seeded: z.boolean() });
const AI_BATCH_DAYS = 60;
const AI_LEDGER_MONTHS = 24;
/** Raw `.fec` filings are deleted by the run that parsed them; this is the backstop. */
const RAW_FEC_FILING_DAYS = 7;
/** The raw backfill's place (PIPE-money-raw rule 13): the one field housekeeping reads. */
const RawProgressPendingSchema = z.looseObject({
  cycles: z.record(z.string(), z.looseObject({ pending: z.array(z.string()) })),
});
/** A line of the raw stage's `checks_<cycle>` file: the two fields housekeeping reads. */
const RawCheckReadSchema = z.looseObject({ committeeId: z.string(), outcome: z.string() });
const RAW_STAGE = 's07-money-raw';
const RAW_SCOPE = 'US';
const RAW_CHECKS_FILE = /^checks_\d{4}$/;
/** The outcomes with which the raw stage has read a committee's cycle, as its backfill counts them. */
const RAW_READ_OUTCOMES: ReadonlySet<string> = new Set([
  'reconciled',
  'unreconciled',
  'no_filings',
]);
const RAW_FEC_COMMITTEE = /^raw\/fec-filings\/(C\d{8})\//;
const RAW_BACKFILL_ENTRY = /^pipeline-state\/funding\/raw-backfill\/(C\d{8})\.json$/;
/** The daily crawl's prefixes (PIPE-bucket-layout): its plans 30 days, its events and reports 400. */
const CRAWL_PLAN_DAYS = 30;
const CHANGE_EVENT_DAYS = 400;
const CRAWL_REPORT_DAYS = 400;
const CRAWL_PLAN_PREFIX = 'pipeline-state/crawl/plan/';
const CHANGES_PREFIX = 'pipeline-state/changes/';
const CRAWL_REPORTS_PREFIX = 'reports/crawl/';
const CRAWL_PLAN_KEY = /^pipeline-state\/crawl\/plan\/(\d{4}-\d{2}-\d{2})\.json$/;
const CHANGE_FILE_KEY =
  /^pipeline-state\/changes\/[A-Z]{2}\/(\d{4}-\d{2}-\d{2})\/[A-Z]{2}-\d{1,3}\.ndjson\.gz(\.part-[A-Za-z0-9-]+)?$/;
const CRAWL_REPORT_KEY =
  /^reports\/crawl\/(\d{4}-\d{2}-\d{2})\/[A-Z]{2}-\d{1,3}\.json(\.part-[A-Za-z0-9-]+)?$/;
/** Run records 400 days and dated ops snapshots 30, by the date in their keys (PIPE-bucket-layout). */
const RUN_RECORD_DAYS = 400;
const OPS_SNAPSHOT_DAYS = 30;
const RUN_RECORDS_PREFIX = bucketKeys.runRecordsPrefix();
const OPS_PREFIX = bucketKeys.opsPrefix();
const RUN_RECORD_KEY =
  /^reports\/runs\/(\d{4}-\d{2}-\d{2})\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/;
// `latest.json` never matches: only a dated snapshot carries a date.
const OPS_SNAPSHOT_KEY = /^reports\/ops\/(\d{4})(\d{2})(\d{2})T\d{6}Z\.json$/;
/** The filings runs' records 30 days, by LastModified (their keys carry no date), and their reports 400 (PIPE-bucket-layout). */
const FILINGS_RUN_DAYS = 30;
const FILINGS_REPORT_DAYS = 400;
const FILINGS_RUNS_PREFIX = 'pipeline-state/filings/runs/';
const FILINGS_REPORTS_PREFIX = 'reports/filings/';
const FILINGS_RUN_KEY =
  /^pipeline-state\/filings\/runs\/[A-Za-z0-9-]{1,64}\/(plan|[A-Z]{2})\.json$/;
/** The browser collect runs' plans 30 days, by LastModified (their keys carry a run id, not a date). */
const COLLECT_PLAN_DAYS = 30;
const COLLECT_PLANS_PREFIX = 'pipeline-state/browser/collect-plans/';
const COLLECT_PLAN_KEY = /^pipeline-state\/browser\/collect-plans\/[A-Za-z0-9-]{1,64}\.json$/;
const FILINGS_REPORT_KEY = /^reports\/filings\/(\d{4}-\d{2}-\d{2})\/[A-Za-z0-9-]{1,64}\.json$/;
/** An unnamed saved page is kept 400 days after its last naming (PIPE-housekeeping). */
const PAGE_KEEP_DAYS = 400;
const MONEY_POINTER = `${bucketKeys.bundlesIndexPrefix()}money.json`;
const TXN_CYCLE = /^funding-private\/txn\/(\d{4})\//;
/** Browser probe captures are kept 14 days by LastModified (PIPE-bucket-layout, D-1005). */
const FIXTURE_CAPTURE_DAYS = 14;
/** The owner's equal-treatment figures are kept 400 days by LastModified (12a section 13). */
const EQUAL_TREATMENT_DAYS = 400;
/**
 * The contributor classifier's private files (D-946): the partials are kept while their cycle is
 * loaded, the review samples 400 days by LastModified (their keys carry a run id, not a date), and
 * the queue, rewritten by every run, is never deleted here.
 */
const CATEGORY_PARTIALS_PREFIX = 'funding-private/categories/partials/';
const CATEGORY_PARTIALS_CYCLE = /^funding-private\/categories\/partials\/(\d{4})\//;
const CATEGORY_REVIEW_PREFIX = 'funding-private/categories/review/';
const CATEGORY_REVIEW_KEY = /^funding-private\/categories\/review\/[A-Za-z0-9-]{1,64}\.ndjson\.gz$/;
const CATEGORY_REVIEW_DAYS = 400;
const VERSION_MAP_FILE = /^pipeline-state\/records\/version-map\/[a-z]{2}-[a-z]+\.ndjson\.gz$/;
const FINDINGS_HASH = /^labels\/findings\/([0-9a-f]{64})\//;
const PAGE_HASH = /^funding-private\/pages\/[^/]+\/([0-9a-f]{64})\.(html|json)$/;

/** `pipeline-state/funding/pages-named.json`: each saved page's key and the last day a decision named it. */
export const PagesNamedSchema = z.record(
  z.string().regex(PAGE_HASH),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
);
export type PagesNamed = z.infer<typeof PagesNamedSchema>;

export type HousekeepingReport = {
  readonly dryRun: boolean;
  readonly rawFilings: number;
  readonly rawFecFilings: number;
  readonly cache: number;
  readonly datasets: number;
  readonly aiBatches: number;
  readonly aiLedger: number;
  readonly crawlPlans: number;
  readonly changeEvents: number;
  readonly crawlReports: number;
  readonly filingsRuns: number;
  readonly filingsReports: number;
  readonly collectPlans: number;
  readonly runRecords: number;
  readonly opsSnapshots: number;
  readonly fundingTxn: number;
  readonly fundingPages: number;
  readonly categoryPartials: number;
  readonly categoryReviews: number;
  readonly equalTreatment: number;
  readonly fixtureCaptures: number;
};

/** A delete that would reach a prefix housekeeping never touches. */
export class HousekeepingGuardError extends Error {
  override readonly name = 'HousekeepingGuardError';

  constructor() {
    super(
      'housekeeping refused to delete under bundles/, assets/, reports/ (but reports/crawl/, reports/runs/, reports/filings/ and dated reports/ops/ files), field-reports/, pipeline-state/ (but pipeline-state/crawl/plan/, pipeline-state/changes/, pipeline-state/filings/runs/ and pipeline-state/browser/collect-plans/), owner-saves/, record-reports/ or record-overrides/',
    );
  }
}

// The worker's retention owns bundles and the field-report and record-report exports, assets are
// never deleted, no job prunes reports/, and the pipeline's state is permanent (PIPE-housekeeping,
// D-142, D-497). The daily crawl's plans, change events and run reports, the filings runs' records
// and reports, and the run records and dated ops snapshots, are the exceptions. Owner-saved files are never deleted (PIPE-bucket-layout).
const PROTECTED_PREFIXES: readonly string[] = [
  bucketKeys.bundlesPrefix(),
  bucketKeys.ownerSavesPrefix(),
  bucketKeys.assetsPrefix(),
  bucketKeys.reportsPrefix(),
  bucketKeys.fieldReportsPrefix(),
  'pipeline-state/',
  MONEY_PREFIXES.recordReports,
  MONEY_PREFIXES.recordOverrides,
];

/**
 * The four hash fields of a records version-map row (`VersionMapRowSchema`'s names), read by name
 * so this module imports nothing of the records stages. Not strict: a row's other fields are
 * ignored. A row without one of the four fails, so a renamed field never lets a kept text go.
 */
export const VersionMapRefsSchema = z.object({
  text_sha256: Sha256Schema.nullable(),
  division_text_sha256: z.array(Sha256Schema),
  full_text_sha256: Sha256Schema.nullable(),
  raw_sha256: Sha256Schema.nullable(),
});

/** The text hash of one line of `pipeline-state/records/own-words-pages.ndjson.gz`. */
export const OwnWordsPageRefsSchema = z.object({ text_sha256: Sha256Schema });

/** The cache objects the records feature still needs, whatever their age. */
export type RecordsKeep = {
  readonly textKeys: ReadonlySet<string>;
  readonly rawHashes: ReadonlySet<string>;
};

/** A records state row that fails its schema: names the object key and the zod issue paths. */
export class HousekeepingRowError extends Error {
  override readonly name = 'HousekeepingRowError';
  readonly objectKey: string;
  readonly line: number;
  readonly paths: readonly string[];

  constructor(objectKey: string, line: number, paths: readonly string[]) {
    super(
      `${objectKey} line ${String(line)} is not a valid row (${paths.length === 0 ? 'not JSON' : paths.join(', ')})`,
    );
    this.objectKey = objectKey;
    this.line = line;
    this.paths = paths;
  }
}

/** Reads every row of a gzip NDJSON object with `schema`; throws HousekeepingRowError on the first bad one. */
async function readRows<T>(
  bucket: DataBucket,
  key: string,
  schema: z.ZodType<T>,
  onRow: (row: T) => void,
): Promise<boolean> {
  const found = await bucket.getStream(key);
  if (found === null) {
    return false;
  }
  let line = 0;
  try {
    for await (const value of readNdjsonGz(found.body, z.unknown())) {
      line += 1;
      const parsed = schema.safeParse(value);
      if (!parsed.success) {
        throw new HousekeepingRowError(
          key,
          line,
          parsed.error.issues.map((issue) => issue.path.map(String).join('.') || '(row)'),
        );
      }
      onRow(parsed.data);
    }
  } catch (error) {
    if (error instanceof NdjsonLineError) {
      throw new HousekeepingRowError(key, error.lineNumber, []);
    }
    throw error;
  }
  return true;
}

/**
 * The cache objects the records feature references (PIPE-housekeeping's dated paragraph):
 * `cache/text/<sha>.txt.gz` for every `text_sha256`, `division_text_sha256` entry and
 * `full_text_sha256` of every version-map row, for every hash folder under `labels/findings/`, and
 * for every row of `own-words-pages.ndjson.gz` when it exists; and every version-map row's
 * `raw_sha256`. Logs counts only.
 */
export async function recordsKeepSet(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
): Promise<RecordsKeep> {
  const textKeys = new Set<string>();
  const rawHashes = new Set<string>();
  const addText = (sha: string | null): void => {
    if (sha !== null) textKeys.add(bucketKeys.textCache(sha));
  };
  let versionMaps = 0;
  let versionMapRows = 0;
  for (const info of await listAll(ctx.bucket, versionMapPrefix())) {
    if (!VERSION_MAP_FILE.test(info.key)) {
      continue;
    }
    versionMaps += 1;
    await readRows(ctx.bucket, info.key, VersionMapRefsSchema, (row) => {
      versionMapRows += 1;
      addText(row.text_sha256);
      for (const sha of row.division_text_sha256) addText(sha);
      addText(row.full_text_sha256);
      if (row.raw_sha256 !== null) rawHashes.add(row.raw_sha256);
    });
  }
  let findingTexts = 0;
  const seenFindings = new Set<string>();
  for (const info of await listAll(ctx.bucket, RECORDS_PREFIXES.findings)) {
    const sha = FINDINGS_HASH.exec(info.key)?.[1];
    if (sha !== undefined && !seenFindings.has(sha)) {
      seenFindings.add(sha);
      findingTexts += 1;
      addText(sha);
    }
  }
  let ownWordsPages = 0;
  await readRows(
    ctx.bucket,
    recordsStateKey('own-words-pages.ndjson.gz'),
    OwnWordsPageRefsSchema,
    (row) => {
      ownWordsPages += 1;
      addText(row.text_sha256);
    },
  );
  ctx.log.info('housekeeping.records_keep', {
    versionMaps,
    versionMapRows,
    findingTexts,
    ownWordsPages,
    textKeys: textKeys.size,
    rawHashes: rawHashes.size,
  });
  return { textKeys, rawHashes };
}

/** True for a `cache/text/` key in the keep set, or a `cache/raw/` key whose file name before its first `.` is a kept hash. */
export function isKept(key: string, keep: RecordsKeep): boolean {
  if (key.startsWith(bucketKeys.textCachePrefix())) {
    return keep.textKeys.has(key);
  }
  const rawPrefix = bucketKeys.rawCachePrefix();
  if (key.startsWith(rawPrefix)) {
    const file = key.slice(rawPrefix.length);
    const dot = file.indexOf('.');
    return keep.rawHashes.has(dot === -1 ? file : file.slice(0, dot));
  }
  return false;
}

const PageIndexRowSchema = z.looseObject({
  raw_sha256: z.string().nullable().optional(),
  text_sha256: z.string().nullable().optional(),
});

async function listAll(bucket: DataBucket, prefix: string): Promise<ObjectInfo[]> {
  const all: ObjectInfo[] = [];
  for await (const info of bucket.list(prefix)) {
    all.push(info);
  }
  return all;
}

/**
 * True when the edition's record says `datasets seed` stored it (`seeded: true`), or when a record is
 * there but cannot be read: a file the owner saved by hand cannot be fetched again, so an edition
 * that may be one is kept. An edition with no record is not seeded.
 */
async function seededEdition(bucket: DataBucket, id: string, edition: string): Promise<boolean> {
  const bytes = await bucket.getBytes(
    `${bucketKeys.datasetsRoot()}${id}/${edition}/${EDITION_RECORD}`,
  );
  if (bytes === null) {
    return false;
  }
  try {
    const parsed = SeededRecordSchema.safeParse(JSON.parse(Buffer.from(bytes).toString('utf8')));
    return !parsed.success || parsed.data.seeded;
  } catch {
    return true;
  }
}

function utcDay(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`);
}

/** The keys under `prefix` whose key date, read by `pattern`, is more than `days` before `today`. */
async function olderThan(
  bucket: DataBucket,
  prefix: string,
  pattern: RegExp,
  today: number,
  days: number,
): Promise<string[]> {
  return (await listAll(bucket, prefix))
    .filter((info) => {
      const date = pattern.exec(info.key)?.[1];
      return date !== undefined && (today - utcDay(date)) / DAY_MS > days;
    })
    .map((info) => info.key);
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * The editions of one dataset, given each edition's file names, that hold no copy a reader may
 * still read: every edition but the two greatest, and but the two greatest that hold each of its
 * files (PIPE-housekeeping). A dataset that keeps one file per cycle, year, Congress or place in its
 * own edition (the FEC bulk files, the State Auditor's yearly reports, the ward layers) so keeps the
 * newest two copies of each, as its readers find them by file name. The edition record and a partial
 * download are not files of the dataset. Editions are ordered by their bytes.
 */
export function supersededEditions(files: ReadonlyMap<string, readonly string[]>): string[] {
  const names = [...files.keys()].sort(byteOrder);
  const kept = new Set(names.slice(-KEEP_EDITIONS));
  const holders = new Map<string, string[]>();
  for (const edition of names) {
    for (const file of files.get(edition) ?? []) {
      if (file === EDITION_RECORD || PART_FILE.test(file)) {
        continue;
      }
      const held = holders.get(file) ?? [];
      holders.set(file, held);
      held.push(edition);
    }
  }
  for (const held of holders.values()) {
    for (const edition of held.slice(-KEEP_EDITIONS)) {
      kept.add(edition);
    }
  }
  return names.filter((edition) => !kept.has(edition));
}

/** The dated ops snapshots more than `days` before `today`, by the stamp in their keys. */
async function oldSnapshots(bucket: DataBucket, today: number, days: number): Promise<string[]> {
  return (await listAll(bucket, OPS_PREFIX))
    .filter((info) => {
      const match = OPS_SNAPSHOT_KEY.exec(info.key);
      if (match === null) {
        return false;
      }
      const day = utcDay(`${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`);
      return !Number.isNaN(day) && (today - day) / DAY_MS > days;
    })
    .map((info) => info.key);
}

/** The `yyyy-mm` of the month `months` before the UTC month of `now`. */
function monthBefore(now: Date, months: number): string {
  const index = now.getUTCFullYear() * 12 + now.getUTCMonth() - months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

// The open marker of a batch, when its id is one a key builder accepts.
function openKeyOf(id: string): string[] {
  try {
    return [bucketKeys.aiBatchOpen(id)];
  } catch {
    return [];
  }
}

async function referencedHashes(bucket: DataBucket): Promise<ReadonlySet<string>> {
  const referenced = new Set<string>();
  for (const info of await listAll(bucket, bucketKeys.pagesPrefix())) {
    if (!info.key.endsWith('.ndjson.gz')) {
      continue;
    }
    const found = await bucket.getStream(info.key);
    if (found === null) {
      continue;
    }
    for await (const row of readNdjsonGz(found.body, PageIndexRowSchema)) {
      if (typeof row.raw_sha256 === 'string') referenced.add(row.raw_sha256);
      if (typeof row.text_sha256 === 'string') referenced.add(row.text_sha256);
    }
  }
  return referenced;
}

/**
 * The committees whose `raw/fec-filings/` objects the raw backfill has yet to consume, which the
 * 7-day backstop keeps (PIPE-money-raw rule 13): each committee with an entry in the backfill's
 * journal (read, its rows not yet in the stage output); while the backfill's recorded place
 * (`raw-progress.json`) lists committees pending, each of them; before the backfill has recorded
 * a place, each committee the raw stage output has not read for one of its cycles. A place or a
 * stage output that cannot be read keeps every object.
 */
async function rawBackfillKeeps(
  bucket: DataBucket,
  log: Logger,
): Promise<(committeeId: string) => boolean> {
  const all = () => true;
  const keep = new Set<string>();
  for (const info of await listAll(bucket, bucketKeys.rawBackfillPrefix())) {
    const id = RAW_BACKFILL_ENTRY.exec(info.key)?.[1];
    if (id !== undefined) {
      keep.add(id);
    }
  }
  let progress: z.infer<typeof RawProgressPendingSchema> | null;
  try {
    progress = await bucket.getJson(
      bucketKeys.fundingStateKey('raw-progress.json'),
      RawProgressPendingSchema,
    );
  } catch (error) {
    if (!(error instanceof BucketJsonError)) {
      throw error;
    }
    log.warn('housekeeping.raw_progress_unread', {});
    return all;
  }
  if (progress !== null) {
    for (const cycle of Object.values(progress.cycles)) {
      for (const id of cycle.pending) {
        keep.add(id);
      }
    }
    return (id) => keep.has(id);
  }
  // No place recorded yet: a committee is still to read while one of the output's cycles lacks it.
  try {
    const meta = await readStageMeta(bucket, RAW_STAGE, RAW_SCOPE);
    const cycles: Set<string>[] = [];
    for (const file of meta?.files ?? []) {
      if (!RAW_CHECKS_FILE.test(file.name)) {
        continue;
      }
      const read = new Set<string>();
      for await (const line of readStageRows(
        bucket,
        RAW_STAGE,
        RAW_SCOPE,
        file.name,
        RawCheckReadSchema,
      )) {
        if (RAW_READ_OUTCOMES.has(line.outcome)) {
          read.add(line.committeeId);
        }
      }
      cycles.push(read);
    }
    return (id) => keep.has(id) || cycles.some((read) => !read.has(id));
  } catch (error) {
    log.warn('housekeeping.raw_output_unread', {
      errorClass: error instanceof Error ? error.name : 'Error',
    });
    return all;
  }
}

/**
 * The cycles of `money_scopes` in the last published `money` bundle, read through
 * `bundles/index/money.json`; null when there is no published bundle or it cannot be read, so
 * nothing is deleted.
 */
async function publishedMoneyCycles(
  bucket: DataBucket,
  log: Logger,
): Promise<ReadonlySet<number> | null> {
  const pointer = await bucket.readIndexFile(MONEY_POINTER, KindPointerSchema);
  if (pointer === null) {
    return null;
  }
  try {
    const manifest = await bucket.getJson(pointer.manifest, KindManifestSchema);
    const entry = manifest?.files.find((file) => file.name === 'money_scopes');
    if (manifest === null || entry === undefined) {
      log.warn('housekeeping.money_scopes_unread', { version: pointer.version });
      return null;
    }
    const found = await bucket.getStream(bucketKeys.bundleFile(manifest.version, entry.path));
    if (found === null) {
      log.warn('housekeeping.money_scopes_unread', { version: pointer.version });
      return null;
    }
    const cycles = new Set<number>();
    for await (const row of readNdjsonGz(found.body, BMoneyScopeSchema)) {
      for (const cycle of row.cycles) {
        cycles.add(cycle);
      }
    }
    return cycles;
  } catch (error) {
    if (
      error instanceof BucketJsonError ||
      error instanceof z.ZodError ||
      error instanceof SyntaxError
    ) {
      log.warn('housekeeping.money_scopes_unread', { version: pointer.version });
      return null;
    }
    throw error;
  }
}

/** The saved-copy hashes the repository's decisions name (DATA-funding-platforms, DATA-funding-groups). */
function namedPageHashes(funding: FundingFiles): ReadonlySet<string> {
  const named = new Set<string>();
  for (const entry of funding.platforms) {
    if (entry.saved_copy_sha256 !== null) named.add(entry.saved_copy_sha256);
  }
  for (const group of funding.groups) {
    for (const member of group.members) {
      if (member.saved_copy_sha256 !== null) named.add(member.saved_copy_sha256);
    }
  }
  return named;
}

/**
 * The saved pages to delete, and the refreshed `pages-named.json`: a named copy is stamped today;
 * an unnamed one goes 400 days after its last naming, or after its LastModified when it was never
 * named.
 */
function expiredPages(
  pages: readonly ObjectInfo[],
  named: ReadonlySet<string>,
  previous: PagesNamed,
  today: number,
  todayText: string,
): { doomed: string[]; next: PagesNamed } {
  const doomed: string[] = [];
  const next: Record<string, string> = {};
  for (const info of pages) {
    const hash = PAGE_HASH.exec(info.key)?.[1];
    if (hash === undefined) {
      continue;
    }
    if (named.has(hash)) {
      next[info.key] = todayText;
      continue;
    }
    const last = previous[info.key];
    const from =
      last === undefined ? utcDay(info.lastModified.toISOString().slice(0, 10)) : utcDay(last);
    if ((today - from) / DAY_MS > PAGE_KEEP_DAYS) {
      doomed.push(info.key);
    } else if (last !== undefined) {
      next[info.key] = last;
    }
  }
  return { doomed, next };
}

/**
 * Deletes what has outlived its retention (PIPE-housekeeping): `raw/filings/` objects whose key
 * date is more than 400 days before today (the key's date, never LastModified, since the home
 * copy rewrites LastModified); `cache/raw/` and `cache/text/` objects older than 400 days that no
 * page index references; dataset editions beyond the two greatest and beyond the two greatest that
 * hold each file of the dataset (`supersededEditions`), but never a four-digit year
 * edition of a dataset whose editions are data years (`yearEditionDatasets`, D-1024), whose other
 * editions are kept by the same rule, and never one `datasets seed` stored (its edition record
 * says `seeded: true`); AI batches whose manifest is
 * more than 60 days old; AI ledger months before the month 24 months back, every file of the month
 * folder included; `raw/fec-filings/` objects whose LastModified is more than 7 days before `now`,
 * but never one of a committee the raw backfill has yet to consume (`rawBackfillKeeps`);
 * `funding-private/txn/` objects of a cycle not in `money_scopes.cycles` of the last published
 * `money` bundle (none without one), and `funding-private/categories/partials/` objects of such a
 * cycle the same way; `funding-private/categories/review/` samples more than 400 days old by
 * LastModified (never the classifier's queue); `funding-private/pages/` copies no decision names, 400 days
 * after their last naming, which `pipeline-state/funding/pages-named.json` records;
 * `funding-private/equal-treatment/` files more than 400 days old by LastModified; never a
 * `cache/` object the records keep set holds (`recordsKeepSet`), whatever its age; the daily
 * crawl's `pipeline-state/crawl/plan/` objects more than 30 days old and its
 * `pipeline-state/changes/` and `reports/crawl/` objects more than 400 days old, by their key's date
 * (PIPE-bucket-layout); the filings runs' `pipeline-state/filings/runs/` records more than 30 days
 * old by LastModified and their `reports/filings/` reports more than 400 days old by their key's
 * date (PIPE-bucket-layout); the browser collect runs' `pipeline-state/browser/collect-plans/` plans
 * more than 30 days old by LastModified; `reports/runs/` records more than 400 days old by their day folder and
 * dated `reports/ops/` snapshots more than 30 days old by their stamp; `fixtures-capture/` objects
 * more than 14 days old by LastModified (their keys carry a run id, not a date). Never a key under
 * `bundles/`, `assets/`, `reports/` (but `reports/crawl/`, `reports/runs/`, `reports/filings/` and
 * the dated snapshots; never `reports/ops/latest.json`), `field-reports/`, `pipeline-state/` (but
 * `pipeline-state/crawl/plan/`, `pipeline-state/changes/`, `pipeline-state/filings/runs/` and
 * `pipeline-state/browser/collect-plans/`), `owner-saves/`, `record-reports/` or `record-overrides/`. A dry-run bucket deletes nothing.
 */
export async function housekeeping(
  bucket: DataBucket,
  now: Date,
  log: Logger,
  opts: { readonly funding?: FundingFiles; readonly yearEditions?: ReadonlySet<string> } = {},
): Promise<HousekeepingReport> {
  const todayText = now.toISOString().slice(0, 10);
  const today = utcDay(todayText);
  // The records keep set is read first: a version-map row that fails its schema stops the run
  // before anything is deleted.
  const keep = await recordsKeepSet({ bucket, log });

  const rawFilings = (await listAll(bucket, bucketKeys.rawFilingsPrefix()))
    .filter((info) => {
      const parts = bucketKeyParts.rawFilings(info.key);
      return parts !== null && (today - utcDay(parts.date)) / DAY_MS > KEEP_DAYS;
    })
    .map((info) => info.key);

  const oldRawFec = (await listAll(bucket, bucketKeys.rawFecFilingsPrefix())).filter(
    (info) => now.getTime() - info.lastModified.getTime() > RAW_FEC_FILING_DAYS * DAY_MS,
  );
  // The backstop keeps what the raw backfill has yet to consume (PIPE-money-raw rule 13).
  const backfillKeeps = oldRawFec.length > 0 ? await rawBackfillKeeps(bucket, log) : () => false;
  const rawFecFilings: string[] = [];
  let rawFecKept = 0;
  for (const info of oldRawFec) {
    const id = RAW_FEC_COMMITTEE.exec(info.key)?.[1];
    if (id !== undefined && backfillKeeps(id)) {
      rawFecKept += 1;
    } else {
      rawFecFilings.push(info.key);
    }
  }

  const cacheObjects = [
    ...(await listAll(bucket, bucketKeys.rawCachePrefix())),
    ...(await listAll(bucket, bucketKeys.textCachePrefix())),
  ];
  const oldCache = cacheObjects.filter(
    (info) => now.getTime() - info.lastModified.getTime() > KEEP_DAYS * DAY_MS,
  );
  const referenced = oldCache.length > 0 ? await referencedHashes(bucket) : new Set<string>();
  const cache = oldCache
    .filter((info) => {
      const hash = bucketKeyParts.cacheHash(info.key);
      return hash !== null && !referenced.has(hash) && !isKept(info.key, keep);
    })
    .map((info) => info.key);

  const editions = new Map<string, Map<string, string[]>>();
  for (const info of await listAll(bucket, bucketKeys.datasetsRoot())) {
    const parts = bucketKeyParts.dataset(info.key);
    if (parts === null) {
      continue;
    }
    const byEdition = editions.get(parts.id) ?? new Map<string, string[]>();
    editions.set(parts.id, byEdition);
    const keys = byEdition.get(parts.edition) ?? [];
    byEdition.set(parts.edition, keys);
    keys.push(info.key);
  }
  const datasets: string[] = [];
  const yearKeyed = opts.yearEditions ?? yearEditionDatasets();
  let seededKept = 0;
  let fileKept = 0;
  for (const [id, byEdition] of editions) {
    // A data year's edition is the only copy of that year: every one is kept.
    const ranked = new Map<string, string[]>();
    for (const [edition, keys] of byEdition) {
      if (!(yearKeyed.has(id) && YEAR_EDITION.test(edition))) {
        const folder = `${bucketKeys.datasetsRoot()}${id}/${edition}/`;
        ranked.set(
          edition,
          keys.map((key) => key.slice(folder.length)),
        );
      }
    }
    const superseded = supersededEditions(ranked);
    fileKept += Math.max(0, ranked.size - KEEP_EDITIONS) - superseded.length;
    for (const edition of superseded) {
      if (await seededEdition(bucket, id, edition)) {
        seededKept += 1;
        continue;
      }
      appendAll(datasets, byEdition.get(edition) ?? []);
    }
  }
  log.info('housekeeping.file_editions_kept', { kept: fileKept });
  log.info('housekeeping.seeded_editions_kept', { kept: seededKept });

  const batchObjects = await listAll(bucket, bucketKeys.aiBatchesPrefix());
  const oldBatches = new Set(
    batchObjects
      .filter((info) => {
        const id = bucketKeyParts.aiBatchManifest(info.key);
        return id !== null && now.getTime() - info.lastModified.getTime() > AI_BATCH_DAYS * DAY_MS;
      })
      .map((info) => bucketKeyParts.aiBatchManifest(info.key) ?? ''),
  );
  const batchPrefixes = [...oldBatches].map((id) => `${bucketKeys.aiBatchesPrefix()}${id}/`);
  const openKeys = new Set([...oldBatches].flatMap((id) => openKeyOf(id)));
  const aiBatches = batchObjects
    .filter(
      (info) =>
        openKeys.has(info.key) || batchPrefixes.some((prefix) => info.key.startsWith(prefix)),
    )
    .map((info) => info.key);

  const cutoffMonth = monthBefore(now, AI_LEDGER_MONTHS);
  const aiLedger = (await listAll(bucket, bucketKeys.aiLedgerPrefix()))
    .filter((info) => {
      const month = bucketKeyParts.aiLedgerMonth(info.key);
      return month !== null && month < cutoffMonth;
    })
    .map((info) => info.key);

  const txnObjects = await listAll(bucket, MONEY_PREFIXES.txn);
  const partialObjects = await listAll(bucket, CATEGORY_PARTIALS_PREFIX);
  const cycles =
    txnObjects.length > 0 || partialObjects.length > 0
      ? await publishedMoneyCycles(bucket, log)
      : null;
  /** The keys whose cycle, read by `pattern`, is not a loaded cycle; none without a published bundle. */
  const unloaded = (objects: readonly ObjectInfo[], pattern: RegExp): string[] =>
    cycles === null
      ? []
      : objects
          .filter((info) => {
            const cycle = pattern.exec(info.key)?.[1];
            return cycle !== undefined && !cycles.has(Number(cycle));
          })
          .map((info) => info.key);
  const fundingTxn = unloaded(txnObjects, TXN_CYCLE);
  const categoryPartials = unloaded(partialObjects, CATEGORY_PARTIALS_CYCLE);
  const categoryReviews = (await listAll(bucket, CATEGORY_REVIEW_PREFIX))
    .filter(
      (info) =>
        CATEGORY_REVIEW_KEY.test(info.key) &&
        now.getTime() - info.lastModified.getTime() > CATEGORY_REVIEW_DAYS * DAY_MS,
    )
    .map((info) => info.key);

  const equalTreatment = (await listAll(bucket, RECORDS_PREFIXES.equalTreatment))
    .filter((info) => now.getTime() - info.lastModified.getTime() > EQUAL_TREATMENT_DAYS * DAY_MS)
    .map((info) => info.key);

  const fixtureCaptures = (await listAll(bucket, bucketKeys.fixtureCapturePrefix()))
    .filter((info) => now.getTime() - info.lastModified.getTime() > FIXTURE_CAPTURE_DAYS * DAY_MS)
    .map((info) => info.key);

  const pageObjects = await listAll(bucket, MONEY_PREFIXES.pages);
  const namedKey = bucketKeys.fundingStateKey('pages-named.json');
  const previous = (await bucket.readIndexFile(namedKey, PagesNamedSchema)) ?? {};
  const funding = opts.funding ?? loadFundingFiles(repoRoot());
  const pages = expiredPages(pageObjects, namedPageHashes(funding), previous, today, todayText);
  const fundingPages = pages.doomed;

  // The daily crawl's plans, change events and run reports, by the date in their keys.
  const crawlPlans = await olderThan(
    bucket,
    CRAWL_PLAN_PREFIX,
    CRAWL_PLAN_KEY,
    today,
    CRAWL_PLAN_DAYS,
  );
  const changeEvents = await olderThan(
    bucket,
    CHANGES_PREFIX,
    CHANGE_FILE_KEY,
    today,
    CHANGE_EVENT_DAYS,
  );
  const crawlReports = await olderThan(
    bucket,
    CRAWL_REPORTS_PREFIX,
    CRAWL_REPORT_KEY,
    today,
    CRAWL_REPORT_DAYS,
  );

  // The filings runs' records by LastModified, and their reports by the date in their keys
  // (PIPE-bucket-layout).
  const filingsRuns = (await listAll(bucket, FILINGS_RUNS_PREFIX))
    .filter(
      (info) =>
        FILINGS_RUN_KEY.test(info.key) &&
        now.getTime() - info.lastModified.getTime() > FILINGS_RUN_DAYS * DAY_MS,
    )
    .map((info) => info.key);
  const filingsReports = await olderThan(
    bucket,
    FILINGS_REPORTS_PREFIX,
    FILINGS_REPORT_KEY,
    today,
    FILINGS_REPORT_DAYS,
  );

  // The browser collect runs' plans by LastModified.
  const collectPlans = (await listAll(bucket, COLLECT_PLANS_PREFIX))
    .filter(
      (info) =>
        COLLECT_PLAN_KEY.test(info.key) &&
        now.getTime() - info.lastModified.getTime() > COLLECT_PLAN_DAYS * DAY_MS,
    )
    .map((info) => info.key);

  // The run records and dated ops snapshots (PIPE-run-records, PIPE-ops-snapshot); never
  // `reports/ops/latest.json`.
  const runRecords = await olderThan(
    bucket,
    RUN_RECORDS_PREFIX,
    RUN_RECORD_KEY,
    today,
    RUN_RECORD_DAYS,
  );
  const opsSnapshots = await oldSnapshots(bucket, today, OPS_SNAPSHOT_DAYS);

  const doomed = [
    ...rawFilings,
    ...rawFecFilings,
    ...cache,
    ...datasets,
    ...aiBatches,
    ...aiLedger,
    ...fundingTxn,
    ...categoryPartials,
    ...categoryReviews,
    ...fundingPages,
    ...equalTreatment,
    ...fixtureCaptures,
  ];
  if (doomed.some((key) => PROTECTED_PREFIXES.some((prefix) => key.startsWith(prefix)))) {
    throw new HousekeepingGuardError();
  }
  // The daily crawl's plans, change events and run reports, the filings runs' records and reports,
  // the browser collect runs' plans, the run records and the dated ops snapshots are the only keys under a protected prefix that housekeeping deletes
  // (PIPE-bucket-layout, D-945, D-986); each list holds only keys under its own prefix.
  for (const [prefix, keys] of [
    [CRAWL_PLAN_PREFIX, crawlPlans],
    [CHANGES_PREFIX, changeEvents],
    [CRAWL_REPORTS_PREFIX, crawlReports],
    [FILINGS_RUNS_PREFIX, filingsRuns],
    [FILINGS_REPORTS_PREFIX, filingsReports],
    [COLLECT_PLANS_PREFIX, collectPlans],
    [RUN_RECORDS_PREFIX, runRecords],
    [OPS_PREFIX, opsSnapshots],
  ] as const) {
    if (keys.some((key) => !key.startsWith(prefix) || key === bucketKeys.opsLatest())) {
      throw new HousekeepingGuardError();
    }
    appendAll(doomed, keys);
  }
  await bucket.delete(doomed);
  if (pageObjects.length > 0 || Object.keys(previous).length > 0) {
    await bucket.putJson(namedKey, pages.next, PagesNamedSchema);
  }
  // The prefixes are private: each is logged as its prefix and a count, never a key (INV-86).
  log.info('housekeeping.raw_fec_filings', {
    deleted: rawFecFilings.length,
    keptForBackfill: rawFecKept,
  });
  for (const [prefix, deleted] of [
    [MONEY_PREFIXES.txn, fundingTxn.length],
    [CATEGORY_PARTIALS_PREFIX, categoryPartials.length],
    [CATEGORY_REVIEW_PREFIX, categoryReviews.length],
    [MONEY_PREFIXES.pages, fundingPages.length],
    [RECORDS_PREFIXES.equalTreatment, equalTreatment.length],
  ] as const) {
    log.info('housekeeping.deleted', { prefix, deleted });
  }

  const report: HousekeepingReport = {
    dryRun: bucket.dryRun,
    rawFilings: rawFilings.length,
    rawFecFilings: rawFecFilings.length,
    cache: cache.length,
    datasets: datasets.length,
    aiBatches: aiBatches.length,
    aiLedger: aiLedger.length,
    crawlPlans: crawlPlans.length,
    changeEvents: changeEvents.length,
    crawlReports: crawlReports.length,
    filingsRuns: filingsRuns.length,
    filingsReports: filingsReports.length,
    collectPlans: collectPlans.length,
    runRecords: runRecords.length,
    opsSnapshots: opsSnapshots.length,
    fundingTxn: fundingTxn.length,
    fundingPages: fundingPages.length,
    categoryPartials: categoryPartials.length,
    categoryReviews: categoryReviews.length,
    equalTreatment: equalTreatment.length,
    fixtureCaptures: fixtureCaptures.length,
  };
  log.info('housekeeping.done', { ...report });
  return report;
}
