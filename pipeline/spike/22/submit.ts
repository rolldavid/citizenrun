// `spike-labels --part submit` (PIPE-spike-labels steps 3 to 5): the token counts, the screen,
// half one with the label cache on, each half's pass B, and half two with the cache off at least a
// day later. One call does each step whose turn has come and records its time in `plan.json`.
// Without the key it logs `ai.skipped` and writes nothing (D-578).
import { estimateTokens, screenFixedBlock, screenUserText } from '@citizenrun/ai';
import type { AiClient, AiRequest } from '@citizenrun/ai';
import { listOpenMarkers } from '../../extract/batch-files.ts';
import { requireAiBudget, requireLabelsBudget, skipWithoutKey } from '../../extract/commands.ts';
import { EnvError } from '../../env.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  enqueueLabels,
  labelQueueKey,
  readLabelQueue,
  runLabelSubmit,
} from '../../records/label-queue.ts';
import type { LabelQueueEntry } from '../../records/label-queue.ts';
import { TokenCountsSchema } from './measurements.ts';
import type { TokenCounts } from './measurements.ts';
import { SPIKE_SEEDS, byKey, seededShuffle } from './random.ts';
import {
  loadSpikeRubric,
  newestOpenPlan,
  openRuns,
  readVersions,
  spikeResolver,
  writePlan,
} from './resolver.ts';
import type { SpikePlan, VersionRow } from './resolver.ts';

export const TOKEN_TEXTS = 100;
export const HALF_TWO_AFTER_MS = 24 * 60 * 60 * 1000;
export const TOKEN_COUNTS_FILE = 'token-counts.json';
const EST_MAX = 60_000;

export type SubmitDeps = {
  readonly aiFor: (ctx: RunContext) => AiClient | null;
  readonly runId?: string;
};

/** A request's estimated input tokens from its characters, as every spike entry is estimated. */
export function estimate(chars: number): number {
  return Math.min(EST_MAX, Math.max(1, estimateTokens(chars)));
}

function partEntries(
  versions: readonly VersionRow[],
  fixedChars: number,
  now: string,
): LabelQueueEntry[] {
  return versions.flatMap((v) =>
    v.parts.map((part): LabelQueueEntry => ({
      kind: 'label_a',
      text_sha256: part.text_sha256,
      body: v.body,
      version_key: v.version_key,
      items: null,
      page_url: null,
      last_vote_on: v.last_vote_on,
      est_input_tokens: estimate(fixedChars + part.chars),
      attempt: 1,
      enqueued_at: now,
    })),
  );
}

/** The pass B and retry entries of a half's texts now in the queue. */
function followUps(
  queue: readonly LabelQueueEntry[],
  texts: ReadonlySet<string>,
): LabelQueueEntry[] {
  return queue.filter(
    (e) =>
      e.kind !== 'issue_screen' &&
      texts.has(e.text_sha256) &&
      (e.kind === 'label_b' || e.attempt === 2),
  );
}

function textsOf(versions: readonly VersionRow[], keys: readonly string[]): Set<string> {
  const wanted = new Set(keys);
  return new Set(
    versions
      .filter((v) => wanted.has(v.version_key))
      .flatMap((v) => v.parts.map((p) => p.text_sha256)),
  );
}

/** The free counts of step 5: the fixed block, and the first part of 100 drawn versions. */
async function countTokens(
  ctx: RunContext,
  ai: AiClient,
  versions: readonly VersionRow[],
  plan: SpikePlan,
  build: (entry: LabelQueueEntry) => Promise<AiRequest | null>,
  fixedBlock: string,
): Promise<TokenCounts> {
  const fixedRequest: AiRequest = {
    system: fixedBlock,
    content: [{ type: 'text', text: 'x' }],
    maxTokens: 2500,
    outputSchema: null,
    estimatedPromptTokens: estimateTokens(fixedBlock.length + 1),
    cacheSystem: false,
  };
  const fixed = await ai.countTokens(fixedRequest, { key: 'spike22-fixed-block' });
  const keys = [...plan.halves.one, ...plan.halves.two].sort(byKey);
  const drawn = seededShuffle(keys, SPIKE_SEEDS.tokenTexts).slice(0, TOKEN_TEXTS);
  const byKeyVersion = new Map(versions.map((v) => [v.version_key, v]));
  const texts: TokenCounts['texts'] = [];
  for (const key of drawn) {
    const version = byKeyVersion.get(key);
    const part = version?.parts[0];
    if (version === undefined || part === undefined) continue;
    const request = await build(
      partEntries(
        [{ ...version, parts: [part] }],
        fixedBlock.length,
        ctx.now.toISOString(),
      )[0] as LabelQueueEntry,
    );
    if (request === null) continue;
    const counted = await ai.countTokens(request, {
      key: `spike22-${part.text_sha256.slice(0, 40)}`,
    });
    texts.push({
      version_key: key,
      chars: part.chars,
      estimated: request.estimatedPromptTokens,
      counted: counted.inputTokens,
    });
  }
  return {
    fixed_block: {
      chars: fixedBlock.length,
      estimated: fixedRequest.estimatedPromptTokens,
      counted: fixed.inputTokens,
    },
    texts,
  };
}

