// Forbidden hosts (D-331) and the blocked-host registry with its queue (PIPE-host-registry).
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../bucket.ts';
import type { DataBucket } from '../bucket.ts';
import { FetchRequestError, ForbiddenHostError } from './errors.ts';
import type { FetchClass } from './types.ts';

/**
 * Never requested, whatever the registers say. The Senate's eFD search asks every visitor to accept
 * its terms before a search (D-331 rule 2, D-942), so it stays out even if its register entry were
 * lost. elections.il.gov was listed only because its robots.txt disallows everything (D-325), which
 * no longer limits a request (D-982).
 */
export const NEVER_FETCHED_HOSTS: readonly string[] = ['efdsearch.senate.gov'];

/**
 * The fetch class of each host of the records and funding sources (PIPE-host-registry). A
 * request to a listed host with another class is a caller bug.
 */
export const RECORD_HOST_CLASSES: Readonly<Record<string, FetchClass>> = {
  'voteview.com': 'dataset',
  'www.govinfo.gov': 'dataset',
  'data.openstates.org': 'dataset',
  // Roll-call XML files of the House Clerk and the Senate are adapter class.
  'clerk.house.gov': 'adapter',
  'www.senate.gov': 'adapter',
  'www.fec.gov': 'dataset',
  'docquery.fec.gov': 'adapter',
  'efilingapps.fec.gov': 'api',
  'api.open.fec.gov': 'api',
  'fecgov.statuspage.io': 'api',
  // The House Clerk's yearly financial disclosure indexes; the filed PDFs are linked, never fetched.
  'disclosures-clerk.house.gov': 'dataset',
  // The ethics committees' listing pages and documents are read as crawl pages.
  'ethics.house.gov': 'crawl',
  'conduct.house.gov': 'crawl',
  'www.ethics.senate.gov': 'crawl',
  // The House Clerk's lobbying disclosure lists and zips.
  'disclosurespreview.house.gov': 'dataset',
  // Local votes: Legistar, the CivicClerk tenants and the cities' Socrata portals.
  'webapi.legistar.com': 'api',
  'stjosephmo.api.civicclerk.com': 'api',
  'penderconc.api.civicclerk.com': 'api',
  'datahub.austintexas.gov': 'api',
  'www.dallasopendata.com': 'api',
  // The Socrata catalog search that finds council-vote sets beyond Austin and Dallas (12b 1.8).
  'api.us.socrata.com': 'api',
  // State campaign finance files. data.wa.gov, prd.tecprd.ethicsefile.com and the host its zip
  // redirects to are left out: filing adapters read them with the adapter class.
  'apps.elections.virginia.gov': 'dataset',
  'cf.ncsbe.gov': 'dataset',
  'www.ethics.la.gov': 'dataset',
};

/** Throws `host_class` when `host` is listed in RECORD_HOST_CLASSES with another class. */
export function assertHostClass(host: string, cls: FetchClass): void {
  const listed = RECORD_HOST_CLASSES[host.toLowerCase()];
  if (listed !== undefined && listed !== cls) {
    throw new FetchRequestError('host_class');
  }
}

/** The only files the pipeline reads from docquery.fec.gov: posted `.fec` filings (D-331). */
export const DOCQUERY_POSTED_PATH = /^\/dcdev\/posted\/[1-9]\d{0,9}\.fec$/;

const DOCQUERY_HOST = 'docquery.fec.gov';

/**
 * On docquery.fec.gov only `/robots.txt` and a posted `.fec` file may be requested: the report
 * viewer pages are receipt links and are never fetched (D-331).
 */
export function assertPathAllowed(host: string, pathname: string): void {
  if (host.toLowerCase() !== DOCQUERY_HOST) {
    return;
  }
  if (pathname === '/robots.txt' || DOCQUERY_POSTED_PATH.test(pathname)) {
    return;
  }
  throw new ForbiddenHostError(DOCQUERY_HOST);
}

const HOUR_MS = 60 * 60 * 1000;

/** Refusal cooldown (20 hours) so a daily job starting slightly earlier the next day is never skipped. */
export const BLOCKED_RETRY_MS = 20 * HOUR_MS;

/** Refusal cooldown tiers before a marked host is probed again from CI (20 hours). */
export const BLOCKED_RETRY_TIERS_MS: readonly number[] = [BLOCKED_RETRY_MS];

