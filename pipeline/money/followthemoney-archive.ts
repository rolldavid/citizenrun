// Archival snapshot client for FollowTheMoney candidate totals by state and election year.
// Reads FOLLOWTHEMONEY_API_KEY from the environment (never logging or persisting the key),
// probes the account's daily rate-limit budget first, plans and checkpoints requests in strict
// priority order (Tier 1 -> Tier 2 -> Tier 3), and stamps every archived file and record as
// compiled by FollowTheMoney (never official).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { StateCode } from '@citizenrun/shared';
import { z } from 'zod';
import { readFollowTheMoneyApiKey } from '../env.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { nodeTransport } from '../lib/fetch/transport.ts';
import { PIPELINE_STATES } from '../lib/states.ts';

export { readFollowTheMoneyApiKey };

export const FOLLOWTHEMONEY_API_BASE = 'https://api.followthemoney.org/';
export const FOLLOWTHEMONEY_SOURCE_AUTHORITY = 'compiled_followthemoney' as const;
export const FOLLOWTHEMONEY_COMPILED_BY = 'FollowTheMoney' as const;

/** Highest-priority jurisdictions with no open official state summary feed. */
export const FTM_TIER_1_STATES = ['DE', 'MO', 'MS', 'NV'] as const satisfies readonly StateCode[];

/** Second-priority jurisdictions closing remaining state finance gaps. */
export const FTM_TIER_2_STATES = [
  'AL',
  'NH',
  'OH',
  'OK',
  'RI',
  'VA',
] as const satisfies readonly StateCode[];

const TIER_1_AND_2: ReadonlySet<string> = new Set([...FTM_TIER_1_STATES, ...FTM_TIER_2_STATES]);

/** Remaining 40 states plus DC in deterministic alphabetical order. */
export const FTM_TIER_3_STATES: readonly StateCode[] = Object.freeze(
  PIPELINE_STATES.map((s) => s.code as StateCode)
    .filter((code) => !TIER_1_AND_2.has(code))
    .sort(),
);

/** All 51 jurisdictions (50 states + DC) ordered strictly Tier 1 -> Tier 2 -> Tier 3. */
export const FTM_PRIORITY_STATES: readonly StateCode[] = Object.freeze([
  ...FTM_TIER_1_STATES,
  ...FTM_TIER_2_STATES,
  ...FTM_TIER_3_STATES,
]);

/** Election years captured newest-first so recent cycles land first inside daily rate limits. */
export const DEFAULT_FTM_YEARS: readonly number[] = Object.freeze([2026, 2024, 2022, 2020, 2018]);

/** Safe fallback request budget per run when the API does not return rate-limit headers. */
export const DEFAULT_FTM_DAILY_BUDGET = 1000;

export const FtmCandidateTotalRecordSchema = z.strictObject({
  entity_id: z.string().min(1).max(120),
  candidate_name: z.string().min(1).max(300),
  state: z.string().regex(/^[A-Z]{2}$/u),
  year: z.int().min(1980).max(2100),
  office: z.string().max(300).nullable(),
  district: z.string().max(120).nullable(),
  party: z.string().max(120).nullable(),
  election_status: z.string().max(120).nullable(),
  total_raised_usd: z.number().nullable(),
  contribution_count: z.int().min(0).nullable(),
  source_authority: z.literal(FOLLOWTHEMONEY_SOURCE_AUTHORITY),
  compiled_by: z.literal(FOLLOWTHEMONEY_COMPILED_BY),
  official: z.literal(false),
  source_url: z.string().min(1).max(2048),
  retrieved_at: z.string().min(1).max(64),
});
export type FtmCandidateTotalRecord = z.infer<typeof FtmCandidateTotalRecordSchema>;

export const FtmStateYearArchiveSchema = z.strictObject({
  schema_version: z.literal(1),
  state: z.string().regex(/^[A-Z]{2}$/u),
  year: z.int().min(1980).max(2100),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  source_authority: z.literal(FOLLOWTHEMONEY_SOURCE_AUTHORITY),
  compiled_by: z.literal(FOLLOWTHEMONEY_COMPILED_BY),
  official: z.literal(false),
  complete: z.boolean(),
  pages_fetched: z.int().min(0),
  total_pages: z.int().min(0).nullable(),
  record_count: z.int().min(0),
  source_url: z.string().min(1).max(2048),
  retrieved_at: z.string().min(1).max(64),
  records: z.array(FtmCandidateTotalRecordSchema),
});
export type FtmStateYearArchive = z.infer<typeof FtmStateYearArchiveSchema>;

