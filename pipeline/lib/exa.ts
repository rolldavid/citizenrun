/**
 * 4-layer budget-safe, R2-cached Exa wrapper for pipeline discovery commands:
 *   Layer 1: Per-run request & micro-USD caps, <=5 QPS client throttle, and circuit breaker.
 *   Layer 2: Persistent R2 monthly/daily ledger (reserve-before-send, settle-after-response),
 *            append-only run audit log, and stop-file on monthly cap or HTTP 402.
 *   Layer 3: Persistent 30-day R2 SHA-256 query cache (14-day TTL for empty misses).
 *   Layer 4: --dry-run mode making 0 HTTP calls even when EXA_API_KEY is unset.
 */
import { setTimeout as delay } from 'node:timers/promises';
import {
  EXA_MICRO_USD_PER_USD,
  ExaCircuitOpenError,
  ExaError,
  createExaClient,
  estimateExaSearchCostMicroUsd,
  hashExaQuery,
} from '@citizenrun/ai';
import type { ExaClient, ExaSearchRequest, ExaSearchResult } from '@citizenrun/ai';
import { IsoInstantSchema } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { z } from 'zod';
import {
  EXA_DAILY_BUDGET_USD_DEFAULT,
  EXA_DAILY_BUDGET_USD_MAX,
  EXA_MAX_DOLLARS_PER_RUN_DEFAULT,
  EXA_MAX_DOLLARS_PER_RUN_MAX,
  EXA_MAX_REQUESTS_PER_RUN_DEFAULT,
  EXA_MAX_REQUESTS_PER_RUN_MAX,
  EXA_MONTHLY_BUDGET_USD_DEFAULT,
  EXA_MONTHLY_BUDGET_USD_MAX,
} from '../env.ts';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from './bucket.ts';
import type { DataBucket } from './bucket.ts';
import { unreadHeldUrls } from './exa-clock.ts';

/** 30-day cache TTL for non-empty Exa search hits. */
export const EXA_CACHE_HIT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** 14-day cache TTL for empty Exa search misses. */
export const EXA_CACHE_MISS_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** Minimum spacing between live outbound Exa requests (<= 5 QPS). */
export const EXA_MIN_REQUEST_SPACING_MS = 200;

/**
 * Soft-200 bot-challenge HTML marker regex (Cloudflare, Akamai, WAF).
 * Checked even on HTTP 200 responses so challenge interstitials are never accepted or re-paid for.
 */
export const SOFT_200_BOT_CHALLENGE_RE =
  /Just a moment|Client Challenge|cf-browser-verification|Access Denied|Checking your browser|Verify you are human/i;

/**
 * Inspects an HTML snippet (even on HTTP 200) for bot-challenge interstitials.
 * Returns the matched challenge phrase, or `null` when clean.
 */
export function detectSoft200BotChallenge(htmlSnippet: string): string | null {
  const match = SOFT_200_BOT_CHALLENGE_RE.exec(htmlSnippet.slice(0, 32_768));
  return match === null ? null : match[0];
}

