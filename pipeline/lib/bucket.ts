import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import type { CompletedPart, GetObjectCommandOutput, S3Client } from '@aws-sdk/client-s3';
import { OPS_JOB_ALARMS_KEY, OWNER_SAVE_FOLDER } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { NoticeRunIdSchema } from '@citizenrun/shared/kinds';
import { parseBodyKey } from '@citizenrun/shared/record';
import { createS3Client } from '@citizenrun/shared/storage';
import type { z } from 'zod';
import type { PipelineEnv } from '../env.ts';
import type { StageId } from './runner.ts';

export type BucketConfig = {
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
};

/** The pipeline's home bucket, from its environment (PIPE-bucket-layout). */
export function dataBucketConfig(env: PipelineEnv): BucketConfig {
  return {
    bucket: env.DATA_BUCKET,
    endpoint: env.DATA_ENDPOINT,
    region: env.DATA_REGION,
    accessKeyId: env.DATA_ACCESS_KEY_ID,
    secretAccessKey: env.DATA_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  };
}

export type ObjectInfo = { key: string; size: number; lastModified: Date };

export type DryRunCounts = ReadonlyMap<string, { objects: number; bytes: number }>;

/** Typed reads and writes of one bucket. Keys come from `bucketKeys`. */
export interface DataBucket {
  readonly name: string;
  /** True when every write method writes nothing and only counts. */
  readonly dryRun: boolean;
  getBytes(key: string): Promise<Uint8Array | null>;
  getStream(
    key: string,
  ): Promise<{ body: Readable; contentType: string | null; size: number } | null>;
  /** Throws BucketJsonError when the object exists but is not JSON or fails the schema. */
  getJson<T>(key: string, schema: z.ZodType<T>): Promise<T | null>;
  /** An index or total file: one that fails its schema reads as absent and logs `index_file.invalid`. */
  readIndexFile<T>(key: string, schema: z.ZodType<T>): Promise<T | null>;
  putBytes(
    key: string,
    body: Uint8Array,
    contentType: string,
  ): Promise<{ sha256: string; bytes: number }>;
  /** Validates `value` with `schema` before writing it. */
  putJson<T>(key: string, value: T, schema: z.ZodType<T>): Promise<void>;
  /** Streams `body` to the bucket, as a multipart upload with 16 MiB parts when it is larger than one part. */
  putStream(
    key: string,
    body: Readable,
    contentType: string,
  ): Promise<{ sha256: string; bytes: number }>;
  head(key: string): Promise<(ObjectInfo & { contentType: string | null }) | null>;
  list(prefix: string): AsyncIterable<ObjectInfo>;
  delete(keys: readonly string[]): Promise<void>;
  /** Copies `key` from `source` to the same key here, with its content type. */
  copyFrom(source: DataBucket, key: string): Promise<{ bytes: number }>;
  /** What a dry run would have written, per top-level prefix. Empty outside a dry run. */
  dryRunCounts(): DryRunCounts;
}

/** An object that exists but is not JSON or fails its schema. */
export class BucketJsonError extends Error {
  override readonly name = 'BucketJsonError';
  readonly objectKey: string;

  constructor(key: string) {
    super(`the object ${describeKey(key)} is not valid JSON of its schema`);
    this.objectKey = key;
  }
}

/** An object a copy needs that the source does not hold. */
export class BucketMissingError extends Error {
  override readonly name = 'BucketMissingError';
  readonly objectKey: string;

  constructor(key: string) {
    super(`the object ${describeKey(key)} does not exist`);
    this.objectKey = key;
  }
}

/** A delete the store refused for some keys. */
export class BucketDeleteError extends Error {
  override readonly name = 'BucketDeleteError';

  constructor(count: number) {
    super(`the store refused to delete ${String(count)} objects`);
  }
}

/** A key builder's input that is not of its form; a RangeError, as every key builder throws. */
export class BucketKeyError extends RangeError {
  override readonly name = 'BucketKeyError';
}

/**
 * True for a key under a private prefix: everything under `raw/` (`raw/filings/`,
 * `raw/fec-filings/`), `funding-private/` and `notices-private/`. Such a key is logged as its
 * prefix only (INV-86).
 */
export function isPrivateKey(key: string): boolean {
  return PRIVATE_ROOTS.some((root) => key.startsWith(root));
}

/** A key as a log line or an error may show it: a private key as its first two path segments and `/`. */
export function loggedKey(key: string): string {
  if (!isPrivateKey(key)) {
    return key;
  }
  const segments = key.split('/');
  return `${segments.slice(0, 2).join('/')}/`;
}

/** A key as it may appear in an error message: a private key is never written out in full. */
export function describeKey(key: string): string {
  return loggedKey(key);
}

/** The top-level prefix of a key, the part before its first `/`. */
export function topLevelPrefix(key: string): string {
  const slash = key.indexOf('/');
  return slash === -1 ? key : key.slice(0, slash);
}

// ---------------------------------------------------------------------------------------------
// Keys (PIPE-bucket-layout). No other module concatenates a key.

const RAW_ROOT = 'raw/';
const PRIVATE_ROOTS: readonly string[] = [RAW_ROOT, 'funding-private/', 'notices-private/'];

/** The prefixes of the funding pipeline (PIPE-bucket-layout); the first three are private (INV-86). */
export const MONEY_PREFIXES = {
  rawFilings: 'raw/fec-filings/',
  txn: 'funding-private/txn/',
  pages: 'funding-private/pages/',
  state: 'pipeline-state/funding/',
  reports: 'reports/funding/',
  recordReports: 'record-reports/',
  recordOverrides: 'record-overrides/',
} as const;

/** The files of `pipeline-state/funding/`, the dispute loop's and the workflow's state among them. */
export type FundingStateName =
  | 'conduits.json'
  | 'filings.ndjson.gz'
  | 'raw-progress.json'
  | 'status-cache.json'
  | 'link-queue.json'
  | 'last-bundle.json'
  | 'dispute-checks.json'
  | 'dispute-filings.json'
  | 'pages-named.json';

const FUNDING_STATE_NAMES: ReadonlySet<string> = new Set<FundingStateName>([
  'conduits.json',
  'filings.ndjson.gz',
  'raw-progress.json',
  'status-cache.json',
  'link-queue.json',
  'last-bundle.json',
  'dispute-checks.json',
  'dispute-filings.json',
  'pages-named.json',
]);
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const HOST_LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
const HOST = new RegExp(`^${HOST_LABEL}(\\.${HOST_LABEL})*$`);
const STATE = /^[A-Z]{2}$/;
/** A stage output's partition: a state code, or a local money scope `<ST>-<LOCAL>` (D-942). */
const PARTITION = /^[A-Z]{2}(-[A-Z0-9]{2,8})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const SHA256 = /^[0-9a-f]{64}$/;
const EXT = /^[a-z0-9]{1,10}$/;
const NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/;
const RUN_ID = /^[A-Za-z0-9-]{1,64}$/;
const STAGE = /^s\d{2}-[a-z]+(-[a-z]+)*$/;
const PASS = /^[A-Za-z0-9]{1,8}$/;
const BATCH_ID = /^[A-Za-z0-9_-]{1,100}$/;
const AI_RUN_ID = /^[A-Za-z0-9-]{1,60}$/;
const HHMMSS = /^([01]\d|2[0-3])[0-5]\d[0-5]\d$/;
const PART = /^[0-9]{1,10}$/;
const YEAR_END_PART = /^[0-9a-f]{1,16}$/;
const VERSION = /^(sample-)?\d{8}T\d{6}Z-[a-z]+$/;
const REL_PATH_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/;
const COMMITTEE_ID = /^C\d{8}$/;
const PAGE_EXT = /^(html|json)$/;
const ENTITY_KEY =
  /^(fec:C\d{8}|org:[a-z0-9]+(-[a-z0-9]+)*|state:[A-Z]{2}:[a-z0-9]+(-[a-z0-9]+)*)$/;