export type SubmitStep =
  'counts' | 'screen' | 'half_one' | 'pass_b_one' | 'pass_b_two' | 'half_two';

/**
 * The steps due now for a plan, in order (the dry run prints these). A reported plan takes only
 * pass B, which `--part requeue-b` queues again after a change to pass B's prompt.
 */
export function dueSteps(
  plan: SpikePlan,
  now: Date,
  followUpsOf: { one: number; two: number },
): SubmitStep[] {
  if (plan.status === 'reported') {
    const steps: SubmitStep[] = [];
    if (plan.half_one_submitted_at !== null && followUpsOf.one > 0) steps.push('pass_b_one');
    if (plan.half_two_submitted_at !== null && followUpsOf.two > 0) steps.push('pass_b_two');
    return steps;
  }
  const steps: SubmitStep[] = [];
  if (plan.counts_made_at === null) steps.push('counts');
  if (plan.screen_submitted_at === null) steps.push('screen');
  if (plan.half_one_submitted_at === null) steps.push('half_one');
  if (plan.half_one_submitted_at !== null && followUpsOf.one > 0) steps.push('pass_b_one');
  if (plan.half_two_submitted_at !== null && followUpsOf.two > 0) steps.push('pass_b_two');
  if (
    plan.half_two_submitted_at === null &&
    plan.half_one_submitted_at !== null &&
    Date.parse(plan.half_one_submitted_at) + HALF_TWO_AFTER_MS <= now.getTime()
  ) {
    steps.push('half_two');
  }
  return steps;
}

function budgets(ctx: RunContext): { budgetUsd: number; labelsBudgetUsd: number } | 2 {
  try {
    return { budgetUsd: requireAiBudget(ctx.env), labelsBudgetUsd: requireLabelsBudget(ctx.env) };
  } catch (error) {
    if (error instanceof EnvError) {
      ctx.log.error('env.invalid', { variables: [...error.variables] });
      return 2;
    }
    throw error;
  }
}

