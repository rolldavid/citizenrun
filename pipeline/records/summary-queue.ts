// The position summary queue and its submit (PIPE-ai-summary, D-943): the due pairs wait in
// `pipeline-state/ai/summaries-queue.ndjson.gz`, apart from the page and labels queues, so a summary
// never displaces a page or a label. `ai-submit --kind summary` walks the queue in its order (tier
// ascending, then the newest item, then the hash), rebuilds each pair's request from the newest
// records build outputs, reserves its worst case on the `summaries` line and writes each batch's
// manifest before the batch exists (D-284). A refusal on the line writes `summaries-stopped.json`
// and stops only the summary submissions (D-283). Logs carry counts only.
import {
  AI_MODEL,
  LedgerSession,
  PromptTooLargeError,
  ProviderError,
  SUMMARY_PROMPT_VERSION,
  SummaryItemSchema,
  UsageLimitError,
  buildSummaryRequest,
  monthState,
  shareMicroUsd,
  summaryCustomId,
  summaryReservationMicroUsd,
  toMessageParams,
} from '@citizenrun/ai';
import type {
  AiBatchItem,
  AiClient,
  AiRequest,
  SummaryItem,
  SummaryTierNumber,
} from '@citizenrun/ai';
import { IsoInstantSchema, newId } from '@citizenrun/shared';
import { z } from 'zod';
import {
  labelsCapOf,
  ledgerMonth,
  readLedgerObjects,
  readSummariesStopped,
  writeLedgerObject,
  writeMonthTotal,
  writeStopped,
  writeSummariesStopped,
} from '../extract/ledger.ts';
import { PipelinePoolContext } from '../extract/pool-state.ts';
import { groupBatches } from '../extract/submit.ts';
import { appendAll } from '../lib/arrays.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import type { MeasureSource } from './summary-measure.ts';
import { inputHash, summaryItems, summaryPairs } from './summary-inputs.ts';
import type { SummaryPair } from './summary-inputs.ts';
import { tierIsOn, tierSettingsOf } from './summary-tiers.ts';
import type { TierSettings } from './summary-tiers.ts';

/** `pipeline-state/ai/summaries-queue.ndjson.gz` (PIPE-bucket-layout). */
export const SUMMARY_QUEUE_KEY = 'pipeline-state/ai/summaries-queue.ndjson.gz';

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const TierSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);

/** One due pair of the summaries queue (PIPE-ai-summary step 4). */
export const SummaryQueueEntrySchema = z.strictObject({
  input_hash: Hex64,
  person_key: z.string().min(1).max(200),
  issue_id: z.string().min(1).max(60),
  tier: TierSchema,
  est_input_tokens: z.int().min(0),
  enqueued_at: IsoInstantSchema,
});
export type SummaryQueueEntry = z.infer<typeof SummaryQueueEntrySchema>;

/** What the queue's order reads of a due pair. */
export type DueOrderKey = {
  readonly tier: SummaryTierNumber;
  /** The pair's newest item date; null when no item is dated. */
  readonly newestDate: string | null;
  readonly inputHash: string;
};

/** Tier ascending, then the newest item date descending (undated last), then the hash. */
export function compareDue(a: DueOrderKey, b: DueOrderKey): number {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.newestDate !== b.newestDate) {
    if (a.newestDate === null) return 1;
    if (b.newestDate === null) return -1;
    return a.newestDate < b.newestDate ? 1 : -1;
  }
  return a.inputHash < b.inputHash ? -1 : a.inputHash > b.inputHash ? 1 : 0;
}

/** The queue in its stored order; an absent file is an empty queue. */
export async function readSummaryQueue(bucket: DataBucket): Promise<SummaryQueueEntry[]> {
  const found = await bucket.getStream(SUMMARY_QUEUE_KEY);
  if (found === null) return [];
  const entries: SummaryQueueEntry[] = [];
  for await (const entry of readNdjsonGz(found.body, SummaryQueueEntrySchema)) {
    entries.push(entry);
  }
  return entries;
}

/** Writes the queue in the given order (the due check's), each entry validated first. */
export async function writeSummaryQueue(
  bucket: DataBucket,
  entries: readonly SummaryQueueEntry[],
): Promise<void> {
  await bucket.putBytes(
    SUMMARY_QUEUE_KEY,
    encodeNdjsonGz(entries.map((entry) => SummaryQueueEntrySchema.parse(entry))),
    'application/gzip',
  );
}

