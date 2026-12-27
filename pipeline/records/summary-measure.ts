// The position summary measurement (PIPE-ai-summary, D-943 "measure first"): `summary-measure
// --per-tier <n>` counts every eligible pair per tier, draws n pairs per tier with a fixed seed and
// submits them as one batch on the `summaries` line; `summary-measure --report <run id>` reads the
// ended batch, verifies each answer, settles the reservations and reports per tier the tokens, the
// cost, the stop reasons, the sentence keep rate and the share stored; then the projection per tier,
// the line the cap reaches, and the settings and 95th percentiles it writes. Without the key both
// log `ai.skipped` and change nothing (D-416). Logs carry counts only, never an item or a sentence.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AI_MODEL,
  LedgerSession,
  ProviderError,
  SUMMARY_MIN_ITEMS,
  SUMMARY_SYSTEM_V1,
  SummaryItemSchema,
  UsageLimitError,
  buildSummaryRequest,
  costMicroUsd,
  estimateTokens,
  monthState,
  parseSummaryOutcome,
  shareMicroUsd,
  summaryCustomId,
  summaryReservationMicroUsd,
} from '@citizenrun/ai';
import type {
  AiBatchItem,
  AiClient,
  AiUsage,
  SummaryItem,
  SummaryTierNumber,
} from '@citizenrun/ai';
import { IsoInstantSchema, newId } from '@citizenrun/shared';
import type { BExecutiveAction, BExecutiveActionLabel } from '@citizenrun/shared';
import type {
  BMeasure,
  BMeasureLabel,
  BMeasureSponsor,
  BMeasureVersion,
  BMemberVote,
  BPersonQuote,
  BRecordBody,
  BRollCall,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { readReportExports } from '../disputes/exports.ts';
import type { Command } from '../cli.ts';
import { EnvError } from '../env.ts';
import type { PipelineEnv } from '../env.ts';
import { PricingFileChanged } from '../extract/calibrate.ts';
import {
  labelsCapOf,
  ledgerMonth,
  readLedgerObjects,
  readSummariesStopped,
  summariesCapOf,
  writeLedgerObject,
  writeMonthTotal,
  writeStopped,
  writeSummariesStopped,
} from '../extract/ledger.ts';
import { PipelinePoolContext } from '../extract/pool-state.ts';
import type { ParsedArgs } from '../lib/args.ts';
import { appendAll } from '../lib/arrays.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadRecordsBodies, loadRubricFiles } from '../lib/data-files-records.ts';
import { loadParties } from '../lib/data-files.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { byKey, seededShuffle } from '../spike/22/random.ts';
import { readScopeOutput } from './bundle-rows.ts';
import { readOwnWordsQuotes, recordScopes } from './bundle-inputs.ts';
import { FullBundleMissingError, readPeopleFacts } from './own-words-people.ts';
import { inputHash, summaryItems, summaryPairs, summaryTierOf } from './summary-inputs.ts';
import type { RecordsBuildOutputs, SummaryPair } from './summary-inputs.ts';
import {
  SUMMARY_REGEN_DAYS_MAX,
  SUMMARY_TIERS,
  SummaryTiersFileSchema,
  formatSummaryTiers,
  loadSummaryTiers,
  tierSettingsOf,
} from './summary-tiers.ts';
import type { SummaryTiersFile, TierSettings } from './summary-tiers.ts';
import { DROP_REASONS, summaryBannedTerms, verifySummary } from './summary-verify.ts';
import type { DropReason } from './summary-verify.ts';

/** The measurement's draw seed (D-943). */
export const SUMMARY_MEASURE_SEED = 20261202;
/** The most pairs one measurement draws per tier: it spends real money on the owner's key. */
export const MEASURE_PER_TIER_MAX = 40;
/** The summaries the owner's worksheet holds. */
export const REVIEW_SUMMARIES = 30;
/** The share of AI_SUMMARY_BUDGET_USD the monthly regenerations may use; the rest drains the backfill. */
export const FIT_PERCENT = 80;
/** Days in the projection's month. */
const MONTH_DAYS = 30;

type TierKey = '1' | '2' | '3' | '4';
const PerTierInt = z.strictObject({
  '1': z.int().min(0),
  '2': z.int().min(0),
  '3': z.int().min(0),
  '4': z.int().min(0),
});
const PerTierShare = z.strictObject({
  '1': z.number().min(0).max(1),
  '2': z.number().min(0).max(1),
  '3': z.number().min(0).max(1),
  '4': z.number().min(0).max(1),
});
export type PerTier<T> = Record<TierKey, T>;

function perTier<T>(each: (tier: SummaryTierNumber) => T): PerTier<T> {
  return { '1': each(1), '2': each(2), '3': each(3), '4': each(4) };
}

const RunIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,48}$/);
const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);

export const MeasurePlanItemSchema = z.strictObject({
  custom_id: z.string().regex(/^P[0-9a-f]{40}$/),
  input_hash: Hex64,
  person_key: z.string().min(1).max(200),
  issue_id: z.string().min(1).max(60),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  topic_name: z.string().min(1).max(200),
  reservation_id: z.uuid(),
  reserved_micro_usd: z.int().min(0),
  items: z.array(SummaryItemSchema).min(1),
  record_keys: z.record(z.string(), z.string()),
});
export type MeasurePlanItem = z.infer<typeof MeasurePlanItemSchema>;

/** `reports/summaries/<run>/plan.json`: what a measurement submitted, for its report. */
export const MeasurePlanSchema = z.strictObject({
  run_id: RunIdSchema,
  created_at: IsoInstantSchema,
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  per_tier: z.int().min(1).max(MEASURE_PER_TIER_MAX),
  tiers: SummaryTiersFileSchema,
  eligible: PerTierInt,
  change: PerTierShare,
  batch_id: z.string().min(1).max(100).nullable(),
  items: z.array(MeasurePlanItemSchema),
});
export type MeasurePlan = z.infer<typeof MeasurePlanSchema>;

