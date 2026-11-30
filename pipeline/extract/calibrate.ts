// `ai-calibrate --pages <n>` (PIPE-ai-calibration, D-100 row 15): pilot-state pages through the
// batch flow, then the median and 95th percentile of their tokens, over several runs.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AiClient } from '@citizenrun/ai';
import { IsoInstantSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { listOpenMarkers, readBatchResults, readPageManifest } from './batch-files.ts';
import type { ManifestItem } from './batch-files.ts';
import { compareQueue, mergeIncoming, mergedQueue, queueKey, readQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';
import { runSubmit } from './submit.ts';

/** D-100 row 15: a sample of pilot-state pages (D-080) for one measurement, not a coverage list. */
export const CALIBRATION_STATES = ['NC', 'WA', 'TX', 'LA', 'VA'] as const;
/** The pages of the hand check of field accuracy. */
export const LABELLED_PAGES = 40;
export const MAX_CALIBRATION_PAGES = 1000;

const BatchIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);

export const CalibrationPointerSchema = z.strictObject({
  batch_ids: z.array(z.string()).min(1),
  run_id: z.string(),
  submitted_at: IsoInstantSchema,
  pages: z.int().min(1),
  reported_at: IsoInstantSchema.nullable(),
});
export type CalibrationPointer = z.infer<typeof CalibrationPointerSchema>;

const TokenFiguresSchema = z.strictObject({ median: z.int().min(0), p95: z.int().min(0) });

/** `reports/calibration/<first batch id>.json`; the figures are null when no item succeeded. */
export const CalibrationReportSchema = z.strictObject({
  batch_ids: z.array(BatchIdSchema).min(1),
  measured_at: IsoInstantSchema,
  pages: z.int().min(1),
  succeeded: z.int().min(0),
  input_tokens: TokenFiguresSchema.nullable(),
  output_tokens: TokenFiguresSchema.nullable(),
  truncated: z.int().min(0),
  refused: z.int().min(0),
  labelled_subset: z
    .array(
      z.strictObject({
        text_sha256: z.string().regex(/^[0-9a-f]{64}$/),
        url: SafeUrlSchema,
        findings_key: z.string().min(1).max(200),
      }),
    )
    .max(LABELLED_PAGES),
});
export type CalibrationReport = z.infer<typeof CalibrationReportSchema>;

/** `packages/ai/pricing.ts` no longer holds exactly one line for each constant. */
export class PricingFileChanged extends Error {
  override readonly name = 'PricingFileChanged';

  constructor(constant: string) {
    super(`packages/ai/pricing.ts does not hold exactly one ${constant} line`);
  }
}

/**
 * Pass A text entries of the pilot states: the first ceil(pages / 5) of each state in queue
 * order, then the rest of those states in queue order; at most `pages`, in that order.
 */
export function selectCalibration(
  queue: readonly QueueEntry[],
  pages: number,
): readonly QueueEntry[] {
  const states: readonly string[] = CALIBRATION_STATES;
  const eligible = queue
    .filter((e) => e.pass === 'A' && e.content === 'text' && states.includes(e.state))
    .sort(compareQueue);
  const perState = Math.ceil(pages / CALIBRATION_STATES.length);
  const chosen: QueueEntry[] = [];
  const taken = new Set<string>();
  for (const state of CALIBRATION_STATES) {
    for (const entry of eligible.filter((e) => e.state === state).slice(0, perState)) {
      chosen.push(entry);
      taken.add(queueKey(entry));
    }
  }
  for (const entry of eligible) {
    if (!taken.has(queueKey(entry))) {
      chosen.push(entry);
    }
  }
  return chosen.slice(0, pages);
}

/** The nearest-rank percentile of an ascending list: sorted[ceil(p × n) − 1]. */
export function nearestRank(sorted: readonly number[], p: number): number {
  if (sorted.length === 0 || !(p > 0 && p <= 1)) {
    throw new RangeError('nearest rank needs a value and a percentile in (0, 1]');
  }
  // The small epsilon keeps 0.95 × 20 at rank 19 despite binary fractions.
  const rank = Math.max(1, Math.ceil(p * sorted.length - 1e-9));
  const value = sorted[rank - 1];
  if (value === undefined) {
    throw new RangeError('nearest rank out of range');
  }
  return value;
}

function figures(values: number[]): { median: number; p95: number } | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return { median: nearestRank(sorted, 0.5), p95: nearestRank(sorted, 0.95) };
}