/** One request of a summary batch: the pair, the items it sent and their record keys. */
export const SummaryManifestItemSchema = z
  .strictObject({
    custom_id: z.string().regex(/^P[0-9a-f]{40}$/),
    kind: z.literal('position_summary'),
    input_hash: Hex64,
    person_key: z.string().min(1).max(200),
    issue_id: z.string().min(1).max(60),
    tier: TierSchema,
    max_sentences: z.int().min(1).max(4),
    items: z.array(SummaryItemSchema).min(1),
    /** Item id (`i<n>`) to the item's record key (L-record-keys). */
    record_keys: z.record(z.string(), z.string().min(1)),
    entry: SummaryQueueEntrySchema,
    reserved_micro_usd: z.int().min(0),
  })
  .refine((item) => item.custom_id === `P${item.input_hash.slice(0, 40)}`, {
    message: 'the custom id is P and the first 40 hex of the input hash',
    path: ['custom_id'],
  })
  .refine((item) => item.items.every((i) => item.record_keys[i.id] !== undefined), {
    message: 'every item has its record key',
    path: ['record_keys'],
  });
export type SummaryManifestItem = z.infer<typeof SummaryManifestItemSchema>;

/** A summary batch's manifest (`purpose: 'summaries'`), written before its batch exists (D-284). */
export const SummaryManifestSchema = z.strictObject({
  run_id: z.string().regex(/^[A-Za-z0-9-]{1,60}$/),
  created_at: IsoInstantSchema,
  purpose: z.literal('summaries'),
  model: z.string().min(1).max(100),
  prompt_version: z.literal(SUMMARY_PROMPT_VERSION),
  tiers_version: z.string().min(1).max(40),
  batch_id: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,100}$/)
    .nullable(),
  items: z.array(SummaryManifestItemSchema).min(1).max(10_000),
});
export type SummaryManifest = z.infer<typeof SummaryManifestSchema>;

/** The open marker of a summary batch: the shape of the other batches' markers. */
export const SummaryOpenMarkerSchema = z.strictObject({
  batch_id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  created_at: IsoInstantSchema,
  purpose: z.literal('summaries'),
  items: z.int().min(1).max(10_000),
});

/**
 * The input hashes of every summary request in flight: in a batch with an open marker or in a
 * pending manifest. The due check never queues them again before collect has written their
 * findings.
 */
export async function inFlightSummaryHashes(bucket: DataBucket): Promise<ReadonlySet<string>> {
  const keys: string[] = [];
  const openPrefix = bucketKeys.aiBatchOpenPrefix();
  for await (const info of bucket.list(openPrefix)) {
    const name = info.key.slice(openPrefix.length);
    if (name.endsWith('.json') && !name.includes('/')) {
      keys.push(bucketKeys.aiBatchManifest(name.slice(0, -'.json'.length)));
    }
  }
  for await (const info of bucket.list(bucketKeys.aiBatchPendingPrefix())) {
    if (info.key.endsWith('/manifest.json')) keys.push(info.key);
  }
  const hashes = new Set<string>();
  for (const key of keys) {
    const parsed = SummaryManifestSchema.safeParse(await bucket.getJson(key, z.unknown()));
    if (!parsed.success) continue;
    for (const item of parsed.data.items) hashes.add(item.input_hash);
  }
  return hashes;
}

/** A pair of the newest records build outputs with its request items, hash and topic name. */
export type CurrentPair = {
  readonly pair: SummaryPair;
  readonly settings: TierSettings;
  readonly items: readonly SummaryItem[];
  readonly recordKeys: ReadonlyMap<string, string>;
  readonly hash: string;
  readonly topicName: string;
};

/**
 * Every eligible pair of the source (PIPE-ai-summary steps 1 to 3) with a topic name, its items at
 * its tier's max_items and its input hash, in person key, then issue id order.
 */
export function currentPairs(source: MeasureSource): CurrentPair[] {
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
    return [
      {
        pair,
        settings,
        items,
        recordKeys,
        hash: inputHash(pair, items, source.tiers),
        topicName,
      },
    ];
  });
}

/** The pair's request: the topic, its items and its tier's limits. */
export function summaryRequestOf(pair: CurrentPair): AiRequest {
  return buildSummaryRequest({ topicName: pair.topicName, items: pair.items, tier: pair.settings });
}