/** `reports/summaries/<run>/hashes.json`: every eligible pair's input hash, for the next run's change share. */
export const PairHashesSchema = z.strictObject({
  created_at: IsoInstantSchema,
  pairs: z.record(z.string(), z.strictObject({ tier: z.int().min(1).max(4), hash: Hex64 })),
});
export type PairHashes = z.infer<typeof PairHashesSchema>;

const REPORTS_PREFIX = 'reports/summaries/';

/** `reports/summaries/<run>/<file>` (PIPE-bucket-layout, kept 24 months). */
export function summaryReportKey(runId: string, file: string): string {
  return `${REPORTS_PREFIX}${RunIdSchema.parse(runId)}/${file}`;
}

/** The repository inputs and bucket rows a measurement reads. */
export type MeasureSource = {
  readonly outputs: RecordsBuildOutputs;
  readonly holds: ReadonlySet<string>;
  readonly tierOf: (personKey: string) => SummaryTierNumber | null;
  /** The issue's neutral topic name (12c L-25); null leaves the issue's pairs out. */
  readonly topicNameOf: (issueId: string) => string | null;
  readonly tiers: SummaryTiersFile;
};

// --- (a) the eligible pairs and the draw ---

export function countByTier(pairs: readonly Pick<SummaryPair, 'tier'>[]): PerTier<number> {
  const counts = perTier(() => 0);
  for (const pair of pairs) counts[String(pair.tier) as TierKey] += 1;
  return counts;
}

function pairKey(pair: Pick<SummaryPair, 'personKey' | 'issueId'>): string {
  return `${pair.personKey}|${pair.issueId}`;
}

/** n pairs per tier: each tier's pairs in key order, shuffled with the seed, the first n. */
export function drawMeasurePairs<T extends Pick<SummaryPair, 'tier' | 'personKey' | 'issueId'>>(
  pairs: readonly T[],
  n: number,
  seed: number = SUMMARY_MEASURE_SEED,
): T[] {
  return SUMMARY_TIERS.flatMap((tier) => {
    const inTier = pairs
      .filter((pair) => pair.tier === tier)
      .sort((a, b) => byKey(pairKey(a), pairKey(b)));
    return seededShuffle(inTier, seed).slice(0, n);
  });
}

/** The share of each tier's pairs whose hash differs from the previous measurement's; 1 with none. */
export function changeShares(
  current: PairHashes['pairs'],
  previous: PairHashes['pairs'] | null,
): PerTier<number> {
  if (previous === null) return perTier(() => 1);
  const total = perTier(() => 0);
  const changed = perTier(() => 0);
  for (const [key, entry] of Object.entries(current)) {
    const tier = String(entry.tier) as TierKey;
    total[tier] += 1;
    if (previous[key]?.hash !== entry.hash) changed[tier] += 1;
  }
  return perTier((tier) => {
    const key = String(tier) as TierKey;
    return total[key] === 0 ? 1 : changed[key] / total[key];
  });
}

// --- (c) the measured figures ---

export type Spread = { readonly median: number; readonly p95: number; readonly max: number };

/** Nearest-rank percentiles of non-negative integers; zeros for none. */
export function spread(values: readonly number[]): Spread {
  if (values.length === 0) return { median: 0, p95: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (share: number): number =>
    sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? 0;
  return { median: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] ?? 0 };
}

/** One answered request of the measurement. */
export type MeasuredCall = {
  readonly tier: SummaryTierNumber;
  readonly stop: 'end_turn' | 'max_tokens' | 'refusal' | 'other' | 'errored';
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costMicroUsd: number;
  readonly sentencesReturned: number;
  readonly sentencesKept: number;
  readonly dropped: Readonly<Record<DropReason, number>>;
  readonly stored: boolean;
};

export type TierMeasurement = {
  readonly calls: number;
  readonly inputTokens: Spread;
  readonly outputTokens: Spread;
  readonly costMicroUsd: Pick<Spread, 'median' | 'p95'>;
  readonly stops: Readonly<Record<MeasuredCall['stop'], number>>;
  readonly sentencesReturned: number;
  readonly sentencesKept: number;
  readonly keepRate: number | null;
  readonly dropped: Readonly<Record<DropReason, number>>;
  readonly stored: number;
  readonly storedShare: number | null;
};

/** One tier's figures from its answered calls (errored items count as calls with no tokens). */
export function measureTier(calls: readonly MeasuredCall[]): TierMeasurement {
  const answered = calls.filter((call) => call.stop !== 'errored');
  const stops = { end_turn: 0, max_tokens: 0, refusal: 0, other: 0, errored: 0 };
  const dropped = Object.fromEntries(DROP_REASONS.map((r) => [r, 0])) as Record<DropReason, number>;
  let returned = 0;
  let kept = 0;
  let stored = 0;
  for (const call of calls) {
    stops[call.stop] += 1;
    returned += call.sentencesReturned;
    kept += call.sentencesKept;
    if (call.stored) stored += 1;
    for (const reason of DROP_REASONS) dropped[reason] += call.dropped[reason];
  }
  const cost = spread(answered.map((call) => call.costMicroUsd));
  return {
    calls: calls.length,
    inputTokens: spread(answered.map((call) => call.inputTokens)),
    outputTokens: spread(answered.map((call) => call.outputTokens)),
    costMicroUsd: { median: cost.median, p95: cost.p95 },
    stops,
    sentencesReturned: returned,
    sentencesKept: kept,
    keepRate: returned === 0 ? null : kept / returned,
    dropped,
    stored,
    storedShare: calls.length === 0 ? null : stored / calls.length,
  };
}

// --- (d) and (e): the projection and the line ---

/** What the projection reads of a measured tier. */
export type TierCost = {
  readonly p95InputTokens: number;
  readonly p95OutputTokens: number;
  readonly p95CostMicroUsd: number;
};

export type ProjectionRow = {
  readonly tier: SummaryTierNumber;
  readonly pairs: number;
  readonly change: number;
  readonly regens: number;
  readonly p95CostMicroUsd: number | null;
  readonly monthlyMicroUsd: number | null;
  readonly backfillMicroUsd: number | null;
  readonly on: boolean;
  readonly lowered: boolean;
  readonly settings: TierSettings;
};