/** Shorter refusal cooldown for Senate LIS so the 2-hourly Congress vote reader retries on its next run. */
export const SENATE_REFUSAL_RETRY_MS = 90 * 60 * 1000;

/** Per-host refusal cooldown overrides (lower-case hostname -> cooldown ms). */
export const HOST_BLOCKED_RETRY_MS: Readonly<Record<string, number>> = {
  'www.senate.gov': SENATE_REFUSAL_RETRY_MS,
};

/**
 * A host marked `blocked_from_ci` only for transient HTTP 429 rate limits (`repeated_429`) is
 * tried again from CI after a short cooldown rather than the refusal backoff window.
 */
export const RATE_LIMIT_RETRY_MS = 6 * HOUR_MS;

/**
 * Hosts confirmed to answer plain HTTP GET requests whose stale pre-reopen block marks should be
 * lifted once on CI startup so they resume daily collection immediately.
 */
export const PLAIN_GET_REENABLED_HOSTS: readonly string[] = [
  'lis.njleg.state.nj.us',
  'query.wikidata.org',
  'sos.ms.gov',
  'webapi.legistar.com',
  'www.cga.ct.gov',
  'www.leg.state.nv.us',
  'www.miamidade.gov',
  'www.ncleg.gov',
  'www.sos.ms.gov',
];

/** Cutoff timestamp before which stale block marks on `PLAIN_GET_REENABLED_HOSTS` are cleared. */
export const PLAIN_GET_REENABLED_BEFORE = '2026-12-25T00:00:00.000Z';

const PLAIN_GET_REENABLED_SET: ReadonlySet<string> = new Set(PLAIN_GET_REENABLED_HOSTS);

/** Alias kept alongside SENATE_REFUSAL_RETRY_MS for callers using the blocked-retry name. */
export const SENATE_BLOCKED_RETRY_MS = SENATE_REFUSAL_RETRY_MS;

/**
 * Cooldown before a `blocked_from_ci` host is tried again from CI: 6 hours for transient rate
 * limits (`repeated_429`), a host-specific override when configured (90 minutes for Senate LIS
 * `www.senate.gov`), and 20 hours for other refusals (`challenge`, `first_request_403`).
 */
export function blockedRetryMs(
  reason: BlockReason | null,
  consecutiveBlocks = 1,
  host?: string,
): number {
  if (reason === 'repeated_429') {
    return RATE_LIMIT_RETRY_MS;
  }
  if (host !== undefined) {
    const override = HOST_BLOCKED_RETRY_MS[host.toLowerCase()];
    if (override !== undefined) {
      return override;
    }
  }
  const index = Math.min(
    BLOCKED_RETRY_TIERS_MS.length - 1,
    Math.max(0, Math.floor(consecutiveBlocks) - 1),
  );
  return BLOCKED_RETRY_TIERS_MS[index] ?? BLOCKED_RETRY_MS;
}

/**
 * Minimum gap between request starts for unkeyed public hosts whose query service throttles
 * concurrent CI runners more tightly than the default `MIN_GAP_MS` (2s).
 */
export const HOST_MIN_GAP_MS: Readonly<Record<string, number>> = {
  'query.wikidata.org': 5_000,
};

/** The host's floor gap between request starts: its entry in HOST_MIN_GAP_MS, never under `floorMs`. */
export function hostMinGapMs(host: string, floorMs: number): number {
  return Math.max(floorMs, HOST_MIN_GAP_MS[host.toLowerCase()] ?? 0);
}

/**
 * Per-host base retry delay (ms) after HTTP 429 for shared public query services whose rate-limit
 * window exceeds the default exponential backoff (28s total across 3 retries). Wikidata Query
 * Service enforces a 60-second sliding window, so 20s / 40s / 80s clears transient bursts.
 */
export const HOST_429_BACKOFF_BASE_MS: Readonly<Record<string, number>> = {
  'query.wikidata.org': 20_000,
};

/**
 * In-process cooldown (ms) after exhausting HTTP 429 retries on a shared public query service
 * whose transient bursts must not write a global 6-hour CI host block.
 */
export const HOST_429_COOLDOWN_MS: Readonly<Record<string, number>> = {
  'query.wikidata.org': 60_000,
};

/**
 * Shared public query hosts where exhausted HTTP 429 retries cool down only inside the current
 * process so one parallel state job never writes a global 6-hour host block that starves others.
 */
