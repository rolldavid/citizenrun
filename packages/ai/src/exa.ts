/**
 * Zero-dependency Exa API client using Node native fetch (with injectable fetch for worker
 * outbound allow-lists and test fakes). Pins https://api.exa.ai, sends x-api-key in headers only,
 * disables redirects, enforces a 15 s timeout, makes zero automatic retries on billable POSTs,
 * and trips a circuit breaker on auth/billing/rate-limit errors or 3 consecutive server/network
 * failures.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';

/** The Exa API origin, pinned here so no environment variable can redirect requests. */
export const EXA_BASE_URL = 'https://api.exa.ai';

/** Default per-request HTTP timeout in milliseconds. */
export const EXA_TIMEOUT_MS = 15_000;

/** Default cap on numResults to stay below Exa's >10 result pricing cliff. */
export const EXA_DEFAULT_MAX_NUM_RESULTS = 10;

/** Maximum URLs accepted in a single /contents call. */
export const EXA_MAX_CONTENTS_URLS = 100;

/** Integer micro-USD per US dollar (1 USD = 1_000_000 micro_usd). */
export const EXA_MICRO_USD_PER_USD = 1_000_000;

/** Worst-case fallback costs in integer micro-USD when Exa omits costDollars.total. */
export const EXA_FALLBACK_COST_MICRO_USD = Object.freeze({
  lite: 4_000,
  auto: 7_000,
  contentsPerUrl: 1_000,
} as const);

/** Consecutive 5xx/network failures required to open the circuit breaker. */
export const EXA_CIRCUIT_FAILURE_THRESHOLD = 3;

/** Domains excluded from every Exa search by default (merged with any caller exclusions). */
export const DEFAULT_EXA_EXCLUDE_DOMAINS: readonly string[] = Object.freeze([
  'ballotpedia.org',
  'ballotready.org',
  'board-of-elections.org',
  'boarddocs.com',
  'cicerodata.com',
  'citydirectory.us',
  'csg.org',
  'edgepedia.org',
  'exa.ai',
  'facebook.com',
  'instagram.com',
  'legiscan.com',
  'linkedin.com',
  'littlesis.org',
  'livedemocracy.us',
  'ncsl.org',
  'opendatamaps.com',
  'publiclaws.org',
  'reddit.com',
  'twitter.com',
  'usgovexplained.org',
  'wikipedia.org',
  'x.com',
  'yelp.com',
  'youtube.com',
]);

export type ExaSearchType = 'lite' | 'auto';

export type ExaSearchContentsOptions = {
  readonly text?: boolean | { readonly maxCharacters?: number };
  readonly highlights?: boolean | { readonly maxCharacters?: number };
};

export type ExaSearchRequest = {
  readonly query: string;
  readonly type: ExaSearchType;
  /** Capped at EXA_DEFAULT_MAX_NUM_RESULTS (10) by default to avoid the >10 cost cliff. */
  readonly numResults?: number;
  readonly includeDomains?: readonly string[];
  readonly excludeDomains?: readonly string[];
  /** ISO 8601 date or timestamp (e.g. `2026-12-01` or `2026-12-01T00:00:00.000Z`). */
  readonly startPublishedDate?: string;
  /** Disabled by default; pass explicitly only when paid content extraction is needed. */
  readonly contents?: ExaSearchContentsOptions;
};

/** Scanned-PDF OCR and document-text extraction request (subpages disabled: noisy non-roster links). */
export type ExaContentsRequest = {
  readonly urls: readonly string[];
  readonly text?: boolean | { readonly maxCharacters?: number };
  readonly highlights?: boolean | { readonly maxCharacters?: number };
};

export type ExaSearchResult = {
  readonly id: string | null;
  readonly url: string;
  readonly title: string | null;
  readonly publishedDate: string | null;
  readonly author: string | null;
  readonly score: number | null;
  readonly text: string | null;
  readonly highlights: readonly string[];
};

export type ExaSearchResponse = {
  readonly requestId: string | null;
  readonly results: readonly ExaSearchResult[];
  readonly costMicroUsd: number;
  readonly costEstimated: boolean;
  readonly status: number;
};

export type ExaContentItem = {
  readonly id: string | null;
  readonly url: string;
  readonly title: string | null;
  readonly text: string | null;
  readonly highlights: readonly string[];
};

export type ExaContentsResponse = {
  readonly requestId: string | null;
  readonly results: readonly ExaContentItem[];
  readonly costMicroUsd: number;
  readonly costEstimated: boolean;
  readonly status: number;
};

export type ExaErrorCode =
  'auth' | 'billing' | 'rate_limit' | 'bad_request' | 'server' | 'network' | 'invalid_response';

export class ExaError extends Error {
  readonly status: number | null;
  readonly code: ExaErrorCode;
  readonly trippedCircuit: boolean;