export type Projection = {
  readonly rows: readonly ProjectionRow[];
  readonly enabled: boolean;
  /** The lowest tier on; null when none is. */
  readonly line: SummaryTierNumber | null;
  readonly limitMicroUsd: number;
  readonly monthlyOnMicroUsd: number;
};

/** Regenerations of one pair a month: min(30, change × 30 / max(1, min_regen_days)). */
export function regensPerMonth(change: number, minRegenDays: number): number {
  return Math.min(MONTH_DAYS, (change * MONTH_DAYS) / Math.max(1, minRegenDays));
}

/** The fixed block's estimated tokens: the part of a request's input that fewer items do not shrink. */
const FIXED_TOKENS = estimateTokens(SUMMARY_SYSTEM_V1.length);

/** A lowered tier: half the items (at least SUMMARY_MIN_ITEMS), half the output, the longest wait. */
export function lowerTier(settings: TierSettings): TierSettings {
  return {
    ...settings,
    max_items: Math.max(SUMMARY_MIN_ITEMS, Math.floor(settings.max_items / 2)),
    max_output_tokens: Math.max(16, Math.floor(settings.max_output_tokens / 2)),
    min_regen_days: SUMMARY_REGEN_DAYS_MAX,
  };
}

/** The measured tokens scaled to lowered limits, and their cost at batch prices. */
export function scaledCost(cost: TierCost, from: TierSettings, to: TierSettings): TierCost {
  const variable = Math.max(0, cost.p95InputTokens - FIXED_TOKENS);
  const input = Math.ceil(
    Math.min(cost.p95InputTokens, FIXED_TOKENS) + (variable * to.max_items) / from.max_items,
  );
  const output = Math.ceil(
    Math.min(
      cost.p95OutputTokens,
      (cost.p95OutputTokens * to.max_output_tokens) / from.max_output_tokens,
    ),
  );
  const usage: AiUsage = {
    inputTokens: input,
    outputTokens: output,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    cacheReadTokens: 0,
  };
  return {
    p95InputTokens: input,
    p95OutputTokens: output,
    p95CostMicroUsd: costMicroUsd(AI_MODEL, 'batch', usage),
  };
}

function project(
  settings: TierSettings,
  pairs: number,
  change: number,
  cost: TierCost | null,
): { regens: number; monthly: number | null; backfill: number | null } {
  const regens = regensPerMonth(change, settings.min_regen_days);
  if (cost === null) return { regens, monthly: null, backfill: null };
  return {
    regens,
    monthly: Math.ceil(pairs * regens * cost.p95CostMicroUsd),
    backfill: pairs * cost.p95CostMicroUsd,
  };
}

/**
 * Walks tiers 1 to 4 and turns a tier on while the monthly cost of the tiers on stays at most
 * FIT_PERCENT of the budget. A lower tier (2 to 4) that does not fit is lowered and projected once
 * more with its measured tokens scaled to the new limits; if it still does not fit it stays off
 * with its settings, and every tier below it is off. A tier with no measured cost is off.
 * `enabled` is true only when tier 1 is on.
 */
export function projectTiers(input: {
  readonly tiers: readonly TierSettings[];
  readonly costs: Readonly<Partial<Record<SummaryTierNumber, TierCost>>>;
  readonly pairs: PerTier<number>;
  readonly change: PerTier<number>;
  readonly budgetUsd: number;
}): Projection {
  const limit = Math.floor((shareMicroUsd(input.budgetUsd) * FIT_PERCENT) / 100);
  let used = 0;
  let open = true;
  let line: SummaryTierNumber | null = null;
  const rows: ProjectionRow[] = [];
  for (const tier of SUMMARY_TIERS) {
    const settings = input.tiers[tier - 1];
    if (settings === undefined) throw new RangeError('the tiers file holds four tiers');
    const pairs = input.pairs[String(tier) as TierKey];
    const change = input.change[String(tier) as TierKey];
    const cost = input.costs[tier] ?? null;
    const first = project(settings, pairs, change, cost);
    const base = {
      tier,
      pairs,
      change,
      regens: first.regens,
      p95CostMicroUsd: cost?.p95CostMicroUsd ?? null,
      monthlyMicroUsd: first.monthly,
      backfillMicroUsd: first.backfill,
    };
    if (!open || cost === null || first.monthly === null) {
      open = false;
      rows.push({ ...base, on: false, lowered: false, settings: { ...settings, on: false } });
      continue;
    }
    if (used + first.monthly <= limit) {
      used += first.monthly;
      line = tier;
      rows.push({ ...base, on: true, lowered: false, settings: { ...settings, on: true } });
      continue;
    }
    if (tier !== 1) {
      const lowered = lowerTier(settings);
      const loweredCost = scaledCost(cost, settings, lowered);
      const second = project(lowered, pairs, change, loweredCost);
      if (second.monthly !== null && used + second.monthly <= limit) {
        used += second.monthly;
        line = tier;
        rows.push({
          tier,
          pairs,
          change,
          regens: second.regens,
          p95CostMicroUsd: loweredCost.p95CostMicroUsd,
          monthlyMicroUsd: second.monthly,
          backfillMicroUsd: second.backfill,
          on: true,
          lowered: true,
          settings: { ...lowered, on: true },
        });
        continue;
      }
    }
    open = false;
    rows.push({ ...base, on: false, lowered: false, settings: { ...settings, on: false } });
  }
  const enabled = rows[0]?.on === true;
  return { rows, enabled, line, limitMicroUsd: limit, monthlyOnMicroUsd: used };
}

/** (f) The tiers file the projection sets: each tier's settings, `enabled` only when tier 1 is on. */
export function tiersFromProjection(projection: Projection, version: string): SummaryTiersFile {
  return SummaryTiersFileSchema.parse({
    version,
    enabled: projection.enabled,
    tiers: projection.rows.map((row) => row.settings),
  });
}

// --- (f) the pricing file ---

