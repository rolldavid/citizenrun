import type { Logger } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeyParts, bucketKeys } from './bucket.ts';
import type { DataBucket, ObjectInfo } from './bucket.ts';
import { readNdjsonGz } from './ndjson.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Raw snapshots and unreferenced cache objects are kept 400 days (D-327). */
const KEEP_DAYS = 400;
const KEEP_EDITIONS = 2;
const AI_BATCH_DAYS = 60;
const AI_LEDGER_MONTHS = 24;
/** Raw `.fec` filings are deleted by the run that parsed them; this is the backstop (PC12B-02). */
const RAW_FEC_FILING_DAYS = 7;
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
};

/** A delete that would reach a prefix housekeeping never touches. */
export class HousekeepingGuardError extends Error {
  override readonly name = 'HousekeepingGuardError';

  constructor() {
    super(
      'housekeeping refused to delete under bundles/, assets/, reports/ (but reports/crawl/) or field-reports/',
    );
  }
}

// The worker's retention owns bundles and field-report exports, assets are never deleted and no
// job prunes reports/ (PIPE-housekeeping, D-142, D-497) but the daily crawl's run reports under
// reports/crawl/, which are kept 400 days (PIPE-bucket-layout, D-945).
const PROTECTED_PREFIXES: readonly string[] = [
  bucketKeys.bundlesPrefix(),
  bucketKeys.assetsPrefix(),
  bucketKeys.reportsPrefix(),
  bucketKeys.fieldReportsPrefix(),
];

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
 * Deletes what has outlived its retention (PIPE-housekeeping): `raw/filings/` objects whose key
 * date is more than 400 days before today (the key's date, never LastModified, since the home
 * copy rewrites LastModified); `cache/raw/` and `cache/text/` objects older than 400 days that no
 * page index references; dataset editions beyond the two greatest; AI batches whose manifest is
 * more than 60 days old; AI ledger months before the month 24 months back, every file of the month
 * folder included; `raw/fec-filings/` objects whose LastModified is more than 7 days before `now`
 * (PC12B-02); the daily crawl's `pipeline-state/crawl/plan/` objects more than 30 days old and its
 * `pipeline-state/changes/` and `reports/crawl/` objects more than 400 days old, by their key's date
 * (PIPE-bucket-layout). Never a key under `bundles/`, `assets/`, `reports/` (but `reports/crawl/`)
 * or `field-reports/`. A dry-run bucket deletes nothing.
 */
export async function housekeeping(
  bucket: DataBucket,
  now: Date,
  log: Logger,
): Promise<HousekeepingReport> {
  const today = utcDay(now.toISOString().slice(0, 10));

  const rawFilings = (await listAll(bucket, bucketKeys.rawFilingsPrefix()))
    .filter((info) => {
      const parts = bucketKeyParts.rawFilings(info.key);
      return parts !== null && (today - utcDay(parts.date)) / DAY_MS > KEEP_DAYS;
    })
    .map((info) => info.key);

  const rawFecFilings = (await listAll(bucket, bucketKeys.rawFecFilingsPrefix()))
    .filter((info) => now.getTime() - info.lastModified.getTime() > RAW_FEC_FILING_DAYS * DAY_MS)
    .map((info) => info.key);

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
      return hash !== null && !referenced.has(hash);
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
  for (const byEdition of editions.values()) {
    const names = [...byEdition.keys()].sort(byteOrder);
    for (const edition of names.slice(0, Math.max(0, names.length - KEEP_EDITIONS))) {
      datasets.push(...(byEdition.get(edition) ?? []));
    }
  }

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

  const doomed = [
    ...rawFilings,
    ...rawFecFilings,
    ...cache,
    ...datasets,
    ...aiBatches,
    ...aiLedger,
    ...crawlPlans,
    ...changeEvents,
  ];
  if (doomed.some((key) => PROTECTED_PREFIXES.some((prefix) => key.startsWith(prefix)))) {
    throw new HousekeepingGuardError();
  }
  if (crawlReports.some((key) => !key.startsWith(CRAWL_REPORTS_PREFIX))) {
    throw new HousekeepingGuardError();
  }
  doomed.push(...crawlReports);
  await bucket.delete(doomed);
  // The prefix is private: its count is logged, never a key (INV-86).
  log.info('housekeeping.raw_fec_filings', { deleted: rawFecFilings.length });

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
  };
  log.info('housekeeping.done', { ...report });
  return report;
}