export const FtmArchiveStateSchema = z.strictObject({
  schema_version: z.literal(1),
  updated_at: z.string().min(1).max(64),
  daily_limit: z.int().min(0).nullable(),
  last_remaining: z.int().min(0).nullable(),
  completed: z.record(
    z.string(),
    z.strictObject({
      completed_at: z.string().min(1).max(64),
      pages: z.int().min(0),
      records: z.int().min(0),
    }),
  ),
  in_progress: z.record(
    z.string(),
    z.strictObject({
      next_page: z.int().min(0),
      total_pages: z.int().min(0).nullable(),
      records: z.array(FtmCandidateTotalRecordSchema),
    }),
  ),
});
export type FtmArchiveState = z.infer<typeof FtmArchiveStateSchema>;

export type FtmHttpResponse = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly bodyText: string;
};

export type FtmHttpTransport = (url: string) => Promise<FtmHttpResponse>;

export interface FollowTheMoneyArchiveStore {
  readJson<T>(relativePath: string, schema: z.ZodType<T>): Promise<T | null>;
  writeJson<T>(relativePath: string, value: T, schema: z.ZodType<T>): Promise<void>;
}

export type FtmDailyBudgetProbe = {
  readonly dailyLimit: number | null;
  readonly remaining: number;
  readonly resetAt: string | null;
  readonly source: 'header' | 'meta' | 'default';
  readonly probeStatus: number;
};

export type FtmArchiveRunOptions = {
  /** Optional explicit API key; falls back to reading FOLLOWTHEMONEY_API_KEY from `env`. */
  readonly apiKey?: string | null;
  /** Optional environment map; reads FOLLOWTHEMONEY_API_KEY without logging it. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly store: FollowTheMoneyArchiveStore;
  readonly transport?: FtmHttpTransport;
  /** Optional explicit subset of states; always re-ordered into Tier 1 -> Tier 2 -> Tier 3 order. */
  readonly states?: readonly StateCode[];
  /** Election years to archive per state (default newest-first 2026..2018). */
  readonly years?: readonly number[];
  /** Optional hard cap on API calls made during this invocation. */
  readonly maxRequests?: number;
  /** Fallback budget when the API returns no rate-limit headers or quota metadata. */
  readonly fallbackDailyBudget?: number;
  readonly now?: () => Date;
};

export type FtmArchiveRunResult = {
  readonly status: 'missing_api_key' | 'complete' | 'budget_exhausted' | 'rate_limited';
  readonly message: string;
  readonly dailyLimit: number | null;
  readonly remainingBudget: number;
  readonly requestsUsed: number;
  readonly completedPairs: readonly string[];
  readonly skippedAlreadyComplete: number;
  readonly remainingPairs: number;
  readonly recordsWritten: number;
};

/** Returns the priority tier (1, 2, or 3) for a jurisdiction code. */
export function ftmStateTier(state: StateCode): 1 | 2 | 3 {
  if ((FTM_TIER_1_STATES as readonly string[]).includes(state)) return 1;
  if ((FTM_TIER_2_STATES as readonly string[]).includes(state)) return 2;
  return 3;
}

/** Sorts a set of states strictly into Tier 1 -> Tier 2 -> Tier 3 priority order without duplicates. */
export function orderFtmStates(states?: readonly StateCode[]): readonly StateCode[] {
  if (states === undefined) return FTM_PRIORITY_STATES;
  const wanted = new Set(states);
  return FTM_PRIORITY_STATES.filter((code) => wanted.has(code));
}

/** Strips APIKey from any FollowTheMoney URL so credentials never reach logs, state, or output files. */
export function sanitizeFtmUrl(url: string): string {
  const parsed = new URL(url);
  for (const key of [...parsed.searchParams.keys()]) {
    if (key.toLowerCase() === 'apikey') {
      parsed.searchParams.delete(key);
    }
  }
  return parsed.toString();
}