export const PROCESS_LOCAL_429_HOSTS: ReadonlySet<string> = new Set(['query.wikidata.org']);

/** True when HTTP 429 exhaustion on `host` stays scoped to the current process instead of `hosts.json`. */
export function isProcessLocalRateLimitHost(host: string): boolean {
  return PROCESS_LOCAL_429_HOSTS.has(host.toLowerCase());
}

/** Backoff delay (ms) for 1-indexed retry `attempt` after HTTP 429 on `host`. */
export function hostRateLimitBackoffMs(
  host: string,
  attempt: number,
  defaultBaseMs: number,
): number {
  const customBase = HOST_429_BACKOFF_BASE_MS[host.toLowerCase()];
  if (customBase !== undefined) {
    return 2 ** Math.max(0, attempt - 1) * customBase;
  }
  return 2 ** attempt * defaultBaseMs;
}

/** In-process cooldown (ms) applied when a process-local 429 host exhausts retries. */
export function hostRateLimitCooldownMs(host: string): number {
  return HOST_429_COOLDOWN_MS[host.toLowerCase()] ?? 60_000;
}

/**
 * The pipeline variables that hold a key a public API issued the project (D-981, D-1005), and
 * the GitHub Actions job token, which lifts the per-address limit of GitHub's API off a shared
 * runner.
 */
export const API_KEY_VARIABLES = ['FEC_API_KEY', 'CORPUS_LAW_KEY', 'GITHUB_TOKEN'] as const;
export type ApiKeyVariable = (typeof API_KEY_VARIABLES)[number];

/**
 * A host of a keyed public API (D-981): the variable that holds its key, the header the key
 * travels in, and the API's published limit per key and hour.
 */
export type KeyedApiHost = {
  readonly host: string;
  readonly keyVariable: ApiKeyVariable;
  readonly keyHeader: string;
  readonly limitPerHour: number;
};

/** A results host whose terms allow reading live returns on election night, from its poll-closing hour (D-945). */
export type ElectionNightHost = {
  readonly host: string;
  /** `HH:MM`, local time of the request's state. */
  readonly pollsCloseLocal: string;
};

export type SourceHostRules = {
  readonly forbiddenHosts: readonly string[];
  readonly resultsHosts: readonly string[];
  readonly keyedApis: readonly KeyedApiHost[];
  /** Results hosts with `election_night_reads: true` (D-945); absent: none. */
  readonly electionNightHosts?: readonly ElectionNightHost[];
};

/** The share of a keyed API's published hourly limit the fetcher uses (D-981). */
export const KEYED_API_LIMIT_SHARE = 0.9;

/**
 * The least time between two request starts to a keyed API's host, so that at most
 * KEYED_API_LIMIT_SHARE of its hourly limit is used in any hour (D-981); never under `floorMs`.
 */
export function keyedApiGapMs(limitPerHour: number, floorMs: number): number {
  const budget = Math.max(1, Math.floor(limitPerHour * KEYED_API_LIMIT_SHARE));
  return Math.max(floorMs, Math.ceil(HOUR_MS / budget));
}

/** The keyed API entry of exactly `host` (no subdomain), or null. */
export function keyedApiFor(host: string, rules: SourceHostRules): KeyedApiHost | null {
  const lower = host.toLowerCase();
  return rules.keyedApis.find((entry) => entry.host === lower) ?? null;
}

/**
 * The only hosts the GitHub token goes to: GitHub's API and its raw file host. It is withheld
 * from any other host a redirect names, codeload.github.com included, which serves a public
 * repository's archive without it.
 */
export const GITHUB_TOKEN_HOSTS: readonly string[] = [
  'api.github.com',
  'raw.githubusercontent.com',
];

/**
 * The hosts beyond its keyed_api entry that a key is sent to on purpose: the api.data.gov key that
 * OpenFEC takes is also the key of api.congress.gov, which congress-photos reads (D-981).
 */
export const KEY_ALSO_REGISTERED_HOSTS: Readonly<Record<ApiKeyVariable, readonly string[]>> = {
  FEC_API_KEY: ['api.congress.gov'],
  CORPUS_LAW_KEY: [],
  GITHUB_TOKEN: GITHUB_TOKEN_HOSTS,
};

