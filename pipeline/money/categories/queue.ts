// PIPE-money-categories: the private queue of texts waiting for the `donor_category` call kind
// (D-946) and its submit, `ai-submit --kind donor`. A queued text is an employer, occupation or
// organisation name that passed the five rule at the model's door (R2); it lives only under
// `funding-private/categories/`, never in a manifest, a log or a report. A manifest names each
// item by its input hash. Each request is reserved on the `donors` line before its batch exists,
// and the manifest is written before the batch (D-283, D-284); a refusal on the line stops donor
// submissions only.
import {
  AI_MODEL,
  DONOR_FIELDS,
  DONOR_ITEMS_PER_REQUEST,
  DONOR_PROMPT_VERSION,
  DonorCategoryItemSchema,
  LedgerSession,
  ProviderError,
  UsageLimitError,
  buildDonorCategoryRequest,
  donorReservationMicroUsd,
  monthState,
  shareMicroUsd,
  toMessageParams,
} from '@citizenrun/ai';
import type {
  AiBatchItem,
  AiClient,
  AiRequest,
  DonorCategoryItem,
  DonorField,
  DonorSchemeCategory,
  LedgerWorkflow,
} from '@citizenrun/ai';
import { IsoDateSchema, newId } from '@citizenrun/shared';
import { z } from 'zod';
import { writeOpenMarker } from '../../extract/batch-files.ts';
import {
  donorsCapOf,
  labelsCapOf,
  ledgerMonth,
  readDonorsStopped,
  readLedgerObjects,
  writeDonorsStopped,
  writeLedgerObject,
  writeMonthTotal,
  writeStopped,
} from '../../extract/ledger.ts';
import { PipelinePoolContext } from '../../extract/pool-state.ts';
import { BatchIdSchema, DonorManifestSchema } from '../../extract/manifest.ts';
import type { DonorManifest } from '../../extract/manifest.ts';
import { groupBatches } from '../../extract/submit.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../../lib/ndjson.ts';
import type { RunContext } from '../../lib/runner.ts';
import { InputHashSchema } from './cache.ts';

/** `funding-private/categories/queue.ndjson.gz`: private, rewritten per run. */
export const CATEGORY_QUEUE_KEY = 'funding-private/categories/queue.ndjson.gz';
const REVIEW_PREFIX = 'funding-private/categories/review/';
const REVIEW_RUN_ID = /^[A-Za-z0-9-]{1,64}$/;

/** `funding-private/categories/review/<run id>.ndjson.gz`: the seeded review sample; private. */
export function categoryReviewKey(runId: string): string {
  if (!REVIEW_RUN_ID.test(runId)) throw new RangeError('not a run id');
  return `${REVIEW_PREFIX}${runId}.ndjson.gz`;
}

const NDJSON_GZ_TYPE = 'application/gzip';
const VersionSchema = z.string().regex(/^[A-Za-z0-9.-]{1,40}$/);
/** The longest line of a scheme category's definition in the prompt's fixed block. */
const DEFINITION_MAX = 200;

/** One text waiting for the model: its input hash, field and normalised text, never a name. */
export const CategoryQueueEntrySchema = z
  .strictObject({
    hash: InputHashSchema,
    field: z.enum(DONOR_FIELDS),
    text: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[^\r\n]+$/),
    /** The cents the rows that used the text carried in the pass that queued it. */
    cents: z.int().min(0),
    scheme_version: VersionSchema,
    prompt_version: VersionSchema,
    /** 2 after one refusal, truncation or invalid answer; a second failure drops the text. */
    attempt: z.union([z.literal(1), z.literal(2)]),
    /** The batch the text was sent in; null while it waits. */
    batch_id: BatchIdSchema.nullable(),
    enqueued_on: IsoDateSchema,
  })
  .refine((entry) => DonorCategoryItemSchema.safeParse({ n: 1, ...pick(entry) }).success, {
    message: 'text longer than its field allows',
  });
export type CategoryQueueEntry = z.infer<typeof CategoryQueueEntrySchema>;

