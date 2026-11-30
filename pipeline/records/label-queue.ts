// The labels queue and its submit, `ai-submit --kind label` (PIPE-ai-label): reserve each queued
// label request on the `labels` line, then create batches, each manifest written before its batch
// exists (D-284). A refusal on the `labels` line stops label submissions only (PC12B-55).
import {
  AI_MODEL,
  LABEL_MAX_TOKENS,
  LABEL_PROMPT_VERSION,
  LABEL_RETRY_MAX_TOKENS,
  LedgerSession,
  PromptTooLargeError,
  ProviderError,
  SCREEN_PROMPT_VERSION,
  UsageLimitError,
  labelReservationMicroUsd,
  monthState,
  shareMicroUsd,
  toMessageParams,
} from '@citizenrun/ai';
import type { AiBatchItem, AiClient, AiRequest, LabelVocabulary } from '@citizenrun/ai';
import { newId } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { writeManifest, writeOpenMarker } from '../extract/batch-files.ts';
import {
  ledgerMonth,
  readLabelsStopped,
  readLedgerObjects,
  readStopped,
  writeLabelsStopped,
  writeLedgerObject,
  writeMonthTotal,
  writeStopped,
} from '../extract/ledger.ts';
import type { LabelManifest } from '../extract/manifest.ts';
import { groupBatches } from '../extract/submit.ts';
import { LabelQueueEntrySchema } from './label-queue-entry.ts';
import type { LabelKind, LabelQueueEntry } from './label-queue-entry.ts';

export { LABEL_KINDS, LabelQueueEntrySchema } from './label-queue-entry.ts';
export type { LabelKind, LabelQueueEntry } from './label-queue-entry.ts';

/** The body order of the queue until `bodies.yaml` gives one: Congress first, then Washington. */
export const LABEL_BODY_ORDER: readonly string[] = [
  'us-house',
  'us-senate',
  'wa-house',
  'wa-senate',
];

const KIND_ORDER: Readonly<Record<LabelKind, number>> = { label_b: 0, label_a: 1, issue_screen: 2 };
const NDJSON_GZ_TYPE = 'application/gzip';

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bodyRank(body: string | null): number {
  const index = body === null ? -1 : LABEL_BODY_ORDER.indexOf(body);
  return index === -1 ? LABEL_BODY_ORDER.length : index;
}

/**
 * PC12B-54: pass B, then pass A, then the screen; within a kind by the body's place in
 * LABEL_BODY_ORDER (any other body after them by key, a null body last); then the newest roll call
 * first, none last; then the hash.
 */
export function compareLabelQueue(a: LabelQueueEntry, b: LabelQueueEntry): number {
  const kind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  if (kind !== 0) return kind;
  const rank = bodyRank(a.body) - bodyRank(b.body);
  if (rank !== 0) return rank;
  if (a.body !== b.body) {
    if (a.body === null) return 1;
    if (b.body === null) return -1;
    return byString(a.body, b.body);
  }
  if (a.last_vote_on !== b.last_vote_on) {
    if (a.last_vote_on === null) return 1;
    if (b.last_vote_on === null) return -1;
    return byString(b.last_vote_on, a.last_vote_on);
  }
  return byString(a.text_sha256, b.text_sha256);
}

/** `<kind>|<text_sha256>`: the queue holds one entry per key. */
export function labelQueueKey(e: Pick<LabelQueueEntry, 'kind' | 'text_sha256'>): string {
  return `${e.kind}|${e.text_sha256}`;
}

/** L + 40 hex + A or B for the label passes, S + 40 hex for a screen (PC12B-53). */
export function customIdForLabel(e: Pick<LabelQueueEntry, 'kind' | 'text_sha256'>): string {
  const hex = e.text_sha256.slice(0, 40);
  switch (e.kind) {
    case 'label_a':
      return `L${hex}A`;
    case 'label_b':
      return `L${hex}B`;
    case 'issue_screen':
      return `S${hex}`;
  }
}