function buildFtmUrl(
  params: Readonly<Record<string, string>>,
  apiKey?: string,
  baseUrl: string = FOLLOWTHEMONEY_API_BASE,
): string {
  const url = new URL(baseUrl);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  if (apiKey !== undefined) {
    url.searchParams.set('APIKey', apiKey);
  }
  return url.toString();
}

function queryParamsForStateYear(
  state: StateCode,
  year: number,
  page: number,
): Record<string, string> {
  return {
    s: state,
    y: String(year),
    gro: 'c-t-id',
    'f-core': '1',
    mode: 'json',
    p: String(page),
  };
}

function headerValue(
  headers: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

function parseNonNegInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value;
  if (typeof value === 'string') {
    const cleaned = value.trim().replaceAll(',', '');
    if (/^\d+$/u.test(cleaned)) {
      const parsed = Number(cleaned);
      if (Number.isSafeInteger(parsed)) return parsed;
    }
  }
  return null;
}

function parseUsdAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100) / 100;
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/[$,\s]/gu, '');
    if (/^-?\d+(?:\.\d+)?$/u.test(cleaned)) {
      const parsed = Number(cleaned);
      if (Number.isFinite(parsed)) return Math.round(parsed * 100) / 100;
    }
  }
  return null;
}

function readFtmField(row: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (!(key in row)) continue;
    const raw = row[key];
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      const nested = raw as Record<string, unknown>;
      if (key in nested) return nested[key];
      const firstScalar = Object.values(nested).find(
        (v) => typeof v === 'string' || typeof v === 'number',
      );
      if (firstScalar !== undefined) return firstScalar;
    }
    return raw;
  }
  return undefined;
}

function readFtmEntityId(row: Record<string, unknown>, fallbackIndex: number): string {
  const direct = readFtmField(row, ['entity_id', 'Entity_ID', 'Candidate_ID', 'id']);
  if (typeof direct === 'string' && direct.trim() !== '') return direct.trim();
  if (typeof direct === 'number' && Number.isFinite(direct)) return String(direct);
  const candidateObj = row['Candidate'];
  if (candidateObj !== null && typeof candidateObj === 'object' && !Array.isArray(candidateObj)) {
    const nestedId = (candidateObj as Record<string, unknown>)['id'];
    if (typeof nestedId === 'string' && nestedId.trim() !== '') return nestedId.trim();
    if (typeof nestedId === 'number' && Number.isFinite(nestedId)) return String(nestedId);
  }
  return `row-${String(fallbackIndex)}`;
}

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/\s+/gu, ' ');
  return cleaned === '' ? null : cleaned;
}