const PRICING_FILE = ['packages', 'ai', 'pricing.ts'] as const;
const PRICING_LINES = {
  EXPECTED_SUMMARY_INPUT_TOKENS_P95:
    /^export const EXPECTED_SUMMARY_INPUT_TOKENS_P95: SummaryTierFigures = \{[^}]*\}; \/\/ measured by summary-measure \(D-943\)$/gm,
  EXPECTED_SUMMARY_OUTPUT_TOKENS_P95:
    /^export const EXPECTED_SUMMARY_OUTPUT_TOKENS_P95: SummaryTierFigures = \{[^}]*\}; \/\/ measured by summary-measure \(D-943\)$/gm,
} as const;

function figuresBlock(
  name: string,
  figures: Readonly<Record<SummaryTierNumber, number | null>>,
): string {
  const lines = SUMMARY_TIERS.map(
    (tier) => `  ${String(tier)}: ${figures[tier] === null ? 'null' : String(figures[tier])},`,
  );
  return `export const ${name}: SummaryTierFigures = {\n${lines.join('\n')}\n}; // measured by summary-measure (D-943)`;
}

/** Writes the two summary 95th percentile records into `packages/ai/pricing.ts`, and nothing else. */
export async function writeSummaryPricing(
  repoRoot: string,
  values: {
    readonly input: Readonly<Record<SummaryTierNumber, number | null>>;
    readonly output: Readonly<Record<SummaryTierNumber, number | null>>;
  },
): Promise<void> {
  for (const record of [values.input, values.output]) {
    for (const value of Object.values(record)) {
      if (value !== null && (!Number.isSafeInteger(value) || value <= 0)) {
        throw new RangeError('a measured figure is a positive integer');
      }
    }
  }
  const path = join(repoRoot, ...PRICING_FILE);
  let source = await readFile(path, 'utf8');
  for (const [name, pattern] of Object.entries(PRICING_LINES)) {
    const found = source.match(pattern) ?? [];
    if (found.length !== 1) throw new PricingFileChanged(name);
    const figures = name === 'EXPECTED_SUMMARY_INPUT_TOKENS_P95' ? values.input : values.output;
    source = source.replace(pattern, () => figuresBlock(name, figures));
  }
  await writeFile(path, source);
}

// --- (b) submit ---

export type MeasureResult = { readonly exitCode: 0 | 1; readonly lines: readonly string[] };

function tierLines(label: string, counts: PerTier<number>): string[] {
  return SUMMARY_TIERS.map(
    (tier) => `${label} tier ${String(tier)}: ${String(counts[String(tier) as TierKey])}`,
  );
}

/** The newest earlier measurement's pair hashes, or null. */
async function previousHashes(bucket: DataBucket, runId: string): Promise<PairHashes | null> {
  const keys: string[] = [];
  for await (const info of bucket.list(REPORTS_PREFIX)) {
    if (info.key.endsWith('/hashes.json') && !info.key.startsWith(`${REPORTS_PREFIX}${runId}/`)) {
      keys.push(info.key);
    }
  }
  let newest: PairHashes | null = null;
  for (const key of keys) {
    const hashes = await bucket.getJson(key, PairHashesSchema);
    if (hashes !== null && (newest === null || hashes.created_at > newest.created_at))
      newest = hashes;
  }
  return newest;
}

/** Every eligible pair with a topic name, with its request items and input hash. */
function eligiblePairs(source: MeasureSource): {
  pair: SummaryPair;
  items: readonly SummaryItem[];
  recordKeys: ReadonlyMap<string, string>;
  hash: string;
  topicName: string;
}[] {
  const pairs = summaryPairs({
    recordsOutputs: source.outputs,
    holds: source.holds,
    tierOf: source.tierOf,
  });
  return pairs.flatMap((pair) => {
    const topicName = source.topicNameOf(pair.issueId);
    if (topicName === null) return [];
    const settings = tierSettingsOf(source.tiers, pair.tier);
    const { items, recordKeys } = summaryItems(pair, settings);
    return [{ pair, items, recordKeys, hash: inputHash(pair, items, source.tiers), topicName }];
  });
}

/**
 * `summary-measure --per-tier <n>` (step 7 (a) and (b)). A dry run counts and draws and writes
 * nothing. Otherwise, without the key or the summaries budget it logs `ai.skipped` and exits 0
 * before any read; with them it reserves each drawn request on the `summaries` line (workflow
 * `summary-measure`), writes the plan before the batch, creates one batch and writes the ledger.
 */
