import { AI_SHARE_USD, SUMMARY_BUDGET_MAX_USD } from '@citizenrun/ai';
import { EnvError, createLogger, parseEnv } from '@citizenrun/shared';
import type { LogLevel, Logger } from '@citizenrun/shared';
import { z } from 'zod';

export { EnvError };

/** The highest monthly `labels` sub-cap in dollars the schema accepts. */
export const LABELS_BUDGET_MAX_USD = 100; // D-942 O-I
/** The highest monthly `minutes` sub-cap in dollars the schema accepts. */
export const MINUTES_BUDGET_MAX_USD = 200; // D-942 O-Q
/** The monthly `minutes` sub-cap in dollars while AI_MINUTES_BUDGET_USD is unset. */
export const MINUTES_BUDGET_DEFAULT_USD = 10; // D-942 O-Q
/** The highest monthly `donors` sub-cap in dollars the schema accepts. */
export const DONORS_BUDGET_MAX_USD = 50; // D-946

/** Corpus Law's monthly quota of calls per key; the cap leaves the rest to the owner (D-1005). */
export const CORPUS_LAW_MONTHLY_QUOTA = 1000;
/** The pipeline's share of the month's Corpus Law calls when CORPUS_LAW_MONTHLY_CAP is unset. */
export const CORPUS_LAW_MONTHLY_CAP_DEFAULT = 900;

/** Default and hard-ceiling caps for the pipeline's Exa discovery budget. */
export const EXA_MAX_REQUESTS_PER_RUN_DEFAULT = 50;
export const EXA_MAX_REQUESTS_PER_RUN_MAX = 250;
export const EXA_MAX_DOLLARS_PER_RUN_DEFAULT = 0.75;
export const EXA_MAX_DOLLARS_PER_RUN_MAX = 2;
export const EXA_DAILY_BUDGET_USD_DEFAULT = 1;
export const EXA_DAILY_BUDGET_USD_MAX = 5;
export const EXA_MONTHLY_BUDGET_USD_DEFAULT = 5;
export const EXA_MONTHLY_BUDGET_USD_MAX = 40;

/** api.data.gov's shared demonstration key, refused: it allowed about 10 calls an hour. */
const DEMO_KEY = 'DEMO_KEY';

// Every raw value has a maximum length.
const MAX_VALUE_LENGTH = 512;

// Keep query credentials out of copies, diagnostic dumps and serialization of the environment.
const nySenateKeys = new WeakMap<PipelineEnv, string>();
export function nyOpenLegKey(env: PipelineEnv): string | undefined {
  return nySenateKeys.get(env);
}

// Keep this query credential out of copies, diagnostic dumps and serialization of the environment.
const legistarTokens = new WeakMap<PipelineEnv, string>();
export function nycLegistarToken(env: PipelineEnv): string | undefined {
  return legistarTokens.get(env);
}

const requiredValue = z.string().min(1).max(MAX_VALUE_LENGTH);

const httpUrl = requiredValue.refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
});

const postgresUrl = requiredValue.refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'postgres:' || url.protocol === 'postgresql:';
  } catch {
    return false;
  }
});