const LABEL_PASS = /^(LA|LB|S)$/;
const SPIKE_FILE = /^[a-z0-9][a-z0-9._-]{0,60}(\/[a-z0-9][a-z0-9._-]{0,60})?$/;
const RECORD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OPS_STAMP = /^\d{8}T\d{6}Z$/;
const SAVE_ID = /^(u-[0-9a-f-]{36}|f-[0-9a-f]{24})$/;
const SAVE_EXT = /^[a-z0-9]{1,8}$/;

function check(value: string, pattern: RegExp, what: string): string {
  if (!pattern.test(value)) {
    throw new BucketKeyError(`not a valid ${what}`);
  }
  return value;
}

function host(value: string): string {
  if (value.length > 253) {
    throw new BucketKeyError('not a valid host');
  }
  return check(value, HOST, 'host');
}

function date(value: string): string {
  check(value, DATE, 'date');
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new BucketKeyError('not a valid date');
  }
  return value;
}

const state = (value: string): string => check(value, STATE, 'state code');
const partition = (value: string): string => check(value, PARTITION, 'state code');
const sha = (value: string): string => check(value, SHA256, 'sha256');
const ext = (value: string): string => check(value, EXT, 'extension');
const name = (value: string): string => check(value, NAME, 'file name');
const runId = (value: string): string => check(value, RUN_ID, 'run id');
const stage = (value: StageId): string => check(value, STAGE, 'stage id');
const slug = (value: string): string => check(value, SLUG, 'id');
const month = (value: string): string => check(value, MONTH, 'month');
const batchId = (value: string): string => check(value, BATCH_ID, 'batch id');
const aiRunId = (value: string): string => check(value, AI_RUN_ID, 'run id');

function relPath(value: string): string {
  const segments = value.split('/');
  if (value.length > 300 || segments.some((segment) => !REL_PATH_SEGMENT.test(segment))) {
    throw new BucketKeyError('not a valid relative path');
  }
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new BucketKeyError('not a valid relative path');
  }
  return value;
}

function fileNumber(value: number): string {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new BucketKeyError('not a valid file number');
  }
  return String(value);
}

function cycle(value: number): string {
  if (!Number.isSafeInteger(value) || value < 1976 || value > 2100 || value % 2 !== 0) {
    throw new BucketKeyError('not a valid cycle');
  }
  return String(value);
}

const committee = (value: string): string => check(value, COMMITTEE_ID, 'committee id');

function spikeFile(value: string): string {
  check(value, SPIKE_FILE, 'report file');
  if (value.split('/').some((segment) => segment === '..')) {
    throw new BucketKeyError('not a valid report file');
  }
  return value;
}