export async function runSummaryMeasure(
  ctx: RunContext,
  deps: {
    readonly ai: AiClient | null;
    readonly source: (ctx: RunContext) => Promise<MeasureSource>;
    readonly perTier: number;
  },
): Promise<MeasureResult> {
  const { bucket, log } = ctx;
  if (!Number.isInteger(deps.perTier) || deps.perTier < 1 || deps.perTier > MEASURE_PER_TIER_MAX) {
    throw new RangeError('--per-tier takes 1 to 40');
  }
  if (!bucket.dryRun) {
    if (
      (ctx.env.ANTHROPIC_API_KEY === null && (ctx.env.ANTHROPIC_API_KEY_2 ?? null) === null) ||
      deps.ai === null
    ) {
      log.warn('ai.skipped', { command: 'summary-measure', reason: 'no_key' });
      return { exitCode: 0, lines: ['summary-measure: skipped, no key'] };
    }
    if ((ctx.env.AI_SUMMARY_BUDGET_USD ?? null) === null) {
      log.warn('ai.skipped', { command: 'summary-measure', reason: 'no_summary_budget' });
      return { exitCode: 0, lines: ['summary-measure: skipped, no summaries budget'] };
    }
  }
  const source = await deps.source(ctx);
  const eligible = eligiblePairs(source);
  const counts = countByTier(eligible.map((entry) => entry.pair));
  const drawn = drawMeasurePairs(
    eligible.map((entry) => ({ ...entry, ...entry.pair })),
    deps.perTier,
  );
  const drawnCounts = countByTier(drawn);
  log.info('summary_measure.eligible', {
    tier1: counts['1'],
    tier2: counts['2'],
    tier3: counts['3'],
    tier4: counts['4'],
  });
  const lines = [...tierLines('eligible pairs', counts), ...tierLines('drawn pairs', drawnCounts)];
  if (bucket.dryRun) {
    return { exitCode: 0, lines: ['summary-measure dry run', ...lines] };
  }
  const ai = deps.ai;
  const budgetUsd = ctx.env.AI_BUDGET_USD;
  const summariesCap = summariesCapOf(ctx.env);
  if (budgetUsd === null) throw new EnvError(['AI_BUDGET_USD']);
  if (ai === null || summariesCap === null) return { exitCode: 0, lines };

  const month = ledgerMonth(ctx.now);
  const runId = `summary-measure-${ctx.runId}`.slice(0, 48);
  const objects = await readLedgerObjects(bucket, month);
  const capMicroUsd = shareMicroUsd(budgetUsd);
  const poolCtx = await PipelinePoolContext.open({
    ctx,
    ai,
    month,
    totalCapMicroUsd: capMicroUsd,
    ledgerObjects: objects,
    workflow: 'summary-measure',
    runIdPrefix: runId,
  });
  const pipelineStopped = await poolCtx.checkStoppedOnStart();
  const summariesStopped = await readSummariesStopped(bucket, month);
  if (pipelineStopped !== null || summariesStopped !== null) {
    log.info('summary_measure.stopped', {
      reason: pipelineStopped ?? summariesStopped?.reason ?? null,
    });
    return { exitCode: 0, lines: [...lines, 'summary-measure: stopped for the month'] };
  }

  const hashes: PairHashes = {
    created_at: ctx.now.toISOString(),
    pairs: Object.fromEntries(
      eligible.map((entry) => [pairKey(entry.pair), { tier: entry.pair.tier, hash: entry.hash }]),
    ),
  };
  const previous = await previousHashes(bucket, runId);
  const change = changeShares(hashes.pairs, previous?.pairs ?? null);

  const session = new LedgerSession({
    runId,
    workflow: 'summary-measure',
    now: ctx.now,
    capMicroUsd,
    state: monthState(objects),
    labelsCapMicroUsd: labelsCapOf(ctx.env),
    labelsState: monthState(objects, 'labels'),
    summariesCapMicroUsd: summariesCap,
    summariesState: monthState(objects, 'summaries'),
    newId,
  });
  const planItems: MeasurePlanItem[] = [];
  const batchItems: AiBatchItem[] = [];
  let refusal: 'share_exhausted' | 'summaries_exhausted' | null = null;
  for (const entry of drawn) {
    const settings = tierSettingsOf(source.tiers, entry.pair.tier);
    const request = buildSummaryRequest({
      topicName: entry.topicName,
      items: entry.items,
      tier: settings,
    });
    const customId = summaryCustomId(entry.hash);
    const microUsd = summaryReservationMicroUsd(
      entry.pair.tier,
      request.estimatedPromptTokens,
      request.maxTokens,
    );
    const reserved = session.reserve(customId, microUsd, 'summaries');
    if (!reserved.ok) {
      refusal = reserved.reason;
      break;
    }
    batchItems.push({ customId, request });
    planItems.push({
      custom_id: customId,
      input_hash: entry.hash,
      person_key: entry.pair.personKey,
      issue_id: entry.pair.issueId,
      tier: entry.pair.tier,
      topic_name: entry.topicName,
      reservation_id: reserved.reservationId,
      reserved_micro_usd: microUsd,
      items: [...entry.items],
      record_keys: Object.fromEntries(entry.recordKeys),
    });
  }

  const plan: MeasurePlan = {
    run_id: runId,
    created_at: ctx.now.toISOString(),
    month,
    per_tier: deps.perTier,
    tiers: source.tiers,
    eligible: counts,
    change,
    batch_id: null,
    items: planItems,
  };
  await bucket.putJson(summaryReportKey(runId, 'hashes.json'), hashes, PairHashesSchema);
  let exitCode: 0 | 1 = 0;
  if (batchItems.length > 0) {
    if (poolCtx.isTwoKeyMode) {
      const result = await poolCtx.submitBatch({
        items: batchItems,
        entries: planItems.map((item) => ({
          customId: item.custom_id,
          microUsd: item.reserved_micro_usd,
          line: 'summaries',
        })),
        writePending: () =>
          bucket.putJson(summaryReportKey(runId, 'plan.json'), plan, MeasurePlanSchema),
        deletePending: () => Promise.resolve(),
      });
      if (result.ok) {
        const committedItems = planItems.map((item, idx) => ({
          ...item,
          reservation_id: result.committedReservationIds[idx] ?? item.reservation_id,
        }));
        await bucket.putJson(
          summaryReportKey(runId, 'plan.json'),
          { ...plan, batch_id: result.batchId, items: committedItems },
          MeasurePlanSchema,
        );
        lines.push(
          `summary-measure run ${runId}: ${String(batchItems.length)} requests in one batch`,
        );
      } else if (result.kind === 'exhausted') {
        if (result.reason === 'workspace_limit') {
          log.warn('summary_measure.workspace_limit', { scope: 'all_keys' });
        }
        refusal = null;
      } else {
        log.error('summary_measure.batch_failed', {
          status: result.error.status,
          errorType: result.error.errorType,
          key: result.key,
        });
        exitCode = 1;
        refusal = null;
      }
    } else {
      // D-284: the plan exists before the batch does.
      await bucket.putJson(summaryReportKey(runId, 'plan.json'), plan, MeasurePlanSchema);
      try {
        const { batchId } = await ai.createBatch(batchItems);
        session.assignBatch(
          planItems.map((item) => item.reservation_id),
          batchId,
        );
        await bucket.putJson(
          summaryReportKey(runId, 'plan.json'),
          { ...plan, batch_id: batchId },
          MeasurePlanSchema,
        );
        lines.push(
          `summary-measure run ${runId}: ${String(batchItems.length)} requests in one batch`,
        );
      } catch (error) {
        session.drop(planItems.map((item) => item.reservation_id));
        if (error instanceof UsageLimitError) {
          await writeStopped(bucket, month, 'workspace_limit', ctx.now);
          log.warn('summary_measure.workspace_limit', { scope: error.scope });
        } else if (error instanceof ProviderError) {
          log.error('summary_measure.batch_failed', {
            status: error.status,
            errorType: error.errorType,
          });
          exitCode = 1;
        } else {
          throw error;
        }
        refusal = null;
      }
    }
  }
  if (refusal === 'summaries_exhausted') {
    await writeSummariesStopped(bucket, month, ctx.now);
  } else if (refusal === 'share_exhausted') {
    if (poolCtx.isTwoKeyMode) {
      await poolCtx.recordStoppedIfNoRoom('share_exhausted');
    } else {
      await writeStopped(bucket, month, 'share_exhausted', ctx.now);
    }
  }
  const object = poolCtx.isTwoKeyMode ? null : session.toObject();
  if (object !== null) await writeLedgerObject(bucket, month, object);
  await writeMonthTotal(
    bucket,
    month,
    ctx.now,
    labelsCapOf(ctx.env),
    log,
    null,
    null,
    summariesCap,
  );
  log.info('summary_measure.submitted', {
    requests: batchItems.length,
    reservedMicroUsd: planItems.reduce((sum, item) => sum + item.reserved_micro_usd, 0),
    stopped: refusal,
  });
  return { exitCode, lines };
}

