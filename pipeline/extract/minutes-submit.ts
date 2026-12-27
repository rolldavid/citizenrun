// `ai-submit --kind minutes` (D-942 O-Q): the two minutes passes of the labels queue, reserved on
// the `minutes` ledger line at the worst case (the estimated input at the batch input price plus
// max_tokens at the batch output price), then sent in batches, each manifest written before its
// batch exists (D-284). A refusal on the `minutes` line writes `minutes-stopped.json` and stops
// minutes submissions only; labels and pages go on. The two passes of one text are reserved
// together: when the second is refused the first waits with it.
import {
  AI_MODEL,
  LedgerSession,
  MINUTES_PROMPT_VERSIONS,
  PromptTooLargeError,
  ProviderError,
  UsageLimitError,
  buildMinutesRequest,
  monthState,
  reservationMicroUsd,
  shareMicroUsd,
  toMessageParams,
} from '@citizenrun/ai';
import type { AiBatchItem, AiClient, AiRequest, MinutesInput } from '@citizenrun/ai';
import { newId } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { appendAll } from '../lib/arrays.ts';
import {
  compareLabelQueue,
  customIdForLabel,
  labelQueueKey,
  readLabelQueue,
  writeLabelQueue,
} from '../records/label-queue.ts';
import { isMinutesKind } from '../records/label-queue-entry.ts';
import type { LabelQueueEntry, MinutesKind } from '../records/label-queue-entry.ts';
import { writeManifest, writeOpenMarker } from './batch-files.ts';
import {
  labelsCapOf,
  ledgerMonth,
  readLedgerObjects,
  readMinutesStopped,
  writeLedgerObject,
  writeMinutesStopped,
  writeMonthTotal,
  writeStopped,
} from './ledger.ts';
import { PipelinePoolContext } from './pool-state.ts';
import type { MinutesManifest } from './manifest.ts';
import { groupBatches } from './submit.ts';

/**
 * The body's name and the meeting date of a queued minutes pass, with the minutes text exactly as
 * stored; null when the text or the body is no longer known (the entry leaves the queue and the
 * next minutes run queues it again).
 */
export type MinutesResolver = (entry: LabelQueueEntry) => Promise<MinutesInput | null>;

export type MinutesSubmitDeps = {
  readonly ai: AiClient;
  readonly budgetUsd: number;
  readonly minutesBudgetUsd: number;
  readonly resolve: MinutesResolver;
};

export type MinutesSubmitReport = {
  readonly reserved: number;
  readonly batches: readonly string[];
  readonly dropped: number;
  readonly stopped: 'workspace_limit' | 'share_exhausted' | 'minutes_exhausted' | null;
  readonly exitCode: 0 | 1;
};

type ReservedPass = {
  readonly entry: LabelQueueEntry & { readonly kind: MinutesKind };
  readonly customId: string;
  readonly request: AiRequest;
  readonly microUsd: number;
  readonly bytes: number;
  readonly reservationId: string;
};

/**
 * The run id of the minutes ledger object and pending manifests: the page and label submits of the
 * same job may run under the same PIPELINE_RUN_ID, and a ledger object is never rewritten.
 */
export function minutesRunId(runId: string): string {
  return `${runId}-minutes`;
}

function lineBytes(customId: string, request: AiRequest): number {
  const line = JSON.stringify({ custom_id: customId, params: toMessageParams(AI_MODEL, request) });
  return Buffer.byteLength(line, 'utf8') + 1;
}

function sum(items: readonly ReservedPass[]): number {
  return items.reduce((total, item) => total + item.microUsd, 0);
}

function isMinutesEntry(
  entry: LabelQueueEntry,
): entry is LabelQueueEntry & { readonly kind: MinutesKind } {
  return isMinutesKind(entry.kind);
}

/**
 * Submit in PIPE-ai-runner's order: the two stopped files, the month's state of every line, the
 * reservation walk on `minutes` in the queue's order (R4: population, then the newest meeting),
 * the batches with their manifests and markers, the stopped file, the ledger object, the month
 * totals last. On a dry-run bucket it stops after the walk.
 */