function opsStamp(value: string): string {
  check(value, OPS_STAMP, 'snapshot stamp');
  const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(9, 11)}:${value.slice(11, 13)}:${value.slice(13, 15)}.000Z`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== iso) {
    throw new BucketKeyError('not a valid snapshot stamp');
  }
  return value;
}

const ownerFolder = (value: string): string =>
  check(value, OWNER_SAVE_FOLDER, 'owner-saves folder');
const saveId = (value: string): string => check(value, SAVE_ID, 'save id');

// A sidecar is `<save id>.meta.json`, which no extension of SAVE_EXT can reach, so a saved
// `.json` file keeps its own extension (PIPE-bucket-layout).
const saveExt = (value: string): string => check(value, SAVE_EXT, 'extension');

function filingName(hhmmss: string, part: string | undefined): string {
  check(hhmmss, HHMMSS, 'time');
  return part === undefined ? `${hhmmss}Z` : `${hhmmss}Z-${check(part, PART, 'part')}`;
}

/** One function per row of the bucket layout, each returning the exact key or prefix. */
export const bucketKeys = Object.freeze({
  dataset: (id: string, edition: string, file: string) =>
    `datasets/${slug(id)}/${name(edition)}/${name(file)}`,
  datasetPrefix: (id: string) => `datasets/${slug(id)}/`,
  robots: (h: string) => `cache/robots/${host(h)}.json`,
  rawCache: (sha256: string, extension: string) => `cache/raw/${sha(sha256)}.${ext(extension)}`,
  textCache: (textSha256: string) => `cache/text/${sha(textSha256)}.txt.gz`,
  hosts: () => 'pipeline-state/hosts.json',
  fetchQueuePrefix: () => 'pipeline-state/fetch-queue/',
  fetchQueue: (h: string) => `pipeline-state/fetch-queue/${host(h)}.json`,
  pages: (st: string) => `pipeline-state/pages/${state(st)}.ndjson.gz`,
  pagesSnapshot: (period: string, st: string) => {
    const valid = period.length === 7 ? month(period) : date(period);
    return `pipeline-state/pages-snapshots/${valid}/${state(st)}.ndjson.gz`;
  },
  bodyFailures: (st: string) => `pipeline-state/body-failures/${state(st)}.json`,
  slugs: (kind: 'offices' | 'people') => `pipeline-state/slugs/${kind}.json.gz`,
  aiQueue: () => 'pipeline-state/ai/queue.ndjson.gz',
  aiChangeCursor: (mode: 'daily' | 'urgent' = 'daily') =>
    mode === 'urgent'
      ? 'pipeline-state/ai/change-cursor-urgent.json'
      : 'pipeline-state/ai/change-cursor.json',
  fieldReportsProcessed: () => 'pipeline-state/field-reports/processed.json',
  stageOut: (s: StageId, st: string, file: string) =>
    `stage-out/${stage(s)}/${partition(st)}/${name(file)}`,
  stagePart: (s: StageId, st: string, file: string, run: string) =>
    `stage-out/${stage(s)}/${partition(st)}/${name(file)}.part-${runId(run)}`,
  stageMeta: (s: StageId, st: string) => `stage-out/${stage(s)}/${partition(st)}/_meta.json`,
  stageFailed: (s: StageId, st: string, run: string) =>
    `stage-out/${stage(s)}/${partition(st)}/_failed-${runId(run)}.json`,
  findings: (textSha256: string, pass: string) =>
    `extract/findings/${sha(textSha256)}/${check(pass, PASS, 'pass')}.json`,
  aiBatchManifest: (id: string) => `ai-batches/${batchId(id)}/manifest.json`,
  aiBatchResults: (id: string) => `ai-batches/${batchId(id)}/results.jsonl.gz`,
  aiBatchOpen: (id: string) => `ai-batches/open/${batchId(id)}.json`,
  aiLedgerRun: (m: string, run: string) => `ai-ledger/${month(m)}/pipeline/${runId(run)}.json`,
  aiLedgerStopped: (m: string) => `ai-ledger/${month(m)}/pipeline-stopped.json`,
  aiKeyResting: (m: string, key: 1 | 2) => `ai-ledger/${month(m)}/key-${String(key)}-resting.json`,
  aiPoolAlerts: (m: string) => `ai-ledger/${month(m)}/pool-alerts.json`,
  aiLedgerWorker: (m: string) => `ai-ledger/${month(m)}/worker.json`,
  aiLedgerTotal: (m: string) => `ai-ledger/${month(m)}/pipeline-total.json`,
  rawFilings: (
    st: string,
    d: string,
    source: string,
    hhmmss: string,
    extension: string,
    part?: string,
  ) =>
    `raw/filings/${state(st)}/${date(d)}/${slug(source)}/${filingName(hhmmss, part)}.${ext(extension)}`,
  rawFilingsSidecar: (st: string, d: string, source: string, hhmmss: string, part?: string) =>
    `raw/filings/${state(st)}/${date(d)}/${slug(source)}/${filingName(hhmmss, part)}.json`,
  rawYearEndPrefix: (st: string) => `raw/year-end/${state(st)}/`,
  rawYearEnd: (
    st: string,
    d: string,
    entry: string,
    hhmmss: string,
    extension: string,
    part: string,
  ) =>
    `raw/year-end/${state(st)}/${date(d)}/${slug(entry)}/${check(hhmmss, HHMMSS, 'hhmmss')}Z-${check(part, YEAR_END_PART, 'part')}.${ext(extension)}`,
  rawYearEndSidecar: (st: string, d: string, entry: string, hhmmss: string, part: string) =>
    `raw/year-end/${state(st)}/${date(d)}/${slug(entry)}/${check(hhmmss, HHMMSS, 'hhmmss')}Z-${check(part, YEAR_END_PART, 'part')}.meta.json`,
  yearEndIndex: (entry: string) => `pipeline-state/year-end/${slug(entry)}.json`,
  asset: (kind: 'photos' | 'forms', sha256: string, extension: string) =>
    `assets/${kind}/${sha(sha256)}.${ext(extension)}`,
  bundleFile: (version: string, path: string) =>
    `bundles/${check(version, VERSION, 'bundle version')}/${relPath(path)}`,
  pointer: (kind: 'full' | 'filings' | 'geometry') => `bundles/index/${kind}.json`,
  loaderInfo: () => 'bundles/index/loader.json',
  coverage: (version: string) =>
    `reports/coverage/${check(version, VERSION, 'bundle version')}.json`,
  /** One freshness report per day (PIPE-freshness). */
  freshnessReport: (d: string) => `reports/freshness/${date(d)}.json`,
  /** Dated weekly-sweep report for one shard (`discovered` or `county-docs`). */
  weeklySweepReport: (mode: 'discovered' | 'county-docs', d: string, shard: number) => {
    const modes: ReadonlySet<string> = new Set(['discovered', 'county-docs']);
    if (!modes.has(mode)) {
      throw new BucketKeyError('not a valid weekly-sweep mode');
    }
    if (!Number.isSafeInteger(shard) || shard < 0 || shard >= 7) {
      throw new BucketKeyError('not a valid weekly-sweep shard');
    }
    return `reports/weekly-sweep/${mode}/${date(d)}-shard-${String(shard)}.json`;
  },
  /** Latest weekly-sweep summary for one mode (`discovered` or `county-docs`). */
  weeklySweepLatest: (mode: 'discovered' | 'county-docs') => {
    const modes: ReadonlySet<string> = new Set(['discovered', 'county-docs']);
    if (!modes.has(mode)) {
      throw new BucketKeyError('not a valid weekly-sweep mode');
    }
    return `reports/weekly-sweep/${mode}/latest.json`;
  },
  /** Persisted county document-center walk snapshots for diffing and schedule tracking. */
  weeklySweepCountySnapshots: () => 'pipeline-state/weekly-sweep/county-doc-snapshots.json',
  /** The disagreements of a stage's last run for one state (ConflictRowSchema). */
  conflictsReport: (s: StageId, st: string) =>
    `reports/conflicts/${stage(s)}/${state(st)}.ndjson.gz`,
  /** Per-state public finance & employment detail rows emitted by s01-base. */
  publicDetail: (kind: 'finance' | 'employment', st: string) =>
    `reports/public-detail/${kind}/${state(st)}.ndjson.gz`,
  fieldReports: (d: string, exportId: string) =>
    `field-reports/${date(d)}/${runId(exportId)}.ndjson.gz`,
  formsManual: (st: string, sha256: string, extension: string) =>
    `forms/manual/${state(st)}/${sha(sha256)}.${ext(extension)}`,
  reachability: (d: string) => `pipeline-state/reachability/${date(d)}.json`,
  aiIncoming: (st: string, run: string) =>
    `pipeline-state/ai/incoming/${state(st)}/${runId(run)}.ndjson.gz`,
  aiCalibration: () => 'pipeline-state/ai/calibration.json',
  coopsUnresolved: () => 'pipeline-state/coops/unresolved-counties.json',
  formsState: (st: string) => `pipeline-state/forms/${state(st)}.json`,
  formsPlan: (planId: string) => `pipeline-state/forms/plans/${runId(planId)}.json`,
  formsCheckpoint: (st: string, planId: string) =>
    `pipeline-state/forms/checkpoints/${state(st)}/${runId(planId)}.json`,
  formsPublisherLease: (h: string) => `pipeline-state/forms/leases/${host(h)}.json`,
  snapshotPlan: (planId: string) => `pipeline-state/snapshots/plans/${runId(planId)}.json`,
  snapshotOutcome: (planId: string, source: string) =>
    `pipeline-state/snapshots/outcomes/${runId(planId)}/${slug(source)}.json`,
  snapshotOutcomePrefix: (planId: string) => `pipeline-state/snapshots/outcomes/${runId(planId)}/`,
  crawlQuarantine: (st: string) => `pipeline-state/crawl/quarantine/${state(st)}.json`,
  crawlDailyQuarantine: (shard: string) =>
    `pipeline-state/crawl/quarantine-daily/${name(shard)}.json`,
  bundleCutoffManifest: (version: string) =>
    `pipeline-state/bundle/cutoff/${check(version, VERSION, 'bundle version')}.json`,
  bundleCutoffLatest: () => 'pipeline-state/bundle/cutoff-latest.json',
  bundleEditionGuard: () => 'pipeline-state/bundle/edition-guard.json',
  bundleLateArrivals: (d: string) => `pipeline-state/bundle/late-arrivals/${date(d)}.json`,
  editionReadback: (version: string) =>
    `reports/readback/${check(version, VERSION, 'bundle version')}.json`,
  editionReadbackLatest: () => 'reports/readback/latest.json',
  filingsAttempts: () => 'pipeline-state/filings/attempts.json',
  filingsPublished: () => 'pipeline-state/filings/published.json',
  filingsLastRead: (source: string) => `pipeline-state/filings/${slug(source)}.last-read.json`,
  filingsParts: (source: string) => `pipeline-state/filings/${slug(source)}.parts.json`,
  resultsState: (st: string, d: string) => `pipeline-state/results/${state(st)}/${date(d)}.json.gz`,
  aiBatchPending: (run: string, n: number) => {
    if (!Number.isInteger(n) || n < 0) {
      throw new BucketKeyError('not a valid batch number');
    }
    return `ai-batches/pending-${runId(run)}-${String(n)}/manifest.json`;
  },
  calibrationReport: (id: string) => `reports/calibration/${batchId(id)}.json`,
  /** One crawl run's queue entries for a state; only the AI commands merge them (PIPE-ai-runner). */
  aiQueueIncoming: (st: string, run: string) =>
    `pipeline-state/ai/incoming/${state(st)}/${aiRunId(run)}.ndjson.gz`,
  /** A batch's manifest written before the batch exists (D-284); `n` counts the run's batches from 1. */
  aiBatchPendingManifest: (run: string, n: number) => {
    if (!Number.isSafeInteger(n) || n < 1) {
      throw new BucketKeyError('not a valid batch number');
    }
    return `ai-batches/pending-${aiRunId(run)}-${String(n)}/manifest.json`;
  },
  calibrationPointer: () => 'pipeline-state/ai/calibration.json',
  /** A raw `.fec` filing while it is parsed; private (INV-86). */
  rawFecFiling: (committeeId: string, n: number) =>
    `raw/fec-filings/${check(committeeId, COMMITTEE_ID, 'committee id')}/${fileNumber(n)}.fec`,
  /** The transaction ids behind one giver's earmarked rows to one recipient; private (INV-86). */
  txnKey: (cy: number, recipientCommitteeId: string, committeeId: string) =>
    `${MONEY_PREFIXES.txn}${cycle(cy)}/${committee(recipientCommitteeId)}/${committee(committeeId)}.ndjson.gz`,
  /** A saved copy of a committee's own page behind a quote; private (INV-86). */
  savedPageKey: (entityKey: string, sha256: string, extension: 'html' | 'json') =>
    `${MONEY_PREFIXES.pages}${check(entityKey, ENTITY_KEY, 'entity key')}/${sha(sha256)}.${check(extension, PAGE_EXT, 'extension')}`,
  fundingStateKey: (file: FundingStateName) => {
    if (!FUNDING_STATE_NAMES.has(file)) {
      throw new BucketKeyError('not a funding state file');
    }
    return `${MONEY_PREFIXES.state}${file}`;
  },
  /** A filing's header read once and cached, because a file number never changes. */
  filingHeaderKey: (n: number) => `${MONEY_PREFIXES.state}filing-headers/${fileNumber(n)}.json`,
  // Header-only proof for a legacy entry whose parser dropped the filing type.
  filingFormProofKey: (n: number) =>
    `${MONEY_PREFIXES.state}filing-form-proofs/${fileNumber(n)}.json`,
  /** One committee a raw backfill has read and not yet written to its stage output (rule 13). */
  rawBackfillEntry: (committeeId: string) =>
    `${MONEY_PREFIXES.state}raw-backfill/${committee(committeeId)}.json`,
  rawBackfillPrefix: () => `${MONEY_PREFIXES.state}raw-backfill/`,
  fundingReportKey: (version: string, path: string) =>
    `${MONEY_PREFIXES.reports}${check(version, VERSION, 'version')}/${relPath(path)}`,
  labelsQueue: () => 'pipeline-state/ai/labels-queue.ndjson.gz',
  labelFindings: (textSha256: string, pass: 'LA' | 'LB' | 'S') =>
    `labels/findings/${sha(textSha256)}/${check(pass, LABEL_PASS, 'pass')}.json`,
  spikeReport: (run: string, file: string) => `reports/spike-22/${runId(run)}/${spikeFile(file)}`,
  aiLabelsTotal: (m: string) => `ai-ledger/${month(m)}/labels-total.json`,
  aiLabelsStopped: (m: string) => `ai-ledger/${month(m)}/labels-stopped.json`,
  /** One pipeline command's run record (PIPE-run-records), under the UTC day it started. */
  runRecord: (d: string, recordId: string) =>
    `reports/runs/${date(d)}/${check(recordId, RECORD_ID, 'record id')}.json`,
  /** One dated ops snapshot (PIPE-ops-snapshot); the stamp is `YYYYMMDDTHHMMSSZ`. */
  opsSnapshot: (stamp: string) => `reports/ops/${opsStamp(stamp)}.json`,
  /** The newest ops snapshot, written after the dated one. */
  opsLatest: () => 'reports/ops/latest.json',
  /** The newest workflow job-alarm and full-edition age report for operator alerting. */
  opsJobAlarms: () => OPS_JOB_ALARMS_KEY,
  /** A file the owner saved by hand, byte for byte (PIPE-owner-saves); private. */
  ownerSave: (folder: string, id: string, extension: string) =>
    `owner-saves/${ownerFolder(folder)}/${saveId(id)}.${saveExt(extension)}`,
  /** The sidecar of an owner-saved file (OwnerSaveSidecarSchema). */
  ownerSaveSidecar: (folder: string, id: string) =>
    `owner-saves/${ownerFolder(folder)}/${saveId(id)}.meta.json`,
  ownerSavesIndex: () => 'pipeline-state/owner-saves/index.json',
  /** Each host's collection mode and strikes (PIPE-host-registry, D-1005). */
  citationPage: (urlSha: string) => `pipeline-state/browser/citations/${sha(urlSha)}.json`,
  browserHostModes: () => 'pipeline-state/browser/host-modes.json',
  /** One day's browser probe report. */
  browserProbe: (d: string) => `pipeline-state/browser/probe/${date(d)}.json`,
  /** One run's provenance rows of rendered pages and downloads (PIPE-browser). */
  browserManifest: (run: string) => `pipeline-state/browser/manifests/${runId(run)}.ndjson.gz`,
  /** Parallel collectors share a plan id. Each writes only its own zero-based shard. */
  browserManifestParts: (run: string) => `pipeline-state/browser/manifests/${runId(run)}/`,
  browserManifestPart: (run: string, shard: number) => {
    if (!Number.isSafeInteger(shard) || shard < 0) {
      throw new BucketKeyError('not a valid browser shard');
    }
    return `${bucketKeys.browserManifestParts(run)}${String(shard)}.ndjson.gz`;
  },
  /** A collected copy for an authoring stage or a dataset reader; the stamp is `YYYYMMDDTHHMMSSZ`. */
  collected: (sourceId: string, stamp: string, extension: string) =>
    `collected/${slug(sourceId)}/${opsStamp(stamp)}.${ext(extension)}`,
  /** The manifest row of a collected copy, as its sidecar. */
  collectedMeta: (sourceId: string, stamp: string) =>
    `collected/${slug(sourceId)}/${opsStamp(stamp)}.meta.json`,
  /** A probe capture, deleted after 14 days by housekeeping. */
  fixtureCapture: (run: string, sha256: string, extension: string) =>
    `fixtures-capture/${runId(run)}/${sha(sha256)}.${ext(extension)}`,
  /** The Corpus Law calls of one month (D-1005). */
  corpusLawLedger: (m: string) => `pipeline-state/corpus-law/${month(m)}.json`,
  corpusLawPause: (m: string) => `pipeline-state/corpus-law/paused/${month(m)}.json`,
  /** Exa discovery cache, budget ledger, audit trail, stop-file, pilot reports, and leads. */
  exaCache: (sha256: string) => `cache/exa/v1/${sha(sha256)}.json`,
  exaLedger: (m: string) => `pipeline-state/exa/ledger/${month(m)}.json`,
  exaRun: (m: string, run: string) => `pipeline-state/exa/runs/${month(m)}/${runId(run)}.json`,
  exaStopped: (m: string) => `pipeline-state/exa/stopped/${month(m)}.json`,
  exaPilotReport: (run: string) => `reports/exa-pilot/${runId(run)}.json`,
  exaLeads: (run: string) => `pipeline-state/exa/leads/${runId(run)}.json`,
  /** The coverage difference between two bundle versions. */
  coverageDiff: (before: string, after: string) =>
    `reports/coverage-diff/${check(before, VERSION, 'bundle version')}..${check(after, VERSION, 'bundle version')}.json`,

  // Listing prefixes.
  runRecordsPrefix: (d?: string) =>
    d === undefined ? 'reports/runs/' : `reports/runs/${date(d)}/`,
  opsPrefix: () => 'reports/ops/',
  ownerSavesPrefix: () => 'owner-saves/',
  collectedPrefix: (sourceId?: string) =>
    sourceId === undefined ? 'collected/' : `collected/${slug(sourceId)}/`,
  fixtureCapturePrefix: () => 'fixtures-capture/',
  rawFilingsPrefix: (st?: string) =>
    st === undefined ? 'raw/filings/' : `raw/filings/${state(st)}/`,
  rawFecFilingsPrefix: () => 'raw/fec-filings/',
  spikeReportPrefix: () => 'reports/spike-22/',
  rawCachePrefix: () => 'cache/raw/',
  textCachePrefix: () => 'cache/text/',
  datasetsRoot: () => 'datasets/',
  pagesPrefix: () => 'pipeline-state/pages/',
  aiBatchesPrefix: () => 'ai-batches/',
  aiLedgerPrefix: () => 'ai-ledger/',
  aiQueueIncomingPrefix: (st?: string) =>
    st === undefined ? 'pipeline-state/ai/incoming/' : `pipeline-state/ai/incoming/${state(st)}/`,
  aiBatchPendingPrefix: () => 'ai-batches/pending-',
  aiBatchOpenPrefix: () => 'ai-batches/open/',
  aiLedgerRunPrefix: (m: string) => `ai-ledger/${month(m)}/pipeline/`,
  stageOutPrefix: (s: StageId, st: string) => `stage-out/${stage(s)}/${partition(st)}/`,
  bundlesPrefix: () => 'bundles/',
  bundlesIndexPrefix: () => 'bundles/index/',
  assetsPrefix: () => 'assets/',
  reportsPrefix: () => 'reports/',
  fieldReportsPrefix: () => 'field-reports/',
  mlPrefix: () => 'ml/',
  modelsPrefix: () => 'models/',
});

// ---------------------------------------------------------------------------------------------
// The records prefixes (PIPE-bucket-layout's dated paragraph). `notices-private/` and
// `funding-private/` are private (INV-86): `isPrivateKey` is true for both.

/** The prefixes the records stages and the notice runs write. */
export const RECORDS_PREFIXES = {
  state: 'pipeline-state/records/',
  findings: 'labels/findings/',
  reports: 'reports/records/',
  audit: 'reports/records/audit/',
  noticesPrivate: 'notices-private/',
  equalTreatment: 'funding-private/equal-treatment/',
} as const;

/** The single files of `pipeline-state/records/`. */
export type RecordsStateName =
  'labels-published.ndjson.gz' | 'dump-cursor.json' | 'own-words-pages.ndjson.gz';

const RECORDS_STATE_NAMES: ReadonlySet<string> = new Set<RecordsStateName>([
  'labels-published.ndjson.gz',
  'dump-cursor.json',
  'own-words-pages.ndjson.gz',
]);
const NOTICE_KINDS: ReadonlySet<string> = new Set(['body_go_live', 'committee_listed']);
const AUDIT_RUN_ID = /^[0-9a-f-]{36}$/;
// A `monthly` draw's folder stands in for its run id (PIPE-records-audit).
const AUDIT_MONTHLY = /^monthly-(\d{4}-\d{2}-\d{2})$/;

function recordsBody(value: string): string {
  if (parseBodyKey(value) === null) {
    throw new BucketKeyError('not a valid body key');
  }
  return value;
}

/** `pipeline-state/records/<name>`. */
export function recordsStateKey(name: RecordsStateName): string {
  if (!RECORDS_STATE_NAMES.has(name)) {
    throw new BucketKeyError('not a records state file');
  }
  return `${RECORDS_PREFIXES.state}${name}`;
}

/** `pipeline-state/records/version-map/`, the folder of every body's version map. */
export function versionMapPrefix(): string {
  return `${RECORDS_PREFIXES.state}version-map/`;
}

/** `pipeline-state/records/version-map/<body>.ndjson.gz`. */
export function versionMapKey(bodyKey: string): string {
  return `${versionMapPrefix()}${recordsBody(bodyKey)}.ndjson.gz`;
}

/** `pipeline-state/records/selection/<body>.ndjson.gz`. */
export function selectionKey(bodyKey: string): string {
  return `${RECORDS_PREFIXES.state}selection/${recordsBody(bodyKey)}.ndjson.gz`;
}

/** `reports/records/<version>/<relPath>`. */
export function recordsReportKey(version: string, relPathValue: string): string {
  return `${RECORDS_PREFIXES.reports}${check(version, VERSION, 'bundle version')}/${relPath(relPathValue)}`;
}

/** `reports/records/audit/<body|fairness>/<run id>/<relPath>`; a monthly draw's folder is `monthly-<YYYY-MM-DD>`. */
export function recordsAuditKey(target: string, runIdValue: string, relPathValue: string): string {
  const folder = target === 'fairness' ? target : recordsBody(target);
  const monthly = AUDIT_MONTHLY.exec(runIdValue)?.[1];
  if (monthly !== undefined) {
    date(monthly);
  } else {
    check(runIdValue, AUDIT_RUN_ID, 'audit run id');
  }
  return `${RECORDS_PREFIXES.audit}${folder}/${runIdValue}/${relPath(relPathValue)}`;
}

/** `notices-private/<kind>/<run id>.ndjson.gz`; private (INV-86, D-588). */
export function noticeListKey(
  kind: 'body_go_live' | 'committee_listed',
  runIdValue: string,
): string {
  if (!NOTICE_KINDS.has(kind)) {
    throw new BucketKeyError('not a notice kind');
  }
  if (!NoticeRunIdSchema.safeParse(runIdValue).success) {
    throw new BucketKeyError('not a valid notice run id');
  }
  opsStamp(runIdValue);
  return `${RECORDS_PREFIXES.noticesPrivate}${kind}/${runIdValue}.ndjson.gz`;
}

/**
 * `funding-private/txn/<cycle>/<recipient committee>/form3l.ndjson.gz`: one line per Form 3L file
 * of that recipient read (PIPE-money-3l); private (INV-86), because a file's count of individual
 * lobbyists may be under five.
 */
export function form3lCacheKey(cycleValue: number, recipientCommitteeId: string): string {
  return `${MONEY_PREFIXES.txn}${cycle(cycleValue)}/${committee(recipientCommitteeId)}/form3l.ndjson.gz`;
}

/** `funding-private/equal-treatment/<version>.json`; private (INV-86). */
export function equalTreatmentKey(version: string): string {
  return `${RECORDS_PREFIXES.equalTreatment}${check(version, VERSION, 'bundle version')}.json`;
}

/** Reads the parts of a key back, for the callers that list a prefix and decide per key. */
export const bucketKeyParts = Object.freeze({
  /** `raw/filings/<ST>/<YYYY-MM-DD>/...`: the state and the key's date. */
  rawFilings(key: string): { state: string; date: string } | null {
    const match = /^raw\/filings\/([A-Z]{2})\/(\d{4}-\d{2}-\d{2})\//.exec(key);
    return match?.[1] === undefined || match[2] === undefined
      ? null
      : { state: match[1], date: match[2] };
  },
  /** `datasets/<id>/<edition>/<file>`: the dataset id and the edition. */
  dataset(key: string): { id: string; edition: string } | null {
    const match = /^datasets\/([^/]+)\/([^/]+)\/./.exec(key);
    return match?.[1] === undefined || match[2] === undefined
      ? null
      : { id: match[1], edition: match[2] };
  },
  /** `cache/raw/<sha256>.<ext>` and `cache/text/<sha256>.txt.gz`: the content hash. */
  cacheHash(key: string): string | null {
    const match =
      /^cache\/(?:raw\/([0-9a-f]{64})\.[a-z0-9]{1,10}|text\/([0-9a-f]{64})\.txt\.gz)$/.exec(key);
    return match === null ? null : (match[1] ?? match[2] ?? null);
  },
  /** `ai-batches/<id>/manifest.json`: the batch id. */
  aiBatchManifest(key: string): string | null {
    const match = /^ai-batches\/([^/]+)\/manifest\.json$/.exec(key);
    return match?.[1] === undefined || match[1] === 'open' ? null : match[1];
  },
  /** `ai-ledger/<yyyy-mm>/...`: the month. */
  aiLedgerMonth(key: string): string | null {
    const match = /^ai-ledger\/(\d{4}-(?:0[1-9]|1[0-2]))\//.exec(key);
    return match?.[1] ?? null;
  },
  /** `bundles/<version>/manifest.json`: the version. */
  bundleManifest(key: string): string | null {
    const match = /^bundles\/((?:sample-)?\d{8}T\d{6}Z-[a-z]+)\/manifest\.json$/.exec(key);
    return match?.[1] ?? null;
  },
});

// ---------------------------------------------------------------------------------------------
// The S3 bucket

/** 16 MiB: the largest body sent in one PutObject, and the size of every multipart part but the last. */
export const PART_SIZE = 16 * 1024 * 1024;
const DELETE_BATCH = 1000;

function errorName(err: unknown): string | null {
  return err instanceof Error ? err.name : null;
}

/** The HTTP status of a store error, or null when the error carries none. */
export function storeHttpStatus(err: unknown): number | null {
  if (typeof err !== 'object' || err === null || !('$metadata' in err)) {
    return null;
  }
  const metadata: unknown = err.$metadata;
  if (typeof metadata !== 'object' || metadata === null || !('httpStatusCode' in metadata)) {
    return null;
  }
  return typeof metadata.httpStatusCode === 'number' ? metadata.httpStatusCode : null;
}

function isNotFound(err: unknown): boolean {
  const errName = errorName(err);
  return errName === 'NoSuchKey' || errName === 'NotFound' || storeHttpStatus(err) === 404;
}

/** Tries of one store call when it fails with an answer a later try may clear. */
export const STORE_ATTEMPTS = 4;
const STORE_RETRY_BASE_MS = 500;
/** How long a body read waits for the store's next bytes before it is read on from there. */
const READ_STALL_MS = 60_000;

/**
 * True for a store answer a later try may clear: status 408 or 499 or the code `RequestCanceled`,
 * which Railway's store (Tigris) gives now and then and the SDK does not retry, or a server error the
 * SDK's own retries did not clear (501 aside). A 404 or any other client error is final.
 */
export function isRetryableStoreError(err: unknown): boolean {
  const status = storeHttpStatus(err);
  return (
    errorName(err) === 'RequestCanceled' ||
    status === 408 ||
    status === 499 ||
    (status !== null && status >= 500 && status !== 501)
  );
}

/**
 * Runs one store call, again after 0.5, 1 and 2 seconds while it fails with a retryable answer.
 * Every body the bucket sends is a buffer, so a call can be sent again as it is.
 */
export async function withStoreRetry<T>(
  call: () => Promise<T>,
  sleep: (ms: number) => Promise<unknown> = delay,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await call();
    } catch (error) {
      if (attempt >= STORE_ATTEMPTS || !isRetryableStoreError(error)) {
        throw error;
      }
      await sleep(STORE_RETRY_BASE_MS * 2 ** (attempt - 1));
    }
  }
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function collect(body: Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Buffer | string>) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const all = Buffer.concat(chunks);
  return new Uint8Array(all.buffer, all.byteOffset, all.byteLength);
}

function parseJsonBytes<T>(key: string, bytes: Uint8Array, schema: z.ZodType<T>): T {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new BucketJsonError(key);
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new BucketJsonError(key);
  }
  return result.data;
}

/**
 * The parts of a DataBucket that are the same for every store: JSON reads and writes, the
 * index-file rule and the copy. `createDataBucket` and the test harness's memory bucket share them.
 */
export function withCommonMethods(
  base: Omit<DataBucket, 'getBytes' | 'getJson' | 'readIndexFile' | 'putJson' | 'copyFrom'>,
  log: Logger,
): DataBucket {
  const bucket: DataBucket = {
    ...base,
    async getBytes(key) {
      const found = await base.getStream(key);
      return found === null ? null : collect(found.body);
    },
    async getJson(key, schema) {
      const bytes = await bucket.getBytes(key);
      return bytes === null ? null : parseJsonBytes(key, bytes, schema);
    },
    async readIndexFile(key, schema) {
      try {
        return await bucket.getJson(key, schema);
      } catch (error) {
        if (error instanceof BucketJsonError) {
          log.warn('index_file.invalid', { objectKey: loggedKey(key) });
          return null;
        }
        throw error;
      }
    },
    async putJson(key, value, schema) {
      schema.parse(value);
      await base.putBytes(key, Buffer.from(JSON.stringify(value)), 'application/json');
    },
    async delete(keys) {
      await base.delete(keys);
      if (base.dryRun) {
        return;
      }
      // One line per logged key: the private keys of a prefix collapse into one line (INV-86).
      const counts = new Map<string, number>();
      for (const key of keys) {
        const shown = loggedKey(key);
        counts.set(shown, (counts.get(shown) ?? 0) + 1);
      }
      for (const [objectKey, count] of counts) {
        log.debug('bucket.deleted', { objectKey, count });
      }
    },
    async copyFrom(source, key) {
      const found = await source.getStream(key);
      if (found === null) {
        throw new BucketMissingError(key);
      }
      const written = await base.putStream(
        key,
        found.body,
        found.contentType ?? 'application/octet-stream',
      );
      return { bytes: written.bytes };
    },
  };
  return bucket;
}

/** The prefix of fetched pages a dry run keeps in memory so that it can read them back. */
const DRY_RUN_PAGE_PREFIX = 'cache/';

/** A dry-run counter: every write adds its key's top-level prefix, one object and its bytes. */
export function dryRunCounter(): {
  counts: DryRunCounts;
  add(key: string, bytes: number): void;
} {
  const counts = new Map<string, { objects: number; bytes: number }>();
  return {
    counts,
    add(key, bytes) {
      const prefix = topLevelPrefix(key);
      const current = counts.get(prefix) ?? { objects: 0, bytes: 0 };
      counts.set(prefix, { objects: current.objects + 1, bytes: current.bytes + bytes });
    },
  };
}

async function hashStream(body: Readable): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of body as AsyncIterable<Buffer | string>) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    hash.update(buffer);
    bytes += buffer.length;
  }
  return { sha256: hash.digest('hex'), bytes };
}

async function multipartOrSingle(
  client: S3Client,
  bucket: string,
  key: string,
  body: Readable,
  contentType: string,
): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash('sha256');
  let bytes = 0;
  let pending: Buffer[] = [];
  let pendingLength = 0;
  const upload: { id: string | null } = { id: null };
  const parts: CompletedPart[] = [];

  const uploadPart = async (part: Buffer): Promise<void> => {
    if (upload.id === null) {
      const created = await withStoreRetry(() =>
        client.send(
          new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: contentType }),
        ),
      );
      if (created.UploadId === undefined) {
        throw new Error('the store gave no upload id');
      }
      upload.id = created.UploadId;
    }
    const partNumber = parts.length + 1;
    const uploadId = upload.id;
    const result = await withStoreRetry(() =>
      client.send(
        new UploadPartCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
          PartNumber: partNumber,
          Body: part,
          ContentLength: part.length,
        }),
      ),
    );
    parts.push({ PartNumber: partNumber, ETag: result.ETag });
  };

  try {
    for await (const chunk of body as AsyncIterable<Buffer | string>) {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      hash.update(buffer);
      bytes += buffer.length;
      pending.push(buffer);
      pendingLength += buffer.length;
      // A part is cut only once more than one part's bytes are known, so a body of exactly
      // 16 MiB goes in one PutObject.
      while (pendingLength > PART_SIZE) {
        const joined = Buffer.concat(pending);
        await uploadPart(joined.subarray(0, PART_SIZE));
        const rest = joined.subarray(PART_SIZE);
        pending = [rest];
        pendingLength = rest.length;
      }
    }
    const last = Buffer.concat(pending);
    if (upload.id === null) {
      await withStoreRetry(() =>
        client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: last,
            ContentType: contentType,
            ContentLength: last.length,
          }),
        ),
      );
    } else {
      await uploadPart(last);
      const uploadId = upload.id;
      await withStoreRetry(() =>
        client.send(
          new CompleteMultipartUploadCommand({
            Bucket: bucket,
            Key: key,
            UploadId: uploadId,
            MultipartUpload: { Parts: parts },
          }),
        ),
      );
    }
  } catch (error) {
    if (upload.id !== null) {
      await client
        .send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: upload.id }))
        .catch(() => undefined);
    }
    body.destroy();
    throw error;
  }
  return { sha256: hash.digest('hex'), bytes };
}

// In Node the SDK's GetObject body is a Readable (an IncomingMessage with the SDK's helpers).
function toReadable(body: unknown): Readable {
  if (body instanceof Readable) {
    return body;
  }
  throw new Error('the store returned a body that is not a stream');
}

// The SDK resolves a GET when headers arrive. A reset while a consumer reads
// the body happens later, outside withStoreRetry. Only join two responses when
// the store proves that the next byte belongs to exactly the original object.
function interruptedRead(error: unknown): boolean {
  if (!(error instanceof Error) || !('code' in error)) return false;
  return (
    error.code === 'ECONNRESET' ||
    error.code === 'ERR_STREAM_PREMATURE_CLOSE' ||
    error.code === 'ETIMEDOUT'
  );
}

/**
 * The next bytes of a body, or its end. A connection can stay open while no byte arrives: after
 * `stallMs` the body is closed with a timeout, which `storeBody` resumes from as from a reset. Only
 * the wait for the store is timed, never the time a reader takes over the bytes it has.
 */
async function nextBytes(
  source: Readable,
  parts: AsyncIterator<Buffer>,
  stallMs: number,
): Promise<IteratorResult<Buffer>> {
  const stalled = setTimeout(() => {
    source.destroy(Object.assign(new Error('the store sent no bytes'), { code: 'ETIMEDOUT' }));
  }, stallMs);
  try {
    return await parts.next();
  } finally {
    clearTimeout(stalled);
  }
}

function storeBody(
  first: GetObjectCommandOutput,
  attempts: number,
  client: S3Client,
  bucket: string,
  key: string,
  log: Logger,
  stallMs: number,
): Readable {
  let source = toReadable(first.Body);
  const tag = first.ETag;
  const length = first.ContentLength;
  if (
    first.$metadata.httpStatusCode !== 200 ||
    first.ContentRange !== undefined ||
    typeof tag !== 'string' ||
    !/^"[!#-~]+"$/.test(tag) ||
    length === undefined ||
    !Number.isSafeInteger(length) ||
    length <= 0 ||
    attempts >= STORE_ATTEMPTS
  ) {
    return source;
  }

  const controller = new AbortController();
  const { signal } = controller;
  // A server may reset after sending headers but before the first consumer
  // read. The async iterator still surfaces the stream's stored error.
  source.once('error', () => undefined);

  async function* read(size: number, etag: string): AsyncGenerator<Buffer> {
    let offset = 0;
    let tries = attempts;
    for (;;) {
      try {
        if (tries > attempts) {
          const response = await client.send(
            new GetObjectCommand({
              Bucket: bucket,
              Key: key,
              IfMatch: etag,
              Range: `bytes=${String(offset)}-`,
              ...(first.VersionId !== undefined ? { VersionId: first.VersionId } : {}),
            }),
            { abortSignal: signal },
          );
          source = toReadable(response.Body);
          source.once('error', () => undefined);
          if (
            signal.aborted ||
            response.$metadata.httpStatusCode !== 206 ||
            response.ETag !== etag ||
            response.VersionId !== first.VersionId ||
            response.ContentLength !== size - offset ||
            response.ContentRange !== `bytes ${String(offset)}-${String(size - 1)}/${String(size)}`
          ) {
            source.destroy();
            throw new Error('store could not verify the remainder of an interrupted read');
          }
        }
        const parts = (source as AsyncIterable<Buffer>)[Symbol.asyncIterator]();
        for (;;) {
          const next = await nextBytes(source, parts, stallMs);
          if (next.done === true) break;
          offset += next.value.byteLength;
          if (offset > size) throw new Error('store body exceeded its declared length');
          yield next.value;
        }
        if (offset !== size) throw new Error('store body ended before its declared length');
        return;
      } catch (error) {
        if (
          signal.aborted ||
          offset >= size ||
          tries >= STORE_ATTEMPTS ||
          !(interruptedRead(error) || isRetryableStoreError(error))
        )
          throw error;
        source.destroy();
        log.warn('bucket.read_interrupted', { attempt: tries, receivedBytes: offset });
        await delay(STORE_RETRY_BASE_MS * 2 ** (tries - 1), undefined, { signal });
        tries++;
      }
    }
  }

  // One chunk per pull. A reader that stops early also stops a pending range
  // request or backoff, even if it never consumed the original body.
  const parts = read(length, tag);
  return new Readable({
    read() {
      void parts.next().then(
        ({ value, done }) => {
          if (!this.destroyed) this.push(done ? null : value);
        },
        (error: unknown) =>
          this.destroy(error instanceof Error ? error : new Error('store read failed')),
      );
    },
    destroy(error, done) {
      controller.abort();
      source.destroy();
      void parts.return(undefined).catch(() => undefined);
      done(error);
    },
  });
}

/**
 * The bucket over S3 (`createS3Client`, as the worker calls it). With `dryRun`, every write method
 * writes nothing and adds the key's top-level prefix, object count and bytes to `dryRunCounts()`;
 * a fetched page the run writes whole under `cache/` is kept in memory for the rest of the run, so
 * the dry run can read the page it fetched. Nothing here logs a key under `raw/` or any object's
 * content.
 */
export function createDataBucket(
  config: BucketConfig,
  // `readStallMs` replaces READ_STALL_MS in a test.
  opts: { dryRun: boolean; log: Logger; readStallMs?: number },
): DataBucket {
  const client = createS3Client({
    endpoint: config.endpoint,
    region: config.region,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    forcePathStyle: config.forcePathStyle,
  });
  const bucket = config.bucket;
  const counter = dryRunCounter();
  const dryPages = new Map<string, { body: Uint8Array; contentType: string; at: Date }>();

  return withCommonMethods(
    {
      name: bucket,
      dryRun: opts.dryRun,
      async getStream(key) {
        const page = dryPages.get(key);
        if (page !== undefined) {
          return {
            body: Readable.from([Buffer.from(page.body)]),
            contentType: page.contentType,
            size: page.body.byteLength,
          };
        }
        try {
          let attempts = 0;
          const result = await withStoreRetry(() => {
            attempts++;
            return client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
          });
          return {
            body: storeBody(
              result,
              attempts,
              client,
              bucket,
              key,
              opts.log,
              opts.readStallMs ?? READ_STALL_MS,
            ),
            contentType: result.ContentType ?? null,
            size: result.ContentLength ?? 0,
          };
        } catch (error) {
          if (isNotFound(error)) {
            return null;
          }
          throw error;
        }
      },
      async putBytes(key, body, contentType) {
        const sha256 = sha256Hex(body);
        if (opts.dryRun) {
          counter.add(key, body.byteLength);
          if (key.startsWith(DRY_RUN_PAGE_PREFIX)) {
            dryPages.set(key, { body: Uint8Array.from(body), contentType, at: new Date() });
          }
          return { sha256, bytes: body.byteLength };
        }
        await withStoreRetry(() =>
          client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: body,
              ContentType: contentType,
              ContentLength: body.byteLength,
            }),
          ),
        );
        return { sha256, bytes: body.byteLength };
      },
      async putStream(key, body, contentType) {
        if (opts.dryRun) {
          const result = await hashStream(body);
          counter.add(key, result.bytes);
          return result;
        }
        return multipartOrSingle(client, bucket, key, body, contentType);
      },
      async head(key) {
        const page = dryPages.get(key);
        if (page !== undefined) {
          return {
            key,
            size: page.body.byteLength,
            lastModified: page.at,
            contentType: page.contentType,
          };
        }
        try {
          const result = await withStoreRetry(() =>
            client.send(new HeadObjectCommand({ Bucket: bucket, Key: key })),
          );
          return {
            key,
            size: result.ContentLength ?? 0,
            lastModified: result.LastModified ?? new Date(0),
            contentType: result.ContentType ?? null,
          };
        } catch (error) {
          if (isNotFound(error)) {
            return null;
          }
          throw error;
        }
      },
      async *list(prefix) {
        let token: string | undefined;
        do {
          const continuation = token;
          const page = await withStoreRetry(() =>
            client.send(
              new ListObjectsV2Command({
                Bucket: bucket,
                Prefix: prefix,
                ...(continuation === undefined ? {} : { ContinuationToken: continuation }),
              }),
            ),
          );
          for (const item of page.Contents ?? []) {
            if (item.Key !== undefined) {
              yield {
                key: item.Key,
                size: item.Size ?? 0,
                lastModified: item.LastModified ?? new Date(0),
              };
            }
          }
          token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
        } while (token !== undefined);
      },
      async delete(keys) {
        if (opts.dryRun) {
          for (const key of keys) dryPages.delete(key);
          return;
        }
        for (let start = 0; start < keys.length; start += DELETE_BATCH) {
          const batch = keys.slice(start, start + DELETE_BATCH);
          const result = await withStoreRetry(() =>
            client.send(
              new DeleteObjectsCommand({
                Bucket: bucket,
                Delete: { Objects: batch.map((key) => ({ Key: key })), Quiet: true },
              }),
            ),
          );
          const refused = result.Errors?.length ?? 0;
          if (refused > 0) {
            throw new BucketDeleteError(refused);
          }
        }
      },
      dryRunCounts() {
        return counter.counts;
      },
    },
    opts.log,
  );
}
