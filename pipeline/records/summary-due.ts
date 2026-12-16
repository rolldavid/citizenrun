// The daily due check of the position summaries (PIPE-ai-summary step 4, D-943, D-945 item 1):
// every pair's input hash is computed from the newest records build outputs; a pair is due when the
// tiers file is enabled, its tier is on, no findings file exists for its hash, no request for the
// hash is in flight, and the pair's last generation is at least its tier's min_regen_days old (or
// there is none). The due pairs replace the summaries queue in its order (tier ascending, the newest
// item first, then the hash), so an unchanged pair costs nothing and a stale entry never waits.
// `reports/summaries/<run>/due.json` and the log hold counts per tier only.
import { PromptTooLargeError } from '@citizenrun/ai';
import type { SummaryTierNumber } from '@citizenrun/ai';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { Command } from '../cli.ts';
import type { RunContext } from '../lib/runner.ts';
import { summaryFindingsIndex } from './summary-collect.ts';
import { loadMeasureSource, summaryReportKey } from './summary-measure.ts';
import type { MeasureSource } from './summary-measure.ts';
import {
  compareDue,
  currentPairs,
  inFlightSummaryHashes,
  summaryRequestOf,
  writeSummaryQueue,
} from './summary-queue.ts';
import type { SummaryQueueEntry } from './summary-queue.ts';
import { SUMMARY_REGEN_DAYS_MAX, SUMMARY_TIERS, tierIsOn } from './summary-tiers.ts';

const DAY_MS = 86_400_000;

const TierCountsSchema = z.strictObject({
  /** Pairs with at least SUMMARY_MIN_ITEMS shown items and a topic name. */
  eligible: z.int().min(0),
  /** A findings file exists for the pair's current hash. */
  unchanged: z.int().min(0),
  /** A request for the pair's current hash is in a batch not yet collected. */
  in_flight: z.int().min(0),
  /** Queued. */
  due: z.int().min(0),
  /** Changed, but generated less than min_regen_days ago. */
  skipped_regen: z.int().min(0),
  /** The tiers file is not enabled or the tier is off. */
  tier_off: z.int().min(0),
  /** A request over the token guard: never queued. */
  too_large: z.int().min(0),
});
export type TierCounts = z.infer<typeof TierCountsSchema>;

/** `reports/summaries/<run>/due.json`: what one due check found, per tier, counts only. */
export const DueReportSchema = z.strictObject({
  created_at: IsoInstantSchema,
  enabled: z.boolean(),
  tiers_version: z.string().min(1).max(40),
  tiers: z.strictObject({
    '1': TierCountsSchema,
    '2': TierCountsSchema,
    '3': TierCountsSchema,
    '4': TierCountsSchema,
  }),
});
export type DueReport = z.infer<typeof DueReportSchema>;

export type DueResult = {
  readonly report: DueReport;
  readonly queue: readonly SummaryQueueEntry[];
  readonly lines: readonly string[];
};

function emptyCounts(): TierCounts {
  return {
    eligible: 0,
    unchanged: 0,
    in_flight: 0,
    due: 0,
    skipped_regen: 0,
    tier_off: 0,
    too_large: 0,
  };
}

/** The due check's run id: `reports/summaries/<run>/` takes at most 48 characters. */
export function dueRunId(runId: string): string {
  return `summaries-due-${runId}`.slice(0, 48);
}

/**
 * The due check. A dry run computes and prints the counts and writes nothing; otherwise the queue is
 * replaced by the due pairs and the counts are written to `due.json`.
 */