export async function runMinutesSubmit(
  ctx: RunContext,
  deps: MinutesSubmitDeps,
): Promise<MinutesSubmitReport> {
  const { bucket, log } = ctx;
  const month = ledgerMonth(ctx.now);
  const runId = minutesRunId(ctx.runId);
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
    log.info('minutes_submit.stopped', { reason: pipelineStopped });
    return { reserved: 0, batches: [], dropped: 0, stopped: pipelineStopped, exitCode: 0 };
  }
  const minutesStopped = await readMinutesStopped(bucket, month);
  if (minutesStopped !== null) {
    log.info('minutes_submit.stopped', { reason: minutesStopped.reason });
    return { reserved: 0, batches: [], dropped: 0, stopped: minutesStopped.reason, exitCode: 0 };
  }

  const queueEntries = await readLabelQueue(bucket);
  const minutesCap = shareMicroUsd(deps.minutesBudgetUsd);
  const session = new LedgerSession({
    runId,
    workflow: 'ai-submit',
    now: ctx.now,
    capMicroUsd,
    state: monthState(objects),
    labelsCapMicroUsd: null,
    labelsState: monthState(objects, 'labels'),
    minutesCapMicroUsd: minutesCap,
    minutesState: monthState(objects, 'minutes'),
    newId,
  });

  const queue = new Map(queueEntries.map((entry) => [labelQueueKey(entry), entry]));
  const candidates = [...queueEntries].sort(compareLabelQueue).filter(isMinutesEntry);
  const reserved: ReservedPass[] = [];
  const removed: string[] = [];
  let tooLarge = 0;
  let textMissing = 0;
  let stopped: MinutesSubmitReport['stopped'] = null;
  for (const entry of candidates) {
    const customId = customIdForLabel(entry);
    const input = await deps.resolve(entry);
    if (input === null) {
      removed.push(labelQueueKey(entry));
      textMissing += 1;
      continue;
    }
    let request: AiRequest;
    try {
      ({ request } = buildMinutesRequest(customId, input, { attempt: entry.attempt }));
    } catch (error) {
      if (error instanceof PromptTooLargeError) {
        removed.push(labelQueueKey(entry));
        tooLarge += 1;
        continue;
      }
      throw error;
    }
    const microUsd = reservationMicroUsd(
      AI_MODEL,
      'batch',
      request.estimatedPromptTokens,
      request.maxTokens,
    );
    const reservation = session.reserve(customId, microUsd, 'minutes');
    if (!reservation.ok) {
      stopped = reservation.reason;
      // The passes of one text go together: the other pass already reserved waits with this one.
      const last = reserved.at(-1);
      if (last !== undefined && last.entry.text_sha256 === entry.text_sha256) {
        session.drop([last.reservationId]);
        reserved.pop();
      }
      break;
    }
    reserved.push({
      entry,
      customId,
      request,
      microUsd,
      bytes: lineBytes(customId, request),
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
  const dropped = tooLarge + textMissing;

  if (bucket.dryRun) {
    const dryReserved = groups.flat();
    log.info('minutes_submit.dry_run', {
      entries: candidates.length,
      reserved: dryReserved.length,
      batches: groups.length,
      reservedMicroUsd: sum(dryReserved),
      tooLarge,
      textMissing,
      stopped,
    });
    return { reserved: dryReserved.length, batches: [], dropped, stopped, exitCode: 0 };
  }

  if (removed.length > 0) {
    for (const key of removed) queue.delete(key);
    await writeLabelQueue(bucket, [...queue.values()]);
  }

  const batches: string[] = [];
  const kept: ReservedPass[] = [];
  let exitCode: 0 | 1 = 0;
  for (const [index, group] of groups.entries()) {
    const dropLater = () => {
      session.drop(groups.slice(index).flatMap((g) => g.map((item) => item.reservationId)));
    };
    const items: AiBatchItem[] = group.map((item) => ({
      customId: item.customId,
      request: item.request,
    }));
    const manifest: MinutesManifest = {
      run_id: runId,
      created_at: ctx.now.toISOString(),
      purpose: 'minutes',
      model: AI_MODEL,
      prompt_versions: { ...MINUTES_PROMPT_VERSIONS },
      batch_id: null,
      items: group.map((item) => ({
        custom_id: item.customId,
        kind: item.entry.kind,
        text_sha256: item.entry.text_sha256,
        // A minutes entry always names its body (the queue's schema).
        body: item.entry.body ?? '',
        attempt: item.entry.attempt,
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
          line: 'minutes',
        })),
        writePending: () => writeManifest(bucket, pendingKey, manifest),
        deletePending: () => bucket.delete([pendingKey]),
      });
      if (!result.ok) {
        if (result.kind === 'exhausted') {
          stopped = result.reason;
          if (result.reason === 'workspace_limit') {
            log.warn('minutes_submit.workspace_limit', { scope: 'all_keys' });
          }
          break;
        }
        if (result.kind === 'rejected') {
          log.error('minutes_submit.batch_rejected', {
            status: result.error.status,
            errorType: result.error.errorType,
            key: result.key,
          });
          exitCode = 1;
          break;
        }
        log.error('minutes_submit.batch_unknown', {
          status: result.error.status,
          errorType: result.error.errorType,
          key: result.key,
        });
        exitCode = 1;
        break;
      }
      const { batchId } = result;
      await writeManifest(bucket, bucketKeys.aiBatchManifest(batchId), {
        ...manifest,
        batch_id: batchId,
      });
      await writeOpenMarker(bucket, {
        batch_id: batchId,
        created_at: ctx.now.toISOString(),
        purpose: 'minutes',
        items: group.length,
      });
      await bucket.delete([pendingKey]);
      for (const item of group) queue.delete(labelQueueKey(item.entry));
      await writeLabelQueue(bucket, [...queue.values()]);
      batches.push(batchId);
      appendAll(kept, group);
      continue;
    }
    // D-284: the manifest exists before the batch does.
    await writeManifest(bucket, pendingKey, manifest);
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
        log.warn('minutes_submit.workspace_limit', { scope: error.scope });
        break;
      }
      if (error instanceof ProviderError && !error.retryable) {
        await bucket.delete([pendingKey]);
        dropLater();
        log.error('minutes_submit.batch_rejected', {
          status: error.status,
          errorType: error.errorType,
        });
        exitCode = 1;
        break;
      }
      if (error instanceof ProviderError) {
        // The batch may exist: the pending manifest stays for collect to adopt.
        dropLater();
        log.error('minutes_submit.batch_unknown', {
          status: error.status,
          errorType: error.errorType,
        });
        exitCode = 1;
        break;
      }
      throw error;
    }
    await writeManifest(bucket, bucketKeys.aiBatchManifest(batchId), {
      ...manifest,
      batch_id: batchId,
    });
    await writeOpenMarker(bucket, {
      batch_id: batchId,
      created_at: ctx.now.toISOString(),
      purpose: 'minutes',
      items: group.length,
    });
    await bucket.delete([pendingKey]);
    session.assignBatch(
      group.map((item) => item.reservationId),
      batchId,
    );
    for (const item of group) queue.delete(labelQueueKey(item.entry));
    await writeLabelQueue(bucket, [...queue.values()]);
    batches.push(batchId);
    appendAll(kept, group);
  }

  // A failed batch dropped the reservations the refusal was counted against: nothing is spent.
  if (exitCode === 1 && (stopped === 'share_exhausted' || stopped === 'minutes_exhausted')) {
    stopped = null;
  }
  if (stopped === 'share_exhausted') {
    if (poolCtx.isTwoKeyMode) {
      await poolCtx.recordStoppedIfNoRoom('share_exhausted', unplacedMinMicroUsd);
    } else {
      await writeStopped(bucket, month, 'share_exhausted', ctx.now);
    }
  } else if (stopped === 'minutes_exhausted') {
    // Minutes submissions stop for the month; labels and pages go on.
    await writeMinutesStopped(bucket, month, ctx.now);
  }
  const object = poolCtx.isTwoKeyMode ? null : session.toObject();
  if (object !== null) {
    await writeLedgerObject(bucket, month, object);
  }
  if (object !== null || batches.length > 0 || stopped !== null) {
    await writeMonthTotal(bucket, month, ctx.now, labelsCapOf(ctx.env), log, null, minutesCap);
  }
  log.info('minutes_submit.done', {
    entries: candidates.length,
    reserved: kept.length,
    batches: batches.length,
    reservedMicroUsd: sum(kept),
    tooLarge,
    textMissing,
    stopped,
    exitCode,
  });
  return { reserved: kept.length, batches, dropped, stopped, exitCode };
}
