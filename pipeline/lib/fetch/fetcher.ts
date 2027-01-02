// The pipeline's one way out to the network (PIPE-fetch). Every rule of the crawl policy (D-331)
// is applied here, in one request path shared by fetch(), download() and stream(). robots.txt is
// read and recorded with each request but never refuses one (D-982). A URL's collection mode
// (D-1005) routes it: a `browser` URL goes to the shared browser path in a job that has one, and a
// `browser-local` or `manual` URL is left for the owner's machine.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { Logger } from '@citizenrun/shared';
import type { DataBucket } from '../bucket.ts';
import type { RefusePath } from './browser.ts';
import { createManifestWriter } from './browser-manifest.ts';
import { storeRawBody } from './cache.ts';
import {
  classifyChallenge,
  detectDisguisedBlockPage,
  isAcceptedCheckPage,
  isRateLimitAnswer,
  isSoftBlockVendor,
  isStrikeMarker,
} from './challenge.ts';
import type {
  ChallengeMarker,
  DisguisedBlockResult,
  DisguisedBlockVendor,
  ExpectedPayloadKind,
} from './challenge.ts';
import type { Clock } from './clock.ts';
import { FetchRequestError, ForbiddenHostError } from './errors.ts';
import { SCHOOL_ASSETS, schoolPageUrl } from './school-page.ts';
import { HostLock } from './host-lock.ts';
import { FALLBACK_ZONE, electionNightAllowed, isElectionNight } from './hours.ts';
import {
  API_KEY_VARIABLES,
  GITHUB_TOKEN_HOSTS,
  HostRegistry,
  PLAIN_GET_REENABLED_BEFORE,
  assertHostClass,
  assertPathAllowed,
  hostIsOrUnder,
  hostMinGapMs,
  hostRateLimitBackoffMs,
  hostRateLimitCooldownMs,
  isForbiddenHost,
  isProcessLocalRateLimitHost,
  isSharedStorageHost,
  keyedApiFor,
  keyRegisteredHosts,
  keyedApiGapMs,
  multiTenantKeyOf,
  queueForLocalFetch,
} from './hosts.ts';
import type { ApiKeyVariable, BlockReason, SourceHostRules } from './hosts.ts';
import { DailyCapError, HostLimiter, MIN_GAP_MS } from './rate.ts';
import {
  liftReenabledHostModes,
  readHostModes,
  recordHostResult,
  repairHostState,
} from './host-modes.ts';
import {
  NO_MODE_RULES,
  effectiveMode,
  isBrowserLocalProbeDue,
  isHostModeProbeDue,
} from './modes.ts';
import type { HostModes, ModeRules } from './modes.ts';
import { isUrlTermsUnread } from './policy.ts';
import { ROBOTS_MAX_BYTES, RobotsCache, robotsDecision } from './robots.ts';
import type { RobotsRecord, RobotsVerdict } from './robots.ts';
import type { Transport, TransportResponse } from './transport.ts';
import type {
  BrowserPath,
  FetchClass,
  FetchRequest,
  FetchResult,
  Fetcher,
  ManifestWriter,
  StreamMeta,
  StreamResult,
} from './types.ts';
import { assertFetcherMayStart, productToken } from './user-agent.ts';

/** Default body limit of fetch() (PIPE-fetch). */
export const PAGE_MAX_BYTES = 20_000_000;
/** Default body limit of download() (PIPE-fetch). */
export const DOWNLOAD_MAX_BYTES = 200_000_000;
/** Until the response headers arrive. */
export const HEADERS_TIMEOUT_MS = 15_000;
/** Maximum opt-in pre-answer response-header timeout for slow dataset CSV exports. */
export const MAX_HEADERS_TIMEOUT_MS = 120_000;
/** A whole fetch() request. */
export const PAGE_TIMEOUT_MS = 120_000;

/** Resolves an optional per-request headers timeout, clamped safely to MAX_HEADERS_TIMEOUT_MS. */
export function effectiveHeadersTimeoutMs(requested: number | undefined): number {
  if (requested === undefined || !Number.isFinite(requested) || requested <= 0) {
    return HEADERS_TIMEOUT_MS;
  }
  return Math.min(Math.max(1, Math.floor(requested)), MAX_HEADERS_TIMEOUT_MS);
}
/** A download() with no new bytes for this long stops (D-331). */
export const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;
/** Redirects followed for one request (D-331). */
export const MAX_REDIRECTS = 5;
/** Retries after a 429 or 503 (D-326). */
export const MAX_RETRIES = 3;
/** The back-off unit: 2^attempt times this (D-326). */
export const BACKOFF_BASE_MS = 2000;
/** The longest Retry-After honoured (D-326). */
export const RETRY_AFTER_CAP_MS = 3_600_000;
/** A crawl request told to wait longer than this defers its host instead of sleeping (D-884). */
export const CRAWL_DEFER_AFTER_MS = 60_000;
/** The bytes of a 403, 429 or 503 body read for the challenge scan; a 2xx body under this is scanned too. */
export const CHALLENGE_SCAN_BYTES = 65_536;
/** The bytes of a non-2xx body an `api` request keeps as `bodyHead` (D-984). */
export const BODY_HEAD_BYTES = 4096;
/** The body of the Legistar API's 403 to a client that needs a token: an answer, not a block (D-984). */
const TOKEN_REQUIRED_TEXT = 'Token is required';
/** On election night, a results host that allows reading is asked at most once in this long (D-945). */
export const ELECTION_NIGHT_PACE_MS = 30 * 60 * 1000;
/** The folder of the shared state folder that keeps each such host's last election-night request (D-796). */
export const ELECTION_NIGHT_DIR = 'election-night';
/** The header an API key travels in when no keyed_api entry names another (D-981). */
export const DEFAULT_KEY_HEADER = 'x-api-key';
/**
 * The only hosts an Authorization header may go to: those of the api.data.gov key, Corpus Law,
 * whose key travels as a bearer token (PIPE-fetch, D-1005), GitHub's, which take the job's
 * GITHUB_TOKEN as one, and TrueProdigy's public CAD portal API, which requires its own anonymous
 * office session token from `/trueprodigy/cadpublic/auth/token` (zero credentials).
 */
export const AUTHORIZATION_HOSTS: readonly string[] = [
  'api.data.gov',
  'api.congress.gov',
  'corpuslaw.us',
  'prod-container.trueprodigyapi.com',
  ...GITHUB_TOKEN_HOSTS,
];

export { FetchRequestError, ForbiddenHostError, detectDisguisedBlockPage };
export type { DisguisedBlockResult, DisguisedBlockVendor, ExpectedPayloadKind };

export type FetcherDeps = {
  transport: Transport;
  clock: Clock;
  bucket: DataBucket;
  log: Logger;
  isCi: boolean;
  userAgent: string;
  repoRoot: string;
  hostRules: SourceHostRules;
  /** The keys of the keyed APIs of `hostRules` (D-981), by variable; null or absent when unset. */
  apiKeys: Readonly<Partial<Record<ApiKeyVariable, string | null>>>;
  zoneForState: (state: string) => string | null;
  electionDatesForState: (state: string) => readonly string[];
  stateDir: string;
  /** Requests to one host in one UTC day; 0 means no cap, absent means DAILY_CAP (D-996). */
  hostDailyCap?: number | undefined;
  /** True in a job that has a browser (PIPELINE_BROWSER, D-1005); absent means none. */
  browser?: boolean | undefined;
  /** Page loads per host per process on the browser path; 0 or absent means no cap (D-1005). */
  browserHostCap?: number | undefined;
  /** The register's URL-to-mode rules (D-1005); absent means every URL is `http`. */
  modeRules?: ModeRules | undefined;
  /**
   * The ids of the register's `browser` rows that record no terms reading (ruling R2): a URL such
   * a row governs is refused as `terms_unread` before any request. Absent means none.
   */
  termsUnreadSources?: ReadonlySet<string> | undefined;
  /** The hosts' recorded collection modes (D-1005); absent: read from the bucket on first use. */
  hostModes?: HostModes | undefined;
  /** The run the browser path's manifest rows belong to; absent: a local run id. */
  runId?: string | undefined;
  /** The register's refused paths (`refuse_paths`), applied to every browser request. */
  refusePath?: RefusePath | undefined;
  /** The browser path's manifest writer; absent: one for `runId`, flushed when the path closes. */
  manifest?: ManifestWriter | undefined;
  /** Opens the browser path; absent: Playwright's. A test passes a fake. */
  openBrowserPath?:
    ((fetcher: PipelineFetcher, opts: BrowserPathOpenOptions) => Promise<BrowserPath>) | undefined;
};

/** What the fetcher hands the browser path it opens. */
export type BrowserPathOpenOptions = {
  readonly manifest: ManifestWriter;
  readonly hostCap: number;
  readonly runId: string;
  readonly sourceIdFor: (url: string) => string | null;
};

export type ChallengeEntry = {
  url: string;
  class: FetchClass;
  state: string | null;
  purpose: string;
};

export interface PipelineFetcher extends Fetcher {
  /**
   * What robots.txt says of `url`, read through the cache, for the record: it never refuses a
   * request (D-982). A challenge page in its place stops the host, and a stopped host reads as one.
   */
  robotsFor(
    url: string,
  ): Promise<{ verdict: RobotsVerdict; decision: 'allowed' | 'disallowed' | 'absent' }>;
  acquireHostSlot(host: string): Promise<() => void>;
  isForbidden(host: string): boolean;
  /** `marker` is the kind of challenge; only a challenge page or a reload loop strikes the host. */
  reportChallenge(
    host: string,
    status: number,
    entry: ChallengeEntry,
    marker?: ChallengeMarker,
  ): Promise<void>;
  readonly userAgent: string;
  readonly origin: 'owner_machine' | 'github_runner';
  stoppedHosts(): readonly string[];
  /** Releases what the fetcher holds open, so the process can end. */
  close(): Promise<void>;
  /**
   * A host answered without a challenge (D-1005): in CI its strikes are reset and a
   * `blocked_from_ci` mark is lifted.
   */
  noteHostOk?(host: string, status: number): Promise<void>;
  /** The process's one browser path, opened on first use; only in a job that has a browser. */
  browserPath?(): Promise<BrowserPath>;
}