function normalizeHostKey(hostOrUrl: string): string | null {
  const trimmed = hostOrUrl.trim().toLowerCase();
  if (trimmed === '') return null;
  if (trimmed.includes('://')) {
    try {
      return new URL(trimmed).hostname.toLowerCase().replace(/\.+$/u, '');
    } catch {
      return null;
    }
  }
  const bare = (trimmed.split(/[/?#]/u, 1)[0] ?? '').replace(/:\d+$/u, '').replace(/\.+$/u, '');
  return bare.includes('.') ? bare : null;
}

export type Soft200VerificationResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'bot_blocked';
      readonly host: string;
      readonly marker: string;
    };

/**
 * Verifies an HTML response snippet (even on HTTP 200) against the soft-200 bot-challenge guard
 * and marks the host as bot-blocked on the supplied tracker when detected.
 */
export function verifyExaHtmlNotBotBlocked(
  url: string,
  _status: number,
  htmlSnippet: string,
  tracker?: Pick<PipelineExa, 'markBotBlockedHost' | 'isBotBlockedHost'>,
): Soft200VerificationResult {
  const host = normalizeHostKey(url) ?? '';
  if (host !== '' && tracker?.isBotBlockedHost(host) === true) {
    return { ok: false, reason: 'bot_blocked', host, marker: 'previously_bot_blocked' };
  }
  const marker = detectSoft200BotChallenge(htmlSnippet);
  if (marker !== null) {
    if (host !== '') {
      tracker?.markBotBlockedHost(host);
    }
    return { ok: false, reason: 'bot_blocked', host, marker };
  }
  return { ok: true };
}

const ExaCachedResultSchema = z.strictObject({
  id: z.string().nullable(),
  url: z.string(),
  title: z.string().nullable(),
  publishedDate: z.string().nullable(),
  author: z.string().nullable(),
  score: z.number().nullable(),
  text: z.string().nullable(),
  highlights: z.array(z.string()),
});

export const ExaCacheEntrySchema = z.strictObject({
  version: z.literal(1),
  query_hash: z.string().regex(/^[0-9a-f]{64}$/),
  search_type: z.enum(['lite', 'auto']),
  fetched_at: IsoInstantSchema,
  expires_at: IsoInstantSchema,
  results: z.array(ExaCachedResultSchema).max(20),
});
export type ExaCacheEntry = z.infer<typeof ExaCacheEntrySchema>;

const ExaDayTotalsSchema = z.strictObject({
  requests: z.number().int().min(0),
  micro_usd: z.number().int().min(0),
  reserved_micro_usd: z.number().int().min(0),
});

export const ExaLedgerSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  total_requests: z.number().int().min(0),
  total_micro_usd: z.number().int().min(0),
  reserved_micro_usd: z.number().int().min(0),
  by_day: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), ExaDayTotalsSchema),
  updated_at: IsoInstantSchema,
});
export type ExaLedger = z.infer<typeof ExaLedgerSchema>;

export const ExaStoppedSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  stopped_at: IsoInstantSchema,
  reason: z.enum(['monthly_budget_exhausted', 'http_402']),
  run_id: z.string().min(1).max(64),
});
export type ExaStopped = z.infer<typeof ExaStoppedSchema>;

export const ExaRunAuditEntrySchema = z.strictObject({
  at: IsoInstantSchema,
  query_hash: z.string().regex(/^[0-9a-f]{64}$/),
  endpoint: z.literal('search'),
  search_type: z.enum(['lite', 'auto']),
  cached: z.boolean(),
  dry_run: z.boolean(),
  status: z.number().int().min(0).max(999).nullable(),
  result_count: z.number().int().min(0),
  cost_micro_usd: z.number().int().min(0),
  duration_ms: z.number().int().min(0),
  outcome: z.enum(['ok', 'cache_hit', 'dry_run', 'blocked', 'failed']),
  reason: z.string().max(64).nullable(),
});
export type ExaRunAuditEntry = z.infer<typeof ExaRunAuditEntrySchema>;

export const ExaRunAuditSchema = z.strictObject({
  run_id: z.string().min(1).max(64),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  dry_run: z.boolean(),
  started_at: IsoInstantSchema,
  updated_at: IsoInstantSchema,
  live_requests: z.number().int().min(0),
  cache_hits: z.number().int().min(0),
  dry_run_planned: z.number().int().min(0),
  blocked: z.number().int().min(0),
  failed: z.number().int().min(0),
  spent_micro_usd: z.number().int().min(0),
  entries: z.array(ExaRunAuditEntrySchema).max(10_000),
});
export type ExaRunAudit = z.infer<typeof ExaRunAuditSchema>;

export type ExaBlockReason =
  | 'held_address_unread'
  | 'bot_blocked_host'
  | 'no_api_key'
  | 'stopped_file'
  | 'circuit_open'
  | 'run_request_cap'
  | 'run_budget_cap'
  | 'daily_budget_exhausted'
  | 'monthly_budget_exhausted'
  | 'billing_exhausted'
  | 'auth_failed'
  | 'rate_limited'
  | 'provider_error';