/** Parses one FollowTheMoney JSON page into normalized candidate total records and paging metadata. */
export function parseFtmCandidateTotalsPage(input: {
  readonly bodyText: string;
  readonly state: StateCode;
  readonly year: number;
  readonly sourceUrl: string;
  readonly retrievedAt: string;
}): {
  readonly records: readonly FtmCandidateTotalRecord[];
  readonly currentPage: number;
  readonly maxPage: number;
  readonly totalRecords: number | null;
  readonly dailyLimit: number | null;
  readonly callsRemaining: number | null;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.bodyText);
  } catch {
    throw new Error('FollowTheMoney response is not valid JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('FollowTheMoney response payload must be a JSON object');
  }
  const obj = parsed as Record<string, unknown>;
  const meta =
    obj['metaInfo'] !== null &&
    typeof obj['metaInfo'] === 'object' &&
    !Array.isArray(obj['metaInfo'])
      ? (obj['metaInfo'] as Record<string, unknown>)
      : {};
  const paging =
    meta['paging'] !== null && typeof meta['paging'] === 'object' && !Array.isArray(meta['paging'])
      ? (meta['paging'] as Record<string, unknown>)
      : {};

  const currentPage = parseNonNegInt(paging['currentPage']) ?? 0;
  const maxPage = parseNonNegInt(paging['maxPage']) ?? currentPage;
  const totalRecords = parseNonNegInt(paging['totalRecords']);
  const dailyLimit = parseNonNegInt(meta['dailyLimit'] ?? meta['rateLimit']);
  const callsRemaining = parseNonNegInt(
    meta['apiCallsRemaining'] ?? meta['requestsRemaining'] ?? meta['callsRemaining'],
  );

  const rawRows = Array.isArray(obj['records']) ? obj['records'] : [];
  const sanitizedUrl = sanitizeFtmUrl(input.sourceUrl);
  const records: FtmCandidateTotalRecord[] = [];
  rawRows.forEach((rawRow, idx) => {
    if (rawRow === null || typeof rawRow !== 'object' || Array.isArray(rawRow)) return;
    const row = rawRow as Record<string, unknown>;
    const candidateName = cleanText(
      readFtmField(row, ['Candidate', 'candidate_name', 'Career_Summary', 'Name']),
    );
    if (candidateName === null) return;
    const entityId = readFtmEntityId(row, idx);
    const office = cleanText(readFtmField(row, ['Office_Sought', 'Office', 'office']));
    const district = cleanText(readFtmField(row, ['District', 'district']));
    const party = cleanText(readFtmField(row, ['Specific_Party', 'General_Party', 'party']));
    const electionStatus = cleanText(readFtmField(row, ['Election_Status', 'election_status']));
    const totalRaised = parseUsdAmount(
      readFtmField(row, ['Total_$', 'Total_Contributions', 'total_raised_usd', 'total_dollars']),
    );
    const contributionCount = parseNonNegInt(
      readFtmField(row, ['#_of_Records', 'Number_of_Records', 'contribution_count']),
    );
    records.push(
      FtmCandidateTotalRecordSchema.parse({
        entity_id: entityId,
        candidate_name: candidateName,
        state: input.state,
        year: input.year,
        office,
        district,
        party,
        election_status: electionStatus,
        total_raised_usd: totalRaised,
        contribution_count: contributionCount,
        source_authority: FOLLOWTHEMONEY_SOURCE_AUTHORITY,
        compiled_by: FOLLOWTHEMONEY_COMPILED_BY,
        official: false,
        source_url: sanitizedUrl,
        retrieved_at: input.retrievedAt,
      }),
    );
  });

  return { records, currentPage, maxPage, totalRecords, dailyLimit, callsRemaining };
}

function readHeaderQuota(headers: Readonly<Record<string, string | undefined>>): {
  readonly dailyLimit: number | null;
  readonly remaining: number | null;
  readonly resetAt: string | null;
} {
  const dailyLimit = parseNonNegInt(
    headerValue(headers, 'x-ratelimit-limit') ?? headerValue(headers, 'x-daily-limit'),
  );
  const remaining = parseNonNegInt(
    headerValue(headers, 'x-ratelimit-remaining') ?? headerValue(headers, 'x-daily-remaining'),
  );
  const resetAt =
    headerValue(headers, 'x-ratelimit-reset') ?? headerValue(headers, 'retry-after') ?? null;
  return { dailyLimit, remaining, resetAt };
}

/**
 * Probes the FollowTheMoney API daily rate-limit headers / account metadata before planning
 * archive requests. Never leaks the API key.
 */
