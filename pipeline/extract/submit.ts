// `ai-submit` (PIPE-ai-runner "Submit", D-283, D-284): reserve the worst case of each queued entry
// against the month's share, then create batches, each manifest written before its batch exists.
// The daily run also merges the entries of the daily crawl's change events; `--urgent` submits only
// the open-window notice and calendar entries, under the same ledger (PIPE-extract-on-change).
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
import type { DataBucket } from '../lib/bucket.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import { StageOutputMismatchError, StageOutputMissingError, readStageRows } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { URGENT_PAGE_KINDS, changeEntriesSince } from './changes.ts';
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
import type { QueueEntry, QueuePageKind } from './queue.ts';
import { S06_CRAWL_FILES, UnitRowSchema } from './stage6-files.ts';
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
  /** `ai-submit --urgent`: only `selectUrgent`'s entries are reserved and batched. */
  readonly urgent?: boolean;
  /**
   * The entries of the daily crawl's change events, merged with the incoming files; for an
   * `extract` run `changeEntriesSince` unless a test gives them. A calibration reads none.
   */
  readonly changes?: (ctx: RunContext, urgent: boolean) => Promise<readonly QueueEntry[]>;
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

/** `<state>|<text_sha256>`: the key of `crawlPageKinds`. */
function kindKey(entry: Pick<QueueEntry, 'state' | 'text_sha256'>): string {
  return `${entry.state}|${entry.text_sha256}`;
}

/** True for an entry `--urgent` takes up: its filing window's urgency 0 (PIPE-extract-on-change). */
function urgentCandidate(entry: QueueEntry): boolean {
  return entry.urgency_days === 0;
}

/**
 * The page kinds of the crawl's current pages that hold each text of `entries` with urgency 0 and
 * no urgent page kind of its own, from the states' `units` files (an entry the crawl queued names
 * none). A units file being replaced gives no kind this time.
 */
export async function crawlPageKinds(
  bucket: DataBucket,
  entries: readonly QueueEntry[],
): Promise<ReadonlyMap<string, ReadonlySet<QueuePageKind>>> {
  const wanted = new Set<string>();
  const states = new Set<string>();
  for (const entry of entries) {
    if (
      urgentCandidate(entry) &&
      (entry.page_kind === undefined || !URGENT_PAGE_KINDS.has(entry.page_kind))
    ) {
      wanted.add(kindKey(entry));
      states.add(entry.state);
    }
  }
  const kinds = new Map<string, Set<QueuePageKind>>();
  for (const state of [...states].sort()) {
    const found = new Map<string, Set<QueuePageKind>>();
    try {
      for await (const unit of readStageRows(
        bucket,
        's06-crawl',
        state,
        S06_CRAWL_FILES.units,
        UnitRowSchema,
      )) {
        const key = kindKey({ state, text_sha256: unit.unit_sha256 });
        if (!wanted.has(key)) continue;
        const set = found.get(key) ?? new Set<QueuePageKind>();
        set.add(unit.page_kind);
        found.set(key, set);
      }
    } catch (error) {
      if (
        error instanceof StageOutputMismatchError ||
        error instanceof StageOutputMissingError ||
        error instanceof NdjsonLineError
      ) {
        continue;
      }
      throw error;
    }
    for (const [key, set] of found) kinds.set(key, set);
  }
  return kinds;
}

/**
 * The entries `ai-submit --urgent` reserves and batches, in queue order: urgency 0 and a notice
 * or calendar page, by the entry's own `page_kind` or a page of the crawl that holds its text
 * (`crawlKinds`, from `crawlPageKinds`). Every other entry stays queued for the daily run.
 */
export function selectUrgent(
  entries: readonly QueueEntry[],
  crawlKinds: ReadonlyMap<string, ReadonlySet<QueuePageKind>> = new Map(),
): QueueEntry[] {
  return entries
    .filter((entry) => {
      if (!urgentCandidate(entry)) return false;
      if (entry.page_kind !== undefined && URGENT_PAGE_KINDS.has(entry.page_kind)) return true;
      const kinds = crawlKinds.get(kindKey(entry));
      return kinds !== undefined && [...kinds].some((kind) => URGENT_PAGE_KINDS.has(kind));
    })
    .sort(compareQueue);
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
  const urgent = deps.urgent === true;
  const changes =
    deps.changes !== undefined
      ? await deps.changes(ctx, urgent)
      : deps.purpose === 'extract'
        ? await changeEntriesSince(ctx, { urgent })
        : [];
  let queueEntries: QueueEntry[];
  if (dryRun) {
    queueEntries = (await mergedQueue(bucket, log, changes)).queue;
  } else {
    await mergeIncoming(bucket, log, changes);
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

  const candidates = urgent
    ? selectUrgent(queueEntries, await crawlPageKinds(bucket, queueEntries))
    : deps.select
      ? deps.select(queueEntries)
      : [...queueEntries].sort(compareQueue);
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
      urgent,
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
    urgent,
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