export async function runSummariesDue(
  ctx: RunContext,
  deps: { readonly source: (ctx: RunContext) => Promise<MeasureSource> },
): Promise<DueResult> {
  const { bucket, log } = ctx;
  const source = await deps.source(ctx);
  const tiers = source.tiers;
  const pairs = currentPairs(source);
  const counts = new Map<SummaryTierNumber, TierCounts>(
    SUMMARY_TIERS.map((t) => [t, emptyCounts()]),
  );
  const countsOf = (tier: SummaryTierNumber): TierCounts => {
    const found = counts.get(tier);
    if (found === undefined) throw new RangeError('no such summary tier');
    return found;
  };
  // Only a tier on with a wait reads the recent findings files for the pairs' last generations.
  const waits = SUMMARY_TIERS.some(
    (tier) => tierIsOn(tiers, tier) && (tiers.tiers[tier - 1]?.min_regen_days ?? 0) > 0,
  );
  const anyOn = SUMMARY_TIERS.some((tier) => tierIsOn(tiers, tier));
  const index = anyOn
    ? await summaryFindingsIndex(
        bucket,
        waits ? new Date(ctx.now.getTime() - SUMMARY_REGEN_DAYS_MAX * DAY_MS) : null,
      )
    : { hashes: new Set<string>(), lastGenerated: new Map<string, string>() };
  const inFlight = anyOn ? await inFlightSummaryHashes(bucket) : new Set<string>();

  const due: { entry: SummaryQueueEntry; newestDate: string | null }[] = [];
  for (const current of pairs) {
    const tier = current.pair.tier;
    const c = countsOf(tier);
    c.eligible += 1;
    if (!tierIsOn(tiers, tier)) {
      c.tier_off += 1;
      continue;
    }
    if (index.hashes.has(current.hash)) {
      c.unchanged += 1;
      continue;
    }
    if (inFlight.has(current.hash)) {
      c.in_flight += 1;
      continue;
    }
    const wait = current.settings.min_regen_days;
    const last = index.lastGenerated.get(`${current.pair.personKey}|${current.pair.issueId}`);
    if (wait > 0 && last !== undefined && ctx.now.getTime() - Date.parse(last) < wait * DAY_MS) {
      c.skipped_regen += 1;
      continue;
    }
    let estimated: number;
    try {
      estimated = summaryRequestOf(current).estimatedPromptTokens;
    } catch (error) {
      if (error instanceof PromptTooLargeError) {
        c.too_large += 1;
        continue;
      }
      throw error;
    }
    c.due += 1;
    due.push({
      entry: {
        input_hash: current.hash,
        person_key: current.pair.personKey,
        issue_id: current.pair.issueId,
        tier,
        est_input_tokens: estimated,
        enqueued_at: ctx.now.toISOString(),
      },
      newestDate: current.items[0]?.date ?? null,
    });
  }
  const queue = due
    .sort((a, b) =>
      compareDue(
        { tier: a.entry.tier, newestDate: a.newestDate, inputHash: a.entry.input_hash },
        { tier: b.entry.tier, newestDate: b.newestDate, inputHash: b.entry.input_hash },
      ),
    )
    .map((d) => d.entry);
  const report: DueReport = {
    created_at: ctx.now.toISOString(),
    enabled: tiers.enabled,
    tiers_version: tiers.version,
    tiers: {
      '1': countsOf(1),
      '2': countsOf(2),
      '3': countsOf(3),
      '4': countsOf(4),
    },
  };
  if (!bucket.dryRun) {
    await writeSummaryQueue(bucket, queue);
    await bucket.putJson(
      summaryReportKey(dueRunId(ctx.runId), 'due.json'),
      report,
      DueReportSchema,
    );
  }
  for (const tier of SUMMARY_TIERS) {
    log.info('summaries_due.tier', { tier, ...countsOf(tier) });
  }
  const lines = [
    `${bucket.dryRun ? 'summaries-due dry run' : 'summaries-due'}: enabled ${String(tiers.enabled)}`,
    ...SUMMARY_TIERS.map((tier) => {
      const c = countsOf(tier);
      return `tier ${String(tier)}: eligible ${String(c.eligible)}, unchanged ${String(c.unchanged)}, in flight ${String(c.in_flight)}, due ${String(c.due)}, waiting ${String(c.skipped_regen)}, off ${String(c.tier_off)}, too large ${String(c.too_large)}`;
    }),
  ];
  return { report, queue, lines };
}

export const SUMMARIES_DUE_USAGE = 'summaries-due [--dry-run]';

/** `summaries-due`: the daily due check, before `ai-submit --kind summary`. */
export function summariesDueCommand(
  deps: {
    readonly source?: (ctx: RunContext) => Promise<MeasureSource>;
    readonly print?: (line: string) => void;
  } = {},
): Command {
  return {
    name: 'summaries-due',
    usage: SUMMARIES_DUE_USAGE,
    description: 'Queue the position summaries whose inputs changed, top tier first.',
    needsFetcher: () => false,
    async run(ctx, args) {
      if (args.states !== null || args.flags.size > 0) {
        ctx.log.error('cli.usage', {
          command: 'summaries-due',
          usage: `pnpm run pipeline ${SUMMARIES_DUE_USAGE}`,
        });
        return 2;
      }
      const print = deps.print ?? ((line: string) => process.stdout.write(`${line}\n`));
      const result = await runSummariesDue(ctx, { source: deps.source ?? loadMeasureSource });
      for (const line of result.lines) print(line);
      return 0;
    },
  };
}