// --- (c) to (f): the report ---

/** One CSV field, quoted. */
function csv(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export const MeasureReportSchema = z.strictObject({
  run_id: RunIdSchema,
  created_at: IsoInstantSchema,
  settled_micro_usd: z.int().min(0),
  tiers: z.array(z.unknown()),
  projection: z.unknown(),
  settings: SummaryTiersFileSchema,
  pricing: z.strictObject({
    input: z.record(z.string(), z.int().nullable()),
    output: z.record(z.string(), z.int().nullable()),
  }),
});

/**
 * `summary-measure --report <run id>` (step 7 (c) to (f)). Without the key it reports "pending"
 * and changes nothing. While the batch has not ended it says so and exits 0. Once it has: each
 * answer is parsed and verified, each reservation settled on the `summaries` line, the report and
 * the owner's worksheet written beside the plan, and the tiers file and the two pricing records
 * written into the repository at `repoRoot`.
 */
export async function runSummaryMeasureReport(
  ctx: RunContext,
  deps: {
    readonly ai: AiClient | null;
    readonly runId: string;
    readonly repoRoot: string;
    readonly bannedTerms: readonly string[];
  },
): Promise<MeasureResult> {
  const { bucket, log } = ctx;
  if (
    (ctx.env.ANTHROPIC_API_KEY === null && (ctx.env.ANTHROPIC_API_KEY_2 ?? null) === null) ||
    deps.ai === null
  ) {
    log.warn('ai.skipped', { command: 'summary-measure', reason: 'no_key' });
    return { exitCode: 0, lines: ['summary-measure report: pending (no key); nothing changed'] };
  }
  const ai = deps.ai;
  const plan = await bucket.getJson(summaryReportKey(deps.runId, 'plan.json'), MeasurePlanSchema);
  if (plan === null) {
    log.error('summary_measure.no_plan', {});
    return { exitCode: 1, lines: ['summary-measure report: no such run'] };
  }
  if ((await bucket.head(summaryReportKey(plan.run_id, 'report.json'))) !== null) {
    return {
      exitCode: 0,
      lines: [`summary-measure report: run ${plan.run_id} is already reported`],
    };
  }
  if (plan.batch_id === null) {
    return { exitCode: 0, lines: ['summary-measure report: pending (no batch was created)'] };
  }
  const info = await ai.retrieveBatch(plan.batch_id);
  if (info.status !== 'ended') {
    log.info('summary_measure.waiting', { requests: info.requestCount });
    return { exitCode: 0, lines: ['summary-measure report: pending (the batch has not ended)'] };
  }

  const byCustomId = new Map(plan.items.map((item) => [item.custom_id, item]));
  const session = new LedgerSession({
    runId: `${plan.run_id}-r`.slice(0, 60),
    workflow: 'summary-measure',
    now: ctx.now,
    // A settle never checks a cap.
    capMicroUsd: Number.MAX_SAFE_INTEGER,
    state: { settledMicroUsd: 0, reservedMicroUsd: 0 },
    labelsCapMicroUsd: null,
    labelsState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
    newId,
  });
  const calls: MeasuredCall[] = [];
  const stored: {
    item: MeasurePlanItem;
    sentences: readonly { text: string; cites: readonly string[] }[];
  }[] = [];
  const zero: AiUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    cacheReadTokens: 0,
  };
  const noneDropped = Object.fromEntries(DROP_REASONS.map((r) => [r, 0])) as Record<
    DropReason,
    number
  >;
  const seen = new Set<string>();
  let settled = 0;
  for await (const result of ai.batchResults(plan.batch_id)) {
    const item = byCustomId.get(result.customId);
    if (item === undefined || seen.has(result.customId)) continue;
    seen.add(result.customId);
    if (result.type !== 'succeeded') {
      session.settle(item.reservation_id, { microUsd: 0, usage: zero }, 'summaries');
      calls.push({
        tier: item.tier,
        stop: 'errored',
        inputTokens: 0,
        outputTokens: 0,
        costMicroUsd: 0,
        sentencesReturned: 0,
        sentencesKept: 0,
        dropped: noneDropped,
        stored: false,
      });
      continue;
    }
    const usage = result.outcome.usage;
    const cost = costMicroUsd(AI_MODEL, 'batch', usage);
    session.settle(item.reservation_id, { microUsd: cost, usage }, 'summaries');
    settled += cost;
    const parsed = parseSummaryOutcome(result.outcome);
    const stop: MeasuredCall['stop'] =
      result.outcome.kind === 'end_turn'
        ? 'end_turn'
        : result.outcome.kind === 'max_tokens'
          ? 'max_tokens'
          : result.outcome.kind === 'refusal'
            ? 'refusal'
            : 'other';
    const inputTokens =
      usage.inputTokens +
      usage.cacheReadTokens +
      usage.cacheWrite5mTokens +
      usage.cacheWrite1hTokens;
    if (parsed.kind !== 'ok') {
      calls.push({
        tier: item.tier,
        stop,
        inputTokens,
        outputTokens: usage.outputTokens,
        costMicroUsd: cost,
        sentencesReturned: 0,
        sentencesKept: 0,
        dropped: noneDropped,
        stored: false,
      });
      continue;
    }
    const verified = verifySummary(
      item.items,
      parsed.sentences,
      tierSettingsOf(plan.tiers, item.tier),
      deps.bannedTerms,
    );
    calls.push({
      tier: item.tier,
      stop,
      inputTokens,
      outputTokens: usage.outputTokens,
      costMicroUsd: cost,
      sentencesReturned: parsed.sentences.length,
      sentencesKept: verified.kept.length,
      dropped: verified.dropped,
      stored: verified.kept.length > 0,
    });
    if (verified.kept.length > 0) stored.push({ item, sentences: verified.kept });
  }
  // A request with no result line settles at zero, so no reservation stays open.
  for (const item of plan.items) {
    if (seen.has(item.custom_id)) continue;
    session.settle(item.reservation_id, { microUsd: 0, usage: zero }, 'summaries');
    calls.push({
      tier: item.tier,
      stop: 'errored',
      inputTokens: 0,
      outputTokens: 0,
      costMicroUsd: 0,
      sentencesReturned: 0,
      sentencesKept: 0,
      dropped: noneDropped,
      stored: false,
    });
  }
  const object = session.toObject();
  if (object !== null) await writeLedgerObject(bucket, plan.month, object);
  await writeMonthTotal(
    bucket,
    plan.month,
    ctx.now,
    labelsCapOf(ctx.env),
    log,
    null,
    null,
    summariesCapOf(ctx.env),
  );

  const measured = new Map(
    SUMMARY_TIERS.map((tier) => [tier, measureTier(calls.filter((call) => call.tier === tier))]),
  );
  const costs: Partial<Record<SummaryTierNumber, TierCost>> = {};
  const inputP95: Record<SummaryTierNumber, number | null> = { 1: null, 2: null, 3: null, 4: null };
  const outputP95: Record<SummaryTierNumber, number | null> = {
    1: null,
    2: null,
    3: null,
    4: null,
  };
  for (const tier of SUMMARY_TIERS) {
    const figures = measured.get(tier);
    if (figures === undefined || figures.calls - figures.stops.errored === 0) continue;
    costs[tier] = {
      p95InputTokens: figures.inputTokens.p95,
      p95OutputTokens: figures.outputTokens.p95,
      p95CostMicroUsd: figures.costMicroUsd.p95,
    };
    inputP95[tier] = figures.inputTokens.p95 > 0 ? figures.inputTokens.p95 : null;
    outputP95[tier] = figures.outputTokens.p95 > 0 ? figures.outputTokens.p95 : null;
  }
  const budgetUsd = ctx.env.AI_SUMMARY_BUDGET_USD ?? null;
  const projection = projectTiers({
    tiers: plan.tiers.tiers,
    costs,
    pairs: plan.eligible,
    change: plan.change,
    // Without the summaries budget nothing fits: every tier stays off.
    budgetUsd: budgetUsd ?? 0,
  });
  const settings = tiersFromProjection(projection, `measured-${ctx.today}`);

  const review = seededShuffle(
    [...stored].sort((a, b) => byKey(a.item.custom_id, b.item.custom_id)),
    SUMMARY_MEASURE_SEED + 1,
  ).slice(0, REVIEW_SUMMARIES);
  const csvLines = [
    ['tier', 'person_key', 'issue_id', 'topic', 'items', 'kept_sentences'].map(csv).join(','),
    ...review.map((entry) =>
      [
        String(entry.item.tier),
        entry.item.person_key,
        entry.item.issue_id,
        entry.item.topic_name,
        JSON.stringify(entry.item.items),
        JSON.stringify(entry.sentences),
      ]
        .map(csv)
        .join(','),
    ),
  ];
  await bucket.putBytes(
    summaryReportKey(plan.run_id, 'review.csv'),
    Buffer.from(`${csvLines.join('\n')}\n`),
    'text/csv',
  );
  const report = {
    run_id: plan.run_id,
    created_at: ctx.now.toISOString(),
    settled_micro_usd: settled,
    tiers: SUMMARY_TIERS.map((tier) => ({ tier, ...measured.get(tier) })),
    projection,
    settings,
    pricing: {
      input: Object.fromEntries(SUMMARY_TIERS.map((t) => [String(t), inputP95[t]])),
      output: Object.fromEntries(SUMMARY_TIERS.map((t) => [String(t), outputP95[t]])),
    },
  };
  await bucket.putJson(summaryReportKey(plan.run_id, 'report.json'), report, MeasureReportSchema);
  await writeFile(
    join(deps.repoRoot, 'data', 'records', 'summary-tiers.yaml'),
    formatSummaryTiers(settings),
  );
  await writeSummaryPricing(deps.repoRoot, { input: inputP95, output: outputP95 });
  log.info('summary_measure.reported', {
    calls: calls.length,
    stored: stored.length,
    settledMicroUsd: settled,
    enabled: settings.enabled,
  });
  const lines = SUMMARY_TIERS.map((tier) => {
    const figures = measured.get(tier);
    const row = projection.rows[tier - 1];
    return `tier ${String(tier)}: ${String(figures?.calls ?? 0)} calls, p95 cost ${String(figures?.costMicroUsd.p95 ?? 0)} micro-USD, stored ${String(figures?.stored ?? 0)}, monthly ${row?.monthlyMicroUsd === null || row === undefined ? 'unknown' : String(row.monthlyMicroUsd)} micro-USD, ${row?.on === true ? 'on' : 'off'}`;
  });
  lines.push(`enabled: ${String(settings.enabled)}; settled ${String(settled)} micro-USD`);
  return { exitCode: 0, lines };
}