const PRICING_FILE = ['packages', 'ai', 'pricing.ts'] as const;

function replaceConstant(source: string, constant: string, value: number): string {
  const pattern = new RegExp(
    `^(export const ${constant}: number \\| null = )(null|\\d+)(;.*)$`,
    'gm',
  );
  const matches = source.match(pattern);
  if (matches?.length !== 1) {
    throw new PricingFileChanged(constant);
  }
  return source.replace(pattern, (_line, head: string, _old: string, tail: string) => {
    return `${head}${String(value)}${tail}`;
  });
}

/** Writes the two measured constants into `<repoRoot>/packages/ai/pricing.ts` and nothing else. */
export async function writePricingConstants(
  repoRoot: string,
  values: { readonly inputP95: number; readonly outputP95: number },
): Promise<void> {
  for (const value of [values.inputP95, values.outputP95]) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError('a token figure is a non-negative integer');
    }
  }
  const path = join(repoRoot, ...PRICING_FILE);
  const source = await readFile(path, 'utf8');
  const withInput = replaceConstant(source, 'EXPECTED_INPUT_TOKENS_P95', values.inputP95);
  const withBoth = replaceConstant(withInput, 'EXPECTED_OUTPUT_TOKENS_P95', values.outputP95);
  await writeFile(path, withBoth);
}

export type CalibrateResult = {
  readonly phase: 'submitted' | 'waiting' | 'reported' | 'no_pages';
  readonly exitCode: 0 | 1;
};

async function submitCalibration(
  ctx: RunContext,
  deps: { readonly ai: AiClient; readonly budgetUsd: number; readonly pages: number },
): Promise<CalibrateResult> {
  let queue: QueueEntry[];
  if (ctx.bucket.dryRun) {
    queue = (await mergedQueue(ctx.bucket, ctx.log)).queue;
  } else {
    await mergeIncoming(ctx.bucket, ctx.log);
    queue = await readQueue(ctx.bucket);
  }
  const selection = selectCalibration(queue, deps.pages);
  if (selection.length === 0) {
    ctx.log.error('ai_calibrate.no_pages', { pages: deps.pages });
    return { phase: 'no_pages', exitCode: 1 };
  }
  const order = new Map(selection.map((entry, index) => [queueKey(entry), index]));
  const report = await runSubmit(ctx, {
    ai: deps.ai,
    budgetUsd: deps.budgetUsd,
    purpose: 'calibration',
    // The queue after submit's own merge, in the selection's order.
    select: (queue) =>
      queue
        .filter((entry) => order.has(queueKey(entry)))
        .sort((a, b) => (order.get(queueKey(a)) ?? 0) - (order.get(queueKey(b)) ?? 0)),
  });
  if (report.batches.length > 0) {
    const pointer: CalibrationPointer = {
      batch_ids: [...report.batches],
      run_id: ctx.runId,
      submitted_at: ctx.now.toISOString(),
      pages: report.reserved,
      reported_at: null,
    };
    await ctx.bucket.putJson(bucketKeys.calibrationPointer(), pointer, CalibrationPointerSchema);
  }
  ctx.log.info('ai_calibrate.submitted', {
    selected: selection.length,
    pages: report.reserved,
    batches: report.batches.length,
    stopped: report.stopped,
  });
  return { phase: 'submitted', exitCode: report.exitCode };
}