  constructor(code: ExaErrorCode, status: number | null, trippedCircuit: boolean) {
    super(
      status === null
        ? `Exa request failed (${code})`
        : `Exa request failed (${code}, status ${String(status)})`,
    );
    this.name = 'ExaError';
    this.code = code;
    this.status = status;
    this.trippedCircuit = trippedCircuit;
  }
}

export class ExaCircuitOpenError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`Exa circuit breaker is open (${reason})`);
    this.name = 'ExaCircuitOpenError';
    this.reason = reason;
  }
}

export type ExaCircuitState = {
  readonly open: boolean;
  readonly reason: string | null;
  readonly consecutiveFailures: number;
};

export interface ExaClient {
  search(request: ExaSearchRequest): Promise<ExaSearchResponse>;
  getContents(request: ExaContentsRequest): Promise<ExaContentsResponse>;
  circuitState(): ExaCircuitState;
  resetCircuit(): void;
}

export type ExaClientOptions = {
  readonly apiKey: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
  readonly maxNumResults?: number;
};

const RawExaCostSchema = z
  .object({
    total: z.number().min(0).optional(),
  })
  .optional();

const RawExaSearchItemSchema = z.object({
  id: z.string().optional(),
  url: z.string(),
  title: z.string().nullable().optional(),
  publishedDate: z.string().nullable().optional(),
  author: z.string().nullable().optional(),
  score: z.number().nullable().optional(),
  text: z.string().nullable().optional(),
  highlights: z.array(z.string()).optional(),
});

const RawExaSearchResponseSchema = z.object({
  requestId: z.string().optional(),
  results: z.array(RawExaSearchItemSchema).default([]),
  costDollars: RawExaCostSchema,
});

const RawExaContentItemSchema = z.object({
  id: z.string().optional(),
  url: z.string(),
  title: z.string().nullable().optional(),
  text: z.string().nullable().optional(),
  highlights: z.array(z.string()).optional(),
});
type RawExaContentItem = z.infer<typeof RawExaContentItemSchema>;

const RawExaContentsResponseSchema = z.object({
  requestId: z.string().optional(),
  results: z.array(RawExaContentItemSchema).default([]),
  costDollars: RawExaCostSchema,
});

const DEPRECATED_SEARCH_KEYS: readonly string[] = [
  'includeText',
  'excludeText',
  'livecrawl',
  'subpages',
  'subpageTarget',
  'useAutoprompt',
];

const DISALLOWED_CONTENTS_KEYS: readonly string[] = ['livecrawl', 'subpages', 'subpageTarget'];

const BARE_TLD_RE = /^[a-z]{2,24}$/;
const VALID_DOMAIN_FILTER_RE =
  /^(?:\.[a-z]{2,24}|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/;

/**
 * Normalizes a single Exa domain filter. Exa requires a leading dot for TLD filters (e.g. ".gov",
 * ".us" — bare "gov" returns HTTP 400 INVALID_DOMAIN), so bare TLDs are normalized to ".<tld>"
 * and leading-dot TLD filters are preserved.
 */
export function normalizeExaDomainFilter(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\.+$/, '');
  if (cleaned === '') {
    throw new RangeError('Exa domain filter must be non-empty');
  }
  const normalized = BARE_TLD_RE.test(cleaned) ? `.${cleaned}` : cleaned;
  if (!VALID_DOMAIN_FILTER_RE.test(normalized)) {
    throw new RangeError(`Invalid Exa domain filter "${raw}"`);
  }
  return normalized;
}

function normalizeDomains(domains: readonly string[] | undefined): string[] {
  if (!domains || domains.length === 0) return [];
  const unique = new Set<string>();
  for (const raw of domains) {
    unique.add(normalizeExaDomainFilter(raw));
  }
  return [...unique].sort();
}

function mergeExcludeDomains(
  excludeDomains: readonly string[] | undefined,
  includeDomains: readonly string[],
): string[] {
  const included = new Set(includeDomains);
  const merged = new Set<string>();
  for (const domain of DEFAULT_EXA_EXCLUDE_DOMAINS) {
    if (!included.has(domain)) {
      merged.add(domain);
    }
  }
  for (const domain of normalizeDomains(excludeDomains)) {
    if (!included.has(domain)) {
      merged.add(domain);
    }
  }
  return [...merged].sort();
}

function assertNoDeprecatedSearchParams(request: ExaSearchRequest): void {
  const record = request as Readonly<Record<string, unknown>>;
  for (const key of DEPRECATED_SEARCH_KEYS) {
    if (record[key] !== undefined) {
      throw new RangeError(`Exa search parameter "${key}" is deprecated and disallowed`);
    }
  }
}