function pick(entry: { readonly field: DonorField; readonly text: string }) {
  return { field: entry.field, text: entry.text };
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Queue order: organisation names first (few, and the draft waits for them), then texts by the
 * cents they carried, descending, then hash.
 */
export function compareCategoryQueue(a: CategoryQueueEntry, b: CategoryQueueEntry): number {
  const orgA = a.field === 'organisation' ? 0 : 1;
  const orgB = b.field === 'organisation' ? 0 : 1;
  if (orgA !== orgB) return orgA - orgB;
  if (a.cents !== b.cents) return b.cents - a.cents;
  return byString(a.hash, b.hash);
}

/** The queue; an absent file is empty. */
export async function readCategoryQueue(bucket: DataBucket): Promise<CategoryQueueEntry[]> {
  const found = await bucket.getStream(CATEGORY_QUEUE_KEY);
  if (found === null) return [];
  const entries: CategoryQueueEntry[] = [];
  for await (const entry of readNdjsonGz(found.body, CategoryQueueEntrySchema)) {
    entries.push(entry);
  }
  return entries;
}

/** Writes the queue in queue order, each entry validated first. */
export async function writeCategoryQueue(
  bucket: DataBucket,
  entries: Iterable<CategoryQueueEntry>,
): Promise<void> {
  const sorted = [...entries].sort(compareCategoryQueue);
  await bucket.putBytes(
    CATEGORY_QUEUE_KEY,
    encodeNdjsonGz(sorted.map((entry) => CategoryQueueEntrySchema.parse(entry))),
    NDJSON_GZ_TYPE,
  );
}

/**
 * Merges texts into the queue by hash: a text already queued keeps its attempt and batch and takes
 * the larger of the two cents; a new one is added. Returns the number added.
 */
export async function mergeIntoCategoryQueue(
  bucket: DataBucket,
  additions: readonly CategoryQueueEntry[],
): Promise<number> {
  if (additions.length === 0) return 0;
  const queue = new Map((await readCategoryQueue(bucket)).map((entry) => [entry.hash, entry]));
  let added = 0;
  for (const entry of additions) {
    const existing = queue.get(entry.hash);
    if (existing === undefined) {
      queue.set(entry.hash, entry);
      added += 1;
    } else if (entry.cents > existing.cents) {
      queue.set(entry.hash, { ...existing, cents: entry.cents });
    }
  }
  await writeCategoryQueue(bucket, queue.values());
  return added;
}

/**
 * The scheme as the prompt shows it: every category in `sort` order with its code, kind, name and
 * one line of its basis quote (the NAICS or FEC wording) as the definition. The prompt itself
 * leaves the statuses out.
 */
export function donorSchemeOf(files: CategoryFiles): DonorSchemeCategory[] {
  return [...files.scheme.categories]
    .sort((a, b) => a.sort - b.sort)
    .map((category) => ({
      code: category.code,
      kind: category.kind,
      name: category.name,
      definition: category.basis.quote.replace(/\s+/g, ' ').trim().slice(0, DEFINITION_MAX),
    }));
}

/** The run id of the donors ledger object and pending manifests (the page submit may share it). */
export function donorRunId(runId: string): string {
  return `${runId}-donors`;
}

export type DonorSubmitDeps = {
  readonly ai: AiClient;
  readonly budgetUsd: number;
  readonly donorsBudgetUsd: number;
  readonly files: CategoryFiles;
  /** The one-hour cache on the fixed block (DONOR_CACHE). */
  readonly cache: boolean;
  readonly workflow: LedgerWorkflow;
};

export type DonorSubmitReport = {
  readonly requests: number;
  readonly batches: readonly string[];
  /** Texts taken off the queue unsent: a scheme or prompt version that is no longer current. */
  readonly dropped: number;
  readonly stopped: 'share_exhausted' | 'donors_exhausted' | 'workspace_limit' | null;
  readonly exitCode: 0 | 1;
};

type Reserved = {
  readonly customId: string;
  readonly request: AiRequest;
  readonly texts: readonly { readonly n: number; readonly entry: CategoryQueueEntry }[];
  readonly microUsd: number;
  readonly bytes: number;
  readonly reservationId: string;
};

function lineBytes(customId: string, request: AiRequest): number {
  const line = JSON.stringify({ custom_id: customId, params: toMessageParams(AI_MODEL, request) });
  return Buffer.byteLength(line, 'utf8') + 1;
}

function sum(items: readonly Reserved[]): number {
  return items.reduce((total, item) => total + item.microUsd, 0);
}

/**
 * `ai-submit --kind donor` after the key, the switch and the budgets were checked: the waiting texts
 * in queue order, 100 to a request, each request reserved on `donors`; batches of at most 10,000
 * requests, each manifest written before its batch.
 */
export async function runDonorSubmit(
  ctx: RunContext,
  deps: DonorSubmitDeps,
): Promise<DonorSubmitReport> {
  const { bucket, log } = ctx;
  const month = ledgerMonth(ctx.now);
  const runId = donorRunId(ctx.runId);
  const objects = await readLedgerObjects(bucket, month);
  const capMicroUsd = shareMicroUsd(deps.budgetUsd);
  const poolCtx = await PipelinePoolContext.open({
    ctx,
    ai: deps.ai,
    month,
    totalCapMicroUsd: capMicroUsd,
    ledgerObjects: objects,
    workflow: deps.workflow,
    runIdPrefix: runId,
  });
  const pipelineStopped = await poolCtx.checkStoppedOnStart();
  if (pipelineStopped !== null) {
    log.info('donor_submit.stopped', { reason: pipelineStopped });
    return { requests: 0, batches: [], dropped: 0, stopped: pipelineStopped, exitCode: 0 };
  }
  const donorsStopped = await readDonorsStopped(bucket, month);
  if (donorsStopped !== null) {
    log.info('donor_submit.stopped', { reason: donorsStopped.reason });
    return { requests: 0, batches: [], dropped: 0, stopped: donorsStopped.reason, exitCode: 0 };
  }

  const scheme = donorSchemeOf(deps.files);
  const schemeVersion = deps.files.scheme.scheme_version;
  const queue = new Map((await readCategoryQueue(bucket)).map((entry) => [entry.hash, entry]));
  const stale = [...queue.values()].filter(
    (entry) =>
      entry.scheme_version !== schemeVersion || entry.prompt_version !== DONOR_PROMPT_VERSION,
  );
  for (const entry of stale) queue.delete(entry.hash);
  const waiting = [...queue.values()]
    .filter((entry) => entry.batch_id === null)
    .sort(compareCategoryQueue);

  const donorsCap = shareMicroUsd(deps.donorsBudgetUsd);
  const session = new LedgerSession({
    runId,
    workflow: deps.workflow,
    now: ctx.now,
    capMicroUsd,
    state: monthState(objects),
    labelsCapMicroUsd: null,
    labelsState: monthState(objects, 'labels'),
    donorsCapMicroUsd: donorsCap,
    donorsState: monthState(objects, 'donors'),
    newId,
  });

  const reserved: Reserved[] = [];
  let stopped: DonorSubmitReport['stopped'] = null;
  for (let start = 0; start < waiting.length; start += DONOR_ITEMS_PER_REQUEST) {
    const texts = waiting
      .slice(start, start + DONOR_ITEMS_PER_REQUEST)
      .map((entry, index) => ({ n: index + 1, entry }));
    const items: DonorCategoryItem[] = texts.map(({ n, entry }) => ({
      n,
      field: entry.field,
      text: entry.text,
    }));
    const built = buildDonorCategoryRequest({ items }, scheme, { cache: deps.cache });
    const microUsd = donorReservationMicroUsd(built.request);
    const reservation = session.reserve(built.customId, microUsd, 'donors');
    if (!reservation.ok) {
      stopped = reservation.reason;
      break;
    }
    reserved.push({
      customId: built.customId,
      request: built.request,
      texts,
      microUsd,
      bytes: lineBytes(built.customId, built.request),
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
      groups.push(...split.groups);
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

  if (bucket.dryRun) {
    const dryReserved = groups.flat();
    log.info('donor_submit.dry_run', {
      texts: waiting.length,
      requests: dryReserved.length,
      batches: groups.length,
      reservedMicroUsd: sum(dryReserved),
      stale: stale.length,
      stopped,
    });
    return { requests: dryReserved.length, batches: [], dropped: 0, stopped, exitCode: 0 };
  }

  if (stale.length > 0) await writeCategoryQueue(bucket, queue.values());

  const batches: string[] = [];
  const kept: Reserved[] = [];
  let exitCode: 0 | 1 = 0;
  for (const [index, group] of groups.entries()) {
    const dropLater = () => {
      session.drop(groups.slice(index).flatMap((g) => g.map((item) => item.reservationId)));
    };
    const batchItems: AiBatchItem[] = group.map((item) => ({
      customId: item.customId,
      request: item.request,
    }));
    const manifest: DonorManifest = {
      run_id: runId,
      created_at: ctx.now.toISOString(),
      purpose: 'donors',
      model: AI_MODEL,
      prompt_version: DONOR_PROMPT_VERSION,
      scheme_version: schemeVersion,
      cache: deps.cache,
      batch_id: null,
      items: group.map((item) => ({
        custom_id: item.customId,
        kind: 'donor_category',
        texts: item.texts.map(({ n, entry }) => ({
          n,
          field: entry.field,
          hash: entry.hash,
          attempt: entry.attempt,
        })),
        reserved_micro_usd: item.microUsd,
      })),
    };
    const pendingKey = bucketKeys.aiBatchPendingManifest(runId, index + 1);
    if (poolCtx.isTwoKeyMode) {
      const result = await poolCtx.submitBatch({
        items: batchItems,
        entries: group.map((item) => ({
          customId: item.customId,
          microUsd: item.microUsd,
          line: 'donors',
        })),
        writePending: () => bucket.putJson(pendingKey, manifest, DonorManifestSchema),
        deletePending: () => bucket.delete([pendingKey]),
      });
      if (!result.ok) {
        if (result.kind === 'exhausted') {
          stopped = result.reason;
          if (result.reason === 'workspace_limit') {
            log.warn('donor_submit.workspace_limit', { scope: 'all_keys' });
          }
          break;
        }
        if (result.kind === 'rejected') {
          log.error('donor_submit.batch_rejected', {
            status: result.error.status,
            errorType: result.error.errorType,
            key: result.key,
          });
          exitCode = 1;
          break;
        }
        log.error('donor_submit.batch_unknown', {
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
        DonorManifestSchema,
      );
      await writeOpenMarker(bucket, {
        batch_id: batchId,
        created_at: ctx.now.toISOString(),
        purpose: 'donors',
        items: group.length,
      });
      await bucket.delete([pendingKey]);
      for (const item of group) {
        for (const { entry } of item.texts) queue.set(entry.hash, { ...entry, batch_id: batchId });
      }
      await writeCategoryQueue(bucket, queue.values());
      batches.push(batchId);
      kept.push(...group);
      continue;
    }
    // D-284: the manifest exists before the batch does.
    await bucket.putJson(pendingKey, manifest, DonorManifestSchema);
    let batchId: string;
    try {
      ({ batchId } = await deps.ai.createBatch(batchItems));
    } catch (error) {
      if (error instanceof UsageLimitError) {
        // D-283: the workspace limit stops submitting for the month; the batch was not created.
        await writeStopped(bucket, month, 'workspace_limit', ctx.now);
        await bucket.delete([pendingKey]);
        dropLater();
        stopped = 'workspace_limit';
        log.warn('donor_submit.workspace_limit', { scope: error.scope });
        break;
      }
      if (error instanceof ProviderError && !error.retryable) {
        await bucket.delete([pendingKey]);
        dropLater();
        log.error('donor_submit.batch_rejected', {
          status: error.status,
          errorType: error.errorType,
        });
        exitCode = 1;
        break;
      }
      if (error instanceof ProviderError) {
        // The batch may exist: the pending manifest stays for collect to adopt.
        dropLater();
        log.error('donor_submit.batch_unknown', {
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
      DonorManifestSchema,
    );
    await writeOpenMarker(bucket, {
      batch_id: batchId,
      created_at: ctx.now.toISOString(),
      purpose: 'donors',
      items: group.length,
    });
    await bucket.delete([pendingKey]);
    session.assignBatch(
      group.map((item) => item.reservationId),
      batchId,
    );
    for (const item of group) {
      for (const { entry } of item.texts) queue.set(entry.hash, { ...entry, batch_id: batchId });
    }
    await writeCategoryQueue(bucket, queue.values());
    batches.push(batchId);
    kept.push(...group);
  }

  // A failed batch dropped the reservations the refusal was counted against: nothing is spent.
  if (exitCode === 1 && (stopped === 'share_exhausted' || stopped === 'donors_exhausted')) {
    stopped = null;
  }
  if (stopped === 'share_exhausted') {
    if (poolCtx.isTwoKeyMode) {
      await poolCtx.recordStoppedIfNoRoom('share_exhausted', unplacedMinMicroUsd);
    } else {
      await writeStopped(bucket, month, 'share_exhausted', ctx.now);
    }
  } else if (stopped === 'donors_exhausted') {
    // D-946: donor submissions stop for the month; pages and labels go on.
    await writeDonorsStopped(bucket, month, ctx.now);
  }
  const object = poolCtx.isTwoKeyMode ? null : session.toObject();
  if (object !== null) await writeLedgerObject(bucket, month, object);
  if (object !== null || batches.length > 0 || stopped !== null) {
    await writeMonthTotal(bucket, month, ctx.now, labelsCapOf(ctx.env), log, donorsCapOf(ctx.env));
  }
  log.info('donor_submit.done', {
    texts: waiting.length,
    requests: kept.length,
    batches: batches.length,
    reservedMicroUsd: sum(kept),
    stale: stale.length,
    stopped,
    exitCode,
  });
  return { requests: kept.length, batches, dropped: stale.length, stopped, exitCode };
}
