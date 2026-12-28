// The AI commands of the command line (D-562). Without ANTHROPIC_API_KEY each logs
// `ai.skipped` and exits 0 before any bucket read or write.
import { DONOR_AI_ON, DONOR_CACHE, LABEL_CACHE } from '@citizenrun/ai';
import type { AiClient } from '@citizenrun/ai';
import type { Command } from '../cli.ts';
import { EnvError, MINUTES_BUDGET_DEFAULT_USD } from '../env.ts';
import type { PipelineEnv } from '../env.ts';
import type { ParsedArgs } from '../lib/args.ts';
import { loadCategoryFiles } from '../lib/data-files-categories.ts';
import type { CategoryFiles } from '../lib/data-files-categories.ts';
import { runDonorSubmit } from '../money/categories/queue.ts';
import { repoRoot } from '../lib/paths.ts';
import { runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { labelQueueKey, runLabelSubmit } from '../records/label-queue.ts';
import { loadMeasureSource } from '../records/summary-measure.ts';
import type { MeasureSource } from '../records/summary-measure.ts';
import { runSummarySubmit } from '../records/summary-queue.ts';
import type { LabelResolver, LabelSubmitDeps } from '../records/label-queue.ts';
import { s06Extract } from '../stages/s06-extract.ts';
import { listOpenMarkers } from './batch-files.ts';
import { MAX_CALIBRATION_PAGES, runCalibrate } from './calibrate.ts';
import { runCollect } from './collect.ts';
import { runMinutesSubmit } from './minutes-submit.ts';
import type { MinutesResolver } from './minutes-submit.ts';
import { runSubmit } from './submit.ts';

export type AiCommandDeps = { readonly aiFor: (env: PipelineEnv) => AiClient | null };

/**
 * The label source of `ai-submit --kind label`: the resolver, the vocabulary and the held set (the
 * entries an open spike run submits itself), or null when no label source exists yet.
 */
export type LabelCommandDeps = {
  labels: (ctx: RunContext) => Promise<{
    resolve: LabelResolver;
    vocabulary: LabelSubmitDeps['vocabulary'];
    held: ReadonlySet<string>;
  } | null>;
};

/**
 * The minutes source of `ai-submit --kind minutes` (D-942 O-Q): the resolver giving each queued
 * pass its body's name, meeting date and stored text, or null when no minutes source exists yet.
 */
export type MinutesCommandDeps = {
  minutes: (ctx: RunContext) => Promise<MinutesResolver | null>;
};

/**
 * The donor category source of `ai-submit --kind donor` and of `ai-collect` (D-946): the switch the
 * measurement sets (DONOR_AI_ON) and the four category files.
 */
export type DonorCommandDeps = {
  readonly donorAiOn: boolean | null;
  readonly categoryFiles: () => Promise<CategoryFiles>;
};

/**
 * The position summary source of `ai-submit --kind summary` (PIPE-ai-summary): the newest records
 * build outputs and the repository's files; `loadMeasureSource` when absent.
 */
export type SummaryCommandDeps = {
  readonly summaries: (ctx: RunContext) => Promise<MeasureSource>;
};

type AllDeps = AiCommandDeps &
  Partial<LabelCommandDeps> &
  Partial<MinutesCommandDeps> &
  Partial<DonorCommandDeps> &
  Partial<SummaryCommandDeps>;

/** Logs `ai.skipped` once and returns true when no AI key is set (D-562). */
export function skipWithoutKey(ctx: RunContext, command: string): boolean {
  if (ctx.env.ANTHROPIC_API_KEY !== null || (ctx.env.ANTHROPIC_API_KEY_2 ?? null) !== null) {
    return false;
  }
  ctx.log.warn('ai.skipped', { command, reason: 'no_key' });
  return true;
}

/** The month's budget in dollars; throws EnvError naming AI_BUDGET_USD when it is not set. */
export function requireAiBudget(env: PipelineEnv): number {
  if (env.AI_BUDGET_USD === null) {
    throw new EnvError(['AI_BUDGET_USD']);
  }
  return env.AI_BUDGET_USD;
}

/** The month's `labels` sub-cap in dollars; throws EnvError naming AI_LABELS_BUDGET_USD when it is not set. */
export function requireLabelsBudget(env: PipelineEnv): number {
  if (env.AI_LABELS_BUDGET_USD === null) {
    throw new EnvError(['AI_LABELS_BUDGET_USD']);
  }
  return env.AI_LABELS_BUDGET_USD;
}

/** The month's `donors` sub-cap in dollars; throws EnvError naming AI_DONORS_BUDGET_USD when it is not set. */
export function requireDonorsBudget(env: PipelineEnv): number {
  const budget = env.AI_DONORS_BUDGET_USD ?? null;
  if (budget === null) {
    throw new EnvError(['AI_DONORS_BUDGET_USD']);
  }
  return budget;
}

/** A usage line for a command whose words are wrong: exit 2. */
function usageError(ctx: RunContext, command: string, usage: string): 2 {
  ctx.log.error('cli.usage', { command, usage: `pnpm run pipeline ${usage}` });
  return 2;
}

/** The budget and the client of a run with a key, or the exit code 2 when the budget is unset. */
function aiSetup(
  ctx: RunContext,
  deps: AiCommandDeps,
): { readonly ai: AiClient; readonly budgetUsd: number } | 2 {
  let budgetUsd: number;
  try {
    budgetUsd = requireAiBudget(ctx.env);
  } catch (error) {
    if (error instanceof EnvError) {
      ctx.log.error('env.invalid', { variables: [...error.variables] });
      return 2;
    }
    throw error;
  }
  const ai = deps.aiFor(ctx.env);
  if (ai === null) {
    throw new Error('no AI client although the key is set');
  }
  return { ai, budgetUsd };
}

const SUBMIT_USAGE =
  'ai-submit [--kind pages|label|minutes|donor|summary] [--urgent|--hourly] [--budget-minutes <1-360>] [--dry-run]';
const SUBMIT_KINDS: ReadonlySet<string> = new Set([
  'pages',
  'label',
  'minutes',
  'donor',
  'summary',
]);
const SUBMIT_FLAGS: ReadonlySet<string> = new Set(['kind', 'urgent', 'hourly', 'budget-minutes']);
const COLLECT_FLAGS: ReadonlySet<string> = new Set(['budget-minutes']);
/** `--urgent` and `--hourly` take no value: the command line hands them on with this value. */
const URGENT = 'urgent';
const HOURLY = 'hourly';
const BUDGET_MINUTES_FLAG = 'budget-minutes';
const MAX_BUDGET_MINUTES = 360;
const SWITCH_ON = '';
const CALIBRATE_USAGE = 'ai-calibrate --pages <1-1000> [--dry-run]';
const COLLECT_USAGE = 'ai-collect [--budget-minutes <1-360>] [--dry-run]';
const PAGES = /^[1-9]\d{0,3}$/;
const POSITIVE_INT = /^[1-9]\d{0,2}$/;

function parseBudgetMinutes(args: ParsedArgs): number | null | undefined {
  const value = args.flags.get(BUDGET_MINUTES_FLAG);
  if (value === undefined) {
    return null;
  }
  if (!POSITIVE_INT.test(value)) {
    return undefined;
  }
  const minutes = Number(value);
  return minutes <= MAX_BUDGET_MINUTES ? minutes : undefined;
}

function parsePages(args: ParsedArgs): number | null {
  const value = args.flags.get('pages');
  if (value === undefined || !PAGES.test(value)) {
    return null;
  }
  const pages = Number(value);
  return pages <= MAX_CALIBRATION_PAGES ? pages : null;
}

/**
 * `ai-submit --kind label` (PIPE-ai-label): the no_key skip first, before any bucket read; then
 * both budgets, the label source, and the submit of the labels queue.
 */
async function runLabelSubmitCommand(
  ctx: RunContext,
  deps: AiCommandDeps & Partial<LabelCommandDeps>,
): Promise<number> {
  if (skipWithoutKey(ctx, 'ai-submit --kind label')) {
    return 0;
  }
  const setup = aiSetup(ctx, deps);
  if (setup === 2) {
    return 2;
  }
  let labelsBudgetUsd: number;
  try {
    labelsBudgetUsd = requireLabelsBudget(ctx.env);
  } catch (error) {
    if (error instanceof EnvError) {
      ctx.log.error('env.invalid', { variables: [...error.variables] });
      return 2;
    }
    throw error;
  }
  const source = deps.labels === undefined ? null : await deps.labels(ctx);
  if (source === null) {
    ctx.log.info('label_submit.no_source', {});
    return 0;
  }
  const report = await runLabelSubmit(ctx, {
    ...setup,
    labelsBudgetUsd,
    cache: LABEL_CACHE === true,
    resolve: source.resolve,
    vocabulary: source.vocabulary,
    select: (sorted) => sorted.filter((entry) => !source.held.has(labelQueueKey(entry))),
    workflow: 'ai-submit',
  });
  return report.exitCode;
}

/**
 * `ai-submit --kind minutes` (D-942 O-Q): the no_key skip first, before any bucket read; then the
 * budget, the `minutes` sub-cap (AI_MINUTES_BUDGET_USD, 10 dollars when unset), the minutes
 * source, and the submit of the queue's minutes passes.
 */
async function runMinutesSubmitCommand(
  ctx: RunContext,
  deps: AiCommandDeps & Partial<MinutesCommandDeps>,
): Promise<number> {
  if (skipWithoutKey(ctx, 'ai-submit --kind minutes')) {
    return 0;
  }
  const setup = aiSetup(ctx, deps);
  if (setup === 2) {
    return 2;
  }
  const resolve = deps.minutes === undefined ? null : await deps.minutes(ctx);
  if (resolve === null) {
    ctx.log.info('minutes_submit.no_source', {});
    return 0;
  }
  const report = await runMinutesSubmit(ctx, {
    ...setup,
    minutesBudgetUsd: ctx.env.AI_MINUTES_BUDGET_USD ?? MINUTES_BUDGET_DEFAULT_USD,
    resolve,
  });
  return report.exitCode;
}

/**
 * `ai-submit --kind donor` (PIPE-money-categories, D-946): the no_key skip first, before any bucket
 * read; then `donor_ai_off` unless the measurement switched the model on, leaving the queue as it
 * is; then both budgets and the submit of the donor queue on the `donors` line.
 */
async function runDonorSubmitCommand(ctx: RunContext, deps: AllDeps): Promise<number> {
  const command = 'ai-submit --kind donor';
  if (skipWithoutKey(ctx, command)) {
    return 0;
  }
  const on = deps.donorAiOn === undefined ? DONOR_AI_ON : deps.donorAiOn;
  if (on !== true) {
    ctx.log.info('ai.skipped', { command, reason: 'donor_ai_off' });
    return 0;
  }
  const setup = aiSetup(ctx, deps);
  if (setup === 2) {
    return 2;
  }
  let donorsBudgetUsd: number;
  try {
    donorsBudgetUsd = requireDonorsBudget(ctx.env);
  } catch (error) {
    if (error instanceof EnvError) {
      ctx.log.error('env.invalid', { variables: [...error.variables] });
      return 2;
    }
    throw error;
  }
  const files = await (deps.categoryFiles ?? (() => loadCategoryFiles()))();
  const report = await runDonorSubmit(ctx, {
    ...setup,
    donorsBudgetUsd,
    files,
    cache: DONOR_CACHE === true,
    workflow: 'ai-submit',
  });
  return report.exitCode;
}

/**
 * `ai-submit --kind summary` (PIPE-ai-summary): the no_key and no_summary_budget skips first,
 * before any bucket read; then the pipeline budget and the submit of the summaries queue on the
 * `summaries` line.
 */
async function runSummarySubmitCommand(ctx: RunContext, deps: AllDeps): Promise<number> {
  const command = 'ai-submit --kind summary';
  if (skipWithoutKey(ctx, command)) {
    return 0;
  }
  const summariesBudgetUsd = ctx.env.AI_SUMMARY_BUDGET_USD ?? null;
  if (summariesBudgetUsd === null) {
    ctx.log.warn('ai.skipped', { command, reason: 'no_summary_budget' });
    return 0;
  }
  const setup = aiSetup(ctx, deps);
  if (setup === 2) {
    return 2;
  }
  const report = await runSummarySubmit(ctx, {
    ...setup,
    summariesBudgetUsd,
    source: deps.summaries ?? loadMeasureSource,
  });
  return report.exitCode;
}

/** `ai-submit`, `ai-calibrate` and `ai-collect`; the command line registers every command this returns. */
export function aiCommands(deps: AllDeps): readonly Command[] {
  return [
    {
      name: 'ai-submit',
      usage: SUBMIT_USAGE,
      needsFetcher: () => false,
      async run(ctx, args) {
        const kind = args.flags.get('kind') ?? 'pages';
        const urgentFlag = args.flags.get(URGENT);
        const hourlyFlag = args.flags.get(HOURLY);
        const budgetMinutes = parseBudgetMinutes(args);
        if (
          args.states !== null ||
          [...args.flags.keys()].some((flag) => !SUBMIT_FLAGS.has(flag)) ||
          !SUBMIT_KINDS.has(kind) ||
          (urgentFlag !== undefined && (urgentFlag !== SWITCH_ON || kind !== 'pages')) ||
          (hourlyFlag !== undefined && (hourlyFlag !== SWITCH_ON || kind !== 'pages')) ||
          (urgentFlag !== undefined && hourlyFlag !== undefined) ||
          budgetMinutes === undefined ||
          (budgetMinutes !== null && kind !== 'pages')
        ) {
          return usageError(ctx, 'ai-submit', SUBMIT_USAGE);
        }
        const urgent = urgentFlag !== undefined;
        const hourly = hourlyFlag !== undefined;
        if (kind === 'label') {
          return runLabelSubmitCommand(ctx, deps);
        }
        if (kind === 'minutes') {
          return runMinutesSubmitCommand(ctx, deps);
        }
        if (kind === 'donor') {
          return runDonorSubmitCommand(ctx, deps);
        }
        if (kind === 'summary') {
          return runSummarySubmitCommand(ctx, deps);
        }
        const skipName = urgent
          ? 'ai-submit --urgent'
          : hourly
            ? 'ai-submit --hourly'
            : 'ai-submit';
        if (skipWithoutKey(ctx, skipName)) {
          return 0;
        }
        const setup = aiSetup(ctx, deps);
        if (setup === 2) {
          return 2;
        }
        const report = await runSubmit(ctx, {
          ...setup,
          purpose: 'extract',
          urgent,
          hourly,
          ...(budgetMinutes === null ? {} : { budgetMinutes }),
        });
        return report.exitCode;
      },
    },
    {
      name: 'ai-calibrate',
      usage: CALIBRATE_USAGE,
      needsFetcher: () => false,
      async run(ctx, args) {
        const pages = parsePages(args);
        if (
          pages === null ||
          args.states !== null ||
          [...args.flags.keys()].some((flag) => flag !== 'pages')
        ) {
          return usageError(ctx, 'ai-calibrate', CALIBRATE_USAGE);
        }
        if (skipWithoutKey(ctx, 'ai-calibrate')) {
          return 0;
        }
        const setup = aiSetup(ctx, deps);
        if (setup === 2) {
          return 2;
        }
        const result = await runCalibrate(ctx, { ...setup, pages, repoRoot: repoRoot() });
        return result.exitCode;
      },
    },
    {
      name: 'ai-collect',
      usage: COLLECT_USAGE,
      needsFetcher: () => false,
      async run(ctx, args) {
        const budgetMinutes = parseBudgetMinutes(args);
        if (
          [...args.flags.keys()].some((flag) => !COLLECT_FLAGS.has(flag)) ||
          budgetMinutes === undefined ||
          args.states !== null
        ) {
          return usageError(ctx, 'ai-collect', COLLECT_USAGE);
        }
        if (skipWithoutKey(ctx, 'ai-collect')) {
          return 0;
        }
        const setup = aiSetup(ctx, deps);
        if (setup === 2) {
          return 2;
        }
        const dryRun = args.dryRun || ctx.bucket.dryRun;
        if (dryRun) {
          // No provider call and no bucket write: the open batches a collect would check.
          const open = await listOpenMarkers(ctx.bucket);
          ctx.log.info('ai_collect.dry_run', { open: open.length });
          return 0;
        }
        const report = await runCollect(ctx, {
          ...setup,
          ...(deps.categoryFiles === undefined ? {} : { categoryFiles: deps.categoryFiles }),
          ...(budgetMinutes === null ? {} : { budgetMinutes }),
          rebuildStates: async (runCtx, states) => {
            const result = await runStage(s06Extract, runCtx, states, { dryRun });
            return result.summaries.filter((row) => row.status !== 'done').map((row) => row.state);
          },
        });
        return report.exitCode;
      },
    },
  ];
}