export async function probeFtmDailyBudget(
  transport: FtmHttpTransport,
  apiKey: string,
  fallbackDailyBudget: number = DEFAULT_FTM_DAILY_BUDGET,
): Promise<FtmDailyBudgetProbe> {
  const probeUrl = buildFtmUrl({ mode: 'json', meta: '1' }, apiKey);
  const response = await transport(probeUrl);
  const headerQuota = readHeaderQuota(response.headers);
  if (response.status === 429) {
    return {
      dailyLimit: headerQuota.dailyLimit,
      remaining: 0,
      resetAt: headerQuota.resetAt,
      source:
        headerQuota.remaining !== null || headerQuota.dailyLimit !== null ? 'header' : 'default',
      probeStatus: response.status,
    };
  }
  if (headerQuota.remaining !== null) {
    return {
      dailyLimit: headerQuota.dailyLimit,
      remaining: headerQuota.remaining,
      resetAt: headerQuota.resetAt,
      source: 'header',
      probeStatus: response.status,
    };
  }
  try {
    const parsed: unknown = JSON.parse(response.bodyText);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      const meta =
        obj['metaInfo'] !== null &&
        typeof obj['metaInfo'] === 'object' &&
        !Array.isArray(obj['metaInfo'])
          ? (obj['metaInfo'] as Record<string, unknown>)
          : obj;
      const metaLimit = parseNonNegInt(meta['dailyLimit'] ?? meta['rateLimit']);
      const metaRemaining = parseNonNegInt(
        meta['apiCallsRemaining'] ?? meta['requestsRemaining'] ?? meta['callsRemaining'],
      );
      if (metaRemaining !== null) {
        return {
          dailyLimit: metaLimit ?? headerQuota.dailyLimit,
          remaining: metaRemaining,
          resetAt: headerQuota.resetAt,
          source: 'meta',
          probeStatus: response.status,
        };
      }
      if (metaLimit !== null) {
        return {
          dailyLimit: metaLimit,
          remaining: Math.max(0, metaLimit - 1),
          resetAt: headerQuota.resetAt,
          source: 'meta',
          probeStatus: response.status,
        };
      }
    }
  } catch {
    // Non-JSON probe response falls back to safe daily budget below.
  }
  return {
    dailyLimit: headerQuota.dailyLimit,
    remaining: Math.max(0, fallbackDailyBudget - 1),
    resetAt: headerQuota.resetAt,
    source: 'default',
    probeStatus: response.status,
  };
}

