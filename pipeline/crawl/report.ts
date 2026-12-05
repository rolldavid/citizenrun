// The daily crawl's run report, `reports/crawl/<YYYY-MM-DD>/<shard key>.json` (PIPE-bucket-layout;
// D-116): counts by result, refusal reason and category per state, and the hosts held for a terms
// review. It holds no URL, path, query or page text; the held list is the only place a host appears.
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketKeyError } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { CRAWL_CATEGORIES, SHARD_KEY } from './change-events.ts';
import type { CrawlCategory } from './change-events.ts';
import type { CrawlPage } from './change.ts';
import { RegistryStateSchema } from './registry-schema.ts';

const n = z.int().min(0);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const JSON_TYPE = 'application/json';
/** A site none of whose pages answered for this many days is unreachable (PIPE-coverage-stats). */
export const UNREACHABLE_DAYS = 7;

/**
 * The reasons a page was refused: the fetcher's refusals, a challenge, a forbidden host, terms.
 * `robots` and `robots_unavailable` stay for reports written before D-982; robots.txt no longer
 * refuses a page, so they count zero from then on.
 */
export const PAGE_REFUSALS = [
  'robots',
  'robots_unavailable',
  'blocked_host',
  'challenge',
  'forbidden_host',
  'terms',
  'daily_cap',
  'retry_later',
  'election_night',
  'not_https',
] as const;
export type PageRefusal = (typeof PAGE_REFUSALS)[number];

/** The reasons a site is counted as refused (PIPE-coverage-stats). */
export const SITE_REFUSALS = ['robots', 'terms', 'blocked', 'robots_unavailable'] as const;
export type SiteRefusal = (typeof SITE_REFUSALS)[number];

const ResultCountsSchema = z.strictObject({
  new: n,
  changed: n,
  unchanged: n,
  gone_once: n,
  gone: n,
  error: n,
});

const CategoryCountsSchema = z.strictObject({ sites: n, sites_checked: n, changed_pages: n });

export const StateReportSchema = z.strictObject({
  sites: n,
  sites_checked: n,
  sites_discovered: n,
  pages_checked: n,
  not_modified: n,
  results: ResultCountsSchema,
  refused_pages: z.record(z.enum(PAGE_REFUSALS), n),
  refused_sites: z.record(z.enum(SITE_REFUSALS), n),
  pages_deferred: n,
  unreachable_sites: n,
  events: n,
  by_category: z.record(z.enum(CRAWL_CATEGORIES), CategoryCountsSchema),
});
export type StateReport = z.infer<typeof StateReportSchema>;

const HostNameSchema = z
  .string()
  .max(253)
  .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/);

export const CrawlReportSchema = z.strictObject({
  day: IsoDateSchema,
  shard: z.string().regex(SHARD_KEY),
  started_at: IsoInstantSchema,
  finished_at: IsoInstantSchema,
  elapsed_minutes: z.number().min(0),
  budget_minutes: z.int().min(1),
  requests: n,
  pages_retried: n,
  hosts: n,
  /** Hosts held by the terms screen until a decision is recorded (D-331 rule 6, D-945). */
  held_hosts: z.array(HostNameSchema),
  states: z.record(RegistryStateSchema, StateReportSchema),
});
export type CrawlReport = z.infer<typeof CrawlReportSchema>;

/** A state's report with every count at zero. */
export function emptyStateReport(): StateReport {
  const byCategory = {} as Record<CrawlCategory, z.infer<typeof CategoryCountsSchema>>;
  for (const category of CRAWL_CATEGORIES) {
    byCategory[category] = { sites: 0, sites_checked: 0, changed_pages: 0 };
  }
  return {
    sites: 0,
    sites_checked: 0,
    sites_discovered: 0,
    pages_checked: 0,
    not_modified: 0,
    results: { new: 0, changed: 0, unchanged: 0, gone_once: 0, gone: 0, error: 0 },
    refused_pages: Object.fromEntries(PAGE_REFUSALS.map((reason) => [reason, 0])) as Record<
      PageRefusal,
      number
    >,
    refused_sites: Object.fromEntries(SITE_REFUSALS.map((reason) => [reason, 0])) as Record<
      SiteRefusal,
      number
    >,
    pages_deferred: 0,
    unreachable_sites: 0,
    events: 0,
    by_category: byCategory,
  };
}