const PipelineEnvFields = z.object({
  DATA_BUCKET: requiredValue,
  DATA_ENDPOINT: httpUrl,
  DATA_REGION: requiredValue,
  DATA_ACCESS_KEY_ID: requiredValue,
  DATA_SECRET_ACCESS_KEY: requiredValue,
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  PIPELINE_RUN_ID: z
    .string()
    .regex(/^[A-Za-z0-9-]{1,40}$/)
    .optional(),
  CI: z.string().max(MAX_VALUE_LENGTH).optional(),
  FEC_API_KEY: z
    .string()
    .max(MAX_VALUE_LENGTH)
    .refine((value) => value !== DEMO_KEY)
    .optional(),
  // D-869: the throwaway PostGIS server of the block sums, in place of the fixed default.
  PIPELINE_SCRATCH_URL: postgresUrl.optional(),
  // D-562: the `pipeline` workspace key; without it the AI commands skip.
  ANTHROPIC_API_KEY: z.string().max(MAX_VALUE_LENGTH).optional(),
  // Optional second Anthropic API key for automatic failover when key 1 is exhausted.
  ANTHROPIC_API_KEY_2: z.string().max(MAX_VALUE_LENGTH).optional(),
  // Optional per-key monthly budget caps in dollars; 0 is allowed for failover testing.
  AI_KEY_1_BUDGET_USD: z
    .string()
    .regex(/^\d{1,3}(\.\d{1,2})?$/)
    .refine((value) => Number(value) <= AI_SHARE_USD.pipeline)
    .optional(),
  AI_KEY_2_BUDGET_USD: z
    .string()
    .regex(/^\d{1,3}(\.\d{1,2})?$/)
    .refine((value) => Number(value) <= AI_SHARE_USD.pipeline)
    .optional(),
  // Optional key preference order (`1,2` default, or `2,1`).
  AI_KEY_ORDER: z.enum(['1,2', '2,1']).optional(),
  // D-283: the pipeline's monthly AI budget in dollars, never above its share.
  AI_BUDGET_USD: z
    .string()
    .regex(/^\d{1,3}(\.\d{1,2})?$/)
    .refine((value) => Number(value) <= AI_SHARE_USD.pipeline)
    .optional(),
  // The `labels` sub-cap inside AI_BUDGET_USD, in dollars a month; only the label call kinds need it.
  AI_LABELS_BUDGET_USD: z
    .string()
    .regex(/^\d{1,3}(\.\d{1,2})?$/)
    .refine((value) => Number(value) <= LABELS_BUDGET_MAX_USD)
    .optional(),
  // D-942 O-Q: the `minutes` sub-cap inside AI_BUDGET_USD, in dollars a month; 10 when unset.
  AI_MINUTES_BUDGET_USD: z
    .string()
    .regex(/^\d{1,3}(\.\d{1,2})?$/)
    .refine((value) => Number(value) <= MINUTES_BUDGET_MAX_USD)
    .optional(),
  // D-946: the `donors` sub-cap inside AI_BUDGET_USD, in dollars a month; only the donor category kind needs it.
  AI_DONORS_BUDGET_USD: z
    .string()
    .regex(/^\d{1,2}(\.\d{1,2})?$/)
    .refine((value) => Number(value) <= DONORS_BUDGET_MAX_USD)
    .optional(),
  // D-943: the `summaries` sub-cap inside AI_BUDGET_USD, in dollars a month; only the summary kind needs it.
  AI_SUMMARY_BUDGET_USD: z
    .string()
    .regex(/^\d{1,2}(\.\d{1,2})?$/)
    .refine((value) => Number(value) <= SUMMARY_BUDGET_MAX_USD)
    .optional(),
  // D-287: the local second pass's model server on this machine; local runs only, never in CI.
  LOCAL_LLM_ENDPOINT: z
    .url({ protocol: /^https?$/ })
    .max(MAX_VALUE_LENGTH)
    .optional(),
  LOCAL_LLM_MODEL: z.string().min(1).max(100).optional(),
  // PIPE-run-records: set by GitHub Actions; absent on a run by hand.
  GITHUB_REPOSITORY: z.string().max(MAX_VALUE_LENGTH).optional(),
  GITHUB_WORKFLOW_REF: z.string().max(MAX_VALUE_LENGTH).optional(),
  GITHUB_REF_NAME: z.string().max(MAX_VALUE_LENGTH).optional(),
  // When the job last ran, on a run that catches up; see pipeline/engine/missed.ts.
  MISSED_SINCE: z.iso.datetime().optional(),
  GITHUB_STEP_SUMMARY: z.string().max(MAX_VALUE_LENGTH).optional(),
  GITHUB_JOB: z.string().max(MAX_VALUE_LENGTH).optional(),
  GITHUB_EVENT_NAME: z.string().max(MAX_VALUE_LENGTH).optional(),
  GITHUB_RUN_ATTEMPT: z
    .string()
    .regex(/^[1-9]\d{0,5}$/)
    .optional(),
  // PIPE-owner-saves: the owner's folder of files saved by hand; absent on GitHub Actions.
  OWNER_SAVES_DIR: z.string().max(MAX_VALUE_LENGTH).optional(),
  // Optional local saved Civix candidate snapshot path or directory for tx-sos-unopposed.
  TX_SOS_UNOPPOSED_SNAPSHOT_PATH: z.string().max(MAX_VALUE_LENGTH).optional(),
  // D-996: requests to one host in one UTC day; 0 means no cap, unset keeps the fetcher's default.
  PIPELINE_HOST_DAILY_CAP: z
    .string()
    .regex(/^\d{1,9}$/)
    .optional(),
  // D-1005: '1' in a job that has a browser; any other value is refused.
  PIPELINE_BROWSER: z.literal('1').optional(),
  // D-1005: page loads per host per process on the browser path; 0 means no cap.
  PIPELINE_BROWSER_HOST_CAP: z
    .string()
    .regex(/^\d{1,9}$/)
    .optional(),
  // D-1005: the Corpus Law key, sent only in its Authorization header and never logged.
  CORPUS_LAW_KEY: z.string().max(MAX_VALUE_LENGTH).optional(),
  // D-1005: the pipeline's Corpus Law calls in one month, at most the API's monthly quota.
  CORPUS_LAW_MONTHLY_CAP: z
    .string()
    .regex(/^\d{1,4}$/)
    .refine((value) => Number(value) <= CORPUS_LAW_MONTHLY_QUOTA)
    .optional(),
  // D-945: the Open States API v3 key, sent only in its X-API-KEY header and never logged.
  OPENSTATES_API_KEY: z.string().max(MAX_VALUE_LENGTH).optional(),
  // Optional Exa discovery API key, sent only in its x-api-key header and never logged.
  EXA_API_KEY: z.string().max(MAX_VALUE_LENGTH).optional(),
  EXA_MAX_REQUESTS_PER_RUN: z
    .string()
    .regex(/^\d{1,3}$/)
    .refine((value) => Number(value) <= EXA_MAX_REQUESTS_PER_RUN_MAX)
    .optional(),
  EXA_MAX_DOLLARS_PER_RUN: z
    .string()
    .regex(/^\d{1,2}(\.\d{1,2})?$/)
    .refine((value) => Number(value) <= EXA_MAX_DOLLARS_PER_RUN_MAX)
    .optional(),
  EXA_DAILY_BUDGET_USD: z
    .string()
    .regex(/^\d{1,2}(\.\d{1,2})?$/)
    .refine((value) => Number(value) <= EXA_DAILY_BUDGET_USD_MAX)
    .optional(),
  EXA_MONTHLY_BUDGET_USD: z
    .string()
    .regex(/^\d{1,2}(\.\d{1,2})?$/)
    .refine((value) => Number(value) <= EXA_MONTHLY_BUDGET_USD_MAX)
    .optional(),
  // The GitHub Actions job token (read-only), sent only to GitHub's hosts and never logged;
  // GH_TOKEN is read when GITHUB_TOKEN is unset.
  GITHUB_TOKEN: z.string().max(MAX_VALUE_LENGTH).optional(),
  GH_TOKEN: z.string().max(MAX_VALUE_LENGTH).optional(),
  NY_OPENLEG_API_KEY: z
    .string()
    .regex(/^[a-zA-Z0-9_~-]{16,160}$/u)
    .optional(),
  NYC_LEGISTAR_TOKEN: z
    .string()
    .max(MAX_VALUE_LENGTH)
    .regex(/^[a-zA-Z0-9_~-]+\.[a-zA-Z0-9_~-]+$/u)
    .optional(),
});