// --- the source: the newest records build outputs and the repository's files ---

const OfficeLevelsSchema = z.array(
  z.looseObject({ id: z.string().min(1), level: z.string().min(1) }),
);

/**
 * The measurement's source: every scope's newest `records-build` output (rows and executive
 * actions with their labels), each scope's newest own words, the open record reports' targets as
 * holds, each current officeholder's tier from the newest full bundle, the rubric's topic names and
 * the tiers file. Without a full bundle no person has a tier, so no pair is eligible.
 */
export async function loadMeasureSource(ctx: RunContext): Promise<MeasureSource> {
  const dir = dataDir();
  const bodies = loadRecordsBodies(dir) ?? [];
  const outputs = {
    recordBodies: [] as BRecordBody[],
    measures: [] as BMeasure[],
    measureVersions: [] as BMeasureVersion[],
    measureLabels: [] as BMeasureLabel[],
    measureSponsors: [] as BMeasureSponsor[],
    rollCalls: [] as BRollCall[],
    memberVotes: [] as BMemberVote[],
    executiveActions: [] as BExecutiveAction[],
    executiveLabels: [] as BExecutiveActionLabel[],
    personQuotes: [] as BPersonQuote[],
  };
  for (const scope of recordScopes(bodies)) {
    const output = await readScopeOutput(ctx, scope);
    if (output !== null) {
      appendAll(outputs.recordBodies, output.rows.record_bodies);
      appendAll(outputs.measures, output.rows.measures);
      appendAll(outputs.measureVersions, output.rows.measure_versions);
      appendAll(outputs.measureLabels, output.rows.measure_labels);
      appendAll(outputs.measureSponsors, output.rows.measure_sponsors);
      appendAll(outputs.rollCalls, output.rows.roll_calls);
      appendAll(outputs.memberVotes, output.rows.member_votes);
      appendAll(outputs.executiveActions, output.executive?.rows ?? []);
      appendAll(outputs.executiveLabels, output.executive?.labels ?? []);
    }
    const quotes = await readOwnWordsQuotes(ctx, scope);
    if (quotes !== null) appendAll(outputs.personQuotes, quotes.rows);
  }
  const holds = new Set((await readReportExports(ctx, null)).map((report) => report.target_key));

  const levels = parseYamlWith(
    (await readFile(join(dir, 'office-types.yaml'), 'utf8')) || '[]',
    'data/office-types.yaml',
    OfficeLevelsSchema,
  );
  const typesOfTier = new Map<SummaryTierNumber, string[]>(SUMMARY_TIERS.map((t) => [t, []]));
  for (const row of levels) typesOfTier.get(summaryTierOf(row.id, row.level))?.push(row.id);
  const tierByPerson = new Map<string, SummaryTierNumber>();
  try {
    const facts = await readPeopleFacts(ctx);
    // Highest tier first, so a person holding two offices takes the higher one.
    for (const tier of SUMMARY_TIERS) {
      const holders = facts.currentOffices({
        officeTypeIds: typesOfTier.get(tier) ?? [],
        state: null,
        jurisdiction: null,
      });
      for (const personKey of holders.keys()) {
        if (!tierByPerson.has(personKey)) tierByPerson.set(personKey, tier);
      }
    }
  } catch (error) {
    if (!(error instanceof FullBundleMissingError)) throw error;
    ctx.log.warn('summary_measure.full_bundle_missing', {});
  }

  const rubric = await loadRubricFiles(dir);
  return {
    outputs,
    holds,
    tierOf: (personKey) => tierByPerson.get(personKey) ?? null,
    topicNameOf: (issueId) => rubric.get(issueId)?.topic_name ?? null,
    tiers: await loadSummaryTiers(dir),
  };
}