async function reportCalibration(
  ctx: RunContext,
  pointer: CalibrationPointer,
  repoRoot: string,
): Promise<CalibrateResult> {
  const { bucket, log } = ctx;
  const items: ManifestItem[] = [];
  const inputTokens: number[] = [];
  const outputTokens: number[] = [];
  let succeeded = 0;
  let truncated = 0;
  let refused = 0;
  for (const batchId of pointer.batch_ids) {
    const manifest = await readPageManifest(bucket, bucketKeys.aiBatchManifest(batchId));
    const results = await readBatchResults(bucket, batchId);
    if (manifest === null || results === null) {
      log.error('ai_calibrate.results_missing', {
        batchId,
        manifest: manifest !== null,
        results: results !== null,
      });
      return { phase: 'reported', exitCode: 1 };
    }
    items.push(...manifest.items);
    for (const line of results) {
      if (line.type !== 'succeeded') {
        continue;
      }
      succeeded += 1;
      const usage = line.outcome.usage;
      inputTokens.push(
        usage.inputTokens +
          usage.cacheWrite5mTokens +
          usage.cacheWrite1hTokens +
          usage.cacheReadTokens,
      );
      outputTokens.push(usage.outputTokens);
      if (line.outcome.kind === 'max_tokens') truncated += 1;
      if (line.outcome.kind === 'refusal') refused += 1;
    }
  }
  const input = figures(inputTokens);
  const output = figures(outputTokens);
  const firstBatch = pointer.batch_ids[0] ?? '';
  const report: CalibrationReport = {
    batch_ids: pointer.batch_ids,
    measured_at: ctx.now.toISOString(),
    pages: pointer.pages,
    succeeded,
    input_tokens: input,
    output_tokens: output,
    truncated,
    refused,
    labelled_subset: items.slice(0, LABELLED_PAGES).map((item) => ({
      text_sha256: item.text_sha256,
      url: item.entry.url,
      findings_key: bucketKeys.findings(item.text_sha256, item.pass),
    })),
  };
  await bucket.putJson(bucketKeys.calibrationReport(firstBatch), report, CalibrationReportSchema);
  // A dry run writes nothing, the pricing file included; with no succeeded item there is no figure.
  if (input !== null && output !== null && !bucket.dryRun) {
    await writePricingConstants(repoRoot, { inputP95: input.p95, outputP95: output.p95 });
  }
  await bucket.putJson(
    bucketKeys.calibrationPointer(),
    { ...pointer, reported_at: ctx.now.toISOString() },
    CalibrationPointerSchema,
  );
  log.info('ai_calibrate.report', {
    succeeded,
    inputMedian: input?.median ?? null,
    inputP95: input?.p95 ?? null,
    outputMedian: output?.median ?? null,
    outputP95: output?.p95 ?? null,
  });
  if (input === null) {
    log.error('ai_calibrate.no_results', { batches: pointer.batch_ids.length });
    return { phase: 'reported', exitCode: 1 };
  }
  return { phase: 'reported', exitCode: 0 };
}

/**
 * One step of a calibration: submit when none is running, wait while its batches are open, and
 * report once collect has processed them (PIPE-ai-calibration "Runs and records").
 */
export async function runCalibrate(
  ctx: RunContext,
  deps: {
    readonly ai: AiClient;
    readonly budgetUsd: number;
    readonly pages: number;
    readonly repoRoot: string;
  },
): Promise<CalibrateResult> {
  const pointer = await ctx.bucket.getJson(
    bucketKeys.calibrationPointer(),
    CalibrationPointerSchema,
  );
  if (pointer === null || pointer.reported_at !== null) {
    return submitCalibration(ctx, deps);
  }
  const open = new Set(await listOpenMarkers(ctx.bucket));
  const waiting = pointer.batch_ids.filter((id) => open.has(id)).length;
  if (waiting > 0) {
    ctx.log.info('ai_calibrate.waiting', { batches: pointer.batch_ids.length, open: waiting });
    return { phase: 'waiting', exitCode: 0 };
  }
  return reportCalibration(ctx, pointer, deps.repoRoot);
}