/**
 * The pipeline's environment (PIPE-env). It has no database URL and no media, backups or legal
 * bucket (INV-14): the pipeline holds only the keys of its home bucket. The `labels` and `minutes`
 * sub-caps are never above a set AI_BUDGET_USD (D-942 O-I, O-Q).
 */
export const PipelineEnvSchema = PipelineEnvFields.superRefine((env, ctx) => {
  if (
    env.AI_LABELS_BUDGET_USD !== undefined &&
    env.AI_BUDGET_USD !== undefined &&
    Number(env.AI_LABELS_BUDGET_USD) > Number(env.AI_BUDGET_USD)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['AI_LABELS_BUDGET_USD'],
      message: 'above AI_BUDGET_USD',
    });
  }
  if (
    env.AI_MINUTES_BUDGET_USD !== undefined &&
    env.AI_BUDGET_USD !== undefined &&
    Number(env.AI_MINUTES_BUDGET_USD) > Number(env.AI_BUDGET_USD)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['AI_MINUTES_BUDGET_USD'],
      message: 'above AI_BUDGET_USD',
    });
  }
  if (
    env.AI_SUMMARY_BUDGET_USD !== undefined &&
    env.AI_BUDGET_USD !== undefined &&
    Number(env.AI_SUMMARY_BUDGET_USD) > Number(env.AI_BUDGET_USD)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['AI_SUMMARY_BUDGET_USD'],
      message: 'above AI_BUDGET_USD',
    });
  }
});