/** Every host the key in `variable` is registered for: its keyed_api hosts and the pairs above. */
export function keyRegisteredHosts(
  variable: ApiKeyVariable,
  rules: SourceHostRules,
): readonly string[] {
  const listed = new Map<ApiKeyVariable, readonly string[]>();
  for (const entry of rules.keyedApis) {
    listed.set(entry.keyVariable, [...(listed.get(entry.keyVariable) ?? []), entry.host]);
  }
  return [...(listed.get(variable) ?? []), ...KEY_ALSO_REGISTERED_HOSTS[variable]];
}

/** True when `host` is `listed` or a subdomain of it. */
export function hostIsOrUnder(host: string, listed: string): boolean {
  const h = host.toLowerCase();
  const l = listed.toLowerCase();
  return h === l || h.endsWith(`.${l}`);
}

/**
 * Shared object storage: Amazon S3 (path-style and bucket hosts of every region), Google Cloud
 * Storage and Azure Blob Storage. One such host serves the buckets of many publishers, and it
 * answers 403 for a key that does not exist when the bucket does not let anyone list it, so a plain
 * 403 there is that one object's answer, never the host refusing the crawler (7.1 rule 5). A
 * challenge page from such a host still blocks it.
 */
const SHARED_STORAGE_HOSTS: readonly RegExp[] = [
  /^(?:[a-z0-9.-]+\.)?s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com$/,
  /^(?:[a-z0-9._-]+\.)?storage\.googleapis\.com$/,
  /^[a-z0-9]+\.blob\.core\.windows\.net$/,
];

/** True when `host` is a shared object storage host (SHARED_STORAGE_HOSTS). */
export function isSharedStorageHost(host: string): boolean {
  const lower = host.toLowerCase();
  return SHARED_STORAGE_HOSTS.some((pattern) => pattern.test(lower));
}

/** Multi-tenant Legistar Web API host serving independent municipal clients under `/v1/<client>/`. */
export const LEGISTAR_API_HOST = 'webapi.legistar.com';

/** Extracts the lower-cased Legistar client slug from `/v1/<client>/...`, or null. */
export function legistarClientOf(url: URL): string | null {
  if (url.hostname.toLowerCase() !== LEGISTAR_API_HOST) {
    return null;
  }
  const match = /^\/v1\/([a-z0-9][a-z0-9._-]*)(?:\/|$)/i.exec(url.pathname);
  return match?.[1]?.toLowerCase() ?? null;
}

/**
 * Tenant-scoped key for a multi-tenant API URL (`webapi.legistar.com/v1/<client>`), or null when
 * the URL does not address an individual tenant.
 */
export function multiTenantKeyOf(url: URL): string | null {
  const client = legistarClientOf(url);
  return client === null ? null : `${LEGISTAR_API_HOST}/v1/${client}`;
}

/**
 * True for multi-tenant API hosts where a plain 403 belongs to a single disabled or restricted
 * tenant rather than the entire host. A challenge page from such a host still blocks it globally.
 */
export function isMultiTenantApiHost(host: string): boolean {
  return host.toLowerCase() === LEGISTAR_API_HOST;
}

/**
 * A meeting platform whose terms or robots refuse collection (12b 1.8): every host under `domain`
 * is refused before any request, whatever the register says, except the hosts under an `except`
 * domain. `sourceId` is its `forbidden: true` entry of data/sources.yaml.
 */
export type ForbiddenPlatform = {
  readonly sourceId: string;
  readonly domain: string;
  readonly except: readonly string[];
};

/**
 * BoardDocs and CivicClerk's portal pages (which serve hard anti-bot challenges). The CivicClerk
 * API tenants (`<tenant>.api.civicclerk.com`) are not portal pages: the two the local vote readers
 * use keep their own entry (`civicclerk-votes`), and the others fall under the register's rules.
 */
export const FORBIDDEN_PLATFORMS: readonly ForbiddenPlatform[] = [
  { sourceId: 'boarddocs', domain: 'boarddocs.com', except: [] },
  { sourceId: 'civicclerk-portal', domain: 'civicclerk.com', except: ['api.civicclerk.com'] },
];

/** The register id of the forbidden platform `host` belongs to, or null. */
export function forbiddenPlatformOfHost(host: string): string | null {
  const lower = host.toLowerCase().replace(/\.$/, '');
  const platform = FORBIDDEN_PLATFORMS.find(
    (candidate) =>
      hostIsOrUnder(lower, candidate.domain) &&
      !candidate.except.some((excepted) => hostIsOrUnder(lower, excepted)),
  );
  return platform?.sourceId ?? null;
}