export type SummarySubmitDeps = {
  readonly ai: AiClient;
  readonly budgetUsd: number;
  readonly summariesBudgetUsd: number;
  /** The newest records build outputs and the repository's files; read only when the queue holds an entry. */
  readonly source: (ctx: RunContext) => Promise<MeasureSource>;
};

export type SummarySubmitReport = {
  readonly reserved: number;
  readonly batches: readonly string[];
  /** Entries left out: a hash no longer current, a tier now off, a request over the token guard. */
  readonly dropped: number;
  readonly stopped: 'workspace_limit' | 'share_exhausted' | 'summaries_exhausted' | null;
  readonly exitCode: 0 | 1;
};

type ReservedSummary = {
  readonly entry: SummaryQueueEntry;
  readonly current: CurrentPair;
  readonly request: AiRequest;
  readonly customId: string;
  readonly microUsd: number;
  readonly bytes: number;
  readonly reservationId: string;
};

/**
 * The run id of the summaries ledger object and pending manifests: the page and label submits of
 * the same job run under the same PIPELINE_RUN_ID, and a ledger object is never rewritten.
 */
export function summaryRunId(runId: string): string {
  return `${runId}-summaries`;
}

function sum(items: readonly ReservedSummary[]): number {
  return items.reduce((total, item) => total + item.microUsd, 0);
}

/**
 * `ai-submit --kind summary` (PIPE-ai-summary): the two stopped files, the queue, the month's state
 * of the pipeline share and the `summaries` line, the reservation walk in queue order, the batches
 * with their manifests and markers, the stopped file, the ledger object, the month totals last. A
 * dry-run bucket stops after the walk.
 */
