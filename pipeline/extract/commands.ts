// The AI commands of the command line (D-562). Without ANTHROPIC_API_KEY each logs
// `ai.skipped` and exits 0 before any bucket read or write.
import type { AiClient } from '@citizenrun/ai';
import type { Command } from '../cli.ts';
import { EnvError } from '../env.ts';
import type { PipelineEnv } from '../env.ts';
import type { ParsedArgs } from '../lib/args.ts';
import { repoRoot } from '../lib/paths.ts';
import { runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { s06Extract } from '../stages/s06-extract.ts';
import { listOpenMarkers } from './batch-files.ts';
import { MAX_CALIBRATION_PAGES, runCalibrate } from './calibrate.ts';
import { runCollect } from './collect.ts';
import { runSubmit } from './submit.ts';

export type AiCommandDeps = { readonly aiFor: (env: PipelineEnv) => AiClient | null };

/** Logs `ai.skipped` once and returns true when the key is not set (D-562). */
export function skipWithoutKey(ctx: RunContext, command: string): boolean {
  if (ctx.env.ANTHROPIC_API_KEY !== null) {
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

const SUBMIT_USAGE = 'ai-submit [--dry-run]';
const CALIBRATE_USAGE = 'ai-calibrate --pages <1-1000> [--dry-run]';
const COLLECT_USAGE = 'ai-collect [--dry-run]';
const PAGES = /^[1-9]\d{0,3}$/;

function parsePages(args: ParsedArgs): number | null {
  const value = args.flags.get('pages');
  if (value === undefined || !PAGES.test(value)) {
    return null;
  }
  const pages = Number(value);
  return pages <= MAX_CALIBRATION_PAGES ? pages : null;
}

/** `ai-submit`, `ai-calibrate` and `ai-collect`; the command line registers every command this returns. */
export function aiCommands(deps: AiCommandDeps): readonly Command[] {
  return [
    {
      name: 'ai-submit',
      usage: SUBMIT_USAGE,
      needsFetcher: () => false,
      async run(ctx, args) {
        if (args.flags.size > 0 || args.states !== null) {
          return usageError(ctx, 'ai-submit', SUBMIT_USAGE);
        }
        if (skipWithoutKey(ctx, 'ai-submit')) {
          return 0;
        }
        const setup = aiSetup(ctx, deps);
        if (setup === 2) {
          return 2;
        }
        const report = await runSubmit(ctx, { ...setup, purpose: 'extract' });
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
        if (args.flags.size > 0 || args.states !== null) {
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
          rebuildStates: async (runCtx, states) => {
            await runStage(s06Extract, runCtx, states, { dryRun });
          },
        });
        return report.exitCode;
      },
    },
  ];
}