function normalizeSearchPayload(
  request: ExaSearchRequest,
  maxNumResults: number,
): Record<string, unknown> {
  assertNoDeprecatedSearchParams(request);
  const query = request.query.trim();
  if (query === '') {
    throw new RangeError('Exa search query must be a non-empty string');
  }
  const rawType: unknown = request.type;
  if (rawType !== 'lite' && rawType !== 'auto') {
    throw new RangeError('Exa search type must be "lite" or "auto"');
  }
  const rawNum = request.numResults ?? maxNumResults;
  if (!Number.isInteger(rawNum) || rawNum < 1) {
    throw new RangeError('Exa numResults must be a positive integer');
  }
  const numResults = Math.min(rawNum, maxNumResults);
  const includeDomains = normalizeDomains(request.includeDomains);
  const excludeDomains = mergeExcludeDomains(request.excludeDomains, includeDomains);

  const payload: Record<string, unknown> = {
    query,
    type: request.type,
    numResults,
    excludeDomains,
  };
  if (includeDomains.length > 0) {
    payload['includeDomains'] = includeDomains;
  }
  if (request.startPublishedDate !== undefined && request.startPublishedDate.trim() !== '') {
    payload['startPublishedDate'] = request.startPublishedDate.trim();
  }
  if (request.contents !== undefined) {
    const contents: Record<string, unknown> = {};
    if (request.contents.text !== undefined) {
      contents['text'] = request.contents.text;
    }
    if (request.contents.highlights !== undefined) {
      contents['highlights'] = request.contents.highlights;
    }
    if (Object.keys(contents).length > 0) {
      payload['contents'] = contents;
    }
  }
  return payload;
}