export async function runSummarySubmit(
  ctx: RunContext,
  deps: SummarySubmitDeps,
): Promise<SummarySubmitReport> {
  const { bucket, log } = ctx;
  const month = ledgerMonth(ctx.now);
  const runId = summaryRunId(ctx.runId);
  const objects = await readLedgerObjects(bucket, month);
  const capMicroUsd = shareMicroUsd(deps.budgetUsd);
  const poolCtx = await PipelinePoolContext.open({
    ctx,
    ai: deps.ai,
    month,
    totalCapMicroUsd: capMicroUsd,
    ledgerObjects: objects,
    workflow: 'ai-submit',
    runIdPrefix: runId,
  });
  const pipelineStopped = await poolCtx.checkStoppedOnStart();
  if (pipelineStopped !== null) {
    log.info('summary_submit.stopped', { reason: pipelineStopped });
    return { reserved: 0, batches: [], dropped: 0, stopped: pipelineStopped, exitCode: 0 };
  }
  const summariesStopped = await readSummariesStopped(bucket, month);
  if (summariesStopped !== null) {
    log.info('summary_submit.stopped', { reason: summariesStopped.reason });
    return { reserved: 0, batches: [], dropped: 0, stopped: summariesStopped.reason, exitCode: 0 };
  }
  const queueEntries = await readSummaryQueue(bucket);
  if (queueEntries.length === 0) {
    log.info('summary_submit.done', { entries: 0, reserved: 0, batches: 0, stopped: null });
    return { reserved: 0, batches: [], dropped: 0, stopped: null, exitCode: 0 };
  }

  const source = await deps.source(ctx);
  const byHash = new Map(currentPairs(source).map((pair) => [pair.hash, pair]));
  const summariesCap = shareMicroUsd(deps.summariesBudgetUsd);
  const session = new LedgerSession({
    runId,
    workflow: 'ai-submit',
    now: ctx.now,
    capMicroUsd,
    state: monthState(objects),
    labelsCapMicroUsd: labelsCapOf(ctx.env),
    labelsState: monthState(objects, 'labels'),
    summariesCapMicroUsd: summariesCap,
    summariesState: monthState(objects, 'summaries'),
    newId,
  });

  const queue = new Map(queueEntries.map((entry) => [entry.input_hash, entry]));
  const reserved: ReservedSummary[] = [];
  const removed: string[] = [];
  let stale = 0;
  let tierOff = 0;
  let tooLarge = 0;
  let stopped: SummarySubmitReport['stopped'] = null;
  for (const entry of queueEntries) {
    const current = byHash.get(entry.input_hash);
    if (current === undefined) {
      // The pair's inputs changed since the due check: the next due check queues its new hash.
      removed.push(entry.input_hash);
      stale += 1;
      continue;
    }
    if (!tierIsOn(source.tiers, current.pair.tier)) {
      removed.push(entry.input_hash);
      tierOff += 1;
      continue;
    }
    let request: AiRequest;
    try {
      request = summaryRequestOf(current);
    } catch (error) {
      if (error instanceof PromptTooLargeError) {
        removed.push(entry.input_hash);
        tooLarge += 1;
        continue;
      }
      throw error;
    }
    const customId = summaryCustomId(current.hash);
    const microUsd = summaryReservationMicroUsd(
      current.pair.tier,
      request.estimatedPromptTokens,
      request.maxTokens,
    );
    const reservation = session.reserve(customId, microUsd, 'summaries');
    if (!reservation.ok) {
      stopped = reservation.reason;
      break;
    }
    const line = JSON.stringify({
      custom_id: customId,
      params: toMessageParams(AI_MODEL, request),
    });
    reserved.push({
      entry,
      current,
      request,
      customId,
      microUsd,
      bytes: Buffer.byteLength(line, 'utf8') + 1,
      reservationId: reservation.reservationId,
    });
  }
  const rawGroups = groupBatches(reserved);
  let groups = rawGroups;
  let unplacedMinMicroUsd = 1;
  if (poolCtx.isTwoKeyMode) {
    groups = [];
    for (const rawGroup of rawGroups) {
      const split = poolCtx.splitGroupForKeys(rawGroup);
      appendAll(groups, split.groups);
      if (split.exhausted) {
        const placed = split.groups.reduce((n, g) => n + g.length, 0);
        const unplaced = rawGroup[placed];
        if (unplaced !== undefined)
          unplacedMinMicroUsd = Math.max(unplacedMinMicroUsd, unplaced.microUsd);
        stopped = poolCtx.exhaustedReason();
        break;
      }
    }
  }
  const dropped = stale + tierOff + tooLarge;

  if (bucket.dryRun) {
    const dryReserved = groups.flat();
    log.info('summary_submit.dry_run', {
      entries: queueEntries.length,
      reserved: dryReserved.length,
      batches: groups.length,
      reservedMicroUsd: sum(dryReserved),
      stale,
      tierOff,
      tooLarge,
      stopped,
    });
    return { reserved: dryReserved.length, batches: [], dropped, stopped, exitCode: 0 };
  }

  if (removed.length > 0) {
    for (const hash of removed) queue.delete(hash);
    await writeSummaryQueue(bucket, [...queue.values()]);
  }

  const batches: string[] = [];
  const kept: ReservedSummary[] = [];
  let exitCode: 0 | 1 = 0;
  for (const [index, group] of groups.entries()) {
    const dropLater = () => {
      session.drop(groups.slice(index).flatMap((g) => g.map((item) => item.reservationId)));
    };
    const items: AiBatchItem[] = group.map((item) => ({
      customId: item.customId,
      request: item.request,
    }));
    const manifest: SummaryManifest = {
      run_id: runId,
      created_at: ctx.now.toISOString(),
      purpose: 'summaries',
      model: AI_MODEL,
      prompt_version: SUMMARY_PROMPT_VERSION,
      tiers_version: source.tiers.version,
      batch_id: null,
      items: group.map((item) => ({
        custom_id: item.customId,
        kind: 'position_summary',
        input_hash: item.current.hash,
        person_key: item.current.pair.personKey,
        issue_id: item.current.pair.issueId,
        tier: item.current.pair.tier,
        max_sentences: item.current.settings.max_sentences,
        items: [...item.current.items],
        record_keys: Object.fromEntries(item.current.recordKeys),
        entry: item.entry,
        reserved_micro_usd: item.microUsd,
      })),
    };
    const pendingKey = bucketKeys.aiBatchPendingManifest(runId, index + 1);
    if (poolCtx.isTwoKeyMode) {
      const result = await poolCtx.submitBatch({
        items,
        entries: group.map((item) => ({
          customId: item.customId,
          microUsd: item.microUsd,
          line: 'summaries',
        })),
        writePending: () => bucket.putJson(pendingKey, manifest, SummaryManifestSchema),
        deletePending: () => bucket.delete([pendingKey]),
      });
      if (!result.ok) {
        if (result.kind === 'exhausted') {
          stopped = result.reason;
          if (result.reason === 'workspace_limit') {
            log.warn('summary_submit.workspace_limit', { scope: 'all_keys' });
          }
          break;
        }
        if (result.kind === 'rejected') {
          log.error('summary_submit.batch_rejected', {
            status: result.error.status,
            errorType: result.error.errorType,
            key: result.key,
          });
          exitCode = 1;
          break;
        }
        log.error('summary_submit.batch_unknown', {
          status: result.error.status,
          errorType: result.error.errorType,
          key: result.key,
        });
        exitCode = 1;
        break;
      }
      const { batchId } = result;
      await bucket.putJson(
        bucketKeys.aiBatchManifest(batchId),
        { ...manifest, batch_id: batchId },
        SummaryManifestSchema,
      );
      await bucket.putJson(
        bucketKeys.aiBatchOpen(batchId),
        {
          batch_id: batchId,
          created_at: ctx.now.toISOString(),
          purpose: 'summaries',
          items: group.length,
        },
        SummaryOpenMarkerSchema,
      );
      await bucket.delete([pendingKey]);
      for (const item of group) queue.delete(item.entry.input_hash);
      await writeSummaryQueue(bucket, [...queue.values()]);
      batches.push(batchId);
      appendAll(kept, group);
      continue;
    }
    // D-284: the manifest exists before the batch does.
    await bucket.putJson(pendingKey, manifest, SummaryManifestSchema);
    let batchId: string;
    try {
      ({ batchId } = await deps.ai.createBatch(items));
    } catch (error) {
      if (error instanceof UsageLimitError) {
        // D-283: the workspace limit stops submitting for the month; the batch was not created.
        await writeStopped(bucket, month, 'workspace_limit', ctx.now);
        await bucket.delete([pendingKey]);
        dropLater();
        stopped = 'workspace_limit';
        log.warn('summary_submit.workspace_limit', { scope: error.scope });
        break;
      }
      if (error instanceof ProviderError && !error.retryable) {
        await bucket.delete([pendingKey]);
        dropLater();
        log.error('summary_submit.batch_rejected', {
          status: error.status,
          errorType: error.errorType,
        });
        exitCode = 1;
        break;
      }
      if (error instanceof ProviderError) {
        // The batch may exist: the pending manifest stays for collect to adopt.
        dropLater();
        log.error('summary_submit.batch_unknown', {
          status: error.status,
          errorType: error.errorType,
        });
        exitCode = 1;
        break;
      }
      throw error;
    }
    await bucket.putJson(
      bucketKeys.aiBatchManifest(batchId),
      { ...manifest, batch_id: batchId },
      SummaryManifestSchema,
    );
    await bucket.putJson(
      bucketKeys.aiBatchOpen(batchId),
      {
        batch_id: batchId,
        created_at: ctx.now.toISOString(),
        purpose: 'summaries',
        items: group.length,
      },
      SummaryOpenMarkerSchema,
    );
    await bucket.delete([pendingKey]);
    session.assignBatch(
      group.map((item) => item.reservationId),
      batchId,
    );
    for (const item of group) queue.delete(item.entry.input_hash);
    await writeSummaryQueue(bucket, [...queue.values()]);
    batches.push(batchId);
    appendAll(kept, group);
  }

  // A failed batch dropped the reservations the refusal was counted against: nothing is spent.
  if (exitCode === 1 && (stopped === 'share_exhausted' || stopped === 'summaries_exhausted')) {
    stopped = null;
  }
  if (stopped === 'share_exhausted') {
    if (poolCtx.isTwoKeyMode) {
      await poolCtx.recordStoppedIfNoRoom('share_exhausted', unplacedMinMicroUsd);
    } else {
      await writeStopped(bucket, month, 'share_exhausted', ctx.now);
    }
  } else if (stopped === 'summaries_exhausted') {
    // D-943: summary submissions stop for the month; pages, labels and the rest go on.
    await writeSummariesStopped(bucket, month, ctx.now);
  }
  const object = poolCtx.isTwoKeyMode ? null : session.toObject();
  if (object !== null) await writeLedgerObject(bucket, month, object);
  if (object !== null || batches.length > 0 || stopped !== null) {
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
  }
  log.info('summary_submit.done', {
    entries: queueEntries.length,
    reserved: kept.length,
    batches: batches.length,
    reservedMicroUsd: sum(kept),
    stale,
    tierOff,
    tooLarge,
    stopped,
    exitCode,
  });
  return { reserved: kept.length, batches, dropped, stopped, exitCode };
}