export async function runSpikeSubmit(ctx: RunContext, deps: SubmitDeps): Promise<number> {
  if (skipWithoutKey(ctx, 'spike-labels --part submit')) return 0;
  const money = budgets(ctx);
  if (money === 2) return 2;
  const ai = deps.aiFor(ctx);
  if (ai === null) throw new Error('no AI client although the key is set');
  let plan = await newestOpenPlan(ctx.bucket, deps.runId);
  if (plan === null) {
    ctx.log.error('spike_labels.no_plan', { runId: deps.runId ?? null });
    return 1;
  }
  const rubric = await loadSpikeRubric();
  const versions = await readVersions(ctx.bucket, plan.run_id);
  const runs = await openRuns(ctx.bucket, [plan]);
  const resolve = spikeResolver(ctx.bucket, runs, rubric);
  const now = ctx.now.toISOString();
  const fixedChars = rubric.fixedBlock.length;
  const halfOneTexts = textsOf(versions, plan.halves.one);
  const halfTwoTexts = textsOf(versions, plan.halves.two);
  const queue = await readLabelQueue(ctx.bucket);
  const due = dueSteps(plan, ctx.now, {
    one: followUps(queue, halfOneTexts).length,
    two: followUps(queue, halfTwoTexts).length,
  });
  if (plan.status === 'reported' && due.length === 0) {
    // A reported run submits only pass B entries queued again; with none it has nothing to do.
    ctx.log.error('spike_labels.no_plan', { runId: plan.run_id });
    return 1;
  }
  if (ctx.bucket.dryRun) {
    ctx.log.info('spike_labels.due', { runId: plan.run_id, steps: due });
    return 0;
  }

  const save = async (next: SpikePlan) => {
    plan = next;
    await writePlan(ctx.bucket, next);
  };
  let exitCode = 0;
  let submits = 0;
  const submit = async (cache: boolean, keys: ReadonlySet<string>) => {
    // Each submit writes its own ledger object, named by the run id: a second submit in the same
    // call (pass B of both halves, or one half's pass B with half two) takes a suffixed id.
    submits += 1;
    const submitCtx = submits === 1 ? ctx : { ...ctx, runId: `${ctx.runId}-${String(submits)}` };
    const report = await runLabelSubmit(submitCtx, {
      ai,
      ...money,
      cache,
      resolve,
      vocabulary: rubric.vocabulary,
      select: (sorted) => sorted.filter((e) => keys.has(labelQueueKey(e))),
      workflow: 'spike-labels',
    });
    if (report.exitCode !== 0) exitCode = 1;
    return report.exitCode === 0 && report.stopped === null;
  };

  if (due.includes('counts')) {
    const counts = await countTokens(
      ctx,
      ai,
      versions,
      plan,
      async (entry) => (await resolve(entry, false))?.request ?? null,
      rubric.fixedBlock,
    );
    await ctx.bucket.putJson(
      bucketKeys.spikeReport(plan.run_id, TOKEN_COUNTS_FILE),
      counts,
      TokenCountsSchema,
    );
    await save({ ...plan, counts_made_at: now });
  }

  if (due.includes('half_one')) {
    const screenEntries: LabelQueueEntry[] = [...runs.screens.values()].map((screen) => ({
      kind: 'issue_screen',
      text_sha256: screen.textSha256,
      body: 'wa-house',
      version_key: null,
      items: [...screen.items],
      page_url: null,
      last_vote_on: null,
      est_input_tokens: estimate(screenFixedBlock().length + screenUserText(screen.inputs).length),
      attempt: 1,
      enqueued_at: now,
    }));
    const halfOne = partEntries(
      versions.filter((v) => plan?.halves.one.includes(v.version_key)),
      fixedChars,
      now,
    );
    const entries = [...(plan.screen_submitted_at === null ? screenEntries : []), ...halfOne];
    await enqueueLabels(ctx.bucket, entries);
    if (await submit(true, new Set(entries.map(labelQueueKey)))) {
      await save({
        ...plan,
        screen_submitted_at: plan.screen_submitted_at ?? now,
        half_one_submitted_at: now,
      });
    }
  }

  const passB = async (texts: ReadonlySet<string>, cache: boolean) => {
    const entries = followUps(await readLabelQueue(ctx.bucket), texts);
    if (entries.length > 0) await submit(cache, new Set(entries.map(labelQueueKey)));
  };
  if (due.includes('pass_b_one')) await passB(halfOneTexts, true);
  if (due.includes('pass_b_two')) await passB(halfTwoTexts, false);

  if (due.includes('half_two')) {
    const halfTwo = partEntries(
      versions.filter((v) => plan?.halves.two.includes(v.version_key)),
      fixedChars,
      now,
    );
    await enqueueLabels(ctx.bucket, halfTwo);
    if (await submit(false, new Set(halfTwo.map(labelQueueKey)))) {
      await save({ ...plan, half_two_submitted_at: now });
    }
  }

  if (due.length === 0) {
    const open = await listOpenMarkers(ctx.bucket);
    const halfOneAt =
      plan.half_one_submitted_at === null ? null : Date.parse(plan.half_one_submitted_at);
    ctx.log.info('spike_labels.waiting', {
      runId: plan.run_id,
      openBatches: open.length,
      hoursUntilHalfTwo:
        plan.half_two_submitted_at !== null || halfOneAt === null
          ? null
          : Math.max(0, Math.ceil((halfOneAt + HALF_TWO_AFTER_MS - ctx.now.getTime()) / 3_600_000)),
    });
  }
  ctx.log.info('spike_labels.submit', { runId: plan.run_id, steps: due, exitCode });
  return exitCode;
}