type Target = { url: URL; upgraded: boolean; httpRedirectOnly: boolean };

type Consume = (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>;

type Mode =
  | { kind: 'fetch'; maxBytes: number }
  | { kind: 'download'; key: string; maxBytes: number }
  | { kind: 'stream'; consume: Consume; maxBytes: number | null };

type Streamed = Extract<StreamResult, { kind: 'streamed' }>;

/** Consecutive plain HTTP refusals (401/403) that stop a host for the rest of the run. */
export const CONSECUTIVE_REFUSAL_STOP_THRESHOLD = 5;

/** What one request to one URL came to, decided while the host's slot was held. */
type Attempt =
  | {
      kind: 'final';
      result: FetchResult | Streamed;
      bytes?: number;
      cached?: boolean;
      /** True when the host answered with a plain HTTP refusal (401 or non-answered 403). */
      refusal?: true;
    }
  | { kind: 'body'; status: number; headers: Headers; body: Uint8Array }
  | { kind: 'redirect'; status: number; location: string }
  | { kind: 'retry'; status: number; retryAfterMs: number | null; waitMs: number | null }
  | {
      kind: 'block';
      status: number;
      reason: BlockReason;
      marker?: ChallengeMarker;
      /** The challenge seen on a 403, 429 or 503; it decides the strike and is never returned. */
      strikeMarker?: ChallengeMarker;
    }
  | {
      kind: 'block_tenant';
      tenantKey: string;
      status: number;
      bodyHead?: string;
    };

/**
 * What robots.txt says of a request, as the fetch.done line records it (D-982): `disallowed_read`
 * is a path robots.txt disallows that was requested anyway; `unavailable` is a robots.txt that gave
 * no answer (a 5xx, a network error, a redirect loop).
 */
export type RobotsRecordValue = 'allowed' | 'disallowed_read' | 'absent' | 'unavailable';

/** What the fetch.done line reports. */
type Trace = {
  host: string | null;
  status: number | null;
  robots: RobotsRecordValue | null;
  bytes: number;
  cached: boolean;
  authenticated: boolean;
};

class TooLargeError extends Error {
  override readonly name = 'TooLargeError';
}

/** An error `stream()`'s consumer threw; re-thrown to the caller once the request is aborted. */
class ConsumerError extends Error {
  override readonly name = 'ConsumerError';
  readonly original: unknown;

  constructor(original: unknown) {
    super('the stream consumer threw');
    this.original = original;
  }
}

/** A header value as a non-negative integer, or null. */
function nonNegativeInt(value: string | null): number | null {
  if (value === null || !/^\d{1,16}$/.test(value.trim())) {
    return null;
  }
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function isSameSiteRedirectHost(fromHost: string, toHost: string): boolean {
  const bare = (host: string) =>
    host
      .toLowerCase()
      .replace(/\.+$/u, '')
      .replace(/^www\./u, '');
  const a = bare(fromHost);
  const b = bare(toHost);
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

function parseTarget(raw: string, allowHttpToHttpsRedirect?: true): Target {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchRequestError('not a URL');
  }
  if (url.protocol === 'http:') {
    if (allowHttpToHttpsRedirect === true) {
      return { url, upgraded: false, httpRedirectOnly: true };
    }
    url.protocol = 'https:';
    return { url, upgraded: true, httpRedirectOnly: false };
  }
  if (url.protocol !== 'https:') {
    throw new FetchRequestError('only https URLs are fetched');
  }
  return { url, upgraded: false, httpRedirectOnly: false };
}

function checkHeaders(headers: Readonly<Record<string, string>>, host: string): void {
  for (const name of Object.keys(headers)) {
    const lower = name.toLowerCase();
    if (lower === 'cookie') {
      throw new FetchRequestError('a request never sends a cookie');
    }
    if (lower === 'authorization' && !AUTHORIZATION_HOSTS.includes(host)) {
      throw new FetchRequestError(
        'an Authorization header goes only to the api.data.gov hosts, corpuslaw.us and GitHub',
      );
    }
  }
}

/** Retry-After as seconds or an HTTP date, in milliseconds, capped at one hour. */
export function parseRetryAfter(value: string | null, nowMs: number): number | null {
  const ms = retryAfterWait(value, nowMs);
  return ms === null ? null : Math.min(ms, RETRY_AFTER_CAP_MS);
}

/** Retry-After as seconds or an HTTP date, in milliseconds, uncapped. */
function retryAfterWait(value: string | null, nowMs: number): number | null {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  let ms: number;
  if (/^\d+$/u.test(trimmed)) {
    ms = Number(trimmed) * 1000;
  } else {
    const at = Date.parse(trimmed);
    if (Number.isNaN(at)) {
      return null;
    }
    ms = Math.max(0, at - nowMs);
  }
  return ms;
}

/** Reads at most `limit` bytes; `over` is true when the body had more. The rest is cancelled. */
async function readLimited(
  body: AsyncIterable<Uint8Array> | null,
  limit: number,
): Promise<{ bytes: Uint8Array; over: boolean }> {
  if (body === null) {
    return { bytes: new Uint8Array(0), over: false };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  let over = false;
  for await (const chunk of body) {
    if (total + chunk.byteLength > limit) {
      chunks.push(chunk.subarray(0, limit - total));
      total = limit;
      over = true;
      break;
    }
    chunks.push(chunk);
    total += chunk.byteLength;
  }
  return { bytes: new Uint8Array(Buffer.concat(chunks)), over };
}

/** The first `BODY_HEAD_BYTES` of a body as text (D-984). */
function bodyHeadOf(bytes: Uint8Array): string {
  return Buffer.from(bytes.subarray(0, BODY_HEAD_BYTES)).toString('utf8');
}

/** fetch() and download() never take the stream path. */
function notStreamed(result: FetchResult | Streamed): FetchResult {
  if (result.kind === 'streamed') {
    throw new Error('a fetch or download request was streamed');
  }
  return result;
}

function utcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function isoAt(ms: number): string {
  return new Date(ms).toISOString();
}

/**
 * Whether a challenge strikes its host (D-1005): only a challenge page or a reload loop
 * (`isStrikeMarker`), never on a 429, and never for a request of the `api` or `dataset` class or one
 * carrying an API key, which no browser lane could serve. `cls` is null where the class is unknown.
 */
export function strikesHost(
  marker: ChallengeMarker | null | undefined,
  status: number,
  cls: FetchClass | null,
  keyed: boolean,
): boolean {
  return isStrikeMarker(marker) && status !== 429 && cls !== 'api' && cls !== 'dataset' && !keyed;
}

/**
 * True for a request whose collection mode only a register row may set: an API, a dataset or a
 * keyed API.
 */
export function modeFromRegisterOnly(cls: FetchClass, keyed: boolean): boolean {
  return cls === 'api' || cls === 'dataset' || keyed;
}

/** True when a response body is empty or contains only whitespace characters. */
function isEmptyOrWhitespace(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) {
    return true;
  }
  if (bytes.byteLength > CHALLENGE_SCAN_BYTES) {
    return false;
  }
  return Buffer.from(bytes).toString('utf8').trim().length === 0;
}

/**
 * True when a response looks like an HTML document by Content-Type or opening markup.
 */
function isHtmlResponse(headers: Headers, body: Uint8Array): boolean {
  const media = (headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (media === 'text/html' || media === 'application/xhtml+xml') {
    return true;
  }
  const head = Buffer.from(body.subarray(0, 1024))
    .toString('utf8')
    .replace(/^\uFEFF/u, '')
    .trimStart();
  return /^(?:<!doctype\s+html\b|<html\b|<head\b|<body\b|<title\b|<meta\b|<script\b)/iu.test(head);
}

/**
 * The challenge a 2xx body is, or null: scans small bodies via `classifyChallenge`, and ALWAYS
 * runs `detectDisguisedBlockPage()` on HTTP 200 HTML responses (even when `expectedKind` is
 * undefined or `Content-Length` is missing/chunked), so disguised 200-status challenge pages are
 * refused rather than stored.
 */
function scanSmallBody(status: number, headers: Headers, body: Uint8Array): ChallengeMarker | null {
  if (body.byteLength < CHALLENGE_SCAN_BYTES) {
    const classified = classifyChallenge({
      status,
      bodyHead: Buffer.from(body).toString('utf8'),
      bodyBytes: body.byteLength,
      setCookies: headers.getSetCookie(),
    });
    if (classified !== null) {
      return classified;
    }
  }
  if (status === 200 && isHtmlResponse(headers, body)) {
    const disguised = detectDisguisedBlockPage(body, 'html');
    if (disguised !== null && isSoftBlockVendor(disguised.vendor)) {
      return disguised.vendor;
    }
  }
  return null;
}

/** A 202 answer to a page read with fewer bytes than this is a waiting page, not the document. */
const WAITING_ANSWER_BYTES = 1024;

/**
 * True when a page or document read got a 202 with next to no body. It is an error, not a
 * challenge: these answers come and go, so the host keeps its mode and is asked again.
 */
function isWaitingAnswer(
  status: number,
  method: string,
  fetchClass: FetchClass,
  bytes: number,
): boolean {
  return (
    status === 202 &&
    method !== 'HEAD' &&
    (fetchClass === 'adapter' || fetchClass === 'crawl') &&
    bytes < WAITING_ANSWER_BYTES
  );
}

function guardExpectedPayload(
  status: number,
  bytes: Uint8Array,
  expectedKind: ExpectedPayloadKind | undefined,
): Attempt | null {
  if (expectedKind === undefined) {
    return null;
  }
  const detected = detectDisguisedBlockPage(bytes, expectedKind);
  if (detected === null) {
    return null;
  }
  if (isSoftBlockVendor(detected.vendor)) {
    return { kind: 'block', status, reason: 'challenge', marker: detected.vendor };
  }
  return { kind: 'final', result: { kind: 'error', status, reason: 'unexpected_payload' } };
}

/** The fetcher. Refuses to start without the public crawl policy (D-331). */
export function createFetcher(deps: FetcherDeps): PipelineFetcher {
  assertFetcherMayStart(deps.repoRoot);
  const { transport, clock, bucket, log } = deps;
  // A keyed API's host keeps the gap its published hourly limit needs (D-981), and hosts in
  // HOST_MIN_GAP_MS keep their gentler floor; every other host keeps MIN_GAP_MS.
  const gapFor = (host: string): number => {
    const floor = hostMinGapMs(host, MIN_GAP_MS);
    const keyed = keyedApiFor(host, deps.hostRules);
    return keyed === null ? floor : keyedApiGapMs(keyed.limitPerHour, floor);
  };
  const limiter = new HostLimiter(
    clock,
    new HostLock(deps.stateDir, clock, deps.hostDailyCap),
    gapFor,
  );
  // The keys that are set; a request whose URL holds one is refused before it is sent (D-981).
  const keyValues = Object.values(deps.apiKeys).filter(
    (value): value is string => typeof value === 'string' && value !== '',
  );
  const token = productToken();
  const stopped = new Set<string>();
  const stoppedTenants = new Set<string>();
  const stoppedAuthenticated = new Set<string>();
  // Hosts that may not be contacted before the instant a long Retry-After or local 429 cooldown named.
  const deferred = new Map<string, number>();
  // Hosts (and individual tenants on multi-tenant API hosts) that have answered a request in this run.
  const contacted = new Set<string>();
  const contactedTenants = new Set<string>();
  // Consecutive plain HTTP refusals (401/403) per host or tenant during this run.
  const consecutiveRefusals = new Map<string, number>();

  const isForbidden = (host: string): boolean => isForbiddenHost(host, deps.hostRules);

  // The last election-night request to a results host, kept beside the host locks so that every
  // process on the machine keeps one pace (D-945, D-796).
  const paceFile = (host: string): string =>
    join(deps.stateDir, ELECTION_NIGHT_DIR, encodeURIComponent(host));
  const lastElectionNightRequest = async (host: string): Promise<number | null> => {
    try {
      const value = Number.parseInt((await readFile(paceFile(host), 'utf8')).trim(), 10);
      return Number.isFinite(value) ? value : null;
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return null;
      }
      throw error;
    }
  };
  const noteElectionNightRequest = async (host: string, at: number): Promise<void> => {
    await mkdir(join(deps.stateDir, ELECTION_NIGHT_DIR), { recursive: true });
    await writeFile(paceFile(host), `${String(at)}\n`);
  };

  /**
   * True when `host` is a registered keyed API and the request carries its key, set and equal,
   * in the key's header (D-981): the daily cap does not govern that request.
   */
  const carriesApiKey = (host: string, headers: Readonly<Record<string, string>>): boolean => {
    const keyed = keyedApiFor(host, deps.hostRules);
    if (keyed === null) {
      return false;
    }
    const key = deps.apiKeys[keyed.keyVariable] ?? null;
    if (key === null || key === '') {
      return false;
    }
    const wanted = keyed.keyHeader.toLowerCase();
    return Object.entries(headers).some(
      ([name, value]) => name.toLowerCase() === wanted && value === key,
    );
  };

  // The header names a key travels in, and every host some key is registered for (D-981).
  const keyHeaderNames = new Set([
    DEFAULT_KEY_HEADER,
    ...deps.hostRules.keyedApis.map((entry) => entry.keyHeader.toLowerCase()),
  ]);
  const anyKeyHosts: ReadonlySet<string> = new Set(
    API_KEY_VARIABLES.flatMap((variable) => keyRegisteredHosts(variable, deps.hostRules)),
  );

  /**
   * The hosts a header may carry its value to, or null when it carries no key: a set key's value,
   * in any header, goes only to the hosts that key is registered for; any value in a key header
   * goes only to a host some key is registered for.
   */
  const keyHostsOf = (name: string, value: string): ReadonlySet<string> | null => {
    for (const variable of API_KEY_VARIABLES) {
      const key = deps.apiKeys[variable] ?? null;
      if (key !== null && key !== '' && (value === key || value === `Bearer ${key}`)) {
        return new Set(keyRegisteredHosts(variable, deps.hostRules));
      }
    }
    return keyHeaderNames.has(name.toLowerCase()) ? anyKeyHosts : null;
  };

  /**
   * The caller's headers for a redirect from `fromHost` to `toHost` (D-981): a key goes on to
   * another host only when that host is registered for the same key, and is withheld otherwise.
   */
  const headersForRedirect = (
    headers: Readonly<Record<string, string>>,
    fromHost: string,
    toHost: string,
  ): Readonly<Record<string, string>> => {
    if (toHost === fromHost) {
      return headers;
    }
    const kept = Object.entries(headers).filter(([name, value]) => {
      const hosts = keyHostsOf(name, value);
      return hosts === null || hosts.has(toHost);
    });
    if (kept.length === Object.keys(headers).length) {
      return headers;
    }
    log.warn('fetch.key_withheld', { from: fromHost, to: toHost });
    return Object.fromEntries(kept);
  };

  const baseHeaders = (): Record<string, string> => ({ 'User-Agent': deps.userAgent });

  /**
   * A request to one of GITHUB_TOKEN_HOSTS carries the job's token as a bearer token when it is
   * set and the caller sent no Authorization of its own; a request to any other host never does,
   * and a redirect off those hosts withholds it (headersForRedirect). The token is never logged.
   */
  const githubToken = deps.apiKeys.GITHUB_TOKEN ?? null;
  const withGithubToken = (req: FetchRequest): FetchRequest => {
    if (githubToken === null || githubToken === '') {
      return req;
    }
    let host: string;
    try {
      host = new URL(req.url).hostname.toLowerCase();
    } catch {
      return req;
    }
    const headers = req.headers ?? {};
    if (
      !GITHUB_TOKEN_HOSTS.includes(host) ||
      Object.keys(headers).some((name) => name.toLowerCase() === 'authorization')
    ) {
      return req;
    }
    return { ...req, headers: { ...headers, Authorization: `Bearer ${githubToken}` } };
  };

  // The host modes as they stood when the run began: a strike written in this run changes the
  // host's mode for the next run (D-1005).
  // In CI the first load also repairs the stored state once after D-1005's strike rule
  // (`repairHostState`): strikes no challenge page backs are dropped and plain-status blocks lifted.
  let modesLoad: Promise<HostModes> | null = null;
  const hostModes = (): Promise<HostModes> => {
    modesLoad ??=
      deps.hostModes === undefined
        ? (async () => {
            if (deps.isCi) {
              await repairHostState(bucket, log);
              await liftReenabledHostModes(bucket, log);
            }
            return readHostModes(bucket);
          })()
        : Promise.resolve(deps.hostModes);
    return modesLoad;
  };

  let registryLoad: Promise<HostRegistry> | null = null;

  const registry = (): Promise<HostRegistry> => {
    registryLoad ??= (async () => {
      // The registry is read after the host-state repair, which may lift marks in it.
      await hostModes();
      const loaded = new HostRegistry(bucket);
      await loaded.load();
      // In CI, a first-request 403 mark on shared object storage is one the rule no longer sets
      // (a 403 there is one object's answer): it is lifted, so the host is asked again.
      if (deps.isCi) {
        const lifted = loaded.liftSharedStorageBlocks();
        const liftedMultiTenant = loaded.liftMultiTenantApiBlocks();
        const reenabled =
          clock.now() >= Date.parse(PLAIN_GET_REENABLED_BEFORE)
            ? loaded.liftReenabledHostBlocks()
            : [];
        if (lifted.length > 0 || liftedMultiTenant.length > 0 || reenabled.length > 0) {
          await loaded.save();
          if (lifted.length > 0) {
            log.info('fetch.hosts_lifted', {
              reason: 'shared_storage_403',
              hosts: lifted.join(','),
            });
          }
          if (liftedMultiTenant.length > 0) {
            log.info('fetch.hosts_lifted', {
              reason: 'multi_tenant_403',
              hosts: liftedMultiTenant.join(','),
            });
          }
          if (reenabled.length > 0) {
            log.info('fetch.hosts_lifted', {
              reason: 'plain_get_reenabled',
              hosts: reenabled.join(','),
            });
          }
        }
      }
      return loaded;
    })();
    return registryLoad;
  };
  // Hosts struck in this run, hosts whose strikes this run has already reset, and expired
  // browser-local hosts that already received their single re-probe in this run.
  const struck = new Set<string>();
  const reset = new Set<string>();
  const probedBrowserLocal = new Set<string>();

  /** In CI, an answer without a challenge resets the host's strikes (and clears stale marks on plain HTTP 200), once per host and run. */
  const resetStrikes = async (host: string, via: 'http' | 'browser' = 'http'): Promise<void> => {
    if (!deps.isCi || reset.has(host)) {
      return;
    }
    const modes = await hostModes();
    const known = Object.hasOwn(modes, host) ? modes[host] : undefined;
    if (
      !struck.has(host) &&
      (known === undefined ||
        (via === 'browser' &&
          known.consecutive_challenges === 0 &&
          known.mode !== 'browser-local' &&
          !isHostModeProbeDue(known, clock.now())))
    ) {
      return;
    }
    reset.add(host);
    struck.delete(host);
    probedBrowserLocal.delete(host);
    const updated = await recordHostResult(bucket, host, 'ok', isoAt(clock.now()), { via });
    if (deps.hostModes === undefined) {
      modesLoad = Promise.resolve(updated);
    }
  };

  /**
   * Marks the host in CI and queues the URL; outside CI stops the host for the run (D-087). `strike`
   * is true only for a challenge page or a reload loop on a request a browser could make
   * (`strikesHost`); a plain status never moves the host's collection mode.
   */
  const block = async (
    host: string,
    status: number,
    reason: BlockReason,
    entry: ChallengeEntry | null,
    strike: boolean,
    authenticated = false,
  ): Promise<void> => {
    log.warn('fetch.host_blocked', { host, status, reason, ci: deps.isCi });
    if (authenticated) {
      stoppedAuthenticated.add(host);
      return;
    }
    if (!deps.isCi) {
      stopped.add(host);
      return;
    }
    const nowIso = isoAt(clock.now());
    const found = await registry();
    found.markBlocked(host, status, reason, nowIso);
    await found.save();
    if (entry !== null) {
      await queueForLocalFetch(bucket, host, { ...entry, queued_at: nowIso });
    }
    // A challenge page in CI is a strike against the host (PIPE-host-registry, D-1005).
    if (!strike) {
      return;
    }
    struck.add(host);
    reset.delete(host);
    const updated = await recordHostResult(bucket, host, 'challenge', nowIso);
    if (deps.hostModes === undefined) {
      modesLoad = Promise.resolve(updated);
    }
  };

  /** In CI, a host tried again after its cooldown that answered without a block is ok again. */
  const liftIfBlocked = async (host: string, status: number): Promise<void> => {
    if (!deps.isCi) {
      return;
    }
    const found = await registry();
    if (found.entry(host)?.status === 'blocked_from_ci') {
      found.markOk(host, status, isoAt(clock.now()));
      await found.save();
    }
  };

  /** One GET of robots.txt through the host's slot, following up to MAX_REDIRECTS redirects. */
  const fetchRobots = async (host: string): Promise<RobotsRecord> => {
    let url = new URL(`https://${host}/robots.txt`);
    for (let hops = 0; ; hops += 1) {
      const hopHost = url.hostname.toLowerCase();
      if (isForbidden(hopHost)) {
        throw new ForbiddenHostError(hopHost);
      }
      if (
        stopped.has(hopHost) ||
        (deps.isCi && (await registry()).isBlocked(hopHost, clock.now()))
      ) {
        return { fetched_at: isoAt(clock.now()), status: null, body: '' };
      }
      const release = await limiter.acquire(hopHost, utcDate(clock.now()));
      let answer: { status: number | null; body: string; location: string | null };
      try {
        answer = await robotsOnce(url);
      } finally {
        release();
      }
      const fetchedAt = isoAt(clock.now());
      if (answer.location === null) {
        return { fetched_at: fetchedAt, status: answer.status, body: answer.body };
      }
      if (hops + 1 > MAX_REDIRECTS) {
        return { fetched_at: fetchedAt, status: null, body: '' };
      }
      let next: URL;
      try {
        next = new URL(answer.location, url);
      } catch {
        return { fetched_at: fetchedAt, status: null, body: '' };
      }
      if (next.protocol === 'http:') {
        next.protocol = 'https:';
      }
      if (next.protocol !== 'https:') {
        return { fetched_at: fetchedAt, status: null, body: '' };
      }
      url = next;
    }
  };

  const robotsOnce = async (
    url: URL,
  ): Promise<{ status: number | null; body: string; location: string | null }> => {
    const controller = new AbortController();
    const headersTimer = setTimeout(() => {
      controller.abort();
    }, HEADERS_TIMEOUT_MS);
    const totalTimer = setTimeout(() => {
      controller.abort();
    }, PAGE_TIMEOUT_MS);
    try {
      let response: TransportResponse;
      try {
        response = await transport.send({
          url: url.href,
          method: 'GET',
          headers: baseHeaders(),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(headersTimer);
      }
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location !== null) {
        return { status: response.status, body: '', location };
      }
      // A status outside HTTP's 100 to 599 is no answer: the host's robots.txt is unavailable.
      if (response.status < 100 || response.status > 599) {
        return { status: null, body: '', location: null };
      }
      const { bytes } = await readLimited(response.body, ROBOTS_MAX_BYTES);
      return { status: response.status, body: Buffer.from(bytes).toString('utf8'), location: null };
    } catch {
      return { status: null, body: '', location: null };
    } finally {
      clearTimeout(totalTimer);
      controller.abort();
    }
  };

  const robots = new RobotsCache({ bucket, clock, fetchRobots });

  // Opt-in per-run in-memory anonymous cookie jar scoped strictly to exact hostname.
  // Never persisted to cache, disk, manifests, or logs, and cleared on `close()`.
  const anonymousCookies = new Map<string, Map<string, string>>();
  const recordAnonymousCookies = (host: string, setCookies: readonly string[]): void => {
    if (setCookies.length === 0) return;
    let jar = anonymousCookies.get(host);
    for (const raw of setCookies) {
      const parts = raw.split(';');
      const pair = parts[0]?.trim() ?? '';
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (name === '') continue;

      let domainOk = true;
      let expired = value === '';
      for (const attr of parts.slice(1)) {
        const trimmed = attr.trim();
        const attrEq = trimmed.indexOf('=');
        if (attrEq <= 0) continue;
        const attrName = trimmed.slice(0, attrEq).trim().toLowerCase();
        const attrValue = trimmed.slice(attrEq + 1).trim();
        if (attrName === 'domain') {
          const normalizedDomain = attrValue.replace(/^\.+/u, '').toLowerCase();
          if (normalizedDomain !== host) domainOk = false;
        } else if (attrName === 'max-age') {
          const maxAge = Number(attrValue);
          if (Number.isFinite(maxAge) && maxAge <= 0) expired = true;
        } else if (attrName === 'expires') {
          const expiresMs = Date.parse(attrValue);
          if (Number.isFinite(expiresMs) && expiresMs <= clock.now()) expired = true;
        }
      }
      if (!domainOk) continue;
      if (expired) {
        jar?.delete(name);
        continue;
      }
      if (jar === undefined) {
        jar = new Map<string, string>();
        anonymousCookies.set(host, jar);
      }
      jar.set(name, value);
    }
  };
  const anonymousCookieHeader = (host: string): string | null => {
    const jar = anonymousCookies.get(host);
    if (jar === undefined || jar.size === 0) return null;
    return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  };

  /** One request to one URL, with the host's slot held from before the send until it ends. */
  const sendOnce = async (
    target: Target,
    method: 'GET' | 'HEAD' | 'POST',
    headers: Record<string, string>,
    body: Uint8Array | undefined,
    mode: Mode,
    firstRequest: boolean,
    trace: Trace,
    fetchClass: FetchClass,
    headersTimeoutMs: number,
    expectedKind: ExpectedPayloadKind | undefined,
    anonymousSession: boolean,
  ): Promise<Attempt> => {
    // The status of an earlier hop or attempt is not this request's answer.
    trace.status = null;
    const controller = new AbortController();
    let timedOut = false;
    const abortForTime = () => {
      timedOut = true;
      controller.abort();
    };
    const transportFailure = (): Attempt => {
      if (target.upgraded || target.httpRedirectOnly) {
        return { kind: 'final', result: { kind: 'disallowed', reason: 'not_https' } };
      }
      return {
        kind: 'final',
        result: { kind: 'error', status: null, reason: timedOut ? 'timeout' : 'network' },
      };
    };
    const headersTimer = setTimeout(abortForTime, headersTimeoutMs);
    const totalTimer = mode.kind === 'fetch' ? setTimeout(abortForTime, PAGE_TIMEOUT_MS) : null;
    try {
      let response: TransportResponse;
      try {
        response = await transport.send({
          url: target.url.href,
          method,
          headers,
          signal: controller.signal,
          ...(body === undefined ? {} : { body }),
        });
      } catch {
        return transportFailure();
      } finally {
        clearTimeout(headersTimer);
      }
      const { status } = response;
      trace.status = status;
      if (status >= 300 && status < 400 && status !== 304) {
        if (anonymousSession) {
          recordAnonymousCookies(
            target.url.hostname.toLowerCase(),
            response.headers.getSetCookie(),
          );
        }
        const location = response.headers.get('location');
        if (location !== null) {
          return { kind: 'redirect', status, location };
        }
        return { kind: 'final', result: { kind: 'error', status, reason: 'http_status' } };
      }
      if (status === 304) {
        return { kind: 'final', result: { kind: 'not_modified', finalUrl: target.url.href } };
      }
      if (status === 403 || status === 429 || status === 503) {
        let scan: Uint8Array;
        try {
          scan = (await readLimited(response.body, CHALLENGE_SCAN_BYTES)).bytes;
        } catch {
          scan = new Uint8Array(0);
        }
        const scanned = Buffer.from(scan).toString('utf8');
        // A rate limit is an answer to back off from, never a refusal: no block and no strike.
        if (status === 403 && isRateLimitAnswer(status, (name) => response.headers.get(name))) {
          const head = fetchClass === 'api' ? bodyHeadOf(scan) : undefined;
          return {
            kind: 'final',
            result: {
              kind: 'error',
              status,
              reason: 'http_status',
              ...(head === undefined ? {} : { bodyHead: head }),
            },
          };
        }
        const strikeMarker = classifyChallenge({ status, bodyHead: scanned });
        if (strikeMarker !== null) {
          return { kind: 'block', status, reason: 'challenge', strikeMarker };
        }
        if (status === 403) {
          const head = fetchClass === 'api' ? bodyHeadOf(scan) : undefined;
          // An API that answers "Token is required" has answered; the host is not refusing us.
          // Shared object storage answers 403 for a key that does not exist: that object's answer,
          // not the host refusing us. A challenge page from either was caught above.
          const answered =
            (fetchClass === 'api' && scanned.includes(TOKEN_REQUIRED_TEXT)) ||
            isSharedStorageHost(target.url.hostname);
          if (firstRequest && !answered) {
            const tenantKey = multiTenantKeyOf(target.url);
            if (tenantKey !== null) {
              return {
                kind: 'block_tenant',
                tenantKey,
                status,
                ...(head === undefined ? {} : { bodyHead: head }),
              };
            }
            return { kind: 'block', status, reason: 'first_request_403' };
          }
          return {
            kind: 'final',
            result: {
              kind: 'error',
              status,
              reason: 'http_status',
              ...(head === undefined ? {} : { bodyHead: head }),
            },
            ...(!answered ? { refusal: true as const } : {}),
          };
        }
        return {
          kind: 'retry',
          status,
          retryAfterMs: parseRetryAfter(response.headers.get('retry-after'), clock.now()),
          waitMs: retryAfterWait(response.headers.get('retry-after'), clock.now()),
        };
      }
      if (status < 200 || status >= 300) {
        const plainRefusal = status === 401 && !isSharedStorageHost(target.url.hostname);
        if (fetchClass !== 'api') {
          return {
            kind: 'final',
            result: { kind: 'error', status, reason: 'http_status' },
            ...(plainRefusal ? { refusal: true as const } : {}),
          };
        }
        let head: string | null;
        try {
          head = bodyHeadOf((await readLimited(response.body, BODY_HEAD_BYTES)).bytes);
        } catch {
          head = null;
        }
        return {
          kind: 'final',
          result: { kind: 'error', status, reason: 'http_status', bodyHead: head },
          ...(plainRefusal ? { refusal: true as const } : {}),
        };
      }
      if (mode.kind === 'fetch') {
        let read: { bytes: Uint8Array; over: boolean };
        try {
          read = await readLimited(response.body, mode.maxBytes);
        } catch {
          return transportFailure();
        }
        if (read.over) {
          return { kind: 'final', result: { kind: 'error', status, reason: 'too_large' } };
        }
        // WAF challenges (e.g., AWS WAF) often answer HTTP 202 with an empty body or short HTML check page.
        if (
          status === 202 &&
          method !== 'HEAD' &&
          (isEmptyOrWhitespace(read.bytes) || isAcceptedCheckPage(status, read.bytes))
        ) {
          return { kind: 'block', status, reason: 'challenge' };
        }
        if (isWaitingAnswer(status, method, fetchClass, read.bytes.byteLength)) {
          return { kind: 'final', result: { kind: 'error', status, reason: 'http_status' } };
        }
        const marker = scanSmallBody(status, response.headers, read.bytes);
        if (marker !== null) {
          return { kind: 'block', status, reason: 'challenge', marker };
        }
        const guarded = guardExpectedPayload(status, read.bytes, expectedKind);
        if (guarded !== null) {
          return guarded;
        }
        if (anonymousSession) {
          recordAnonymousCookies(
            target.url.hostname.toLowerCase(),
            response.headers.getSetCookie(),
          );
        }
        return { kind: 'body', status, headers: response.headers, body: read.bytes };
      }
      if (mode.kind === 'stream') {
        if (isWaitingAnswer(status, method, fetchClass, 0)) {
          return { kind: 'final', result: { kind: 'error', status, reason: 'http_status' } };
        }
        if (anonymousSession) {
          recordAnonymousCookies(
            target.url.hostname.toLowerCase(),
            response.headers.getSetCookie(),
          );
        }
        return await streamToConsumer(response, mode, target, controller, abortForTime, trace, () =>
          transportFailure(),
        );
      }
      const length = nonNegativeInt(response.headers.get('content-length'));
      if (
        (length !== null && length < CHALLENGE_SCAN_BYTES) ||
        (status === 202 && method !== 'HEAD')
      ) {
        // A small file (or an HTTP 202 response) is read and scanned before it is stored.
        let read: { bytes: Uint8Array; over: boolean };
        try {
          read = await readLimited(response.body, mode.maxBytes);
        } catch {
          return transportFailure();
        }
        if (read.over) {
          return { kind: 'final', result: { kind: 'error', status, reason: 'too_large' } };
        }
        if (
          status === 202 &&
          method !== 'HEAD' &&
          (isEmptyOrWhitespace(read.bytes) || isAcceptedCheckPage(status, read.bytes))
        ) {
          return { kind: 'block', status, reason: 'challenge' };
        }
        if (isWaitingAnswer(status, method, fetchClass, read.bytes.byteLength)) {
          return { kind: 'final', result: { kind: 'error', status, reason: 'http_status' } };
        }
        const marker = scanSmallBody(status, response.headers, read.bytes);
        if (marker !== null) {
          return { kind: 'block', status, reason: 'challenge', marker };
        }
        const guarded = guardExpectedPayload(status, read.bytes, expectedKind);
        if (guarded !== null) {
          return guarded;
        }
        const contentType = response.headers.get('content-type');
        const written = await bucket.putBytes(
          mode.key,
          read.bytes,
          contentType ?? 'application/octet-stream',
        );
        trace.bytes = written.bytes;
        return {
          kind: 'final',
          result: {
            kind: 'ok',
            finalUrl: target.url.href,
            status,
            contentType,
            etag: response.headers.get('etag'),
            lastModified: response.headers.get('last-modified'),
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey: mode.key,
          },
        };
      }
      return await streamToBucket(
        response,
        mode,
        target,
        controller,
        abortForTime,
        trace,
        () => transportFailure(),
        expectedKind,
      );
    } finally {
      if (totalTimer !== null) {
        clearTimeout(totalTimer);
      }
      controller.abort();
    }
  };

  const streamToBucket = async (
    response: TransportResponse,
    mode: Extract<Mode, { kind: 'download' }>,
    target: Target,
    controller: AbortController,
    onIdle: () => void,
    trace: Trace,
    transportFailure: () => Attempt,
    expectedKind: ExpectedPayloadKind | undefined,
  ): Promise<Attempt> => {
    const { status } = response;
    const source = response.body;
    let idle: ReturnType<typeof setTimeout> | null = null;
    const clearIdle = () => {
      if (idle !== null) {
        clearTimeout(idle);
        idle = null;
      }
    };
    const resetIdle = () => {
      clearIdle();
      idle = setTimeout(onIdle, DOWNLOAD_IDLE_TIMEOUT_MS);
    };
    let counted = 0;
    const prefetched: Uint8Array[] = [];
    let iterator: AsyncIterator<Uint8Array> | null = null;
    let streamDone = source === null;

    const shouldProbeHead = source !== null && (expectedKind !== undefined || status === 200);
    if (shouldProbeHead) {
      iterator = source[Symbol.asyncIterator]();
      const probeLimit = Math.min(CHALLENGE_SCAN_BYTES, mode.maxBytes);
      resetIdle();
      try {
        while (counted < probeLimit) {
          const step = await iterator.next();
          if (step.done === true) {
            streamDone = true;
            break;
          }
          const chunk = step.value;
          counted += chunk.byteLength;
          if (counted > mode.maxBytes) {
            controller.abort();
            return { kind: 'final', result: { kind: 'error', status, reason: 'too_large' } };
          }
          resetIdle();
          prefetched.push(chunk);
        }
      } catch {
        return transportFailure();
      } finally {
        clearIdle();
      }
      const headBytes = new Uint8Array(Buffer.concat(prefetched));
      if (streamDone) {
        const marker = scanSmallBody(status, response.headers, headBytes);
        if (marker !== null) {
          controller.abort();
          return { kind: 'block', status, reason: 'challenge', marker };
        }
      } else if (status === 200 && isHtmlResponse(response.headers, headBytes)) {
        const disguised = detectDisguisedBlockPage(headBytes, 'html');
        if (disguised !== null && isSoftBlockVendor(disguised.vendor)) {
          controller.abort();
          return { kind: 'block', status, reason: 'challenge', marker: disguised.vendor };
        }
      }
      const guarded = guardExpectedPayload(status, headBytes, expectedKind);
      if (guarded !== null) {
        controller.abort();
        return guarded;
      }
    }

    // Set inside the generator, read after the upload fails.
    const failure = { tooLarge: false, bodyFailed: false };
    async function* limited(): AsyncGenerator<Uint8Array> {
      for (const chunk of prefetched) {
        yield chunk;
      }
      if (streamDone || source === null) {
        return;
      }
      resetIdle();
      try {
        if (iterator !== null) {
          for (;;) {
            const step = await iterator.next();
            if (step.done === true) break;
            const chunk = step.value;
            counted += chunk.byteLength;
            if (counted > mode.maxBytes) {
              failure.tooLarge = true;
              controller.abort();
              throw new TooLargeError('too_large');
            }
            resetIdle();
            yield chunk;
          }
        } else {
          for await (const chunk of source) {
            counted += chunk.byteLength;
            if (counted > mode.maxBytes) {
              failure.tooLarge = true;
              controller.abort();
              throw new TooLargeError('too_large');
            }
            resetIdle();
            yield chunk;
          }
        }
      } catch (error) {
        if (!failure.tooLarge) {
          failure.bodyFailed = true;
        }
        throw error;
      } finally {
        clearIdle();
      }
    }
    const contentType = response.headers.get('content-type');
    try {
      const written = await bucket.putStream(
        mode.key,
        Readable.from(limited(), { objectMode: false }),
        contentType ?? 'application/octet-stream',
      );
      trace.bytes = written.bytes;
      return {
        kind: 'final',
        result: {
          kind: 'ok',
          finalUrl: target.url.href,
          status,
          contentType,
          etag: response.headers.get('etag'),
          lastModified: response.headers.get('last-modified'),
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: mode.key,
        },
      };
    } catch (error) {
      if (failure.tooLarge) {
        return { kind: 'final', result: { kind: 'error', status, reason: 'too_large' } };
      }
      if (failure.bodyFailed) {
        return transportFailure();
      }
      throw error;
    }
  };

  /**
   * Hands the body to the consumer with the answer's metadata, counting the bytes that pass and
   * resetting the idle timer on each chunk. Nothing is written to the cache or the bucket. On
   * `'abort'` or a throw the request is aborted and the stream destroyed; a throw is re-thrown.
   */
  const streamToConsumer = async (
    response: TransportResponse,
    mode: Extract<Mode, { kind: 'stream' }>,
    target: Target,
    controller: AbortController,
    onIdle: () => void,
    trace: Trace,
    transportFailure: () => Attempt,
  ): Promise<Attempt> => {
    const { status } = response;
    const source = response.body;
    let idle: ReturnType<typeof setTimeout> | null = null;
    const clearIdle = () => {
      if (idle !== null) {
        clearTimeout(idle);
        idle = null;
      }
    };
    const resetIdle = () => {
      clearIdle();
      idle = setTimeout(onIdle, DOWNLOAD_IDLE_TIMEOUT_MS);
    };
    let counted = 0;
    let ended = false;
    const failure = { tooLarge: false, bodyFailed: false };
    async function* counting(): AsyncGenerator<Uint8Array> {
      resetIdle();
      try {
        if (source === null) {
          return;
        }
        for await (const chunk of source) {
          counted += chunk.byteLength;
          if (mode.maxBytes !== null && counted > mode.maxBytes) {
            failure.tooLarge = true;
            controller.abort();
            throw new TooLargeError('too_large');
          }
          resetIdle();
          yield chunk;
        }
      } catch (error) {
        if (!failure.tooLarge && !ended) {
          failure.bodyFailed = true;
        }
        throw error;
      } finally {
        clearIdle();
      }
    }
    const body = Readable.from(counting(), { objectMode: false });
    const setCookies = response.headers.getSetCookie();
    const meta: StreamMeta = {
      status,
      contentType: response.headers.get('content-type'),
      etag: response.headers.get('etag'),
      lastModified: response.headers.get('last-modified'),
      contentRange: response.headers.get('content-range'),
      contentLength: nonNegativeInt(response.headers.get('content-length')),
      ...(setCookies.length > 0 ? { setCookies } : {}),
    };
    const stop = () => {
      ended = true;
      controller.abort();
      body.destroy();
      if (idle !== null) {
        clearTimeout(idle);
      }
    };
    let verdict: 'done' | 'abort';
    try {
      verdict = await mode.consume(body, meta);
    } catch (error) {
      const bodyFailed = failure.bodyFailed;
      stop();
      trace.bytes = counted;
      if (failure.tooLarge) {
        return { kind: 'final', result: { kind: 'error', status, reason: 'too_large' } };
      }
      if (bodyFailed) {
        return transportFailure();
      }
      throw new ConsumerError(error);
    }
    stop();
    trace.bytes = counted;
    return {
      kind: 'final',
      result: {
        kind: 'streamed',
        finalUrl: target.url.href,
        status,
        bytes: counted,
        aborted: verdict === 'abort',
      },
    };
  };

  /** Rules 1 to 11 for one request and every hop and retry it leads to. */
  const requestPath = async (
    req: FetchRequest,
    mode: Mode,
    trace: Trace,
  ): Promise<FetchResult | Streamed> => {
    const entry: ChallengeEntry | null =
      mode.kind === 'stream' && req.transientStream
        ? null
        : {
            url: req.url,
            class: req.class,
            state: req.state ?? null,
            purpose: req.purpose ?? 'cache',
          };
    let target = parseTarget(req.url, req.allowHttpToHttpsRedirect);
    let method = req.method ?? 'GET';
    let body = req.body;
    let extraHeaders: Readonly<Record<string, string>> = req.headers ?? {};
    let sessionCookie = req.sessionCookie;
    if (sessionCookie !== undefined && /[\r\n]/u.test(sessionCookie)) {
      throw new FetchRequestError('sessionCookie must not contain line breaks');
    }
    // Election-night hosts this request has already been let through to: a redirect hop or a
    // retry of the same request keeps going (D-945).
    const paced = new Set<string>();
    for (let hops = 0; ;) {
      const host = target.url.hostname.toLowerCase();
      trace.host = host;
      assertHostClass(host, req.class);
      assertPathAllowed(host, target.url.pathname);
      checkHeaders(extraHeaders, host);
      if (keyValues.some((key) => target.url.href.includes(key))) {
        throw new FetchRequestError('an API key travels only in its header, never in a URL');
      }
      if (isForbidden(host)) {
        throw new ForbiddenHostError(host);
      }
      // An approved authenticated transport (e.g. NYC Legistar with NYC_LEGISTAR_TOKEN) uses its
      // own identity and credential, so an unauthenticated crawler block on another tenant of the
      // same host does not starve it, while unauthenticated requests remain strictly blocked.
      const withoutUserAgent = Object.fromEntries(
        Object.entries(extraHeaders).filter(([name]) => name.toLowerCase() !== 'user-agent'),
      );
      const authenticatedTransport =
        transport.authenticatesRequest?.({
          url: target.url.href,
          method,
          headers: withoutUserAgent,
          ...(body === undefined ? {} : { body }),
        }) === true;
      trace.authenticated = authenticatedTransport;
      const tenantKey = multiTenantKeyOf(target.url);
      if (
        authenticatedTransport
          ? stoppedAuthenticated.has(host)
          : stopped.has(host) || (tenantKey !== null && stoppedTenants.has(tenantKey))
      ) {
        return { kind: 'disallowed', reason: 'blocked_host' };
      }
      const now = clock.now();
      const until = deferred.get(host);
      if (until !== undefined && now < until) {
        return { kind: 'disallowed', reason: 'retry_later' };
      }
      if (until !== undefined) {
        deferred.delete(host);
      }
      if (!authenticatedTransport && deps.isCi && (await registry()).isBlocked(host, now)) {
        if (entry) await queueForLocalFetch(bucket, host, { ...entry, queued_at: isoAt(now) });
        return { kind: 'disallowed', reason: 'blocked_host' };
      }
      const zone = (req.state === undefined ? null : deps.zoneForState(req.state)) ?? FALLBACK_ZONE;
      if (
        req.class === 'adapter' &&
        deps.hostRules.resultsHosts.some((listed) => hostIsOrUnder(host, listed))
      ) {
        // Rule 6 as D-945 amends it: a results host whose terms allow it is read from its state's
        // poll-closing hour until 06:00 the next day, once in ELECTION_NIGHT_PACE_MS; every other
        // results host is refused on election night.
        const dates = req.state === undefined ? [] : deps.electionDatesForState(req.state);
        const reader = deps.hostRules.electionNightHosts?.find((entry) =>
          hostIsOrUnder(host, entry.host),
        );
        if (
          reader !== undefined &&
          electionNightAllowed({
            electionDates: dates,
            now,
            zone,
            pollsCloseLocal: reader.pollsCloseLocal,
          })
        ) {
          if (!paced.has(host)) {
            const last = await lastElectionNightRequest(host);
            if (last !== null && now - last < ELECTION_NIGHT_PACE_MS) {
              return { kind: 'disallowed', reason: 'election_night_pace' };
            }
            await noteElectionNightRequest(host, now);
            paced.add(host);
          }
        } else if (isElectionNight(now, zone, dates)) {
          return { kind: 'disallowed', reason: 'election_night' };
        }
      }

      // A keyed public API request keeps its API's pace and skips the daily cap (D-981).
      const keyed = carriesApiKey(host, extraHeaders);
      // robots.txt is read and recorded but never refuses a request (D-982). A challenge page in
      // its place still stops the host. Reading it counts toward the daily cap; a keyed request
      // whose host has reached the cap goes on without a fresh reading.
      let verdict: RobotsVerdict;
      try {
        verdict = await robots.verdict(host);
      } catch (error) {
        if (!(error instanceof DailyCapError)) {
          throw error;
        }
        if (!keyed) {
          return { kind: 'disallowed', reason: 'daily_cap' };
        }
        verdict = { status: null, kind: 'unavailable', rules: null };
      }
      switch (verdict.kind) {
        case 'challenge': {
          const status = verdict.status ?? 0;
          trace.status = status;
          await block(
            host,
            status,
            'challenge',
            entry,
            strikesHost(verdict.marker, status, req.class, keyed),
          );
          return { kind: 'challenge', status };
        }
        case 'unavailable':
          trace.robots = 'unavailable';
          break;
        case 'absent':
          trace.robots = 'absent';
          break;
        case 'rules':
          trace.robots =
            robotsDecision(
              verdict.rules ?? { groups: [] },
              token,
              `${target.url.pathname}${target.url.search}`,
            ) === 'disallowed'
              ? 'disallowed_read'
              : 'allowed';
          break;
      }

      // The user agent is always ours: a caller's User-Agent header is dropped.
      const headers: Record<string, string> = Object.fromEntries(
        Object.entries(extraHeaders).filter(([name]) => name.toLowerCase() !== 'user-agent'),
      );
      const conditional = req.conditional;
      if (conditional !== undefined && conditional.etag !== null) {
        headers['If-None-Match'] = conditional.etag;
      }
      if (conditional !== undefined && conditional.lastModified !== null) {
        headers['If-Modified-Since'] = conditional.lastModified;
      }
      if (sessionCookie !== undefined && sessionCookie !== '') {
        headers['Cookie'] = sessionCookie;
      }
      Object.assign(headers, baseHeaders());
      if (req.anonymousSession === true) {
        const sessionCookie = anonymousCookieHeader(host);
        if (sessionCookie !== null) {
          headers['Cookie'] = sessionCookie;
        }
      }

      let attempt = 0;
      let consecutive429 = 0;
      let outcome: Attempt;
      for (;;) {
        const firstRequest =
          tenantKey !== null ? !contactedTenants.has(tenantKey) : !contacted.has(host);
        let release: () => void;
        try {
          release = await limiter.acquire(host, utcDate(clock.now()), !keyed);
        } catch (error) {
          if (error instanceof DailyCapError) {
            return { kind: 'disallowed', reason: 'daily_cap' };
          }
          throw error;
        }
        try {
          outcome = await sendOnce(
            target,
            method,
            headers,
            body,
            mode,
            firstRequest,
            trace,
            req.class,
            effectiveHeadersTimeoutMs(req.headersTimeoutMs),
            req.expectedKind,
            req.anonymousSession === true,
          );
        } finally {
          release();
        }
        if (trace.status !== null) {
          contacted.add(host);
          if (tenantKey !== null) {
            contactedTenants.add(tenantKey);
          }
        }
        if (outcome.kind !== 'retry') {
          break;
        }
        if (
          !isProcessLocalRateLimitHost(host) &&
          outcome.waitMs !== null &&
          outcome.waitMs > CRAWL_DEFER_AFTER_MS
        ) {
          const deferUntil =
            req.class === 'crawl' ? clock.now() + outcome.waitMs : Number.POSITIVE_INFINITY;
          const prev = deferred.get(host) ?? 0;
          deferred.set(host, Math.max(prev, deferUntil));
          log.warn('fetch.host_deferred', {
            host,
            status: outcome.status,
            class: req.class,
            waitMs: outcome.waitMs,
            restOfRun: deferUntil === Number.POSITIVE_INFINITY,
          });
          return { kind: 'disallowed', reason: 'retry_later' };
        }
        if (attempt > 0) {
          consecutive429 = outcome.status === 429 ? consecutive429 + 1 : 0;
        }
        if (attempt >= MAX_RETRIES) {
          break;
        }
        attempt += 1;
        const backoff =
          outcome.status === 429
            ? hostRateLimitBackoffMs(host, attempt, BACKOFF_BASE_MS)
            : 2 ** attempt * BACKOFF_BASE_MS;
        await clock.sleep(Math.max(outcome.retryAfterMs ?? 0, backoff));
      }

      switch (outcome.kind) {
        case 'retry':
          // The retries are spent. Three 429s in a row after back-off cool the host down
          // (`RATE_LIMIT_RETRY_MS` in CI, stopped locally) without striking it. Shared public
          // query hosts stay scoped to the current process so parallel jobs are not starved.
          if (outcome.status === 429 && consecutive429 >= MAX_RETRIES) {
            if (isProcessLocalRateLimitHost(host)) {
              log.warn('fetch.rate_limit_exhausted', {
                host,
                status: outcome.status,
                reason: 'repeated_429',
                ci: deps.isCi,
              });
              const cooldownMs = Math.max(outcome.retryAfterMs ?? 0, hostRateLimitCooldownMs(host));
              deferred.set(host, clock.now() + cooldownMs);
              return { kind: 'error', status: outcome.status, reason: 'http_status' };
            }
            await block(host, outcome.status, 'repeated_429', entry, false, authenticatedTransport);
            return { kind: 'challenge', status: outcome.status };
          }
          if (outcome.status === 503 || outcome.status === 429) {
            log.warn('fetch.host_busy_deferred', {
              host,
              status: outcome.status,
              class: req.class,
            });
            deferred.set(host, Number.POSITIVE_INFINITY);
          }
          return { kind: 'error', status: outcome.status, reason: 'http_status' };
        case 'block_tenant':
          if (!authenticatedTransport) {
            stoppedTenants.add(outcome.tenantKey);
          }
          log.warn('fetch.tenant_blocked', {
            host,
            tenant: outcome.tenantKey,
            status: outcome.status,
            reason: 'first_request_403',
            ci: deps.isCi,
          });
          return {
            kind: 'error',
            status: outcome.status,
            reason: 'http_status',
            ...(outcome.bodyHead === undefined ? {} : { bodyHead: outcome.bodyHead }),
          };
        case 'block':
          await block(
            host,
            outcome.status,
            outcome.reason,
            entry,
            strikesHost(outcome.marker ?? outcome.strikeMarker, outcome.status, req.class, keyed),
            authenticatedTransport,
          );
          return {
            kind: 'challenge',
            status: outcome.status,
            ...(outcome.marker === undefined ? {} : { marker: outcome.marker }),
          };
        case 'redirect': {
          if (!authenticatedTransport) await liftIfBlocked(host, outcome.status);
          hops += 1;
          if (hops > MAX_REDIRECTS) {
            return { kind: 'error', status: outcome.status, reason: 'too_many_redirects' };
          }
          let next: URL;
          try {
            next = new URL(outcome.location, target.url);
          } catch {
            return { kind: 'error', status: outcome.status, reason: 'http_status' };
          }
          let upgraded = false;
          if (target.httpRedirectOnly) {
            if (
              next.protocol !== 'https:' ||
              !isSameSiteRedirectHost(host, next.hostname.toLowerCase())
            ) {
              return { kind: 'disallowed', reason: 'not_https' };
            }
          } else {
            if (next.protocol === 'http:') {
              next.protocol = 'https:';
              upgraded = true;
            }
            if (next.protocol !== 'https:') {
              return { kind: 'error', status: outcome.status, reason: 'http_status' };
            }
          }
          if (req.followRedirect !== undefined && !req.followRedirect(next.href)) {
            return { kind: 'error', status: outcome.status, reason: 'redirect_refused' };
          }
          if (
            outcome.status === 303 ||
            (outcome.status !== 307 && outcome.status !== 308 && method === 'POST')
          ) {
            method = method === 'HEAD' ? 'HEAD' : 'GET';
            body = undefined;
          }
          const nextHost = next.hostname.toLowerCase();
          extraHeaders = headersForRedirect(extraHeaders, host, nextHost);
          if (nextHost !== host) {
            sessionCookie = undefined;
          }
          target = { url: next, upgraded, httpRedirectOnly: false };
          continue;
        }
        case 'final': {
          const refusalKey = tenantKey ?? host;
          if (outcome.refusal === true) {
            const count = (consecutiveRefusals.get(refusalKey) ?? 0) + 1;
            consecutiveRefusals.set(refusalKey, count);
            if (count >= CONSECUTIVE_REFUSAL_STOP_THRESHOLD) {
              if (tenantKey !== null) {
                if (!authenticatedTransport) {
                  stoppedTenants.add(tenantKey);
                }
                log.warn('fetch.tenant_blocked', {
                  host,
                  tenant: tenantKey,
                  status: trace.status,
                  reason: 'consecutive_refusals',
                  consecutiveRefusals: count,
                  ci: deps.isCi,
                });
              } else {
                if (authenticatedTransport) {
                  stoppedAuthenticated.add(host);
                } else {
                  stopped.add(host);
                }
                log.warn('fetch.host_blocked', {
                  host,
                  status: trace.status,
                  reason: 'consecutive_refusals',
                  consecutiveRefusals: count,
                  ci: deps.isCi,
                });
              }
            }
          } else if (trace.status !== null) {
            consecutiveRefusals.delete(refusalKey);
            if (!authenticatedTransport) {
              await liftIfBlocked(host, trace.status);
            }
          }
          return target.httpRedirectOnly
            ? { kind: 'disallowed', reason: 'not_https' }
            : outcome.result;
        }
        case 'body': {
          if (target.httpRedirectOnly) {
            return { kind: 'disallowed', reason: 'not_https' };
          }
          consecutiveRefusals.delete(tenantKey ?? host);
          if (!authenticatedTransport) await liftIfBlocked(host, outcome.status);
          const contentType = outcome.headers.get('content-type');
          const contentLength = nonNegativeInt(outcome.headers.get('content-length'));
          const stored = await storeRawBody(bucket, outcome.body, contentType);
          trace.bytes = outcome.body.byteLength;
          trace.cached = stored.cached;
          return {
            kind: 'ok',
            finalUrl: target.url.href,
            status: outcome.status,
            contentType,
            etag: outcome.headers.get('etag'),
            lastModified: outcome.headers.get('last-modified'),
            ...(contentLength === null ? {} : { contentLength }),
            sha256: stored.sha256,
            bytes: outcome.body.byteLength,
            cacheKey: stored.key,
          };
        }
      }
    }
  };

  /** The process's one browser path, opened on the first `browser` URL and closed by close(). */
  const runId = deps.runId ?? `local-${randomUUID()}`;
  let pathLoad: Promise<BrowserPath> | null = null;
  const browserPath = (): Promise<BrowserPath> => {
    pathLoad ??= (async () => {
      const manifest = deps.manifest ?? createManifestWriter(bucket, runId);
      const opts: BrowserPathOpenOptions = {
        manifest,
        hostCap: deps.browserHostCap ?? 0,
        runId,
        sourceIdFor: (url) => effectiveMode(url, deps.modeRules ?? NO_MODE_RULES, {}).sourceId,
      };
      if (deps.openBrowserPath !== undefined) {
        return deps.openBrowserPath(fetcher, opts);
      }
      const { openBrowserPath } = await import('./browser-path.ts');
      return openBrowserPath(fetcher, log, {
        bucket,
        clock,
        manifest: opts.manifest,
        hostCap: opts.hostCap,
        runId: opts.runId,
        refusePath: deps.refusePath,
        sourceIdFor: opts.sourceIdFor,
      });
    })();
    return pathLoad;
  };

  /** In CI, lifts a `blocked_from_ci` mark and resets the strikes of a host that answered. */
  const noteHostOk = async (
    host: string,
    status: number,
    via: 'http' | 'browser' = 'browser',
  ): Promise<void> => {
    const name = host.toLowerCase();
    await liftIfBlocked(name, status);
    await resetStrikes(name, via);
  };

  /** True when the URL's governing register row is `browser` and records no terms reading. */
  const termsUnread = (url: string): boolean => {
    const unread = deps.termsUnreadSources;
    if (unread === undefined || unread.size === 0) {
      return false;
    }
    return isUrlTermsUnread(url, deps.modeRules ?? NO_MODE_RULES, unread);
  };

  /**
   * Routes a request by its URL's collection mode (D-1005); null leaves it to the HTTP path. A
   * `browser-local` or `manual` URL is `local_only`, queued for collect-local in CI. A `browser`
   * URL whose register row records no terms reading is `terms_unread`, with no request. Any other
   * `browser` URL goes to the browser path in a job that has one, a blocked host's included
   * (PIPE-host-registry); without a browser it is `needs_browser`, unless its host is blocked from
   * CI, whose URLs the HTTP path queues as before.
   */
  const routeByMode = async (
    req: FetchRequest,
    mode: Mode,
    trace: Trace,
  ): Promise<FetchResult | Streamed | null> => {
    const target = parseTarget(req.url);
    const host = target.url.hostname.toLowerCase();
    // An API, a dataset or a keyed API is moved only by a register row's mode, never by the
    // recorded host modes.
    const registerOnly = modeFromRegisterOnly(req.class, carriesApiKey(host, req.headers ?? {}));
    const recordedModes = registerOnly ? {} : await hostModes();
    const recorded = Object.hasOwn(recordedModes, host) ? recordedModes[host] : undefined;
    const transient = mode.kind === 'stream' && req.transientStream;
    const allowBrowserLocalProbe =
      recorded !== undefined &&
      !isForbidden(host) &&
      !probedBrowserLocal.has(host) &&
      (deps.browser === true && !transient
        ? isBrowserLocalProbeDue(recorded, clock.now())
        : isHostModeProbeDue(recorded, clock.now()));
    if (allowBrowserLocalProbe) {
      probedBrowserLocal.add(host);
    }
    const effective = effectiveMode(
      target.url.href,
      deps.modeRules ?? NO_MODE_RULES,
      recordedModes,
      allowBrowserLocalProbe ? clock.now() : undefined,
    );
    if (effective.mode === 'http' && !req.schoolShell) return null;
    if (req.schoolShell) {
      // An application shell gets no exception to a registered mode, hold,
      // path restriction or challenge, including on the publisher's CDNs.
      if (
        mode.kind !== 'fetch' ||
        req.class !== 'crawl' ||
        (req.method ?? 'GET') !== 'GET' ||
        req.body ||
        req.headers ||
        req.conditional ||
        req.followRedirect ||
        req.purpose ||
        req.transientStream ||
        req.formPdf ||
        req.headersTimeoutMs !== undefined ||
        !schoolPageUrl(req.url) ||
        effective.sourceId !== null ||
        effective.mode !== 'http' ||
        keyValues.some((k) => req.url.includes(k))
      )
        return { kind: 'disallowed', reason: 'blocked_host' };
      if (!deps.browser) return { kind: 'disallowed', reason: 'needs_browser' };
      const modes = await hostModes();
      for (const source of [host, ...SCHOOL_ASSETS]) {
        if (
          isForbidden(source) ||
          stopped.has(source) ||
          Object.hasOwn(modes, source) ||
          (deps.modeRules?.byHost.has(source) ?? false) ||
          (deps.isCi && (await registry()).isBlocked(source, clock.now()))
        )
          return { kind: 'disallowed', reason: 'blocked_host' };
        if ((deferred.get(source) ?? 0) > clock.now())
          return { kind: 'disallowed', reason: 'retry_later' };
      }
    }
    trace.host = host;
    assertHostClass(host, req.class);
    assertPathAllowed(host, target.url.pathname);
    checkHeaders(req.headers ?? {}, host);
    if (isForbidden(host)) {
      throw new ForbiddenHostError(host);
    }
    if (stopped.has(host)) {
      return { kind: 'disallowed', reason: 'blocked_host' };
    }
    if (effective.mode === 'browser-local' || effective.mode === 'manual') {
      if (deps.isCi && !transient) {
        await queueForLocalFetch(bucket, host, {
          url: req.url,
          class: req.class,
          state: req.state ?? null,
          purpose: req.purpose ?? 'cache',
          queued_at: isoAt(clock.now()),
        });
      }
      log.info('fetch.local_only', { host, mode: effective.mode, ci: deps.isCi });
      return {
        kind: 'disallowed',
        reason: 'local_only',
        ...(req.checkCitation && effective.mode === 'browser-local'
          ? { localBrowser: true as const }
          : {}),
        ...(req.formPdf && effective.mode === 'manual' ? { manualForm: true as const } : {}),
      };
    }
    if (termsUnread(target.url.href)) {
      // Ruling R2: the browser's first request to a host waits for its terms reading. A mode that
      // only a host's strikes set (no `browser` register row) is not held here.
      log.info('fetch.terms_unread', { host, class: req.class });
      return { kind: 'disallowed', reason: 'terms_unread' };
    }
    if (transient || deps.browser !== true) {
      if (deps.isCi && (await registry()).isBlocked(host, clock.now())) {
        return null;
      }
      log.info('fetch.needs_browser', { host, class: req.class });
      return { kind: 'disallowed', reason: 'needs_browser' };
    }
    const path = await browserPath();
    const routed: FetchRequest = { ...req, url: target.url.href };
    const result =
      mode.kind === 'download' ? await path.download(routed, mode.key) : await path.render(routed);
    trace.status =
      result.kind === 'ok' || result.kind === 'challenge' || result.kind === 'error'
        ? result.status
        : null;
    if (result.kind !== 'ok') {
      return result;
    }
    trace.bytes = result.bytes;
    await noteHostOk(host, result.status, 'browser');
    if (mode.kind !== 'stream') {
      return result;
    }
    // A stream of a rendered page hands the rendered document to the consumer.
    const bytes = (await bucket.getBytes(result.cacheKey)) ?? new Uint8Array(0);
    let verdict: 'done' | 'abort';
    try {
      verdict = await mode.consume(Readable.from([Buffer.from(bytes)]), {
        status: result.status,
        contentType: result.contentType,
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
    } catch (error) {
      throw new ConsumerError(error);
    }
    return {
      kind: 'streamed',
      finalUrl: result.finalUrl,
      status: result.status,
      bytes: bytes.byteLength,
      aborted: verdict === 'abort',
    };
  };

  const run = async (asked: FetchRequest, mode: Mode): Promise<FetchResult | Streamed> => {
    const req = withGithubToken(asked);
    const started = clock.now();
    const trace: Trace = {
      host: null,
      status: null,
      robots: null,
      bytes: 0,
      cached: false,
      authenticated: false,
    };
    let result: FetchResult | Streamed;
    try {
      const routed = await routeByMode(req, mode, trace);
      if (routed === null) {
        result = await requestPath(req, mode, trace);
        if (
          trace.host !== null &&
          !trace.authenticated &&
          (result.kind === 'ok' || result.kind === 'not_modified' || result.kind === 'streamed')
        ) {
          await resetStrikes(trace.host);
        }
      } else {
        result = routed;
      }
    } catch (error) {
      if (!(error instanceof ConsumerError)) {
        throw error;
      }
      log.info('fetch.done', {
        host: trace.host,
        class: req.class,
        status: trace.status,
        result: 'streamed',
        ...(trace.robots === null ? {} : { robots: trace.robots }),
        bytes: trace.bytes,
        durationMs: clock.now() - started,
        cached: false,
      });
      throw error.original;
    }
    log.info('fetch.done', {
      host: trace.host,
      class: req.class,
      status: result.kind === 'disallowed' ? null : trace.status,
      result: result.kind,
      ...(result.kind === 'disallowed' || result.kind === 'error' ? { reason: result.reason } : {}),
      ...(trace.robots === null ? {} : { robots: trace.robots }),
      bytes: trace.bytes,
      durationMs: clock.now() - started,
      cached: trace.cached,
    });
    return result;
  };

  const fetcher: PipelineFetcher = {
    userAgent: deps.userAgent,
    origin: deps.isCi ? 'github_runner' : 'owner_machine',
    async fetch(req) {
      return notStreamed(
        await run(req, { kind: 'fetch', maxBytes: req.maxBytes ?? PAGE_MAX_BYTES }),
      );
    },
    async download(req, key) {
      return notStreamed(
        await run(req, { kind: 'download', key, maxBytes: req.maxBytes ?? DOWNLOAD_MAX_BYTES }),
      );
    },
    async stream(req, consume) {
      const result = await run(req, { kind: 'stream', consume, maxBytes: req.maxBytes ?? null });
      if (result.kind === 'ok') {
        throw new Error('a stream request produced a stored body');
      }
      return result;
    },
    async robotsFor(url) {
      const { url: parsed } = parseTarget(url);
      const host = parsed.hostname.toLowerCase();
      if (isForbidden(host)) {
        throw new ForbiddenHostError(host);
      }
      if (stopped.has(host)) {
        return {
          verdict: { status: null, kind: 'challenge', rules: null },
          decision: 'disallowed',
        };
      }
      let verdict: RobotsVerdict;
      try {
        verdict = await robots.verdict(host);
      } catch (error) {
        if (error instanceof DailyCapError) {
          return {
            verdict: { status: null, kind: 'unavailable', rules: null },
            decision: 'disallowed',
          };
        }
        throw error;
      }
      switch (verdict.kind) {
        case 'rules':
          return {
            verdict,
            decision: robotsDecision(
              verdict.rules ?? { groups: [] },
              token,
              `${parsed.pathname}${parsed.search}`,
            ),
          };
        case 'absent':
          return { verdict, decision: 'absent' };
        case 'challenge':
          await block(
            host,
            verdict.status ?? 0,
            'challenge',
            null,
            strikesHost(verdict.marker, verdict.status ?? 0, null, false),
          );
          return { verdict, decision: 'disallowed' };
        case 'unavailable':
          return { verdict, decision: 'disallowed' };
      }
    },
    acquireHostSlot(host) {
      return limiter.acquire(host.toLowerCase(), utcDate(clock.now()));
    },
    isForbidden,
    async reportChallenge(host, status, entry, marker) {
      await block(
        host.toLowerCase(),
        status,
        'challenge',
        entry,
        strikesHost(marker, status, entry.class, false),
      );
    },
    stoppedHosts() {
      return [...stopped].sort();
    },
    noteHostOk,
    browserPath,
    async close() {
      anonymousCookies.clear();
      const opened = pathLoad;
      pathLoad = null;
      if (opened === null) {
        return;
      }
      let path: BrowserPath;
      try {
        path = await opened;
      } catch {
        // A path that failed to open holds nothing.
        return;
      }
      await path.close();
    },
  };
  return fetcher;
}

/** The ids of the register's `browser` rows that record no terms reading (ruling R2). */
export function termsUnreadSourceIds(
  rows: readonly {
    readonly id: string;
    readonly mode: string;
    readonly terms_read_on: string | null;
  }[],
): ReadonlySet<string> {
  return new Set(
    rows.filter((row) => row.mode === 'browser' && row.terms_read_on === null).map((row) => row.id),
  );
}