/** A forbidden source's host, a subdomain of one, a never-fetched host or a forbidden platform's. */
export function isForbiddenHost(host: string, rules: SourceHostRules): boolean {
  return (
    [...rules.forbiddenHosts, ...NEVER_FETCHED_HOSTS].some((listed) =>
      hostIsOrUnder(host, listed),
    ) || forbiddenPlatformOfHost(host) !== null
  );
}

const HostEntrySchema = z.strictObject({
  status: z.enum(['ok', 'blocked_from_ci']),
  since: IsoInstantSchema,
  last_status: z.int().min(0).max(999).nullable(),
  last_checked_at: IsoInstantSchema,
  reason: z.enum(['challenge', 'first_request_403', 'repeated_429']).nullable(),
  consecutive_blocks: z.int().min(0).max(1_000_000).optional(),
});
export type HostEntry = z.infer<typeof HostEntrySchema>;
export type BlockReason = NonNullable<HostEntry['reason']>;

/** `pipeline-state/hosts.json`. */
export const HostRegistrySchema = z.record(z.string(), HostEntrySchema);
export type HostRegistryFile = z.infer<typeof HostRegistrySchema>;

/** The registry of hosts that blocked a CI runner. One process reads and writes it at a time. */
export class HostRegistry {
  readonly #bucket: DataBucket;
  #hosts: Record<string, HostEntry> = {};

  constructor(bucket: DataBucket) {
    this.#bucket = bucket;
  }