/** The findings pass of a kind: `LA`, `LB` or `S`. */
export function findingsPassOf(kind: LabelKind): 'LA' | 'LB' | 'S' {
  return kind === 'label_a' ? 'LA' : kind === 'label_b' ? 'LB' : 'S';
}

/** A label pass's max_tokens: 2,500, or 4,000 for the retry after a max_tokens stop (PC12B-57). */
export function labelMaxTokens(e: Pick<LabelQueueEntry, 'attempt'>): 2500 | 4000 {
  return e.attempt === 2 ? LABEL_RETRY_MAX_TOKENS : LABEL_MAX_TOKENS;
}

/** The labels queue; an absent file is empty. */
export async function readLabelQueue(bucket: DataBucket): Promise<LabelQueueEntry[]> {
  const found = await bucket.getStream(bucketKeys.labelsQueue());
  if (found === null) return [];
  const entries: LabelQueueEntry[] = [];
  for await (const entry of readNdjsonGz(found.body, LabelQueueEntrySchema)) {
    entries.push(entry);
  }
  return entries;
}

/** Writes the labels queue in queue order, each entry validated first. */
export async function writeLabelQueue(
  bucket: DataBucket,
  entries: readonly LabelQueueEntry[],
): Promise<void> {
  const sorted = [...entries].sort(compareLabelQueue);
  await bucket.putBytes(
    bucketKeys.labelsQueue(),
    encodeNdjsonGz(sorted.map((entry) => LabelQueueEntrySchema.parse(entry))),
    NDJSON_GZ_TYPE,
  );
}

/**
 * Adds entries to the queue, one per key: a text whose findings file for that pass exists is not
 * sent again; an entry already queued is kept unless the new one is the retry (attempt 2).
 */
export async function enqueueLabels(
  bucket: DataBucket,
  entries: readonly LabelQueueEntry[],
): Promise<{ added: number; skippedDone: number }> {
  if (entries.length === 0) return { added: 0, skippedDone: 0 };
  const queue = new Map((await readLabelQueue(bucket)).map((e) => [labelQueueKey(e), e]));
  let added = 0;
  let skippedDone = 0;
  for (const entry of entries) {
    const parsed = LabelQueueEntrySchema.parse(entry);
    const done = await bucket.head(
      bucketKeys.labelFindings(parsed.text_sha256, findingsPassOf(parsed.kind)),
    );
    if (done !== null) {
      skippedDone += 1;
      continue;
    }
    const key = labelQueueKey(parsed);
    const existing = queue.get(key);
    if (existing !== undefined && parsed.attempt !== 2) continue;
    queue.set(key, parsed);
    added += 1;
  }
  await writeLabelQueue(bucket, [...queue.values()]);
  return { added, skippedDone };
}

export type ResolvedLabel = {
  readonly request: AiRequest;
  readonly fixedTokens: number;
  /** The text basis the request carries; collect marks a `title` basis label `title_only`. */
  readonly basis?: 'whole' | 'abstract' | 'capped' | 'title' | null;
};
export type LabelResolver = (
  entry: LabelQueueEntry,
  cache: boolean,
) => Promise<ResolvedLabel | null>;
export type LabelSubmitDeps = {
  ai: AiClient;
  budgetUsd: number;
  labelsBudgetUsd: number;
  cache: boolean;
  resolve: LabelResolver;
  vocabulary: LabelVocabulary & { rubricVersions: Readonly<Record<string, string>> };
  select: (sorted: readonly LabelQueueEntry[]) => readonly LabelQueueEntry[];
  workflow: 'ai-submit' | 'spike-labels';
};
export type LabelSubmitReport = {
  reserved: number;
  batches: readonly string[];
  dropped: number;
  stopped: 'workspace_limit' | 'share_exhausted' | 'labels_exhausted' | null;
  exitCode: 0 | 1;
};

