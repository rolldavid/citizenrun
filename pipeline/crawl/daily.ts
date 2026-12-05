// The daily crawl (PIPE-page-selection, PIPE-bucket-layout; D-945 items 1 and 2): the day's shard
// plan, and one shard's run. A shard checks every watched page of its hosts once with conditional
// requests through the pipeline's fetcher (D-331), writes a change event only when a page's change
// hash differs (D-945), and keeps each host within `CRAWL_DAILY_HOST_BUDGET` requests
// (08 7.1 rule 3) and the shard within its time budget. Logs and the report carry counts only.
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Hex64Schema, IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { discoverSite, registrableDomain } from '../crawlers/discover.ts';
import type { FetchedPage } from '../crawlers/discover.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import { storeText } from '../crawlers/text-store.ts';
import { BucketJsonError, BucketKeyError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { FetchRequestError, ForbiddenHostError, PAGE_MAX_BYTES } from '../lib/fetch/fetcher.ts';
import { RECORD_HOST_CLASSES } from '../lib/fetch/hosts.ts';
import type { FetchClass, FetchRequest, FetchResult } from '../lib/fetch/types.ts';
import { NdjsonLineError, encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { readTemplateOutput } from '../templates/output.ts';
import { learnBoilerplate } from './boilerplate.ts';
import { CrawlPageSchema, changeHash, classify } from './change.ts';
import type { CheckResult, CrawlPage } from './change.ts';
import { writeChangeEvents } from './change-events.ts';
import type { ChangeEvent, WatchedPageKind } from './change-events.ts';
import { readInventory } from './inventory.ts';
import type { CrawlSite } from './inventory.ts';
import {
  CRAWL_WINDOW_MINUTES,
  CrawlPlanSchema,
  MAX_SHARDS,
  SHARD_MINUTES,
  crawlPlanKey,
  domainOfUrl,
  domainOwners,
  domainPart,
  parseShardKey,
  planShards,
  stateOrder,
} from './plan.ts';
import type { CrawlPlan, CrawlPlanShard } from './plan.ts';
import {
  emptyStateReport,
  siteRefusalOf,
  siteUnreachable,
  writeCrawlReport,
  writeFinal,
} from './report.ts';
import type { CrawlReport, PageRefusal, SiteRefusal, StateReport } from './report.ts';
import { CRAWL_DAILY_HOST_BUDGET, DISCOVERY_FETCHES, HOSTS_IN_FLIGHT } from './sizing.ts';
import { findTermsLink, screenTerms } from './terms-screen.ts';
import { buildWatchList, discoveryDue, pageOrder } from './watch.ts';
import type { TemplatePages } from './watch.ts';

/** The shard stops starting new work this many minutes before its budget ends. */
export const STOP_BEFORE_BUDGET_MINUTES = 10;
/** A host's boilerplate keeps at most this many lines, the oldest dropped first. */
export const BOILERPLATE_KEEP = 1000;
/** A unit site's terms page is screened again after this many days (D-331 rule 6, D-945). */
export const TERMS_SCREEN_DAYS = 365;

const INDEX_PREFIX = 'pipeline-state/crawl/index/';
const HOST_STATE_PREFIX = 'pipeline-state/crawl/boilerplate/';
const NDJSON_GZ = '.ndjson.gz';
const JSON_GZ = '.json.gz';
const GZIP_TYPE = 'application/gzip';
const JSON_TYPE = 'application/json';
const DAY_MS = 86_400_000;
const PART_KEY = /^([A-Z]{2})-(0|[1-9][0-9]{0,2})$/;
const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\b/i;
const PDF_TYPE = /^application\/pdf\b/i;
const TEXT_TYPE = /^text\/plain\b/i;
const GONE_STATUSES: ReadonlySet<number> = new Set([404, 410]);

// ---------------------------------------------------------------------------------------------
// Keys and stored files

function shardKeyChecked(shardKey: string): string {
  if (!PART_KEY.test(shardKey)) {
    throw new BucketKeyError('not a valid shard key');
  }
  return shardKey;
}

/** `pipeline-state/crawl/index/<shard key>.ndjson.gz` (PIPE-bucket-layout). */
export function crawlIndexKey(shardKey: string): string {
  return `${INDEX_PREFIX}${shardKeyChecked(shardKey)}${NDJSON_GZ}`;
}

/** `pipeline-state/crawl/boilerplate/<shard key>.json.gz` (PIPE-bucket-layout). */
export function crawlHostStateKey(shardKey: string): string {
  return `${HOST_STATE_PREFIX}${shardKeyChecked(shardKey)}${JSON_GZ}`;
}

/** The last automatic screen of a unit host's terms page (D-331 rule 6, D-945). */
export const HostTermsSchema = z.strictObject({
  screened_on: IsoDateSchema,
  held: z.boolean(),
  /** The sentence that held the host, for the person who records the decision. */
  sentence: z.string().max(1000).nullable(),
});
export type HostTerms = z.infer<typeof HostTermsSchema>;

/** Per host: its boilerplate lines (SHA-256 of each) and its last terms screen. */
export const HostStateSchema = z.strictObject({
  boilerplate: z.array(Hex64Schema),
  terms: HostTermsSchema.nullable(),
});
export type HostState = z.infer<typeof HostStateSchema>;

export const HostStateFileSchema = z.strictObject({
  version: z.literal(1),
  hosts: z.record(z.string().min(1).max(253), HostStateSchema),
});

/** The final files of `prefix` that belong to `state`'s shard keys, with each key's number. */
async function stateFiles(
  bucket: DataBucket,
  prefix: string,
  state: string,
  suffix: string,
): Promise<{ key: string; part: number }[]> {
  const out: { key: string; part: number }[] = [];
  for await (const info of bucket.list(`${prefix}${state}-`)) {
    const name = info.key.slice(prefix.length);
    if (!name.endsWith(suffix)) continue;
    const match = PART_KEY.exec(name.slice(0, -suffix.length));
    if (match === null || match[1] !== state) continue;
    out.push({ key: info.key, part: Number(match[2]) });
  }
  return out.sort((a, b) => a.part - b.part);
}

async function readRows(bucket: DataBucket, key: string): Promise<CrawlPage[]> {
  const found = await bucket.getStream(key);
  if (found === null) return [];
  const rows: CrawlPage[] = [];
  try {
    for await (const row of readNdjsonGz(found.body, CrawlPageSchema)) rows.push(row);
  } catch (error) {
    if (error instanceof NdjsonLineError) return [];
    throw error;
  }
  return rows;
}

/** Every index row stored under `state`'s shard keys; a row seen twice keeps its latest check. */
export async function readStateIndex(bucket: DataBucket, state: string): Promise<CrawlPage[]> {
  const byUrl = new Map<string, CrawlPage>();
  for (const { key } of await stateFiles(bucket, INDEX_PREFIX, state, NDJSON_GZ)) {
    for (const row of await readRows(bucket, key)) {
      const seen = byUrl.get(row.url);
      if (seen === undefined || (row.checked_at ?? '') > (seen.checked_at ?? '')) {
        byUrl.set(row.url, row);
      }
    }
  }
  return [...byUrl.values()];
}

/** Every index row of every shard key. */
export async function readAllIndexRows(bucket: DataBucket): Promise<CrawlPage[]> {
  const out: CrawlPage[] = [];
  for await (const info of bucket.list(INDEX_PREFIX)) {
    const name = info.key.slice(INDEX_PREFIX.length);
    if (name.endsWith(NDJSON_GZ) && PART_KEY.test(name.slice(0, -NDJSON_GZ.length))) {
      out.push(...(await readRows(bucket, info.key)));
    }
  }
  return out;
}

async function readHostStates(bucket: DataBucket, state: string): Promise<Map<string, HostState>> {
  const out = new Map<string, HostState>();
  for (const { key } of await stateFiles(bucket, HOST_STATE_PREFIX, state, JSON_GZ)) {
    const bytes = await bucket.getBytes(key);
    if (bytes === null) continue;
    let value: unknown;
    try {
      value = JSON.parse(gunzipSync(bytes).toString('utf8'));
    } catch {
      continue;
    }
    const parsed = HostStateFileSchema.safeParse(value);
    if (!parsed.success) continue;
    for (const [host, hostState] of Object.entries(parsed.data.hosts)) out.set(host, hostState);
  }
  return out;
}

/** The inventories of `scope`; a state with no inventory yet is left out. */
export async function readInventories(
  bucket: DataBucket,
  scope: readonly string[],
): Promise<Map<string, readonly CrawlSite[]>> {
  const out = new Map<string, readonly CrawlSite[]>();
  for (const state of stateOrder(scope)) {
    const sites = await readInventory(bucket, state);
    if (sites !== null) out.set(state, sites);
  }
  return out;
}

/** Every state's code and `US`, in code order. */
export function allCrawlStates(): string[] {
  return stateOrder([...PIPELINE_STATES.map((row) => row.code), 'US']);
}

// ---------------------------------------------------------------------------------------------
// The day's plan

/** Per site key, its watched pages and the oldest check among them (null: one never checked). */
export function indexStats(rows: readonly CrawlPage[]): {
  readonly watchedPages: Map<string, number>;
  readonly oldestChecked: Map<string, string | null>;
} {
  const watchedPages = new Map<string, number>();
  const oldestChecked = new Map<string, string | null>();
  for (const row of rows) {
    watchedPages.set(row.site_key, (watchedPages.get(row.site_key) ?? 0) + 1);
    const seen = oldestChecked.get(row.site_key);
    if (seen === undefined) {
      oldestChecked.set(row.site_key, row.checked_at);
    } else if (seen !== null && (row.checked_at === null || row.checked_at < seen)) {
      oldestChecked.set(row.site_key, row.checked_at);
    }
  }
  return { watchedPages, oldestChecked };
}

/** The day's plan from the inventories of `states` (all by default) and the crawl index. */
export async function makeDayPlan(
  ctx: Pick<RunContext, 'bucket' | 'today'>,
  states: readonly string[] | 'all',
): Promise<CrawlPlan> {
  const scope = states === 'all' ? allCrawlStates() : stateOrder(states);
  const inventories = await readInventories(ctx.bucket, scope);
  const stats = indexStats(await readAllIndexRows(ctx.bucket));
  return planShards(
    inventories,
    { maxShards: MAX_SHARDS, shardMinutes: SHARD_MINUTES, windowMinutes: CRAWL_WINDOW_MINUTES },
    { day: ctx.today, oldestChecked: stats.oldestChecked, watchedPages: stats.watchedPages },
  );
}

/** Writes the day's plan to `pipeline-state/crawl/plan/<day>.json`. */
export async function writeDayPlan(
  ctx: Pick<RunContext, 'bucket' | 'runId'>,
  plan: CrawlPlan,
): Promise<void> {
  const parsed = CrawlPlanSchema.parse(plan);
  await writeFinal(
    ctx,
    crawlPlanKey(parsed.day),
    new TextEncoder().encode(`${JSON.stringify(parsed)}\n`),
    JSON_TYPE,
  );
}

/** The day's stored plan, or null when it has none or it does not read. */
export async function readDayPlan(bucket: DataBucket, day: string): Promise<CrawlPlan | null> {
  try {
    return await bucket.getJson(crawlPlanKey(day), CrawlPlanSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// One shard

export type ShardDeps = {
  /** The time the budget is counted on; the fetcher's clock in a run. */
  readonly clock: { now(): number };
  readonly budgetMinutes: number;
  /** `terms-decisions.yaml` by host (D-331 rule 6, D-945). */
  readonly termsDecisions: ReadonlyMap<string, 'allow' | 'refuse'>;
  /** Domains worked at once; eight hosts in flight by default (08 7.1 rule 3). */
  readonly domainsInFlight?: number;
};

type Entry = {
  readonly url: string;
  readonly host: string;
  readonly domain: string;
  site: CrawlSite;
  pageKind: WatchedPageKind;
  readonly previous: CrawlPage | null;
  row: CrawlPage | null;
};

type Answer = { readonly result: FetchResult; readonly body: Uint8Array | null };

type StateTemplatePages = {
  readonly calendar: readonly string[];
  readonly rosters: readonly string[];
};

type HostRun = {
  requests: number;
  contacted: boolean;
  stopped: PageRefusal | 'budget' | null;
  held: boolean;
};

type SiteTally = {
  checked: boolean;
  changed: number;
  refusal: PageRefusal | null;
  discovered: boolean;
};

/** What a shard's run did, for the command line. */
export type ShardOutcome = {
  readonly report: CrawlReport;
  readonly events: number;
  readonly rows: number;
};

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

function classFor(host: string): FetchClass {
  return RECORD_HOST_CLASSES[host] ?? 'crawl';
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** By population, largest first, unknown last; the site key breaks a tie (D-320). */
function byPopulation(a: CrawlSite, b: CrawlSite): number {
  if (a.population !== b.population) {
    if (a.population === null) return 1;
    if (b.population === null) return -1;
    return b.population - a.population;
  }
  return byString(a.site_key, b.site_key);
}

/** The page's main text (PIPE-text-extract steps 1 and 2), or null when it has none. */
export async function mainText(
  contentType: string | null,
  url: string,
  body: Uint8Array,
): Promise<string | null> {
  const type = contentType?.trim() ?? '';
  const pdf =
    PDF_TYPE.test(type) || (type === '' && new URL(url).pathname.toLowerCase().endsWith('.pdf'));
  if (pdf) {
    try {
      const read = await extractPdfText(body);
      return read.hasTextLayer ? read.text : null;
    } catch (error) {
      if (error instanceof PdfUnreadable) return null;
      throw error;
    }
  }
  if (HTML_TYPE.test(type) || type === '') {
    return extractHtmlText(new TextDecoder('utf-8').decode(body));
  }
  if (TEXT_TYPE.test(type)) {
    return new TextDecoder('utf-8').decode(body);
  }
  return null;
}

/**
 * One watched page through the fetcher with the stored conditional values (7.1 rule 4). A `site`
 * page is read through `stream`, which keeps no raw body; any other page through `fetch`, whose
 * raw body stays in `cache/raw/` for extraction and grounding (PIPE-bucket-layout).
 */
async function fetchWatched(
  ctx: RunContext,
  entry: Pick<Entry, 'url' | 'host' | 'pageKind' | 'previous'>,
  state: string,
): Promise<Answer> {
  const previous = entry.previous;
  const conditional =
    previous !== null &&
    previous.change_sha256 !== null &&
    (previous.etag !== null || previous.last_modified !== null)
      ? { etag: previous.etag, lastModified: previous.last_modified }
      : undefined;
  const req: FetchRequest = {
    url: entry.url,
    class: classFor(entry.host),
    ...(state === 'US' ? {} : { state }),
    ...(conditional === undefined ? {} : { conditional }),
  };
  if (entry.pageKind !== 'site') {
    const result = await ctx.fetcher.fetch(req);
    if (result.kind !== 'ok') return { result, body: null };
    return { result, body: await ctx.bucket.getBytes(result.cacheKey) };
  }
  let read: {
    body: Uint8Array;
    contentType: string | null;
    etag: string | null;
    last: string | null;
  } | null = null;
  const streamed = await ctx.fetcher.stream(
    { ...req, maxBytes: PAGE_MAX_BYTES },
    async (body, meta) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body) {
        chunks.push(Buffer.from(chunk as Uint8Array));
      }
      read = {
        body: new Uint8Array(Buffer.concat(chunks)),
        contentType: meta.contentType,
        etag: meta.etag,
        last: meta.lastModified,
      };
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed') return { result: streamed, body: null };
  const got = read as {
    body: Uint8Array;
    contentType: string | null;
    etag: string | null;
    last: string | null;
  } | null;
  if (got === null || streamed.aborted) {
    return { result: { kind: 'error', status: streamed.status, reason: 'network' }, body: null };
  }
  return {
    result: {
      kind: 'ok',
      finalUrl: streamed.finalUrl,
      status: streamed.status,
      contentType: got.contentType,
      etag: got.etag,
      lastModified: got.last,
      sha256: sha256(got.body),
      bytes: got.body.byteLength,
      cacheKey: '', // read through stream: no raw body is kept for a `site` page
    },
    body: got.body,
  };
}

/** The refusal a result stands for, or null for an answer. */
function refusalOf(result: FetchResult): PageRefusal | null {
  switch (result.kind) {
    case 'challenge':
      return 'challenge';
    case 'disallowed':
      return result.reason;
    case 'ok':
    case 'not_modified':
    case 'error':
      return null;
  }
}

/** A failure worth one more try at the end of the run: a timeout, a network or server error. */
function retryable(result: FetchResult): boolean {
  if (result.kind === 'disallowed') return result.reason === 'robots_unavailable';
  if (result.kind !== 'error') return false;
  if (result.status !== null && GONE_STATUSES.has(result.status)) return false;
  if (result.reason === 'timeout' || result.reason === 'network') return true;
  return result.reason === 'http_status' && result.status !== null && result.status >= 500;
}

/** A refusal that ends the host's run: a block, a challenge, the cap, a wait or no robots.txt. */
function stopsHost(reason: PageRefusal): boolean {
  return reason !== 'robots' && reason !== 'election_night' && reason !== 'not_https';
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((value) => b.has(value));
}

function freshRow(entry: Entry): CrawlPage {
  return {
    url: entry.url,
    host: entry.host,
    site_key: entry.site.site_key,
    state: entry.site.state,
    category: entry.site.category,
    page_kind: entry.pageKind,
    etag: null,
    last_modified: null,
    change_sha256: null,
    text_sha256: null,
    checked_at: null,
    last_changed_at: null,
    consecutive_failures: 0,
    last_status: null,
  };
}

/** Runs `work` over `items` with at most `size` at once. */
async function pool<T>(
  items: readonly T[],
  size: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runner = async () => {
    while (next < items.length) {
      const item = items[next] as T;
      next += 1;
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(size, items.length)) }, runner));
}

/** The shard's membership: its owner state, its domains, sites and watched pages. */
type Membership = {
  readonly owner: string;
  readonly shard: CrawlPlanShard;
  readonly inShard: (domain: string | null) => boolean;
  readonly sites: readonly CrawlSite[];
  readonly homed: ReadonlySet<string>;
  readonly registryHosts: ReadonlySet<string>;
};

async function membership(
  ctx: RunContext,
  plan: CrawlPlan,
  key: string,
): Promise<Membership | null> {
  const shard = plan.shards.find((entry) => entry.key === key);
  if (shard === undefined) return null;
  const { state: owner, part } = parseShardKey(key);
  const inventories = await readInventories(ctx.bucket, plan.scope);
  const owners = domainOwners(inventories);
  const inShard = (domain: string | null): boolean =>
    domain !== null && owners.get(domain) === owner && domainPart(domain, shard.parts) === part;
  const deferred = new Set(plan.deferred);
  const sites: CrawlSite[] = [];
  const homed = new Set<string>();
  const registryHosts = new Set<string>();
  for (const state of stateOrder(inventories.keys())) {
    for (const site of inventories.get(state) ?? []) {
      if (site.category !== 'unit') registryHosts.add(site.host);
      if (deferred.has(site.site_key)) continue;
      const home = inShard(registrableDomain(site.host));
      if (home) homed.add(site.site_key);
      if (home || site.pages.some((page) => inShard(domainOfUrl(page.url)))) sites.push(site);
    }
  }
  return { owner, shard, inShard, sites, homed, registryHosts };
}

/** The day's plan: the stored one, or one made now from every inventory (a hand run). */
async function planFor(ctx: RunContext): Promise<CrawlPlan> {
  return (await readDayPlan(ctx.bucket, ctx.today)) ?? (await makeDayPlan(ctx, 'all'));
}

/** What a dry run of a shard counts: it makes no request and writes nothing. */
export type ShardDryRun = {
  readonly found: boolean;
  readonly sites: number;
  readonly homedSites: number;
  readonly hosts: number;
  readonly watchedPages: number;
  readonly discoveryDue: number;
  readonly deferredSites: number;
};

export async function dryRunShard(ctx: RunContext, key: string): Promise<ShardDryRun> {
  const plan = await planFor(ctx);
  const member = await membership(ctx, plan, key);
  if (member === null) {
    return {
      found: false,
      sites: 0,
      homedSites: 0,
      hosts: 0,
      watchedPages: 0,
      discoveryDue: 0,
      deferredSites: plan.deferred.length,
    };
  }
  const rows = (await readStateIndex(ctx.bucket, member.owner)).filter((row) =>
    member.inShard(registrableDomain(row.host)),
  );
  const listed = new Set(rows.map((row) => row.site_key));
  const urls = new Set(rows.map((row) => row.url));
  const hosts = new Set(rows.map((row) => row.host));
  for (const site of member.sites) {
    for (const page of site.pages) {
      if (member.inShard(domainOfUrl(page.url))) {
        urls.add(page.url);
        hosts.add(hostOf(page.url));
      }
    }
  }
  const homedSites = member.sites.filter((site) => member.homed.has(site.site_key));
  return {
    found: true,
    sites: member.sites.length,
    homedSites: homedSites.length,
    hosts: hosts.size,
    watchedPages: urls.size,
    discoveryDue: homedSites.filter((site) =>
      discoveryDue(site.site_key, ctx.today, listed.has(site.site_key)),
    ).length,
    deferredSites: plan.deferred.length,
  };
}

/**
 * Runs one shard of the day's plan (the stored plan, or one made from every inventory). Returns
 * null when the plan has no such shard.
 */
export async function runShard(
  ctx: RunContext,
  key: string,
  deps: ShardDeps,
): Promise<ShardOutcome | null> {
  const plan = await planFor(ctx);
  const member = await membership(ctx, plan, key);
  if (member === null) return null;
  const run = new ShardRun(ctx, key, member, deps);
  await run.prepare();
  return run.execute();
}

class ShardRun {
  readonly entries = new Map<string, Entry>();
  readonly hosts = new Map<string, HostRun>();
  readonly hostStates: Map<string, HostState> = new Map();
  readonly tallies = new Map<string, SiteTally>();
  readonly results = new Map<string, CheckResult>();
  readonly events: ChangeEvent[] = [];
  readonly retries: Entry[] = [];
  readonly pending = new Map<
    string,
    { readonly entry: Entry; readonly result: FetchResult; readonly text: string | null }[]
  >();
  readonly discovered = new Map<string, FetchedPage>();
  readonly templates = new Map<string, StateTemplatePages>();
  readonly started: number;
  deferredPages = new Map<string, number>();
  refusedPages = new Map<string, Map<PageRefusal, number>>();
  notModified = new Map<string, number>();
  requests = 0;
  retried = 0;
  listedSites = new Set<string>();

  readonly ctx: RunContext;
  readonly key: string;
  readonly member: Membership;
  readonly deps: ShardDeps;

  constructor(ctx: RunContext, key: string, member: Membership, deps: ShardDeps) {
    this.ctx = ctx;
    this.key = key;
    this.member = member;
    this.deps = deps;
    this.started = deps.clock.now();
  }

  timeUp(): boolean {
    const stopAt = this.started + (this.deps.budgetMinutes - STOP_BEFORE_BUDGET_MINUTES) * 60_000;
    return this.deps.clock.now() >= stopAt;
  }

  host(host: string): HostRun {
    let found = this.hosts.get(host);
    if (found === undefined) {
      found = { requests: 0, contacted: false, stopped: null, held: false };
      this.hosts.set(host, found);
    }
    return found;
  }

  tally(site: CrawlSite): SiteTally {
    let found = this.tallies.get(site.site_key);
    if (found === undefined) {
      found = { checked: false, changed: 0, refusal: null, discovered: false };
      this.tallies.set(site.site_key, found);
    }
    return found;
  }

  /** Counts `n` requests to a host, robots.txt once at its first contact in the run. */
  count(host: string, n: number): void {
    const run = this.host(host);
    const robots = run.contacted ? 0 : 1;
    run.contacted = true;
    run.requests += n + robots;
    this.requests += n + robots;
  }

  /** Requests the host may still take today from this run (08 7.1 rule 3: 1,500 with robots.txt). */
  left(host: string): number {
    const run = this.host(host);
    return CRAWL_DAILY_HOST_BUDGET - run.requests - (run.contacted ? 0 : 1);
  }

  bump(map: Map<string, number>, state: string, by = 1): void {
    map.set(state, (map.get(state) ?? 0) + by);
  }

  refuse(entry: Entry, reason: PageRefusal): void {
    const byReason = this.refusedPages.get(entry.site.state) ?? new Map<PageRefusal, number>();
    byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
    this.refusedPages.set(entry.site.state, byReason);
    const tally = this.tally(entry.site);
    tally.refusal ??= reason;
  }

  defer(entry: Entry): void {
    this.bump(this.deferredPages, entry.site.state);
  }

  addEntry(url: string, site: CrawlSite, pageKind: WatchedPageKind, previous: CrawlPage | null) {
    if (this.entries.has(url)) return;
    let host: string;
    try {
      host = hostOf(url);
    } catch {
      return;
    }
    this.entries.set(url, {
      url,
      host,
      domain: registrableDomain(host),
      site,
      pageKind,
      previous,
      row: previous,
    });
  }

  async prepare(): Promise<void> {
    const { member } = this;
    const rows = (await readStateIndex(this.ctx.bucket, member.owner)).filter((row) =>
      member.inShard(registrableDomain(row.host)),
    );
    for (const [host, state] of await readHostStates(this.ctx.bucket, member.owner)) {
      if (member.inShard(registrableDomain(host))) this.hostStates.set(host, state);
    }
    const byUrl = new Map(rows.map((row) => [row.url, row]));
    const bySite = new Map<string, CrawlPage[]>();
    for (const row of rows) {
      const list = bySite.get(row.site_key) ?? [];
      list.push(row);
      bySite.set(row.site_key, list);
    }
    const ordered = [...member.sites].sort(byPopulation);
    for (const site of ordered) {
      if (member.homed.has(site.site_key)) {
        const listed = bySite.get(site.site_key) ?? [];
        if (listed.length > 0) this.listedSites.add(site.site_key);
        for (const row of listed) this.addEntry(row.url, site, row.page_kind, row);
      }
      for (const page of site.pages) {
        if (member.inShard(domainOfUrl(page.url))) {
          this.addEntry(page.url, site, page.page_kind, byUrl.get(page.url) ?? null);
        }
      }
    }
  }

  /** The state's template pages (s03-templates output): its calendar pages and its roster pages. */
  async templatePages(state: string): Promise<StateTemplatePages> {
    const cached = this.templates.get(state);
    if (cached !== undefined) return cached;
    const output = state === 'US' ? null : await readTemplateOutput(this.ctx, state);
    const pages: StateTemplatePages = {
      calendar: [...new Set((output?.template.calendar_pages ?? []).map((page) => page.url))],
      rosters: [
        ...new Set(
          (output?.template.statewide ?? [])
            .map((entry) => entry.roster_url)
            .filter((url): url is string => url !== null),
        ),
      ].sort(byString),
    };
    this.templates.set(state, pages);
    return pages;
  }

  /** The template pages for one site: the state's calendar pages and its first roster on the site's domain. */
  async templateFor(site: CrawlSite): Promise<TemplatePages> {
    const pages = await this.templatePages(site.state);
    const domain = registrableDomain(site.host);
    return {
      calendarPages: pages.calendar,
      rosterUrl: pages.rosters.find((url) => domainOfUrl(url) === domain) ?? null,
    };
  }

  heldNow(host: string): boolean {
    const decision = this.deps.termsDecisions.get(host);
    if (decision === 'allow') return false;
    if (decision === 'refuse') return true;
    return this.hostStates.get(host)?.terms?.held === true;
  }

  screenDue(site: CrawlSite): boolean {
    if (site.category !== 'unit' || this.member.registryHosts.has(site.host)) return false;
    if (this.deps.termsDecisions.has(site.host)) return false;
    const terms = this.hostStates.get(site.host)?.terms ?? null;
    if (terms === null) return true;
    const age =
      Date.parse(`${this.ctx.today}T00:00:00.000Z`) -
      Date.parse(`${terms.screened_on}T00:00:00.000Z`);
    return age >= TERMS_SCREEN_DAYS * DAY_MS;
  }

  /** Stops the host for the run on a refusal that ends it; true when it did. */
  stopOn(host: string, reason: PageRefusal): boolean {
    if (!stopsHost(reason)) return false;
    this.host(host).stopped ??= reason;
    return true;
  }

  /** Fetches a page outside the watch list (the terms screen), counted against the host. */
  async fetchPlain(url: string, state: string): Promise<Answer | 'forbidden'> {
    const host = hostOf(url);
    try {
      const result = await this.ctx.fetcher.fetch({
        url,
        class: classFor(host),
        ...(state === 'US' ? {} : { state }),
      });
      this.count(host, result.kind === 'disallowed' ? 0 : 1);
      if (result.kind !== 'ok') return { result, body: null };
      return { result, body: await this.ctx.bucket.getBytes(result.cacheKey) };
    } catch (error) {
      if (error instanceof ForbiddenHostError) return 'forbidden';
      throw error;
    }
  }

  /** The automatic terms screen of a unit host (D-331 rule 6, D-945); its result is kept a year. */
  async screen(site: CrawlSite): Promise<void> {
    const home = await this.fetchPlain(site.site, site.state);
    if (home === 'forbidden') {
      this.host(site.host).stopped ??= 'forbidden_host';
      return;
    }
    const refused = refusalOf(home.result);
    if (refused !== null) {
      this.stopOn(site.host, refused);
      return;
    }
    if (home.result.kind !== 'ok' || home.body === null) return;
    if (!HTML_TYPE.test(home.result.contentType ?? '')) return;
    const html = new TextDecoder('utf-8').decode(home.body);
    const link = findTermsLink(html, home.result.finalUrl);
    const previous = this.hostStates.get(site.host) ?? { boilerplate: [], terms: null };
    if (link === null) {
      this.hostStates.set(site.host, {
        ...previous,
        terms: { screened_on: this.ctx.today, held: false, sentence: null },
      });
      return;
    }
    if (this.left(hostOf(link)) < 1 || !this.member.inShard(domainOfUrl(link))) return;
    const terms = await this.fetchPlain(link, site.state);
    if (terms === 'forbidden' || terms.result.kind !== 'ok' || terms.body === null) return;
    const text = await mainText(terms.result.contentType, link, terms.body);
    if (text === null) return;
    const verdict = screenTerms(text);
    this.hostStates.set(site.host, {
      ...previous,
      terms: { screened_on: this.ctx.today, held: verdict.held, sentence: verdict.sentence },
    });
  }

  /** Weekly discovery (PIPE-page-selection): the site's new watch list replaces its old one on its domain. */
  async discover(site: CrawlSite): Promise<void> {
    const host = this.host(site.host);
    let found;
    try {
      found = await discoverSite(
        this.ctx,
        { jurisdictionKey: site.site_key, website: site.site, state: site.state },
        new Map(),
      );
    } catch (error) {
      if (error instanceof ForbiddenHostError) {
        host.stopped ??= 'forbidden_host';
        return;
      }
      throw error;
    }
    this.count(site.host, found.requests);
    switch (found.stopped) {
      case 'robots':
        return;
      case 'blocked':
        host.stopped ??= 'blocked_host';
        return;
      case 'deferred':
        host.stopped ??= 'daily_cap';
        return;
      case 'unreachable':
        return;
      case null:
        break;
    }
    this.tally(site).discovered = true;
    for (const page of found.pages) {
      if (!this.discovered.has(page.url)) this.discovered.set(page.url, page);
    }
    const domain = registrableDomain(site.host);
    const list = buildWatchList(site, found.pages, await this.templateFor(site)).filter((page) =>
      this.member.inShard(domainOfUrl(page.url)),
    );
    const keep = new Set(list.map((page) => page.url));
    const named = new Set(site.pages.map((page) => page.url));
    for (const [url, entry] of this.entries) {
      if (entry.site === site && entry.domain === domain && !keep.has(url) && !named.has(url)) {
        this.entries.delete(url);
      }
    }
    for (const page of list) {
      const existing = this.entries.get(page.url);
      if (existing === undefined) {
        this.addEntry(page.url, site, page.page_kind, null);
      } else if (existing.site === site) {
        existing.pageKind = page.page_kind;
      }
    }
    this.listedSites.add(site.site_key);
  }

  /** The page's answer: discovery's of today when it fetched the page, else one request. */
  async answer(entry: Entry, retry: boolean): Promise<Answer | 'forbidden' | 'request_error'> {
    const found = retry ? undefined : this.discovered.get(entry.url);
    if (found !== undefined) {
      const result = found.result;
      if (result.kind !== 'ok') return { result, body: null };
      return {
        result,
        body: found.bodyKey === null ? null : await this.ctx.bucket.getBytes(found.bodyKey),
      };
    }
    try {
      const answer = await fetchWatched(this.ctx, entry, entry.site.state);
      this.count(entry.host, answer.result.kind === 'disallowed' ? 0 : 1);
      return answer;
    } catch (error) {
      if (error instanceof ForbiddenHostError) return 'forbidden';
      if (error instanceof FetchRequestError) return 'request_error';
      throw error;
    }
  }

  /** One check of a watched page; a failure worth a retry waits for the end of the run. */
  async check(entry: Entry, retry: boolean): Promise<void> {
    const host = this.host(entry.host);
    if (host.held) {
      this.refuse(entry, 'terms');
      return;
    }
    if (host.stopped !== null) {
      if (
        host.stopped === 'budget' ||
        host.stopped === 'daily_cap' ||
        host.stopped === 'retry_later'
      ) {
        this.defer(entry);
      } else if (host.stopped === 'robots_unavailable' && !retry) {
        this.retries.push(entry);
      } else {
        this.refuse(entry, host.stopped);
      }
      return;
    }
    if (this.timeUp()) {
      this.defer(entry);
      return;
    }
    if (!this.discovered.has(entry.url) || retry) {
      if (this.left(entry.host) < 1) {
        host.stopped = 'budget';
        this.defer(entry);
        return;
      }
    }
    const answer = await this.answer(entry, retry);
    if (answer === 'forbidden') {
      host.stopped ??= 'forbidden_host';
      this.refuse(entry, 'forbidden_host');
      return;
    }
    if (answer === 'request_error') {
      this.results.set(entry.url, 'error');
      return;
    }
    const refusal = refusalOf(answer.result);
    if (refusal !== null) {
      if (refusal === 'daily_cap' || refusal === 'retry_later') {
        this.stopOn(entry.host, refusal);
        this.defer(entry);
        return;
      }
      if (refusal === 'robots_unavailable' && !retry) {
        this.stopOn(entry.host, refusal);
        this.retries.push(entry);
        return;
      }
      this.stopOn(entry.host, refusal);
      this.refuse(entry, refusal);
      return;
    }
    if (!retry && retryable(answer.result)) {
      this.retries.push(entry);
      return;
    }
    const text =
      answer.result.kind === 'ok' && answer.body !== null
        ? await mainText(answer.result.contentType, entry.url, answer.body)
        : null;
    if (retry) {
      await this.apply(entry, answer.result, text, this.boilerplateOf(entry.host));
      return;
    }
    const list = this.pending.get(entry.host) ?? [];
    list.push({ entry, result: answer.result, text });
    this.pending.set(entry.host, list);
  }

  boilerplateOf(host: string): ReadonlySet<string> {
    return new Set(this.hostStates.get(host)?.boilerplate ?? []);
  }

  /** The row's change hash recomputed from its stored text under `set`, or its own when none is stored. */
  async storedHash(row: CrawlPage | null, set: ReadonlySet<string>): Promise<string | null> {
    if (row === null || row.text_sha256 === null || row.change_sha256 === null) {
      return row?.change_sha256 ?? null;
    }
    const bytes = await this.ctx.bucket.getBytes(bucketKeys.textCache(row.text_sha256));
    return bytes === null ? row.change_sha256 : changeHash(gunzipSync(bytes).toString('utf8'), set);
  }

  /**
   * Settles a host's answers of the run: its boilerplate gains the lines today's texts share
   * (`learnBoilerplate`), so a footer that re-renders a date each day is stripped on both sides;
   * when the set grew, every stored page of the host is re-hashed from its stored text under it,
   * then each answer is classified against its page's hash under the same set (D-945).
   */
  async settle(hostName: string): Promise<void> {
    const pending = this.pending.get(hostName) ?? [];
    this.pending.delete(hostName);
    const previous = this.hostStates.get(hostName) ?? { boilerplate: [], terms: null };
    const before = new Set(previous.boilerplate);
    const learned = learnBoilerplate(
      pending.map((item) => item.text).filter((text): text is string => text !== null),
    );
    const added = [...learned].filter((line) => !before.has(line)).sort(byString);
    const lines = [...previous.boilerplate, ...added].slice(-BOILERPLATE_KEEP);
    const set = new Set(lines);
    const grown = !sameSet(set, before);
    if (grown) {
      this.hostStates.set(hostName, { ...previous, boilerplate: lines });
    }
    const answered = new Set(pending.map((item) => item.entry.url));
    for (const item of pending) {
      const prevHash = grown ? await this.storedHash(item.entry.row, set) : undefined;
      await this.apply(item.entry, item.result, item.text, set, prevHash);
    }
    if (!grown) return;
    for (const entry of this.entries.values()) {
      if (entry.host !== hostName || answered.has(entry.url) || entry.row === null) continue;
      entry.row = { ...entry.row, change_sha256: await this.storedHash(entry.row, set) };
    }
  }

  /** Classifies an answer (D-945), updates the page's row and keeps any event. */
  async apply(
    entry: Entry,
    result: FetchResult,
    text: string | null,
    boilerplate: ReadonlySet<string>,
    previousHash?: string | null,
  ): Promise<void> {
    const hash = text === null ? null : changeHash(text, boilerplate);
    const previous =
      entry.row === null || previousHash === undefined
        ? entry.row
        : { ...entry.row, change_sha256: previousHash };
    const kind = classify(previous, result, hash);
    this.results.set(entry.url, kind);
    const base = previous ?? freshRow(entry);
    const row: CrawlPage = {
      ...base,
      site_key: entry.site.site_key,
      state: entry.site.state,
      category: entry.site.category,
      page_kind: entry.pageKind,
      // The stored hash under today's boilerplate, so every row of a host shares one set.
      change_sha256: previous?.change_sha256 ?? null,
    };
    const nowIso = this.ctx.now.toISOString();
    const observed = new Date(this.deps.clock.now()).toISOString();
    switch (kind) {
      case 'new':
      case 'changed': {
        const textSha = await storeText(this.ctx.bucket, text ?? '');
        if (result.kind === 'ok') {
          row.etag = result.etag;
          row.last_modified = result.lastModified;
          row.last_status = result.status;
        }
        this.events.push({
          url: entry.url,
          host: entry.host,
          state: entry.site.state,
          site_key: entry.site.site_key,
          category: entry.site.category,
          page_kind: entry.pageKind,
          kind,
          previous_change_sha256: kind === 'new' ? null : (previous?.change_sha256 ?? null),
          change_sha256: hash,
          text_sha256: textSha,
          observed_at: observed,
          previous_checked_at: previous?.checked_at ?? null,
        });
        row.change_sha256 = hash;
        row.text_sha256 = textSha;
        row.checked_at = nowIso;
        row.last_changed_at = nowIso;
        row.consecutive_failures = 0;
        this.tally(entry.site).checked = true;
        if (kind === 'changed') this.tally(entry.site).changed += 1;
        break;
      }
      case 'unchanged':
        row.change_sha256 = hash ?? row.change_sha256;
        if (result.kind === 'ok') {
          row.etag = result.etag;
          row.last_modified = result.lastModified;
          row.last_status = result.status;
        } else {
          row.last_status = 304;
          this.bump(this.notModified, entry.site.state);
        }
        row.checked_at = nowIso;
        row.consecutive_failures = 0;
        this.tally(entry.site).checked = true;
        break;
      case 'gone_once':
        row.last_status = result.kind === 'error' ? result.status : null;
        row.consecutive_failures += 1;
        break;
      case 'gone':
        this.events.push({
          url: entry.url,
          host: entry.host,
          state: entry.site.state,
          site_key: entry.site.site_key,
          category: entry.site.category,
          page_kind: entry.pageKind,
          kind: 'gone',
          previous_change_sha256: previous?.change_sha256 ?? null,
          change_sha256: null,
          text_sha256: null,
          observed_at: observed,
          previous_checked_at: previous?.checked_at ?? null,
        });
        row.last_status = result.kind === 'error' ? result.status : null;
        row.change_sha256 = null;
        row.text_sha256 = null;
        row.consecutive_failures += 1;
        break;
      case 'error':
        row.last_status =
          result.kind === 'error' ? result.status : result.kind === 'ok' ? result.status : null;
        row.consecutive_failures += 1;
        break;
    }
    entry.row = row;
  }

  /** The work of one registrable domain: its sites' screens and discovery, then its pages oldest first. */
  async domain(domain: string, sites: readonly CrawlSite[]): Promise<void> {
    for (const site of sites) {
      if (this.timeUp()) break;
      const host = this.host(site.host);
      if (host.stopped !== null) continue;
      if (this.screenDue(site)) await this.screen(site);
      host.held = this.heldNow(site.host);
      // The screen may have stopped the host.
      if (host.held || this.host(site.host).stopped !== null) continue;
      const due = discoveryDue(site.site_key, this.ctx.today, this.listedSites.has(site.site_key));
      if (due && classFor(site.host) === 'crawl' && this.left(site.host) >= DISCOVERY_FETCHES) {
        await this.discover(site);
      }
    }
    for (const entry of this.entries.values()) {
      if (entry.domain !== domain) continue;
      const host = this.host(entry.host);
      host.held = host.held || this.heldNow(entry.host);
    }
    const pages = pageOrder(
      [...this.entries.values()]
        .filter((entry) => entry.domain === domain)
        .map((entry) => ({ entry, url: entry.url, checked_at: entry.row?.checked_at ?? null })),
    );
    for (const { entry } of pages) {
      await this.check(entry, false);
    }
    for (const host of new Set(pages.map(({ entry }) => entry.host))) {
      await this.settle(host);
    }
  }

  async execute(): Promise<ShardOutcome> {
    const domains = new Map<string, CrawlSite[]>();
    for (const entry of this.entries.values()) {
      if (!domains.has(entry.domain)) domains.set(entry.domain, []);
    }
    for (const site of [...this.member.sites].sort(byPopulation)) {
      if (!this.member.homed.has(site.site_key)) continue;
      const domain = registrableDomain(site.host);
      const list = domains.get(domain) ?? [];
      list.push(site);
      domains.set(domain, list);
    }
    const largest = (sites: readonly CrawlSite[]): number =>
      sites.reduce((most, site) => Math.max(most, site.population ?? -1), -1);
    const order = [...domains.entries()].sort(
      ([a, sa], [b, sb]) => largest(sb) - largest(sa) || byString(a, b),
    );
    const inFlight = this.deps.domainsInFlight ?? HOSTS_IN_FLIGHT;
    await pool(order, inFlight, async ([domain, sites]) => this.domain(domain, sites));

    // One more try for the pages that failed, when time remains (PIPE-page-selection).
    const again = this.retries.splice(0);
    for (const entry of again) {
      const host = this.host(entry.host);
      if (host.stopped === 'robots_unavailable') host.stopped = null;
    }
    const byDomain = new Map<string, Entry[]>();
    for (const entry of again) {
      const list = byDomain.get(entry.domain) ?? [];
      list.push(entry);
      byDomain.set(entry.domain, list);
    }
    await pool([...byDomain.values()], inFlight, async (list) => {
      for (const entry of list) {
        this.retried += 1;
        await this.check(entry, true);
      }
    });

    return this.write();
  }

  stateReports(rows: readonly CrawlPage[]): Record<string, StateReport> {
    const reports: Record<string, StateReport> = {};
    const report = (state: string): StateReport => (reports[state] ??= emptyStateReport());
    const rowsBySite = new Map<string, CrawlPage[]>();
    for (const row of rows) {
      const list = rowsBySite.get(row.site_key) ?? [];
      list.push(row);
      rowsBySite.set(row.site_key, list);
    }
    const counted = new Set<string>();
    for (const entry of this.entries.values()) {
      const site = entry.site;
      const r = report(site.state);
      const kind = this.results.get(entry.url);
      if (kind !== undefined) {
        r.results[kind] += 1;
        if (kind === 'new' || kind === 'changed' || kind === 'unchanged') r.pages_checked += 1;
      }
      if (counted.has(site.site_key)) continue;
      counted.add(site.site_key);
      const tally = this.tallies.get(site.site_key);
      const category = r.by_category[site.category];
      r.sites += 1;
      category.sites += 1;
      if (tally?.checked === true) {
        r.sites_checked += 1;
        category.sites_checked += 1;
      }
      if (tally?.discovered === true) r.sites_discovered += 1;
      category.changed_pages += tally?.changed ?? 0;
      const refusal: SiteRefusal | null =
        tally === undefined || tally.checked || tally.refusal === null
          ? null
          : siteRefusalOf(tally.refusal);
      if (refusal !== null) r.refused_sites[refusal] += 1;
      if (siteUnreachable(rowsBySite.get(site.site_key) ?? [], this.ctx.today)) {
        r.unreachable_sites += 1;
      }
    }
    for (const [state, count] of this.deferredPages) report(state).pages_deferred += count;
    for (const [state, count] of this.notModified) report(state).not_modified += count;
    for (const [state, byReason] of this.refusedPages) {
      for (const [reason, count] of byReason) report(state).refused_pages[reason] += count;
    }
    for (const event of this.events) report(event.state).events += 1;
    return reports;
  }

  async write(): Promise<ShardOutcome> {
    const rows = [...this.entries.values()]
      .map((entry) =>
        CrawlPageSchema.parse({
          ...(entry.row ?? freshRow(entry)),
          site_key: entry.site.site_key,
          state: entry.site.state,
          category: entry.site.category,
          page_kind: entry.pageKind,
        }),
      )
      .sort((a, b) => byString(a.url, b.url));
    const ctx = this.ctx;
    await writeFinal(ctx, crawlIndexKey(this.key), encodeNdjsonGz(rows), GZIP_TYPE);
    const hosts: Record<string, HostState> = {};
    for (const [host, state] of [...this.hostStates].sort(([a], [b]) => byString(a, b))) {
      if (this.member.inShard(registrableDomain(host))) hosts[host] = state;
    }
    const hostFile = HostStateFileSchema.parse({ version: 1, hosts });
    await writeFinal(
      ctx,
      crawlHostStateKey(this.key),
      new Uint8Array(gzipSync(Buffer.from(JSON.stringify(hostFile), 'utf8'))),
      GZIP_TYPE,
    );
    // Files of the state's keys beyond today's split belong to no shard now.
    const parts = this.member.shard.parts;
    const stale = [
      ...(await stateFiles(ctx.bucket, INDEX_PREFIX, this.member.owner, NDJSON_GZ)),
      ...(await stateFiles(ctx.bucket, HOST_STATE_PREFIX, this.member.owner, JSON_GZ)),
    ]
      .filter((file) => file.part >= parts)
      .map((file) => file.key);
    if (stale.length > 0) await ctx.bucket.delete(stale);

    const states = stateOrder([
      ...this.member.shard.states,
      ...this.events.map((event) => event.state),
    ]);
    for (const state of states) {
      await writeChangeEvents(
        ctx,
        state,
        ctx.today,
        this.key,
        this.events
          .filter((event) => event.state === state)
          .sort((a, b) => byString(a.observed_at, b.observed_at) || byString(a.url, b.url)),
      );
    }
    const held = [...this.hosts]
      .filter(([, run]) => run.held)
      .map(([host]) => host)
      .sort(byString);
    const finished = this.deps.clock.now();
    const report: CrawlReport = {
      day: ctx.today,
      shard: this.key,
      started_at: new Date(this.started).toISOString(),
      finished_at: new Date(finished).toISOString(),
      elapsed_minutes: Math.round(((finished - this.started) / 60_000) * 100) / 100,
      budget_minutes: this.deps.budgetMinutes,
      requests: this.requests,
      pages_retried: this.retried,
      hosts: this.hosts.size,
      held_hosts: held,
      states: this.stateReports(rows),
    };
    await writeCrawlReport(ctx, report);
    ctx.log.info('crawl_daily.shard', {
      shard: this.key,
      pages: rows.length,
      events: this.events.length,
      requests: this.requests,
      held: held.length,
      retried: this.retried,
    });
    return { report, events: this.events.length, rows: rows.length };
  }
}

/** The report's totals over its states, for the command line. */
export function reportTotals(report: CrawlReport): StateReport {
  const total = emptyStateReport();
  for (const state of Object.values(report.states)) {
    total.sites += state.sites;
    total.sites_checked += state.sites_checked;
    total.sites_discovered += state.sites_discovered;
    total.pages_checked += state.pages_checked;
    total.not_modified += state.not_modified;
    total.pages_deferred += state.pages_deferred;
    total.unreachable_sites += state.unreachable_sites;
    total.events += state.events;
    for (const key of Object.keys(total.results) as (keyof StateReport['results'])[]) {
      total.results[key] += state.results[key];
    }
    for (const [reason, count] of Object.entries(state.refused_pages)) {
      total.refused_pages[reason as PageRefusal] += count;
    }
    for (const [reason, count] of Object.entries(state.refused_sites)) {
      total.refused_sites[reason as SiteRefusal] += count;
    }
  }
  return total;
}
