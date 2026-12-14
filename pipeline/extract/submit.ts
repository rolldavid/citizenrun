// `ai-submit` (PIPE-ai-runner "Submit", D-283, D-284): reserve the worst case of each queued entry
// against the month's share, then create batches, each manifest written before its batch exists.
import {
  AI_MODEL,
  EXTRACTION_MAX_TOKENS,
  EXTRACT_PROMPT_VERSION,
  LedgerSession,
  ProviderError,
  PromptTooLargeError,
  SECOND_PASS_PROMPT_VERSION,
  UsageLimitError,
  monthState,
  reservationMicroUsd,
  reservedOutputTokens,
  shareMicroUsd,
  toMessageParams,
} from '@citizenrun/ai';
import type { AiBatchItem, AiClient, ExtractPromptVersion } from '@citizenrun/ai';
import { newId } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { writeManifest, writeOpenMarker } from './batch-files.ts';
import type { Manifest } from './batch-files.ts';
import {
  labelsCapOf,
  ledgerMonth,
  readLedgerObjects,
  readStopped,
  writeLedgerObject,
  writeMonthTotal,
  writeStopped,
} from './ledger.ts';
import type { StopReason } from './ledger.ts';
import { PassANothingKept, TextMissing, customIdFor, requestForEntry } from './prompts.ts';
import {
  compareQueue,
  mergeIncoming,
  mergedQueue,
  queueKey,
  readQueue,
  writeQueue,
} from './queue.ts';
import type { QueueEntry } from './queue.ts';
import { appendAll } from '../lib/arrays.ts';

/** At most this many requests in one batch (P8-42; the API allows 100,000). */
export const BATCH_MAX_REQUESTS = 10_000;
/** At most this many bytes of requests in one batch (P8-42; the API allows 256 MB). */
export const BATCH_MAX_BYTES = 200_000_000;

export type SubmitDeps = {
  readonly ai: AiClient;
  readonly budgetUsd: number;
  readonly purpose: 'extract' | 'calibration';
  readonly select?: (queue: readonly QueueEntry[]) => readonly QueueEntry[];
};

export type SubmitReport = {
  readonly reserved: number;
  readonly batches: readonly string[];
  readonly droppedTooLarge: number;
  readonly stopped: StopReason | null;
  readonly exitCode: 0 | 1;
};

/** A reserved entry with its custom id, reservation and request size. */
export type Reserved = {
  readonly entry: QueueEntry;
  readonly customId: string;
  readonly microUsd: number;
  readonly bytes: number;
  readonly reservationId: string;
};

/** Reserved entries in walk order, cut into batches by request count and bytes (P8-42). */
export function groupBatches<T extends { readonly customId: string; readonly bytes: number }>(
  reserved: readonly T[],
): T[][] {
  const groups: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  let ids = new Set<string>();
  for (const item of reserved) {
    if (
      current.length > 0 &&
      (current.length === BATCH_MAX_REQUESTS || bytes + item.bytes > BATCH_MAX_BYTES)
    ) {
      groups.push(current);
      current = [];
      bytes = 0;
      ids = new Set();
    }
    // The queue's key (text and pass) makes a shared custom_id impossible (D-284).
    if (ids.has(item.customId)) {
      throw new Error('two entries of one batch share a custom_id');
    }
    ids.add(item.customId);
    current.push(item);
    bytes += item.bytes;
  }
  if (current.length > 0) {
    groups.push(current);
  }
  return groups;
}

/** A pass A item's `prompt_version`, when its request carried one. */
function prompted(version: ExtractPromptVersion | undefined): {
  readonly prompt_version?: ExtractPromptVersion;
} {
  return version === undefined ? {} : { prompt_version: version };
}

function sum(items: readonly Reserved[]): number {
  return items.reduce((total, item) => total + item.microUsd, 0);
}

/**
 * Submit in PIPE-ai-runner's order: the stopped file, the merge, the month's state, the reservation walk, the
 * batches with their manifests and markers, the stopped file, the ledger object, the month total.
 * On a dry-run bucket it stops after the walk: no provider call and no write.
 */