export type ExaSearchGuardOptions = {
  /** Free/discovered held URLs for this body/unit; Exa refuses paid search while any remain unread. */
  readonly heldUrls?: readonly string[];
  /** Held URLs already read/attempted for free. */
  readonly readUrls?: ReadonlySet<string> | readonly string[];
  /** Optional unitKey or 5-digit county GEOID to look up held URLs via `heldAddressLookup`. */
  readonly unitKey?: string;
  /** Optional target host being queried; refused immediately if marked bot-blocked. */
  readonly targetHost?: string;
};

export type ExaSearchOutcome =
  | {
      readonly ok: true;
      readonly cached: boolean;
      readonly dryRun: boolean;
      readonly queryHash: string;
      readonly costMicroUsd: number;
      readonly estimatedMicroUsd: number;
      readonly results: readonly ExaSearchResult[];
    }
  | {
      readonly ok: false;
      readonly blocked: boolean;
      readonly reason: ExaBlockReason;
      readonly queryHash: string;
      readonly costMicroUsd: number;
      readonly results: readonly [];
    };

export type ExaBudgetStats = {
  readonly liveRequests: number;
  readonly cacheHits: number;
  readonly dryRunPlanned: number;
  readonly blocked: number;
  readonly failed: number;
  readonly spentMicroUsd: number;
  readonly estimatedDryRunMicroUsd: number;
  readonly stoppedReason: ExaBlockReason | null;
};

export type PipelineExaOptions = {
  readonly bucket: DataBucket;
  readonly env: Pick<
    PipelineEnv,
    | 'EXA_API_KEY'
    | 'EXA_MAX_REQUESTS_PER_RUN'
    | 'EXA_MAX_DOLLARS_PER_RUN'
    | 'EXA_DAILY_BUDGET_USD'
    | 'EXA_MONTHLY_BUDGET_USD'
  >;
  readonly log: Logger;
  readonly runId: string;
  readonly dryRun: boolean;
  /** Override per-run request ceiling (still clamped to EXA_MAX_REQUESTS_PER_RUN_MAX). */
  readonly maxRequestsPerRun?: number;
  /** Override per-run USD ceiling (still clamped to EXA_MAX_DOLLARS_PER_RUN_MAX). */
  readonly maxDollarsPerRun?: number;
  /** Injectable Exa client for tests; created from env.EXA_API_KEY when omitted. */
  readonly client?: ExaClient | null;
  /** Optional held-address registry lookup (`data/discovered/exa-*.json`) for held-address-first gating. */
  readonly heldAddressLookup?: (key: string) => readonly string[];
  /** Optional pre-seeded set of hosts already known to serve soft-200 bot challenges. */
  readonly initialBotBlockedHosts?: readonly string[];
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<unknown>;
};

export interface PipelineExa {
  search(request: ExaSearchRequest, guard?: ExaSearchGuardOptions): Promise<ExaSearchOutcome>;
  markBotBlockedHost(hostOrUrl: string): void;
  isBotBlockedHost(hostOrUrl: string): boolean;
  botBlockedHosts(): readonly string[];
  stats(): ExaBudgetStats;
  flushAudit(): Promise<void>;
}

function usdToMicroUsd(usd: number): number {
  return Math.round(usd * EXA_MICRO_USD_PER_USD);
}

function utcMonth(at: Date): string {
  return at.toISOString().slice(0, 7);
}

function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