// --- the command ---

export const SUMMARY_MEASURE_USAGE =
  'summary-measure --per-tier <1-40> [--dry-run] | summary-measure --report <run id>';

export type SummaryMeasureArgs =
  | { readonly part: 'submit'; readonly perTier: number }
  | { readonly part: 'report'; readonly runId: string };

/** The command's words, or null for a usage error. */
export function parseSummaryMeasureArgs(args: ParsedArgs): SummaryMeasureArgs | null {
  const perTier = args.flags.get('per-tier');
  const report = args.flags.get('report');
  const known = new Set(['per-tier', 'report']);
  if (
    args.states !== null ||
    [...args.flags.keys()].some((flag) => !known.has(flag)) ||
    (perTier === undefined) === (report === undefined)
  ) {
    return null;
  }
  if (perTier !== undefined) {
    if (!/^[1-9]\d?$/.test(perTier) || Number(perTier) > MEASURE_PER_TIER_MAX) return null;
    return { part: 'submit', perTier: Number(perTier) };
  }
  if (report === undefined || args.dryRun || !RunIdSchema.safeParse(report).success) return null;
  return { part: 'report', runId: report };
}

/** `summary-measure`: the measurement's submit and report parts. */
export function summaryMeasureCommand(deps: {
  readonly aiFor: (env: PipelineEnv) => AiClient | null;
  readonly source?: (ctx: RunContext) => Promise<MeasureSource>;
  readonly repoRoot?: string;
  readonly print?: (line: string) => void;
}): Command {
  return {
    name: 'summary-measure',
    usage: SUMMARY_MEASURE_USAGE,
    description: 'Measure the cost of a position summary per tier and set the tiers from it.',
    needsFetcher: () => false,
    async run(ctx, args) {
      const parsed = parseSummaryMeasureArgs(args);
      if (parsed === null) {
        ctx.log.error('cli.usage', {
          command: 'summary-measure',
          usage: `pnpm run pipeline ${SUMMARY_MEASURE_USAGE}`,
        });
        return 2;
      }
      const print = deps.print ?? ((line: string) => process.stdout.write(`${line}\n`));
      const ai = deps.aiFor(ctx.env);
      const result =
        parsed.part === 'submit'
          ? await runSummaryMeasure(ctx, {
              ai,
              source: deps.source ?? loadMeasureSource,
              perTier: parsed.perTier,
            })
          : await runSummaryMeasureReport(ctx, {
              ai,
              runId: parsed.runId,
              repoRoot: deps.repoRoot ?? repoRoot(),
              bannedTerms:
                ctx.env.ANTHROPIC_API_KEY === null && (ctx.env.ANTHROPIC_API_KEY_2 ?? null) === null
                  ? []
                  : summaryBannedTerms(await loadParties()),
            });
      for (const line of result.lines) print(line);
      return result.exitCode;
    },
  };
}