export async function runSubmit(ctx: RunContext, deps: SubmitDeps): Promise<SubmitReport> {
  const { bucket, log } = ctx;
  const month = ledgerMonth(ctx.now);
  const alreadyStopped = await readStopped(bucket, month);
  if (alreadyStopped !== null) {
    log.info('ai_submit.stopped', { reason: alreadyStopped.reason });
    return {
      reserved: 0,
      batches: [],
      droppedTooLarge: 0,
      stopped: alreadyStopped.reason,
      exitCode: 0,
    };
  }

  const dryRun = bucket.dryRun;
  let queueEntries: QueueEntry[];
  if (dryRun) {
    queueEntries = (await mergedQueue(bucket, log)).queue;
  } else {
    await mergeIncoming(bucket, log);
    queueEntries = await readQueue(bucket);
  }
  const queue = new Map(queueEntries.map((entry) => [queueKey(entry), entry]));

  const objects = await readLedgerObjects(bucket, month);
  const session = new LedgerSession({
    runId: ctx.runId,
    workflow: deps.purpose === 'calibration' ? 'ai-calibrate' : 'ai-submit',
    now: ctx.now,
    capMicroUsd: shareMicroUsd(deps.budgetUsd),
    state: monthState(objects),
    labelsCapMicroUsd: null,
    labelsState: monthState(objects, 'labels'),
    newId,
  });

  const candidates = deps.select ? deps.select(queueEntries) : [...queueEntries].sort(compareQueue);
  const reserved: Reserved[] = [];
  const removed: string[] = [];
  let droppedTooLarge = 0;
  let textMissing = 0;
  let stopped: StopReason | null = null;
  for (const entry of candidates) {
    if (entry.not_before !== undefined && entry.not_before > ctx.today) {
      continue;
    }
    let built;
    try {
      built = await requestForEntry(bucket, entry);
    } catch (error) {
      if (error instanceof PromptTooLargeError) {
        removed.push(queueKey(entry));
        droppedTooLarge += 1;
        continue;
      }
      if (error instanceof TextMissing || error instanceof PassANothingKept) {
        removed.push(queueKey(entry));
        textMissing += 1;
        continue;
      }
      throw error;
    }
    const customId = customIdFor(entry);
    const microUsd = reservationMicroUsd(
      AI_MODEL,
      'batch',
      built.estimatedTokens,
      reservedOutputTokens(EXTRACTION_MAX_TOKENS),
    );
    const reservation = session.reserve(customId, microUsd);
    if (!reservation.ok) {
      stopped = 'share_exhausted';
      break;
    }
    const line = JSON.stringify({
      custom_id: customId,
      params: toMessageParams(AI_MODEL, built.request),
    });
    reserved.push({
      entry,
      customId,
      microUsd,
      bytes: Buffer.byteLength(line, 'utf8') + 1,
      reservationId: reservation.reservationId,
    });
  }
  const groups = groupBatches(reserved);

  if (dryRun) {
    log.info('ai_submit.dry_run', {
      entries: candidates.length,
      reserved: reserved.length,
      batches: groups.length,
      reservedMicroUsd: sum(reserved),
    });
    return { reserved: reserved.length, batches: [], droppedTooLarge, stopped, exitCode: 0 };
  }

  if (removed.length > 0) {
    for (const key of removed) {
      queue.delete(key);
    }
    await writeQueue(bucket, [...queue.values()]);
  }

  const batches: string[] = [];
  const kept: Reserved[] = [];
  let exitCode: 0 | 1 = 0;
  for (const [index, group] of groups.entries()) {
    const dropLater = () => {
      session.drop(groups.slice(index).flatMap((g) => g.map((item) => item.reservationId)));
    };
    const items: AiBatchItem[] = [];
    const versions = new Map<string, ExtractPromptVersion>();
    for (const item of group) {
      const built = await requestForEntry(bucket, item.entry);
      items.push({ customId: item.customId, request: built.request });
      if (built.promptVersion !== null) {
        versions.set(item.customId, built.promptVersion);
      }
    }
    const manifest: Manifest = {
      run_id: ctx.runId,
      created_at: ctx.now.toISOString(),
      purpose: deps.purpose,
      model: AI_MODEL,
      prompt_versions: { A: EXTRACT_PROMPT_VERSION, B: SECOND_PASS_PROMPT_VERSION },
      batch_id: null,
      items: group.map((item) => ({
        custom_id: item.customId,
        text_sha256: item.entry.text_sha256,
        pass: item.entry.pass,
        refs: item.entry.refs,
        fields: item.entry.fields,
        entry: item.entry,
        reserved_micro_usd: item.microUsd,
        ...prompted(versions.get(item.customId)),
      })),
    };
    const pendingKey = bucketKeys.aiBatchPendingManifest(ctx.runId, index + 1);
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
        log.warn('ai_submit.workspace_limit', { scope: error.scope });
        break;
      }
      if (error instanceof ProviderError && !error.retryable) {
        await bucket.delete([pendingKey]);
        dropLater();
        log.error('ai_submit.batch_rejected', {
          status: error.status,
          errorType: error.errorType,
        });
        exitCode = 1;
        break;
      }
      if (error instanceof ProviderError) {
        // The batch may exist: the pending manifest stays for collect to adopt.
        dropLater();
        log.error('ai_submit.batch_unknown', {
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
      purpose: deps.purpose,
      items: group.length,
    });
    await bucket.delete([pendingKey]);
    session.assignBatch(
      group.map((item) => item.reservationId),
      batchId,
    );
    for (const item of group) {
      queue.delete(queueKey(item.entry));
    }
    await writeQueue(bucket, [...queue.values()]);
    batches.push(batchId);
    appendAll(kept, group);
  }

  // A failed batch dropped the reservations the refusal was counted against, so the share is
  // not spent and the month stays open.
  if (exitCode === 1 && stopped === 'share_exhausted') {
    stopped = null;
  }
  if (stopped === 'share_exhausted') {
    await writeStopped(bucket, month, 'share_exhausted', ctx.now);
  }
  const object = session.toObject();
  if (object !== null) {
    await writeLedgerObject(bucket, month, object);
    await writeMonthTotal(bucket, month, ctx.now, labelsCapOf(ctx.env), log);
  }
  log.info('ai_submit.done', {
    entries: candidates.length,
    reserved: kept.length,
    batches: batches.length,
    reservedMicroUsd: sum(kept),
    droppedTooLarge,
    textMissing,
    stopped,
  });
  return { reserved: kept.length, batches, droppedTooLarge, stopped, exitCode };
}