function normalizeContentsPayload(request: ExaContentsRequest): Record<string, unknown> {
  const record = request as Readonly<Record<string, unknown>>;
  for (const key of DISALLOWED_CONTENTS_KEYS) {
    if (record[key] !== undefined) {
      throw new RangeError(`Exa contents parameter "${key}" is disallowed`);
    }
  }
  if (request.urls.length === 0) {
    throw new RangeError('Exa getContents requires at least one URL');
  }
  if (request.urls.length > EXA_MAX_CONTENTS_URLS) {
    throw new RangeError(`Exa getContents accepts at most ${String(EXA_MAX_CONTENTS_URLS)} URLs`);
  }
  const urls = request.urls.map((u) => u.trim());
  if (urls.some((u) => u === '')) {
    throw new RangeError('Exa getContents URLs must be non-empty strings');
  }
  const payload: Record<string, unknown> = { urls };
  if (request.text !== undefined) {
    payload['text'] = request.text;
  }
  if (request.highlights !== undefined) {
    payload['highlights'] = request.highlights;
  }
  return payload;
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Readonly<Record<string, unknown>>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

/**
 * Deterministic SHA-256 hex hash of a normalized Exa search request for deduplication and R2
 * caching. Domain lists are deduplicated, lowercased, and sorted before hashing.
 */
export function hashExaQuery(
  request: ExaSearchRequest,
  maxNumResults: number = EXA_DEFAULT_MAX_NUM_RESULTS,
): string {
  const normalized = normalizeSearchPayload(request, maxNumResults);
  return createHash('sha256').update(canonicalStringify(normalized)).digest('hex');
}

/** Converts Exa's costDollars.total into exact integer micro-USD, falling back to worst-case. */
export function parseExaCostMicroUsd(
  costDollars: { readonly total?: number | undefined } | undefined,
  fallbackMicroUsd: number,
): { readonly costMicroUsd: number; readonly costEstimated: boolean } {
  const total = costDollars?.total;
  if (typeof total === 'number' && Number.isFinite(total) && total >= 0) {
    return {
      costMicroUsd: Math.round(total * EXA_MICRO_USD_PER_USD),
      costEstimated: false,
    };
  }
  return { costMicroUsd: fallbackMicroUsd, costEstimated: true };
}

/** Worst-case estimated cost in integer micro-USD for a search call before sending. */
export function estimateExaSearchCostMicroUsd(request: ExaSearchRequest): number {
  const base =
    request.type === 'lite' ? EXA_FALLBACK_COST_MICRO_USD.lite : EXA_FALLBACK_COST_MICRO_USD.auto;
  const numResults = Math.min(
    request.numResults ?? EXA_DEFAULT_MAX_NUM_RESULTS,
    EXA_DEFAULT_MAX_NUM_RESULTS,
  );
  const contentAddon =
    request.contents !== undefined ? numResults * EXA_FALLBACK_COST_MICRO_USD.contentsPerUrl : 0;
  return base + contentAddon;
}

/** Worst-case estimated cost in integer micro-USD for a /contents call before sending. */
export function estimateExaContentsCostMicroUsd(request: ExaContentsRequest): number {
  return request.urls.length * EXA_FALLBACK_COST_MICRO_USD.contentsPerUrl;
}

function mapContentItem(raw: RawExaContentItem): ExaContentItem {
  return {
    id: raw.id ?? null,
    url: raw.url,
    title: raw.title ?? null,
    text: raw.text ?? null,
    highlights: raw.highlights ?? [],
  };
}

/** Creates a pinned, zero-retry Exa client with an integrated circuit breaker. */
export function createExaClient(opts: ExaClientOptions): ExaClient {
  const apiKey = opts.apiKey.trim();
  if (apiKey === '') {
    throw new RangeError('Exa apiKey must be a non-empty string');
  }
  const fetchFn = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? EXA_TIMEOUT_MS;
  const maxNumResults = opts.maxNumResults ?? EXA_DEFAULT_MAX_NUM_RESULTS;

  let circuitOpen = false;
  let circuitReason: string | null = null;
  let consecutiveFailures = 0;

  function tripCircuit(reason: string): void {
    circuitOpen = true;
    circuitReason = reason;
  }

  function recordTransientFailure(reason: string): boolean {
    consecutiveFailures += 1;
    if (consecutiveFailures >= EXA_CIRCUIT_FAILURE_THRESHOLD) {
      tripCircuit(reason);
      return true;
    }
    return false;
  }

  function recordSuccess(): void {
    consecutiveFailures = 0;
  }

  async function postJson(
    path: '/search' | '/contents',
    payload: Record<string, unknown>,
  ): Promise<{ readonly status: number; readonly data: unknown }> {
    if (circuitOpen) {
      throw new ExaCircuitOpenError(circuitReason ?? 'tripped');
    }

    let response: Response;
    try {
      response = await fetchFn(`${EXA_BASE_URL}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'x-api-key': apiKey,
        },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      const tripped = recordTransientFailure('consecutive_network_failures');
      throw new ExaError('network', null, tripped);
    }

    const { status } = response;
    if (status === 401 || status === 403) {
      tripCircuit(`http_${String(status)}`);
      throw new ExaError('auth', status, true);
    }
    if (status === 402) {
      tripCircuit('http_402');
      throw new ExaError('billing', status, true);
    }
    if (status === 429) {
      tripCircuit('http_429');
      throw new ExaError('rate_limit', status, true);
    }
    if (status >= 500) {
      const tripped = recordTransientFailure('consecutive_5xx');
      throw new ExaError('server', status, tripped);
    }
    if (status < 200 || status >= 300) {
      throw new ExaError('bad_request', status, false);
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      const tripped = recordTransientFailure('invalid_json');
      throw new ExaError('invalid_response', status, tripped);
    }

    recordSuccess();
    return { status, data };
  }

  return {
    async search(request) {
      const payload = normalizeSearchPayload(request, maxNumResults);
      const fallbackMicroUsd = estimateExaSearchCostMicroUsd(request);
      const { status, data } = await postJson('/search', payload);
      const parsed = RawExaSearchResponseSchema.safeParse(data);
      if (!parsed.success) {
        const tripped = recordTransientFailure('invalid_schema');
        throw new ExaError('invalid_response', status, tripped);
      }
      const { costMicroUsd, costEstimated } = parseExaCostMicroUsd(
        parsed.data.costDollars,
        fallbackMicroUsd,
      );
      return {
        requestId: parsed.data.requestId ?? null,
        results: parsed.data.results.map((item) => ({
          id: item.id ?? null,
          url: item.url,
          title: item.title ?? null,
          publishedDate: item.publishedDate ?? null,
          author: item.author ?? null,
          score: item.score ?? null,
          text: item.text ?? null,
          highlights: item.highlights ?? [],
        })),
        costMicroUsd,
        costEstimated,
        status,
      };
    },

    async getContents(request) {
      const payload = normalizeContentsPayload(request);
      const fallbackMicroUsd = estimateExaContentsCostMicroUsd(request);
      const { status, data } = await postJson('/contents', payload);
      const parsed = RawExaContentsResponseSchema.safeParse(data);
      if (!parsed.success) {
        const tripped = recordTransientFailure('invalid_schema');
        throw new ExaError('invalid_response', status, tripped);
      }
      const { costMicroUsd, costEstimated } = parseExaCostMicroUsd(
        parsed.data.costDollars,
        fallbackMicroUsd,
      );
      return {
        requestId: parsed.data.requestId ?? null,
        results: parsed.data.results.map(mapContentItem),
        costMicroUsd,
        costEstimated,
        status,
      };
    },

    circuitState() {
      return {
        open: circuitOpen,
        reason: circuitReason,
        consecutiveFailures,
      };
    },

    resetCircuit() {
      circuitOpen = false;
      circuitReason = null;
      consecutiveFailures = 0;
    },
  };
}