export type PipelineEnv = Readonly<{
  DATA_BUCKET: string;
  DATA_ENDPOINT: string;
  DATA_REGION: string;
  DATA_ACCESS_KEY_ID: string;
  DATA_SECRET_ACCESS_KEY: string;
  S3_FORCE_PATH_STYLE: boolean;
  LOG_LEVEL: LogLevel;
  PIPELINE_RUN_ID: string | null;
  FEC_API_KEY: string | null;
  /** The scratch PostGIS server when set on this machine (D-869); null means the fixed default. */
  PIPELINE_SCRATCH_URL: string | null;
  /** The `pipeline` workspace key (OI-anthropic-workspaces); null skips the AI commands (D-562). */
  ANTHROPIC_API_KEY: string | null;
  /** Optional second Anthropic API key for automatic failover; unset/null keeps single-key mode. */
  ANTHROPIC_API_KEY_2?: string | null;
  /** Optional monthly budget cap for key 1 in dollars; 0 is valid. */
  AI_KEY_1_BUDGET_USD?: number | null;
  /** Optional monthly budget cap for key 2 in dollars; 0 is valid. */
  AI_KEY_2_BUDGET_USD?: number | null;
  /** Optional key preference order (`[1, 2]` when unset, or `[2, 1]`). */
  AI_KEY_ORDER?: readonly (1 | 2)[] | undefined;
  /** The month's AI budget in dollars, at most AI_SHARE_USD.pipeline; only the AI commands need it. */
  AI_BUDGET_USD: number | null;
  /** The month's `labels` sub-cap in dollars, at most LABELS_BUDGET_MAX_USD; only the label call kinds need it. */
  AI_LABELS_BUDGET_USD: number | null;
  /**
   * The month's `minutes` sub-cap in dollars, at most MINUTES_BUDGET_MAX_USD; loadEnv gives
   * MINUTES_BUDGET_DEFAULT_USD when the variable is unset, and an env built without it reads the same.
   */
  AI_MINUTES_BUDGET_USD?: number | undefined;
  /**
   * The month's `donors` sub-cap in dollars, at most DONORS_BUDGET_MAX_USD (D-946); only the donor
   * category kind needs it. loadEnv always sets it, null when unset; a context built by hand may
   * leave it out, which reads as unset.
   */
  AI_DONORS_BUDGET_USD?: number | null;
  /**
   * The month's `summaries` sub-cap in dollars, at most SUMMARY_BUDGET_MAX_USD (D-943); only the
   * position summary kind and `summary-measure` need it. loadEnv always sets it, null when unset; a
   * context built by hand may leave it out, which reads as unset.
   */
  AI_SUMMARY_BUDGET_USD?: number | null;
  /** True only when CI is `true` (GitHub Actions); only the fetcher reads it. */
  isCi: boolean;
  /** The local model server's OpenAI-compatible endpoint (OI-local-model); unset skips `second-pass`. */
  LOCAL_LLM_ENDPOINT?: string | undefined;
  /** The local model's name (OI-local-model). */
  LOCAL_LLM_MODEL?: string | undefined;
  /** `<owner>/<repo>` on GitHub Actions; used for read-only workflow job alarm checks. */
  GITHUB_REPOSITORY?: string | undefined;
  /** `<owner>/<repo>/.github/workflows/<file>@<ref>` on GitHub Actions; only the run record reads it, for the file name. */
  GITHUB_WORKFLOW_REF?: string | undefined;
  /** The workflow job's id on GitHub Actions. */
  /** The branch of the run. */
  GITHUB_REF_NAME?: string | undefined;
  /** When the job last ran, on a run that catches up. */
  MISSED_SINCE?: string | undefined;
  GITHUB_JOB?: string | undefined;
  GITHUB_STEP_SUMMARY?: string | undefined;
  /** The event that started the workflow on GitHub Actions (`schedule`, `workflow_dispatch`, ...). */
  GITHUB_EVENT_NAME?: string | undefined;
  /** The run's attempt number on GitHub Actions. */
  GITHUB_RUN_ATTEMPT?: number | undefined;
  /** An absolute path outside the repository: the folder `owner-saves load --from dir` reads (PIPE-owner-saves). */
  OWNER_SAVES_DIR?: string | undefined;
  /** Optional local saved Civix candidate snapshot path or directory for tx-sos-unopposed. */
  TX_SOS_UNOPPOSED_SNAPSHOT_PATH?: string | undefined;
  /** Requests to one host in one UTC day (D-996): 0 means no cap; unset keeps DAILY_CAP. */
  PIPELINE_HOST_DAILY_CAP?: number | undefined;
  /** True in a job that has a browser (PIPELINE_BROWSER=1, D-1005). */
  PIPELINE_BROWSER?: boolean | undefined;
  /** Page loads per host per process on the browser path: 0 means no cap; unset is no cap. */
  PIPELINE_BROWSER_HOST_CAP?: number | undefined;
  /** The Corpus Law key (OI-corpus-key-ci); unset skips the Corpus Law mirror. */
  CORPUS_LAW_KEY?: string | undefined;
  /** The pipeline's Corpus Law calls in one month; CORPUS_LAW_MONTHLY_CAP_DEFAULT when unset. */
  CORPUS_LAW_MONTHLY_CAP?: number | undefined;
  /** The Open States API v3 key (OI-openstates-key); unset reads no state from the API. */
  OPENSTATES_API_KEY?: string | undefined;
  /** Optional Exa discovery API key; unset skips live Exa calls (dry-run still works). */
  EXA_API_KEY?: string | undefined;
  /** Maximum live Exa API requests per run (default 50, max 250). */
  EXA_MAX_REQUESTS_PER_RUN?: number | undefined;
  /** Maximum Exa spend per run in USD (default 0.75, max 2.00). */
  EXA_MAX_DOLLARS_PER_RUN?: number | undefined;
  /** Maximum Exa spend per UTC day in USD (default 1.00, max 5.00). */
  EXA_DAILY_BUDGET_USD?: number | undefined;
  /** Maximum Exa spend per UTC month in USD (default 5.00, max 40.00). */
  EXA_MONTHLY_BUDGET_USD?: number | undefined;
  /**
   * The job's GitHub token, GITHUB_TOKEN else GH_TOKEN: a bearer token on requests to
   * api.github.com and raw.githubusercontent.com only; unset sends none.
   */
  GITHUB_TOKEN?: string | undefined;
}>;