  async load(): Promise<void> {
    this.#hosts = {
      ...((await this.#bucket.getJson(bucketKeys.hosts(), HostRegistrySchema)) ?? {}),
    };
  }

  entry(host: string): HostEntry | null {
    return this.#hosts[host.toLowerCase()] ?? null;
  }

  /** The hosts marked `blocked_from_ci`, in byte order. */
  blockedHosts(): readonly string[] {
    return Object.entries(this.#hosts)
      .filter(([, entry]) => entry.status === 'blocked_from_ci')
      .map(([host]) => host)
      .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  }

  /**
   * Blocked and still within its cooldown: 20 hours for general refusals (`challenge`,
   * `first_request_403`), 90 minutes for `www.senate.gov`, and 6 hours for transient rate limits
   * (`repeated_429`). After that one request is allowed and recorded.
   */
  isBlocked(host: string, nowMs: number): boolean {
    const found = this.entry(host);
    return (
      found !== null &&
      found.status === 'blocked_from_ci' &&
      nowMs - Date.parse(found.since) < blockedRetryMs(found.reason, found.consecutive_blocks, host)
    );
  }

  markBlocked(host: string, status: number, reason: BlockReason, nowIso: string): void {
    const prev = this.entry(host);
    const prevCount =
      prev !== null && prev.status === 'blocked_from_ci' ? (prev.consecutive_blocks ?? 1) : 0;
    const consecutive_blocks = reason === 'repeated_429' ? prevCount : prevCount + 1;
    this.#hosts[host.toLowerCase()] = {
      status: 'blocked_from_ci',
      since: nowIso,
      last_status: status,
      last_checked_at: nowIso,
      reason,
      consecutive_blocks,
    };
  }

  /**
   * Removes every `first_request_403` mark on a shared object storage host, which the fetcher no
   * longer sets (a 403 there is one object's answer), so each such host is asked again. Returns
   * the hosts removed, in byte order; the caller saves the file when there are any.
   */
  liftSharedStorageBlocks(): readonly string[] {
    const lifted = Object.entries(this.#hosts)
      .filter(
        ([host, entry]) =>
          entry.status === 'blocked_from_ci' &&
          entry.reason === 'first_request_403' &&
          isSharedStorageHost(host),
      )
      .map(([host]) => host)
      .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    if (lifted.length > 0) {
      const removed = new Set(lifted);
      this.#hosts = Object.fromEntries(
        Object.entries(this.#hosts).filter(([host]) => !removed.has(host)),
      );
    }
    return lifted;
  }

  /**
   * Removes every `first_request_403` mark on a multi-tenant API host (such as
   * `webapi.legistar.com`), where a plain 403 belongs to a single tenant and no longer blocks the
   * entire host. Returns the hosts removed, in byte order.
   */
  liftMultiTenantApiBlocks(): readonly string[] {
    const lifted = Object.entries(this.#hosts)
      .filter(
        ([host, entry]) =>
          entry.status === 'blocked_from_ci' &&
          entry.reason === 'first_request_403' &&
          isMultiTenantApiHost(host),
      )
      .map(([host]) => host)
      .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    if (lifted.length > 0) {
      const removed = new Set(lifted);
      this.#hosts = Object.fromEntries(
        Object.entries(this.#hosts).filter(([host]) => !removed.has(host)),
      );
    }
    return lifted;
  }

  /**
   * Removes stale `blocked_from_ci` marks recorded before `beforeIso` on hosts verified to answer
   * plain GET requests (`PLAIN_GET_REENABLED_HOSTS`). Any fresh block recorded on or after
   * `beforeIso` stays in place.
   */
  liftReenabledHostBlocks(beforeIso: string = PLAIN_GET_REENABLED_BEFORE): readonly string[] {
    const cutoffMs = Date.parse(beforeIso);
    const lifted = Object.entries(this.#hosts)
      .filter(
        ([host, entry]) =>
          entry.status === 'blocked_from_ci' &&
          PLAIN_GET_REENABLED_SET.has(host.toLowerCase()) &&
          Date.parse(entry.since) < cutoffMs,
      )
      .map(([host]) => host)
      .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    if (lifted.length > 0) {
      const removed = new Set(lifted);
      this.#hosts = Object.fromEntries(
        Object.entries(this.#hosts).filter(([host]) => !removed.has(host)),
      );
    }
    return lifted;
  }

  markOk(host: string, status: number, nowIso: string): void {
    const found = this.entry(host);
    this.#hosts[host.toLowerCase()] = {
      status: 'ok',
      since: found !== null && found.status === 'ok' ? found.since : nowIso,
      last_status: status,
      last_checked_at: nowIso,
      reason: null,
    };
  }

  async save(): Promise<void> {
    await this.#bucket.putJson(bucketKeys.hosts(), this.#hosts, HostRegistrySchema);
  }
}

const FETCH_CLASSES = [
  'dataset',
  'adapter',
  'crawl',
  'api',
] as const satisfies readonly FetchClass[];

const QueueEntrySchema = z.strictObject({
  url: z.string().min(1).max(4096),
  class: z.enum(FETCH_CLASSES),
  state: z.string().nullable(),
  purpose: z.string().min(1).max(200),
  queued_at: IsoInstantSchema,
});
export type QueueEntry = z.infer<typeof QueueEntrySchema>;

/** `pipeline-state/fetch-queue/<host>.json`: the URLs waiting for the local fetch. */
export const FetchQueueSchema = z.array(QueueEntrySchema);

export async function readQueue(bucket: DataBucket, host: string): Promise<QueueEntry[]> {
  return [
    ...((await bucket.getJson(bucketKeys.fetchQueue(host.toLowerCase()), FetchQueueSchema)) ?? []),
  ];
}

/** Appends `entry` unless its URL is already queued. */
export async function queueForLocalFetch(
  bucket: DataBucket,
  host: string,
  entry: QueueEntry,
): Promise<void> {
  // A public landing page may hand out a signed Azure download. The host
  // refusal still applies, but the temporary grant must never enter the queue.
  const target = URL.parse(entry.url);
  if (
    target?.hostname.endsWith('.blob.core.windows.net') &&
    [...target.searchParams.keys()].some((key) => key.toLowerCase() === 'sig')
  )
    return;
  const queue = await readQueue(bucket, host);
  if (queue.some((queued) => queued.url === entry.url)) {
    return;
  }
  queue.push(entry);
  await bucket.putJson(bucketKeys.fetchQueue(host.toLowerCase()), queue, FetchQueueSchema);
}

/** Removes the entries for `urls`; an emptied queue is deleted. */
export async function removeFromQueue(
  bucket: DataBucket,
  host: string,
  urls: readonly string[],
): Promise<void> {
  const key = bucketKeys.fetchQueue(host.toLowerCase());
  const drop = new Set(urls);
  const queue = await readQueue(bucket, host);
  const kept = queue.filter((entry) => !drop.has(entry.url));
  if (kept.length === queue.length) {
    return;
  }
  if (kept.length === 0) {
    await bucket.delete([key]);
    return;
  }
  await bucket.putJson(key, kept, FetchQueueSchema);
}