function emptyLedger(month: string, at: Date): ExaLedger {
  return {
    month,
    total_requests: 0,
    total_micro_usd: 0,
    reserved_micro_usd: 0,
    by_day: {},
    updated_at: at.toISOString(),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Creates the 4-layer budget-safe, R2-cached Exa wrapper for pipeline commands. */
export function createPipelineExa(opts: PipelineExaOptions): PipelineExa {
  const now = opts.now ?? (() => new Date());
  const sleep = opts.sleep ?? delay;
  const startedAt = now();
  const runMonth = utcMonth(startedAt);

  const maxRequestsPerRun = clamp(
    Math.trunc(
      opts.maxRequestsPerRun ??
        opts.env.EXA_MAX_REQUESTS_PER_RUN ??
        EXA_MAX_REQUESTS_PER_RUN_DEFAULT,
    ),
    0,
    EXA_MAX_REQUESTS_PER_RUN_MAX,
  );
  const maxRunMicroUsd = usdToMicroUsd(
    clamp(
      opts.maxDollarsPerRun ?? opts.env.EXA_MAX_DOLLARS_PER_RUN ?? EXA_MAX_DOLLARS_PER_RUN_DEFAULT,
      0,
      EXA_MAX_DOLLARS_PER_RUN_MAX,
    ),
  );
  const dailyBudgetMicroUsd = usdToMicroUsd(
    clamp(
      opts.env.EXA_DAILY_BUDGET_USD ?? EXA_DAILY_BUDGET_USD_DEFAULT,
      0,
      EXA_DAILY_BUDGET_USD_MAX,
    ),
  );
  const monthlyBudgetMicroUsd = usdToMicroUsd(
    clamp(
      opts.env.EXA_MONTHLY_BUDGET_USD ?? EXA_MONTHLY_BUDGET_USD_DEFAULT,
      0,
      EXA_MONTHLY_BUDGET_USD_MAX,
    ),
  );

  let client: ExaClient | null;
  if (opts.client !== undefined) {
    client = opts.client;
  } else if (
    !opts.dryRun &&
    opts.env.EXA_API_KEY !== undefined &&
    opts.env.EXA_API_KEY.trim() !== ''
  ) {
    client = createExaClient({ apiKey: opts.env.EXA_API_KEY });
  } else {
    client = null;
  }

  let liveRequests = 0;
  let cacheHits = 0;
  let dryRunPlanned = 0;
  let blocked = 0;
  let failed = 0;
  let spentMicroUsd = 0;
  let estimatedDryRunMicroUsd = 0;
  let stoppedReason: ExaBlockReason | null = null;
  let lastRequestAtMs = 0;
  const auditEntries: ExaRunAuditEntry[] = [];
  const botBlockedHostSet = new Set<string>();
  if (opts.initialBotBlockedHosts !== undefined) {
    for (const h of opts.initialBotBlockedHosts) {
      const norm = normalizeHostKey(h);
      if (norm !== null) botBlockedHostSet.add(norm);
    }
  }

  function markBotBlockedHost(hostOrUrl: string): void {
    const norm = normalizeHostKey(hostOrUrl);
    if (norm !== null) {
      botBlockedHostSet.add(norm);
    }
  }

  function isBotBlockedHost(hostOrUrl: string): boolean {
    const norm = normalizeHostKey(hostOrUrl);
    if (norm === null) return false;
    return botBlockedHostSet.has(norm);
  }

  async function writeStopFile(
    month: string,
    reason: 'monthly_budget_exhausted' | 'http_402',
    at: Date,
  ): Promise<void> {
    if (opts.dryRun) return;
    await opts.bucket.putJson(
      bucketKeys.exaStopped(month),
      {
        month,
        stopped_at: at.toISOString(),
        reason,
        run_id: opts.runId,
      },
      ExaStoppedSchema,
    );
    opts.log.warn('exa.stopped', { reason, spentMicroUsd, requestsUsed: liveRequests });
  }

  async function flushAudit(): Promise<void> {
    if (opts.dryRun || auditEntries.length === 0) return;
    const audit: ExaRunAudit = {
      run_id: opts.runId,
      month: runMonth,
      dry_run: opts.dryRun,
      started_at: startedAt.toISOString(),
      updated_at: now().toISOString(),
      live_requests: liveRequests,
      cache_hits: cacheHits,
      dry_run_planned: dryRunPlanned,
      blocked,
      failed,
      spent_micro_usd: spentMicroUsd,
      entries: auditEntries,
    };
    await opts.bucket.putJson(bucketKeys.exaRun(runMonth, opts.runId), audit, ExaRunAuditSchema);
  }

  function recordAudit(entry: ExaRunAuditEntry): void {
    auditEntries.push(entry);
  }

  async function enforceThrottle(): Promise<void> {
    if (lastRequestAtMs === 0) {
      lastRequestAtMs = now().getTime();
      return;
    }
    const elapsed = now().getTime() - lastRequestAtMs;
    if (elapsed < EXA_MIN_REQUEST_SPACING_MS) {
      await sleep(EXA_MIN_REQUEST_SPACING_MS - elapsed);
    }
    lastRequestAtMs = now().getTime();
  }

  async function readFreshCache(queryHash: string, at: Date): Promise<ExaCacheEntry | null> {
    const cached = await opts.bucket.readIndexFile(
      bucketKeys.exaCache(queryHash),
      ExaCacheEntrySchema,
    );
    if (cached === null) return null;
    if (Date.parse(cached.expires_at) <= at.getTime()) return null;
    return cached;
  }

  return {
    async search(request, guard) {
      const startMs = now().getTime();
      const queryHash = hashExaQuery(request);
      const worstCaseMicroUsd = estimateExaSearchCostMicroUsd(request);
      const at = now();

      // Hard Gate 1 (Held-address-first): refuse paid Exa search until every free/held address is read.
      const combinedHeld: string[] = [];
      if (guard?.heldUrls !== undefined) combinedHeld.push(...guard.heldUrls);
      if (
        guard?.unitKey !== undefined &&
        guard.unitKey !== '' &&
        opts.heldAddressLookup !== undefined
      ) {
        combinedHeld.push(...opts.heldAddressLookup(guard.unitKey));
      }
      if (unreadHeldUrls(combinedHeld, guard?.readUrls).length > 0) {
        blocked += 1;
        const durationMs = Math.max(0, now().getTime() - startMs);
        recordAudit({
          at: at.toISOString(),
          query_hash: queryHash,
          endpoint: 'search',
          search_type: request.type,
          cached: false,
          dry_run: opts.dryRun,
          status: null,
          result_count: 0,
          cost_micro_usd: 0,
          duration_ms: durationMs,
          outcome: 'blocked',
          reason: 'held_address_unread',
        });
        opts.log.warn('exa.search_blocked', {
          queryHash,
          searchType: request.type,
          reason: 'held_address_unread',
          durationMs,
        });
        return {
          ok: false,
          blocked: true,
          reason: 'held_address_unread',
          queryHash,
          costMicroUsd: 0,
          results: [],
        };
      }

      // Hard Gate 2 (Bot-blocked host guard): never re-pay Exa for a host marked bot-blocked.
      const explicitHostBlocked =
        guard?.targetHost !== undefined && isBotBlockedHost(guard.targetHost);
      const allIncludedDomainsBlocked =
        request.includeDomains !== undefined &&
        request.includeDomains.length > 0 &&
        request.includeDomains.every((domain) => isBotBlockedHost(domain));
      if (explicitHostBlocked || allIncludedDomainsBlocked) {
        blocked += 1;
        const durationMs = Math.max(0, now().getTime() - startMs);
        recordAudit({
          at: at.toISOString(),
          query_hash: queryHash,
          endpoint: 'search',
          search_type: request.type,
          cached: false,
          dry_run: opts.dryRun,
          status: null,
          result_count: 0,
          cost_micro_usd: 0,
          duration_ms: durationMs,
          outcome: 'blocked',
          reason: 'bot_blocked_host',
        });
        opts.log.warn('exa.search_blocked', {
          queryHash,
          searchType: request.type,
          reason: 'bot_blocked_host',
          durationMs,
        });
        return {
          ok: false,
          blocked: true,
          reason: 'bot_blocked_host',
          queryHash,
          costMicroUsd: 0,
          results: [],
        };
      }

      // Layer 3: Persistent R2 SHA-256 query cache (free on hit, even in dry-run).
      const cached = await readFreshCache(queryHash, at);
      if (cached !== null) {
        cacheHits += 1;
        const durationMs = Math.max(0, now().getTime() - startMs);
        recordAudit({
          at: at.toISOString(),
          query_hash: queryHash,
          endpoint: 'search',
          search_type: request.type,
          cached: true,
          dry_run: opts.dryRun,
          status: 200,
          result_count: cached.results.length,
          cost_micro_usd: 0,
          duration_ms: durationMs,
          outcome: 'cache_hit',
          reason: null,
        });
        opts.log.info('exa.cache_hit', {
          queryHash,
          searchType: request.type,
          resultCount: cached.results.length,
          costMicroUsd: 0,
          durationMs,
        });
        return {
          ok: true,
          cached: true,
          dryRun: false,
          queryHash,
          costMicroUsd: 0,
          estimatedMicroUsd: 0,
          results: cached.results,
        };
      }

      // Layer 4: --dry-run mode makes 0 HTTP calls even when EXA_API_KEY is unset.
      if (opts.dryRun) {
        if (dryRunPlanned >= maxRequestsPerRun) {
          blocked += 1;
          stoppedReason = 'run_request_cap';
          return {
            ok: false,
            blocked: true,
            reason: 'run_request_cap',
            queryHash,
            costMicroUsd: 0,
            results: [],
          };
        }
        if (estimatedDryRunMicroUsd + worstCaseMicroUsd > maxRunMicroUsd) {
          blocked += 1;
          stoppedReason = 'run_budget_cap';
          return {
            ok: false,
            blocked: true,
            reason: 'run_budget_cap',
            queryHash,
            costMicroUsd: 0,
            results: [],
          };
        }
        dryRunPlanned += 1;
        estimatedDryRunMicroUsd += worstCaseMicroUsd;
        const durationMs = Math.max(0, now().getTime() - startMs);
        recordAudit({
          at: at.toISOString(),
          query_hash: queryHash,
          endpoint: 'search',
          search_type: request.type,
          cached: false,
          dry_run: true,
          status: null,
          result_count: 0,
          cost_micro_usd: 0,
          duration_ms: durationMs,
          outcome: 'dry_run',
          reason: null,
        });
        opts.log.info('exa.dry_run', {
          queryHash,
          searchType: request.type,
          estimatedMicroUsd: worstCaseMicroUsd,
          durationMs,
        });
        return {
          ok: true,
          cached: false,
          dryRun: true,
          queryHash,
          costMicroUsd: 0,
          estimatedMicroUsd: worstCaseMicroUsd,
          results: [],
        };
      }

      const failBlocked = (reason: ExaBlockReason, status: number | null = null) => {
        blocked += 1;
        stoppedReason = reason;
        const durationMs = Math.max(0, now().getTime() - startMs);
        recordAudit({
          at: at.toISOString(),
          query_hash: queryHash,
          endpoint: 'search',
          search_type: request.type,
          cached: false,
          dry_run: false,
          status,
          result_count: 0,
          cost_micro_usd: 0,
          duration_ms: durationMs,
          outcome: 'blocked',
          reason,
        });
        opts.log.warn('exa.search_blocked', {
          queryHash,
          searchType: request.type,
          reason,
          status,
          durationMs,
        });
        return {
          ok: false as const,
          blocked: true,
          reason,
          queryHash,
          costMicroUsd: 0,
          results: [] as const,
        };
      };

      // Layer 1 checks: API key, circuit breaker, per-run caps.
      if (client === null) {
        return failBlocked('no_api_key');
      }
      if (client.circuitState().open) {
        return failBlocked('circuit_open');
      }
      if (liveRequests >= maxRequestsPerRun) {
        return failBlocked('run_request_cap');
      }
      if (spentMicroUsd + worstCaseMicroUsd > maxRunMicroUsd) {
        return failBlocked('run_budget_cap');
      }

      // Layer 2 checks: persistent stop-file + daily/monthly R2 ledger.
      const month = utcMonth(at);
      const day = utcDay(at);
      const stopped = await opts.bucket.readIndexFile(
        bucketKeys.exaStopped(month),
        ExaStoppedSchema,
      );
      if (stopped !== null) {
        return failBlocked('stopped_file');
      }

      const existingLedger =
        (await opts.bucket.readIndexFile(bucketKeys.exaLedger(month), ExaLedgerSchema)) ??
        emptyLedger(month, at);
      const dayEntry = existingLedger.by_day[day] ?? {
        requests: 0,
        micro_usd: 0,
        reserved_micro_usd: 0,
      };
      const monthProjected =
        existingLedger.total_micro_usd + existingLedger.reserved_micro_usd + worstCaseMicroUsd;
      if (monthProjected > monthlyBudgetMicroUsd) {
        await writeStopFile(month, 'monthly_budget_exhausted', at);
        return failBlocked('monthly_budget_exhausted');
      }
      const dayProjected = dayEntry.micro_usd + dayEntry.reserved_micro_usd + worstCaseMicroUsd;
      if (dayProjected > dailyBudgetMicroUsd) {
        return failBlocked('daily_budget_exhausted');
      }

      // Reserve worst-case cost in R2 BEFORE sending the billable POST.
      const reservedLedger: ExaLedger = {
        month,
        total_requests: existingLedger.total_requests,
        total_micro_usd: existingLedger.total_micro_usd,
        reserved_micro_usd: existingLedger.reserved_micro_usd + worstCaseMicroUsd,
        by_day: {
          ...existingLedger.by_day,
          [day]: {
            requests: dayEntry.requests,
            micro_usd: dayEntry.micro_usd,
            reserved_micro_usd: dayEntry.reserved_micro_usd + worstCaseMicroUsd,
          },
        },
        updated_at: at.toISOString(),
      };
      await opts.bucket.putJson(bucketKeys.exaLedger(month), reservedLedger, ExaLedgerSchema);

      await enforceThrottle();
      liveRequests += 1;

      try {
        const response = await client.search(request);
        const settledAt = now();
        const durationMs = Math.max(0, settledAt.getTime() - startMs);
        spentMicroUsd += response.costMicroUsd;

        // Settle actual cost in R2 ledger.
        const settledLedger: ExaLedger = {
          month,
          total_requests: existingLedger.total_requests + 1,
          total_micro_usd: existingLedger.total_micro_usd + response.costMicroUsd,
          reserved_micro_usd: existingLedger.reserved_micro_usd,
          by_day: {
            ...existingLedger.by_day,
            [day]: {
              requests: dayEntry.requests + 1,
              micro_usd: dayEntry.micro_usd + response.costMicroUsd,
              reserved_micro_usd: dayEntry.reserved_micro_usd,
            },
          },
          updated_at: settledAt.toISOString(),
        };
        await opts.bucket.putJson(bucketKeys.exaLedger(month), settledLedger, ExaLedgerSchema);

        // Cache hit (30d) or empty miss (14d).
        const ttlMs = response.results.length > 0 ? EXA_CACHE_HIT_TTL_MS : EXA_CACHE_MISS_TTL_MS;
        const cacheEntry: ExaCacheEntry = {
          version: 1,
          query_hash: queryHash,
          search_type: request.type,
          fetched_at: settledAt.toISOString(),
          expires_at: new Date(settledAt.getTime() + ttlMs).toISOString(),
          results: response.results.map((item) => ({
            id: item.id,
            url: item.url,
            title: item.title,
            publishedDate: item.publishedDate,
            author: item.author,
            score: item.score,
            text: item.text,
            highlights: [...item.highlights],
          })),
        };
        await opts.bucket.putJson(bucketKeys.exaCache(queryHash), cacheEntry, ExaCacheEntrySchema);

        recordAudit({
          at: settledAt.toISOString(),
          query_hash: queryHash,
          endpoint: 'search',
          search_type: request.type,
          cached: false,
          dry_run: false,
          status: response.status,
          result_count: response.results.length,
          cost_micro_usd: response.costMicroUsd,
          duration_ms: durationMs,
          outcome: 'ok',
          reason: null,
        });
        await flushAudit();

        opts.log.info('exa.search_ok', {
          queryHash,
          searchType: request.type,
          status: response.status,
          resultCount: response.results.length,
          costMicroUsd: response.costMicroUsd,
          durationMs,
        });

        return {
          ok: true,
          cached: false,
          dryRun: false,
          queryHash,
          costMicroUsd: response.costMicroUsd,
          estimatedMicroUsd: worstCaseMicroUsd,
          results: response.results,
        };
      } catch (err) {
        const failedAt = now();
        const durationMs = Math.max(0, failedAt.getTime() - startMs);
        const status = err instanceof ExaError ? err.status : null;

        // Release reservation for clear client-side refusals (400/401/402/403/429); conservatively
        // settle worst-case micro-USD for ambiguous network/5xx failures where billing is unknown.
        const unbilled =
          err instanceof ExaCircuitOpenError ||
          (err instanceof ExaError &&
            (err.code === 'auth' ||
              err.code === 'billing' ||
              err.code === 'rate_limit' ||
              err.code === 'bad_request'));
        const settledCost = unbilled ? 0 : worstCaseMicroUsd;
        spentMicroUsd += settledCost;

        const settledLedger: ExaLedger = {
          month,
          total_requests: existingLedger.total_requests + (unbilled ? 0 : 1),
          total_micro_usd: existingLedger.total_micro_usd + settledCost,
          reserved_micro_usd: existingLedger.reserved_micro_usd,
          by_day: {
            ...existingLedger.by_day,
            [day]: {
              requests: dayEntry.requests + (unbilled ? 0 : 1),
              micro_usd: dayEntry.micro_usd + settledCost,
              reserved_micro_usd: dayEntry.reserved_micro_usd,
            },
          },
          updated_at: failedAt.toISOString(),
        };
        await opts.bucket.putJson(bucketKeys.exaLedger(month), settledLedger, ExaLedgerSchema);

        let reason: ExaBlockReason = 'provider_error';
        if (err instanceof ExaCircuitOpenError) {
          reason = 'circuit_open';
        } else if (err instanceof ExaError) {
          if (err.code === 'billing') {
            reason = 'billing_exhausted';
            await writeStopFile(month, 'http_402', failedAt);
          } else if (err.code === 'auth') {
            reason = 'auth_failed';
          } else if (err.code === 'rate_limit') {
            reason = 'rate_limited';
          }
        }

        failed += 1;
        if (reason !== 'provider_error' || (err instanceof ExaError && err.trippedCircuit)) {
          stoppedReason = reason;
        }
        recordAudit({
          at: failedAt.toISOString(),
          query_hash: queryHash,
          endpoint: 'search',
          search_type: request.type,
          cached: false,
          dry_run: false,
          status,
          result_count: 0,
          cost_micro_usd: settledCost,
          duration_ms: durationMs,
          outcome: 'failed',
          reason,
        });
        await flushAudit();

        opts.log.warn('exa.search_failed', {
          queryHash,
          searchType: request.type,
          status,
          reason,
          costMicroUsd: settledCost,
          durationMs,
        });

        return {
          ok: false,
          blocked: reason !== 'provider_error',
          reason,
          queryHash,
          costMicroUsd: settledCost,
          results: [],
        };
      }
    },

    markBotBlockedHost,

    isBotBlockedHost,

    botBlockedHosts() {
      return [...botBlockedHostSet].sort();
    },

    stats() {
      return {
        liveRequests,
        cacheHits,
        dryRunPlanned,
        blocked,
        failed,
        spentMicroUsd,
        estimatedDryRunMicroUsd,
        stoppedReason,
      };
    },

    flushAudit,
  };
}