/**
 * Parses the pipeline's environment. An empty value counts as unset. Throws EnvError naming each
 * bad variable, never a value. While FEC_API_KEY (OI-datagov-key) or ANTHROPIC_API_KEY
 * (OI-anthropic-workspaces) is unset it logs one `env.input_missing` line for it, which names the
 * variable and never holds a value (D-416). AI_BUDGET_USD above the pipeline's share,
 * AI_LABELS_BUDGET_USD above LABELS_BUDGET_MAX_USD or above a set AI_BUDGET_USD,
 * AI_MINUTES_BUDGET_USD above MINUTES_BUDGET_MAX_USD or above a set AI_BUDGET_USD,
 * AI_DONORS_BUDGET_USD above DONORS_BUDGET_MAX_USD, AI_SUMMARY_BUDGET_USD above
 * SUMMARY_BUDGET_MAX_USD or above a set AI_BUDGET_USD, and a FEC_API_KEY of DEMO_KEY fail here.
 * `source` defaults to the process environment, read only here.
 */
export function loadEnv(
  source: Readonly<Record<string, string | undefined>> = process.env,
  log?: Logger,
): PipelineEnv {
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && value !== '') {
      values[name] = value;
    }
  }
  const parsed = parseEnv(PipelineEnvSchema, values);
  const env: PipelineEnv = Object.freeze({
    DATA_BUCKET: parsed.DATA_BUCKET,
    DATA_ENDPOINT: parsed.DATA_ENDPOINT,
    DATA_REGION: parsed.DATA_REGION,
    DATA_ACCESS_KEY_ID: parsed.DATA_ACCESS_KEY_ID,
    DATA_SECRET_ACCESS_KEY: parsed.DATA_SECRET_ACCESS_KEY,
    S3_FORCE_PATH_STYLE: parsed.S3_FORCE_PATH_STYLE,
    LOG_LEVEL: parsed.LOG_LEVEL,
    PIPELINE_RUN_ID: parsed.PIPELINE_RUN_ID ?? null,
    FEC_API_KEY: parsed.FEC_API_KEY ?? null,
    PIPELINE_SCRATCH_URL: parsed.PIPELINE_SCRATCH_URL ?? null,
    ANTHROPIC_API_KEY: parsed.ANTHROPIC_API_KEY ?? null,
    ANTHROPIC_API_KEY_2: parsed.ANTHROPIC_API_KEY_2 ?? null,
    AI_KEY_1_BUDGET_USD:
      parsed.AI_KEY_1_BUDGET_USD === undefined ? null : Number(parsed.AI_KEY_1_BUDGET_USD),
    AI_KEY_2_BUDGET_USD:
      parsed.AI_KEY_2_BUDGET_USD === undefined ? null : Number(parsed.AI_KEY_2_BUDGET_USD),
    AI_KEY_ORDER:
      parsed.AI_KEY_ORDER === undefined
        ? undefined
        : parsed.AI_KEY_ORDER === '2,1'
          ? ([2, 1] as const)
          : ([1, 2] as const),
    AI_BUDGET_USD: parsed.AI_BUDGET_USD === undefined ? null : Number(parsed.AI_BUDGET_USD),
    AI_LABELS_BUDGET_USD:
      parsed.AI_LABELS_BUDGET_USD === undefined ? null : Number(parsed.AI_LABELS_BUDGET_USD),
    AI_MINUTES_BUDGET_USD:
      parsed.AI_MINUTES_BUDGET_USD === undefined
        ? MINUTES_BUDGET_DEFAULT_USD
        : Number(parsed.AI_MINUTES_BUDGET_USD),
    AI_DONORS_BUDGET_USD:
      parsed.AI_DONORS_BUDGET_USD === undefined ? null : Number(parsed.AI_DONORS_BUDGET_USD),
    AI_SUMMARY_BUDGET_USD:
      parsed.AI_SUMMARY_BUDGET_USD === undefined ? null : Number(parsed.AI_SUMMARY_BUDGET_USD),
    isCi: parsed.CI === 'true',
    LOCAL_LLM_ENDPOINT: parsed.LOCAL_LLM_ENDPOINT,
    LOCAL_LLM_MODEL: parsed.LOCAL_LLM_MODEL,
    GITHUB_REPOSITORY: parsed.GITHUB_REPOSITORY,
    GITHUB_WORKFLOW_REF: parsed.GITHUB_WORKFLOW_REF,
    GITHUB_REF_NAME: parsed.GITHUB_REF_NAME,
    MISSED_SINCE: parsed.MISSED_SINCE,
    GITHUB_JOB: parsed.GITHUB_JOB,
    GITHUB_STEP_SUMMARY: parsed.GITHUB_STEP_SUMMARY,
    GITHUB_EVENT_NAME: parsed.GITHUB_EVENT_NAME,
    GITHUB_RUN_ATTEMPT:
      parsed.GITHUB_RUN_ATTEMPT === undefined ? undefined : Number(parsed.GITHUB_RUN_ATTEMPT),
    OWNER_SAVES_DIR: parsed.OWNER_SAVES_DIR,
    TX_SOS_UNOPPOSED_SNAPSHOT_PATH: parsed.TX_SOS_UNOPPOSED_SNAPSHOT_PATH,
    PIPELINE_HOST_DAILY_CAP:
      parsed.PIPELINE_HOST_DAILY_CAP === undefined
        ? undefined
        : Number(parsed.PIPELINE_HOST_DAILY_CAP),
    PIPELINE_BROWSER: parsed.PIPELINE_BROWSER === '1',
    PIPELINE_BROWSER_HOST_CAP:
      parsed.PIPELINE_BROWSER_HOST_CAP === undefined
        ? undefined
        : Number(parsed.PIPELINE_BROWSER_HOST_CAP),
    CORPUS_LAW_KEY: parsed.CORPUS_LAW_KEY,
    CORPUS_LAW_MONTHLY_CAP:
      parsed.CORPUS_LAW_MONTHLY_CAP === undefined
        ? CORPUS_LAW_MONTHLY_CAP_DEFAULT
        : Number(parsed.CORPUS_LAW_MONTHLY_CAP),
    OPENSTATES_API_KEY: parsed.OPENSTATES_API_KEY,
    EXA_API_KEY: parsed.EXA_API_KEY,
    EXA_MAX_REQUESTS_PER_RUN:
      parsed.EXA_MAX_REQUESTS_PER_RUN === undefined
        ? EXA_MAX_REQUESTS_PER_RUN_DEFAULT
        : Number(parsed.EXA_MAX_REQUESTS_PER_RUN),
    EXA_MAX_DOLLARS_PER_RUN:
      parsed.EXA_MAX_DOLLARS_PER_RUN === undefined
        ? EXA_MAX_DOLLARS_PER_RUN_DEFAULT
        : Number(parsed.EXA_MAX_DOLLARS_PER_RUN),
    EXA_DAILY_BUDGET_USD:
      parsed.EXA_DAILY_BUDGET_USD === undefined
        ? EXA_DAILY_BUDGET_USD_DEFAULT
        : Number(parsed.EXA_DAILY_BUDGET_USD),
    EXA_MONTHLY_BUDGET_USD:
      parsed.EXA_MONTHLY_BUDGET_USD === undefined
        ? EXA_MONTHLY_BUDGET_USD_DEFAULT
        : Number(parsed.EXA_MONTHLY_BUDGET_USD),
    GITHUB_TOKEN: parsed.GITHUB_TOKEN ?? parsed.GH_TOKEN,
  });
  for (const [name, store] of [
    ['NYC_LEGISTAR_TOKEN', legistarTokens],
    ['NY_OPENLEG_API_KEY', nySenateKeys],
  ] as const) {
    const secret = parsed[name];
    if (secret === undefined) continue;
    // Never forward a query credential through an environment-configured proxy or debug trace.
    if (
      values['NODE_USE_ENV_PROXY'] === '1' ||
      values['NODE_TLS_REJECT_UNAUTHORIZED'] === '0' ||
      values['NODE_DEBUG'] ||
      values['NODE_DEBUG_NATIVE'] ||
      [values['NODE_OPTIONS'] ?? '', ...process.execArgv].some((arg) =>
        arg.replaceAll('_', '-').includes('--use-env-proxy'),
      )
    ) {
      throw new EnvError([name]);
    }
    store.set(env, secret);
    // A command reads its environment once. Its browser and other child processes do not need this key.
    if (source === process.env) {
      if (name === 'NYC_LEGISTAR_TOKEN') delete process.env.NYC_LEGISTAR_TOKEN;
      else delete process.env.NY_OPENLEG_API_KEY;
    }
  }
  const missing: { variable: string; ownerInput: string }[] = [];
  if (env.FEC_API_KEY === null) {
    missing.push({ variable: 'FEC_API_KEY', ownerInput: 'OI-datagov-key' });
  }
  if (env.ANTHROPIC_API_KEY === null) {
    missing.push({ variable: 'ANTHROPIC_API_KEY', ownerInput: 'OI-anthropic-workspaces' });
  }
  if (missing.length > 0) {
    const logger = log ?? createLogger({ service: 'pipeline', level: env.LOG_LEVEL });
    for (const line of missing) {
      logger.warn('env.input_missing', line);
    }
  }
  return env;
}