/** Default pipeline HTTP transport for FollowTheMoney archive runs. */
export function defaultFtmTransport(): FtmHttpTransport {
  return async (url: string): Promise<FtmHttpResponse> => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, 30_000);
    try {
      const res = await nodeTransport.send({
        url,
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'OpenSeats-FollowTheMoney-Archiver/1.0',
        },
        signal: controller.signal,
      });
      const headers: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      const chunks: Uint8Array[] = [];
      if (res.body !== null) {
        for await (const chunk of res.body) {
          chunks.push(chunk);
        }
      }
      return {
        status: res.status,
        headers,
        bodyText: Buffer.concat(chunks).toString('utf8'),
      };
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Local filesystem store writing `<outDir>/state.json` and `<outDir>/<ST>/<YYYY>.json`. */
export function createFsArchiveStore(outDir: string): FollowTheMoneyArchiveStore {
  return {
    async readJson<T>(relativePath: string, schema: z.ZodType<T>): Promise<T | null> {
      const fullPath = join(outDir, relativePath);
      try {
        const text = await readFile(fullPath, 'utf8');
        return schema.parse(JSON.parse(text));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    async writeJson<T>(relativePath: string, value: T, schema: z.ZodType<T>): Promise<void> {
      const validated = schema.parse(value);
      const fullPath = join(outDir, relativePath);
      await mkdir(dirname(fullPath), { recursive: true });
      await writeFile(fullPath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8');
    },
  };
}

/** Bucket-backed store writing `<prefix>/state.json` and `<prefix>/<ST>/<YYYY>.json`. */
export function createBucketArchiveStore(
  bucket: DataBucket,
  prefix: string,
): FollowTheMoneyArchiveStore {
  const cleanPrefix = prefix.replace(/^\/+|\/+$/gu, '');
  const keyOf = (relativePath: string): string =>
    cleanPrefix === '' ? relativePath : `${cleanPrefix}/${relativePath}`;
  return {
    readJson<T>(relativePath: string, schema: z.ZodType<T>): Promise<T | null> {
      return bucket.getJson(keyOf(relativePath), schema);
    },
    writeJson<T>(relativePath: string, value: T, schema: z.ZodType<T>): Promise<void> {
      return bucket.putJson(keyOf(relativePath), value, schema);
    },
  };
}

const STATE_FILE = 'state.json';

function emptyArchiveState(nowIso: string): FtmArchiveState {
  return {
    schema_version: 1,
    updated_at: nowIso,
    daily_limit: null,
    last_remaining: null,
    completed: {},
    in_progress: {},
  };
}

/**
 * Runs a resumable archival snapshot of FollowTheMoney candidate totals by state and election year
 * in strict Tier 1 -> Tier 2 -> Tier 3 order within the probed daily request budget.
 */
export async function runFollowTheMoneyArchive(
  options: FtmArchiveRunOptions,
): Promise<FtmArchiveRunResult> {
  const now = options.now ?? (() => new Date());
  const rawKey =
    options.apiKey !== undefined
      ? options.apiKey?.trim() || null
      : readFollowTheMoneyApiKey(options.env);
  if (rawKey === null) {
    return {
      status: 'missing_api_key',
      message:
        'FOLLOWTHEMONEY_API_KEY is not set. Add your FollowTheMoney API key to pipeline/.env before running the archive snapshot.',
      dailyLimit: null,
      remainingBudget: 0,
      requestsUsed: 0,
      completedPairs: [],
      skippedAlreadyComplete: 0,
      remainingPairs: 0,
      recordsWritten: 0,
    };
  }
  const apiKey = rawKey;

  const orderedStates = orderFtmStates(options.states);
  const years = options.years ?? DEFAULT_FTM_YEARS;
  const stateData =
    (await options.store.readJson(STATE_FILE, FtmArchiveStateSchema)) ??
    emptyArchiveState(now().toISOString());

  const completedMap = new Map<string, { completed_at: string; pages: number; records: number }>(
    Object.entries(stateData.completed),
  );
  const inProgressMap = new Map<
    string,
    { next_page: number; total_pages: number | null; records: FtmCandidateTotalRecord[] }
  >();
  for (const [k, v] of Object.entries(stateData.in_progress)) {
    inProgressMap.set(k, {
      next_page: v.next_page,
      total_pages: v.total_pages,
      records: [...v.records],
    });
  }

  const queue: { readonly state: StateCode; readonly year: number; readonly pairKey: string }[] =
    [];
  let skippedAlreadyComplete = 0;
  for (const state of orderedStates) {
    for (const year of years) {
      const pairKey = `${state}:${String(year)}`;
      if (completedMap.has(pairKey)) {
        skippedAlreadyComplete += 1;
        continue;
      }
      queue.push({ state, year, pairKey });
    }
  }

  if (queue.length === 0) {
    return {
      status: 'complete',
      message: 'All planned FollowTheMoney state-year archives are already complete.',
      dailyLimit: stateData.daily_limit,
      remainingBudget: stateData.last_remaining ?? 0,
      requestsUsed: 0,
      completedPairs: [],
      skippedAlreadyComplete,
      remainingPairs: 0,
      recordsWritten: 0,
    };
  }

  const transport = options.transport ?? defaultFtmTransport();
  const fallbackBudget = options.fallbackDailyBudget ?? DEFAULT_FTM_DAILY_BUDGET;
  const probe = await probeFtmDailyBudget(transport, apiKey, fallbackBudget);
  let dailyLimit = probe.dailyLimit ?? stateData.daily_limit;
  let remainingBudget =
    options.maxRequests !== undefined
      ? Math.min(probe.remaining, Math.max(0, options.maxRequests))
      : probe.remaining;
  let requestsUsed = 1; // the daily-budget probe call itself

  const saveCheckpoint = async (): Promise<void> => {
    await options.store.writeJson(
      STATE_FILE,
      {
        schema_version: 1,
        updated_at: now().toISOString(),
        daily_limit: dailyLimit,
        last_remaining: remainingBudget,
        completed: Object.fromEntries(completedMap),
        in_progress: Object.fromEntries(inProgressMap),
      },
      FtmArchiveStateSchema,
    );
  };

  if (probe.probeStatus === 429) {
    await saveCheckpoint();
    return {
      status: 'rate_limited',
      message:
        'FollowTheMoney rate limit reached during daily-limit check; checkpoint saved for resume.',
      dailyLimit,
      remainingBudget: 0,
      requestsUsed,
      completedPairs: [],
      skippedAlreadyComplete,
      remainingPairs: queue.length,
      recordsWritten: 0,
    };
  }

  const completedPairs: string[] = [];
  let recordsWritten = 0;

  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i];
    if (item === undefined) continue;
    const { state, year, pairKey } = item;
    const progress = inProgressMap.get(pairKey) ?? {
      next_page: 0,
      total_pages: null,
      records: [],
    };

    let pairDone = false;
    while (!pairDone) {
      if (remainingBudget <= 0) {
        inProgressMap.set(pairKey, progress);
        await saveCheckpoint();
        return {
          status: 'budget_exhausted',
          message: `Daily request budget exhausted after ${String(completedPairs.length)} completed state-year files; checkpoint saved for resume.`,
          dailyLimit,
          remainingBudget: 0,
          requestsUsed,
          completedPairs,
          skippedAlreadyComplete,
          remainingPairs: queue.length - i,
          recordsWritten,
        };
      }

      const params = queryParamsForStateYear(state, year, progress.next_page);
      const requestUrl = buildFtmUrl(params, apiKey);
      const sanitizedUrl = buildFtmUrl(params);
      const response = await transport(requestUrl);
      requestsUsed += 1;
      remainingBudget = Math.max(0, remainingBudget - 1);

      const headerQuota = readHeaderQuota(response.headers);
      if (headerQuota.dailyLimit !== null) dailyLimit = headerQuota.dailyLimit;
      if (headerQuota.remaining !== null) {
        remainingBudget = Math.min(remainingBudget, headerQuota.remaining);
      }

      if (response.status === 429) {
        remainingBudget = 0;
        inProgressMap.set(pairKey, progress);
        await saveCheckpoint();
        return {
          status: 'rate_limited',
          message: `FollowTheMoney returned HTTP 429 while archiving ${state} ${String(year)} page ${String(progress.next_page)}; checkpoint saved for resume.`,
          dailyLimit,
          remainingBudget: 0,
          requestsUsed,
          completedPairs,
          skippedAlreadyComplete,
          remainingPairs: queue.length - i,
          recordsWritten,
        };
      }
      if (response.status < 200 || response.status >= 300) {
        throw new Error(
          `FollowTheMoney request failed for ${state} ${String(year)} page ${String(progress.next_page)} with HTTP ${String(response.status)}`,
        );
      }

      const retrievedAt = now().toISOString();
      const parsed = parseFtmCandidateTotalsPage({
        bodyText: response.bodyText,
        state,
        year,
        sourceUrl: sanitizedUrl,
        retrievedAt,
      });
      if (parsed.dailyLimit !== null) dailyLimit = parsed.dailyLimit;
      if (parsed.callsRemaining !== null) {
        remainingBudget = Math.min(remainingBudget, parsed.callsRemaining);
      }

      progress.records.push(...parsed.records);
      progress.next_page = parsed.currentPage + 1;
      progress.total_pages = parsed.maxPage + 1;

      if (parsed.currentPage >= parsed.maxPage) {
        const archive: FtmStateYearArchive = {
          schema_version: 1,
          state,
          year,
          tier: ftmStateTier(state),
          source_authority: FOLLOWTHEMONEY_SOURCE_AUTHORITY,
          compiled_by: FOLLOWTHEMONEY_COMPILED_BY,
          official: false,
          complete: true,
          pages_fetched: progress.next_page,
          total_pages: progress.total_pages,
          record_count: progress.records.length,
          source_url: buildFtmUrl(queryParamsForStateYear(state, year, 0)),
          retrieved_at: retrievedAt,
          records: progress.records,
        };
        await options.store.writeJson(
          `${state}/${String(year)}.json`,
          archive,
          FtmStateYearArchiveSchema,
        );
        inProgressMap.delete(pairKey);
        completedMap.set(pairKey, {
          completed_at: retrievedAt,
          pages: progress.next_page,
          records: progress.records.length,
        });
        completedPairs.push(pairKey);
        recordsWritten += progress.records.length;
        await saveCheckpoint();
        pairDone = true;
      } else {
        inProgressMap.set(pairKey, progress);
        await saveCheckpoint();
      }
    }
  }

  return {
    status: 'complete',
    message: `Archived ${String(completedPairs.length)} FollowTheMoney state-year files (${String(recordsWritten)} candidate total records).`,
    dailyLimit,
    remainingBudget,
    requestsUsed,
    completedPairs,
    skippedAlreadyComplete,
    remainingPairs: 0,
    recordsWritten,
  };
}