type ReservedLabel = {
  readonly entry: LabelQueueEntry;
  readonly customId: string;
  readonly microUsd: number;
  readonly bytes: number;
  readonly reservationId: string;
};

/**
 * The run id of the labels ledger object and pending manifests: the page submit of the same job
 * may run under the same PIPELINE_RUN_ID, and a ledger object is never rewritten.
 */
export function labelRunId(runId: string): string {
  return `${runId}-labels`;
}

function lineBytes(customId: string, request: AiRequest): number {
  const line = JSON.stringify({ custom_id: customId, params: toMessageParams(AI_MODEL, request) });
  return Buffer.byteLength(line, 'utf8') + 1;
}

function sum(items: readonly ReservedLabel[]): number {
  return items.reduce((total, item) => total + item.microUsd, 0);
}

/**
 * Submit in PIPE-ai-runner's order: the two stopped files, the month's state of both lines, the
 * reservation walk on `labels`, the batches with their manifests and markers, the stopped file,
 * the ledger object, the month totals last. On a dry-run bucket it stops after the walk.
 */
export async function runLabelSubmit(
  ctx: RunContext,
  deps: LabelSubmitDeps,
): Promise<LabelSubmitReport> {
  const { bucket, log } = ctx;
  const month = ledgerMonth(ctx.now);
  const pipelineStopped = await readStopped(bucket, month);
  if (pipelineStopped !== null) {
    log.info('label_submit.stopped', { reason: pipelineStopped.reason });
    return { reserved: 0, batches: [], dropped: 0, stopped: pipelineStopped.reason, exitCode: 0 };
  }
  const labelsStopped = await readLabelsStopped(bucket, month);
  if (labelsStopped !== null) {
    log.info('label_submit.stopped', { reason: labelsStopped.reason });
    return { reserved: 0, batches: [], dropped: 0, stopped: labelsStopped.reason, exitCode: 0 };
  }

  const runId = labelRunId(ctx.runId);
  const objects = await readLedgerObjects(bucket, month);
  const labelsCap = shareMicroUsd(deps.labelsBudgetUsd);
  const session = new LedgerSession({
    runId,
    workflow: deps.workflow,
    now: ctx.now,
    capMicroUsd: shareMicroUsd(deps.budgetUsd),
    state: monthState(objects),
    labelsCapMicroUsd: labelsCap,
    labelsState: monthState(objects, 'labels'),
    newId,
  });

  const queueEntries = await readLabelQueue(bucket);
  const queue = new Map(queueEntries.map((entry) => [labelQueueKey(entry), entry]));
  const candidates = deps.select([...queueEntries].sort(compareLabelQueue));
  const reserved: ReservedLabel[] = [];
  const removed: string[] = [];
  let tooLarge = 0;
  let textMissing = 0;
  let stopped: LabelSubmitReport['stopped'] = null;
  for (const entry of candidates) {
    const customId = customIdForLabel(entry);
    let resolved: ResolvedLabel | null;
    let bytes: number;
    try {
      resolved = await deps.resolve(entry, deps.cache);
      bytes = resolved === null ? 0 : lineBytes(customId, resolved.request);
    } catch (error) {
      if (error instanceof PromptTooLargeError) {
        removed.push(labelQueueKey(entry));
        tooLarge += 1;
        continue;
      }
      throw error;
    }
    if (resolved === null) {
      removed.push(labelQueueKey(entry));
      textMissing += 1;
      continue;
    }
    const { request, fixedTokens } = resolved;
    const microUsd = labelReservationMicroUsd({
      fixedTokens,
      variableTokens: Math.max(0, request.estimatedPromptTokens - fixedTokens),
      maxTokens: request.maxTokens,
      cacheOn: request.cacheSystem !== false,
    });
    const reservation = session.reserve(customId, microUsd, 'labels');
    if (!reservation.ok) {
      stopped = reservation.reason;
      break;
    }
    reserved.push({ entry, customId, microUsd, bytes, reservationId: reservation.reservationId });
  }
  const groups = groupBatches(reserved);
  const dropped = tooLarge + textMissing;

  if (bucket.dryRun) {
    log.info('label_submit.dry_run', {
      entries: candidates.length,
      reserved: reserved.length,
      batches: groups.length,
      reservedMicroUsd: sum(reserved),
      tooLarge,
      textMissing,
      stopped,
    });
    return { reserved: reserved.length, batches: [], dropped, stopped, exitCode: 0 };
  }

  if (removed.length > 0) {
    for (const key of removed) queue.delete(key);
    await writeLabelQueue(bucket, [...queue.values()]);
  }

  const batches: string[] = [];
  const kept: ReservedLabel[] = [];
  let exitCode: 0 | 1 = 0;
  for (const [index, group] of groups.entries()) {
    const dropLater = () => {
      session.drop(groups.slice(index).flatMap((g) => g.map((item) => item.reservationId)));
    };
    const items: AiBatchItem[] = [];
    const bases: (ResolvedLabel['basis'] | null)[] = [];
    for (const item of group) {
      const again = await deps.resolve(item.entry, deps.cache);
      if (again === null) {
        throw new Error('a reserved label request could no longer be built');
      }
      items.push({ customId: item.customId, request: again.request });
      bases.push(again.basis ?? null);
    }
    const manifest: LabelManifest = {
      run_id: runId,
      created_at: ctx.now.toISOString(),
      purpose: 'labels',
      model: AI_MODEL,
      prompt_versions: { label: LABEL_PROMPT_VERSION, screen: SCREEN_PROMPT_VERSION },
      cache: deps.cache,
      vocabulary: {
        issues: [...deps.vocabulary.issues],
        families: [...deps.vocabulary.families],
        countries: [...deps.vocabulary.countries],
        rubric_versions: { ...deps.vocabulary.rubricVersions },
      },
      batch_id: null,
      items: group.map((item, i) => ({
        custom_id: item.customId,
        kind: item.entry.kind,
        text_sha256: item.entry.text_sha256,
        version_key: item.entry.version_key,
        body: item.entry.body,
        items: item.entry.items === null ? null : [...item.entry.items],
        attempt: item.entry.attempt,
        basis: bases[i] ?? null,
        entry: item.entry,
        reserved_micro_usd: item.microUsd,
      })),
    };
    const pendingKey = bucketKeys.aiBatchPendingManifest(runId, index + 1);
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
        log.warn('label_submit.workspace_limit', { scope: error.scope });
        break;
      }
      if (error instanceof ProviderError && !error.retryable) {
        await bucket.delete([pendingKey]);
        dropLater();
        log.error('label_submit.batch_rejected', {
          status: error.status,
          errorType: error.errorType,
        });
        exitCode = 1;
        break;
      }
      if (error instanceof ProviderError) {
        // The batch may exist: the pending manifest stays for collect to adopt.
        dropLater();
        log.error('label_submit.batch_unknown', {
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
      purpose: 'labels',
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
    kept.push(...group);
  }

  // A failed batch dropped the reservations the refusal was counted against: nothing is spent.
  if (exitCode === 1 && (stopped === 'share_exhausted' || stopped === 'labels_exhausted')) {
    stopped = null;
  }
  if (stopped === 'share_exhausted') {
    await writeStopped(bucket, month, 'share_exhausted', ctx.now);
  } else if (stopped === 'labels_exhausted') {
    // PC12B-55: label submissions stop; the page queue goes on.
    await writeLabelsStopped(bucket, month, ctx.now);
  }
  const object = session.toObject();
  if (object !== null) {
    await writeLedgerObject(bucket, month, object);
  }
  if (object !== null || stopped !== null) {
    await writeMonthTotal(bucket, month, ctx.now, labelsCap, log);
  }
  log.info('label_submit.done', {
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