// A public-site review needs the shared fetch limits only. Do not load bucket credentials
// or API variables for a local review.
export function publicSitePolicy(
  source: Readonly<Record<string, string | undefined>> = process.env,
) {
  const cap = PipelineEnvFields.shape.PIPELINE_HOST_DAILY_CAP.parse(
    source['PIPELINE_HOST_DAILY_CAP'] || undefined,
  );
  return { isCi: source['CI'] === 'true', hostDailyCap: cap ? Number(cap) : undefined };
}

const REQUIRED_BUCKET_ENV_KEYS = [
  'DATA_BUCKET',
  'DATA_ENDPOINT',
  'DATA_REGION',
  'DATA_ACCESS_KEY_ID',
  'DATA_SECRET_ACCESS_KEY',
] as const;

/**
 * Loads the pipeline environment when all five bucket credentials are set, or returns `null`
 * cleanly when running locally without bucket credentials.
 */
export function tryLoadBucketEnv(
  source: Readonly<Record<string, string | undefined>> = process.env,
  log?: Logger,
): PipelineEnv | null {
  if (REQUIRED_BUCKET_ENV_KEYS.some((key) => (source[key] ?? '').trim() === '')) {
    return null;
  }
  try {
    return loadEnv(source, log);
  } catch {
    return null;
  }
}

/** When the job last ran, on a run that catches up; null on a regular one. Throws when it is no time. */
export function missedSince(
  source: Readonly<Record<string, string | undefined>> = process.env,
): Date | null {
  const value = PipelineEnvFields.shape.MISSED_SINCE.parse(source['MISSED_SINCE'] || undefined);
  return value === undefined ? null : new Date(value);
}