/** The site refusal a page refusal stands for, or null when it does not refuse the site. */
export function siteRefusalOf(reason: PageRefusal): SiteRefusal | null {
  switch (reason) {
    case 'robots':
      return 'robots';
    case 'robots_unavailable':
      return 'robots_unavailable';
    case 'terms':
      return 'terms';
    case 'blocked_host':
    case 'challenge':
    case 'forbidden_host':
      return 'blocked';
    case 'daily_cap':
    case 'retry_later':
    case 'election_night':
    case 'not_https':
      return null;
  }
}

/**
 * True when a site's pages have not answered for seven days or more: none was checked in the last
 * seven days, at least one has failed since its last check, and the site either answered before or
 * has failed seven checks in a row.
 */
export function siteUnreachable(rows: readonly CrawlPage[], today: string): boolean {
  if (rows.length === 0 || !DAY.test(today)) {
    return false;
  }
  const cutoff = Date.parse(`${today}T00:00:00.000Z`) - UNREACHABLE_DAYS * DAY_MS;
  let lastAnswer: number | null = null;
  let failing = false;
  let mostFailures = 0;
  for (const row of rows) {
    if (row.checked_at !== null) {
      const at = Date.parse(row.checked_at);
      lastAnswer = lastAnswer === null ? at : Math.max(lastAnswer, at);
    }
    if (row.consecutive_failures > 0) {
      failing = true;
    }
    mostFailures = Math.max(mostFailures, row.consecutive_failures);
  }
  if (!failing) {
    return false;
  }
  if (lastAnswer === null) {
    return mostFailures >= UNREACHABLE_DAYS;
  }
  return lastAnswer <= cutoff;
}

/** `reports/crawl/<YYYY-MM-DD>/<shard key>.json` (PIPE-bucket-layout). */
export function crawlReportKey(day: string, shardKey: string): string {
  if (!DAY.test(day) || !SHARD_KEY.test(shardKey)) {
    throw new BucketKeyError('not a valid crawl report key');
  }
  return `reports/crawl/${day}/${shardKey}.json`;
}

export const CRAWL_REPORTS_PREFIX = 'reports/crawl/';

/**
 * Writes `bytes` at `key` through a part (`<key>.part-<run id>`): the part first, then the final
 * key, then the part is deleted, so a reader never sees a half-written object. A dry run's bucket
 * counts the writes and keeps nothing.
 */
export async function writeFinal(
  ctx: Pick<RunContext, 'bucket' | 'runId'>,
  key: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<void> {
  const part = `${key}.part-${ctx.runId}`;
  try {
    await ctx.bucket.putBytes(part, bytes, contentType);
    await ctx.bucket.putBytes(key, bytes, contentType);
  } finally {
    await ctx.bucket.delete([part]);
  }
}

/** Validates and writes the shard's report. */
export async function writeCrawlReport(
  ctx: Pick<RunContext, 'bucket' | 'runId'>,
  report: CrawlReport,
): Promise<string> {
  const parsed = CrawlReportSchema.parse(report);
  const key = crawlReportKey(parsed.day, parsed.shard);
  await writeFinal(ctx, key, new TextEncoder().encode(`${JSON.stringify(parsed)}\n`), JSON_TYPE);
  return key;
}

/** Every shard report of one UTC day, in key order; an unreadable report is skipped. */
export async function readCrawlReports(
  bucket: DataBucket,
  day: string,
): Promise<readonly CrawlReport[]> {
  const prefix = `${CRAWL_REPORTS_PREFIX}${day}/`;
  const keys: string[] = [];
  for await (const info of bucket.list(prefix)) {
    const name = info.key.slice(prefix.length);
    if (name.endsWith('.json') && SHARD_KEY.test(name.slice(0, -'.json'.length))) {
      keys.push(info.key);
    }
  }
  keys.sort();
  const out: CrawlReport[] = [];
  for (const key of keys) {
    const bytes = await bucket.getBytes(key);
    if (bytes === null) continue;
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      continue;
    }
    const parsed = CrawlReportSchema.safeParse(value);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

/** The latest day on or before `today` that has a crawl report, or null. */
export async function latestReportDay(bucket: DataBucket, today: string): Promise<string | null> {
  let latest: string | null = null;
  for await (const info of bucket.list(CRAWL_REPORTS_PREFIX)) {
    const day = info.key.slice(CRAWL_REPORTS_PREFIX.length, CRAWL_REPORTS_PREFIX.length + 10);
    if (DAY.test(day) && day <= today && (latest === null || day > latest)) {
      latest = day;
    }
  }
  return latest;
}
