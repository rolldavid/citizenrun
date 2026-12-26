// PIPE-money-categories: `money-categories --increments | --bulk [--if-changed] [--cycle <yyyy>] |
// --build [--dry-run] | --check | --draft --out <dir>` (D-946, D-945), stage `s07-money-categories`.
// The modes combine and run in that order; each step's failure is logged with its class and makes
// the command exit 1 without stopping the steps after it. `--build` prints `changed=true` or
// `changed=false` on standard output as its last line, never through the logger.
import { BMoneyPersonCycleSchema } from '@citizenrun/shared/kinds';
import type { ParsedArgs } from '../../lib/args.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { loadFundingFiles } from '../../lib/data-files-funding.ts';
import { repoRoot as defaultRepoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { FUNDING_STAGE, MissingInput, requiredFile, requiredMeta } from '../build-inputs.ts';
import { federalCycles } from '../links.ts';
import { campaignCommittees, runCategoriesBuild } from './build.ts';
import { checkCategoryFiles } from './check.ts';
import { runCategoriesDraft } from './draft.ts';
import type { GiftFigures } from './gift-figures.ts';
import { runIncrements } from './increments.ts';
import { writeBulkGiftFigures, writeBulkReport } from './reports.ts';
import { runBulkPass } from './stream.ts';

export const MONEY_CATEGORIES = 'money-categories';
export const MONEY_CATEGORIES_USAGE =
  'money-categories [--increments] [--bulk [--if-changed] [--cycle <yyyy>]] [--build] [--check] [--draft --out <dir>] [--dry-run]';

/** The switches of `money-categories`; each takes no value. */
export const CATEGORY_SWITCHES = {
  increments: 'increments',
  bulk: 'bulk',
  build: 'build',
  check: 'check',
  ifChanged: 'if-changed',
  draft: 'draft',
} as const;
const SWITCH_ON = '';
const VALUE_FLAGS: ReadonlySet<string> = new Set(['cycle', 'out']);

export type MoneyCategoriesArgs = {
  readonly increments: boolean;
  readonly bulk: { readonly ifChanged: boolean; readonly cycle: number | null } | null;
  readonly build: boolean;
  readonly check: boolean;
  /** The folder as given: absolute, or relative to the repository root. */
  readonly draft: { readonly out: string } | null;
  readonly dryRun: boolean;
};

/**
 * The arguments of `money-categories`, or null when they are not valid: at least one mode; no
 * `--state`; `--if-changed` and `--cycle` only with `--bulk`, the cycle one of `loadedCycles`;
 * `--out` exactly when `--draft`, which takes no `--dry-run`.
 */
export function moneyCategoriesArgs(
  args: ParsedArgs,
  loadedCycles: () => readonly number[],
): MoneyCategoriesArgs | null {
  const switches: ReadonlySet<string> = new Set(Object.values(CATEGORY_SWITCHES));
  for (const [name, value] of args.flags) {
    if (switches.has(name) ? value !== SWITCH_ON : !VALUE_FLAGS.has(name)) return null;
  }
  if (args.states !== null) return null;
  const on = (name: string): boolean => args.flags.has(name);
  const increments = on(CATEGORY_SWITCHES.increments);
  const bulkOn = on(CATEGORY_SWITCHES.bulk);
  const build = on(CATEGORY_SWITCHES.build);
  const check = on(CATEGORY_SWITCHES.check);
  const draftOn = on(CATEGORY_SWITCHES.draft);
  if (!increments && !bulkOn && !build && !check && !draftOn) return null;
  const cycleText = args.flags.get('cycle');
  if (!bulkOn && (on(CATEGORY_SWITCHES.ifChanged) || cycleText !== undefined)) return null;
  let cycle: number | null = null;
  if (cycleText !== undefined) {
    if (!/^\d{4}$/.test(cycleText)) return null;
    cycle = Number(cycleText);
    if (!loadedCycles().includes(cycle)) return null;
  }
  const out = args.flags.get('out');
  if (draftOn !== (out !== undefined)) return null;
  if (draftOn && args.dryRun) return null;
  return {
    increments,
    bulk: bulkOn ? { ifChanged: on(CATEGORY_SWITCHES.ifChanged), cycle } : null,
    build,
    check,
    draft: out === undefined ? null : { out },
    dryRun: args.dryRun,
  };
}

/** The federal cycles the funding scope loads (`data/funding/scopes.yaml`). */
export function loadedFederalCycles(root: string = defaultRepoRoot()): number[] {
  return federalCycles(loadFundingFiles(root));
}

export type MoneyCategoriesDeps = {
  readonly repoRoot?: string;
  readonly files?: CategoryFiles;
  readonly sources?: readonly SourceEntry[];
  /** The cycles `--bulk` reads without `--cycle`; the funding scope's when absent. */
  readonly cycles?: readonly number[];
  /** Standard output; `process.stdout.write` when absent. */
  readonly write?: (line: string) => void;
  readonly bulkPass?: typeof runBulkPass;
  readonly increments?: typeof runIncrements;
};

function errorClass(error: unknown): string {
  return error instanceof Error ? error.name.slice(0, 100) : 'UnknownError';
}

/**
 * Maps `<cycle>|<committee_id>` -> `money_person_cycles.source_key` for covered federal campaign
 * committees (P/A) so multiple committees of one campaign count once under the key `withGiftFigures`
 * looks up. Returns null when `s07-funding` output is absent.
 */
async function loadFederalCampaignKeys(
  ctx: RunContext,
): Promise<ReadonlyMap<string, string> | null> {
  try {
    await requiredMeta(ctx, FUNDING_STAGE);
    const personCycles = await requiredFile(
      ctx,
      FUNDING_STAGE,
      'money_person_cycles',
      BMoneyPersonCycleSchema,
      (row) => row.scope === 'federal',
    );
    const out = new Map<string, string>();
    const sorted = [...personCycles].sort((a, b) =>
      a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0,
    );
    for (const row of sorted) {
      for (const committeeId of campaignCommittees(row)) {
        const key = `${String(row.cycle)}|${committeeId}`;
        if (!out.has(key)) {
          out.set(key, row.source_key);
        }
      }
    }
    return out;
  } catch (error) {
    if (error instanceof MissingInput) {
      return null;
    }
    throw error;
  }
}

function serialiseGiftFigures(
  figures: ReadonlyMap<string, GiftFigures>,
): Record<string, GiftFigures> {
  const kept = [...figures.entries()]
    .filter(([, value]) => value.gift_donor_count !== null)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(kept);
}

/** Runs the modes in order; exit 0 when every step succeeded, else 1 (2 when the draft's folder is refused). */
export async function moneyCategoriesCommand(
  ctx: RunContext,
  args: MoneyCategoriesArgs,
  deps: MoneyCategoriesDeps = {},
): Promise<number> {
  const write =
    deps.write ??
    ((line: string) => {
      process.stdout.write(line);
    });
  let exitCode = 0;
  const fail = (step: string, error: unknown): void => {
    const reason =
      error !== null && typeof error === 'object' && 'reason' in error
        ? String(error.reason).slice(0, 100)
        : null;
    ctx.log.error('categories.step_failed', {
      step,
      errorClass: errorClass(error),
      ...(reason === null ? {} : { reason }),
    });
    exitCode = Math.max(exitCode, 1);
  };
  let files: CategoryFiles | null = deps.files ?? null;
  const categoryFiles = async (): Promise<CategoryFiles> => {
    files ??= await loadCategoryFiles();
    return files;
  };

  if (args.increments) {
    try {
      await (deps.increments ?? runIncrements)(ctx, {
        dryRun: args.dryRun,
        ...(args.dryRun ? {} : { files: await categoryFiles() }),
      });
    } catch (error) {
      fail('increments', error);
    }
  }

  if (args.bulk !== null) {
    const cycles =
      args.bulk.cycle === null
        ? (deps.cycles ?? loadedFederalCycles(deps.repoRoot))
        : [args.bulk.cycle];
    let campaignKeys: ReadonlyMap<string, string> | null = null;
    try {
      campaignKeys = await loadFederalCampaignKeys(ctx);
    } catch (error) {
      fail('bulk:campaign_keys', error);
    }
    for (const cycle of cycles) {
      try {
        const campaignKeyOf =
          campaignKeys === null
            ? undefined
            : (cmteId: string): string | null =>
                campaignKeys.get(`${String(cycle)}|${cmteId}`) ?? null;
        const report = await (deps.bulkPass ?? runBulkPass)(ctx, {
          cycle,
          ifChanged: args.bulk.ifChanged,
          dryRun: args.dryRun,
          files: await categoryFiles(),
          ...(campaignKeyOf === undefined ? {} : { campaignKeyOf }),
        });
        if (!report.dryRun && report.changed && report.counts !== null && report.edition !== null) {
          const streamedAt = ctx.now.toISOString();
          await writeBulkReport(ctx.bucket, {
            version: 1,
            cycle,
            edition: report.edition,
            streamed_at: streamedAt,
            kept_rows: report.counts.keptRows,
            kept_cents: Math.max(0, report.counts.keptCents),
            unknown_rows: report.counts.unknownRows,
            unknown_cents: Math.max(0, report.counts.unknownCents),
            excluded_rows: report.counts.excludedRows,
          });
          if (report.giftFigures !== undefined && report.giftFigures !== null) {
            await writeBulkGiftFigures(ctx.bucket, {
              version: 1,
              cycle,
              edition: report.edition,
              streamed_at: streamedAt,
              figures: serialiseGiftFigures(report.giftFigures),
            });
          }
        }
      } catch (error) {
        fail(`bulk:${String(cycle)}`, error);
      }
    }
  }

  if (args.build) {
    let changed = false;
    try {
      const outcome = await runCategoriesBuild(ctx, {
        files: await categoryFiles(),
        ...(deps.sources === undefined ? {} : { sources: deps.sources }),
      });
      changed = outcome.changed;
      exitCode = Math.max(exitCode, outcome.exitCode);
    } catch (error) {
      fail('build', error);
    }
    write(`changed=${String(changed)}\n`);
  }

  if (args.check) {
    try {
      const result = await checkCategoryFiles(ctx, {
        files: await categoryFiles(),
        sources: deps.sources ?? (await loadSources()),
      });
      for (const failure of result.failures) {
        ctx.log.warn('categories.check_failed', { ...failure });
      }
      ctx.log.info('categories.check', {
        quotes: result.quotes,
        grounded: result.grounded,
        failures: result.failures.length,
      });
      if (result.failures.length > 0) exitCode = Math.max(exitCode, 1);
    } catch (error) {
      fail('check', error);
    }
  }

  if (args.draft !== null) {
    try {
      const code = await runCategoriesDraft(ctx, args.draft.out, {
        files: await categoryFiles(),
        ...(deps.repoRoot === undefined ? {} : { repoRoot: deps.repoRoot }),
      });
      exitCode = Math.max(exitCode, code);
    } catch (error) {
      fail('draft', error);
    }
  }
  return exitCode;
}
