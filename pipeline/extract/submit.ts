// `ai-submit` (PIPE-ai-runner "Submit", D-283, D-284): reserve the worst case of each queued entry
// against the month's share, then create batches, each manifest written before its batch exists.
// The daily run also merges the entries of the daily crawl's change events; `--urgent` submits only
// the open-window notice and calendar entries, under the same ledger (PIPE-extract-on-change).
import {
  AI_MODEL,
  ESCALATION_DAILY_BUDGET_USD,
  ESCALATION_MAX_TOKENS,
  ESCALATION_MODEL,
  ESCALATION_MONTHLY_BUDGET_USD,
  ESCALATION_ON,
  EXTRACTION_MAX_TOKENS,
  EXTRACT_PROMPT_VERSION,
  LedgerSession,
  ProviderError,
  PromptTooLargeError,
  SECOND_PASS_PROMPT_VERSION,
  UsageLimitError,
  dayState,
  isAiPool,
  monthState,
  reservationMicroUsd,
  reservedOutputTokens,
  shareMicroUsd,
  toMessageParams,
} from '@citizenrun/ai';
import type {
  AiBatchItem,
  AiClient,
  AiRequest,
  ExtractPromptVersion,
  LedgerLine,
} from '@citizenrun/ai';
import { newId } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import { addRunCounts } from '../lib/run-record.ts';
import { StageOutputMismatchError, StageOutputMissingError, readStageRows } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { URGENT_PAGE_KINDS, readChangesWithCursor, writeChangeCursor } from './changes.ts';
import type { ChangeEntriesCursorResult } from './changes.ts';
import { writeManifest, writeOpenMarker } from './batch-files.ts';
import type { Manifest } from './batch-files.ts';
import {
  escalationReasonForEntry,
  firstOfNextMonthUtc,
  hasOfficerNames,
  nextUtcDay,
} from './escalation.ts';
import {
  clearStopped,
  labelsCapOf,
  ledgerMonth,
  readLedgerObjects,
  readStopped,
  writeLedgerObject,
  writeMonthTotal,
  writeStopped,
} from './ledger.ts';
import type { StopReason } from './ledger.ts';
import { PipelinePoolContext } from './pool-state.ts';
import { fileGroups } from './parallel-files.ts';
import { PassANothingKept, TextMissing, customIdFor, requestForEntry } from './prompts.ts';
import {
  compareQueue,
  inFlightKeys,
  mergeIncoming,
  mergedQueue,
  queueKey,
  readQueue,
  writeQueue,
} from './queue.ts';
import type { QueueEntry, QueuePageKind } from './queue.ts';
import { S06_CRAWL_FILES, UnitRowSchema } from './stage6-files.ts';
import { appendAll } from '../lib/arrays.ts';

/** At most this many requests in one batch (the API allows 100,000). */
export const BATCH_MAX_REQUESTS = 10_000;
/** At most this many bytes of requests in one batch (the API allows 256 MB). */
export const BATCH_MAX_BYTES = 200_000_000;
/** Candidates prepared and submitted per incremental chunk. */
export const SUBMIT_CHUNK_SIZE = 500;
/** Bounded parallel bucket reads while building requests inside a chunk. */
export const SUBMIT_READ_CONCURRENCY = 16;

export type SubmitDeps = {
  readonly ai: AiClient;
  readonly budgetUsd: number;
  readonly purpose: 'extract' | 'calibration';
  readonly select?: (queue: readonly QueueEntry[]) => readonly QueueEntry[];
  /** `ai-submit --urgent`: only `selectUrgent`'s entries are reserved and batched. */
  readonly urgent?: boolean;
  /**
   * `ai-submit --hourly`: reserves and batches open-window notices/calendars plus deferred or
   * ready escalated pages so pages refused by the daily ceiling go out in the next run of the
   * same day once open batches settle.
   */
  readonly hourly?: boolean;
  /**
   * The entries of the daily crawl's change events, merged with the incoming files; for an
   * `extract` run read via the change-events cursor unless a test gives them. A calibration reads none.
   */
  readonly changes?: (ctx: RunContext, urgent: boolean) => Promise<readonly QueueEntry[]>;
  /** Entries processed per chunk; defaults to SUBMIT_CHUNK_SIZE (500). */
  readonly chunkSize?: number;
  /** Concurrent bucket reads while building requests in a chunk; defaults to 16. */
  readonly readConcurrency?: number;
  /** Wall-clock budget in minutes; stops before starting a new chunk once exceeded. */
  readonly budgetMinutes?: number | null;
  /** Clock in milliseconds for budget checks; defaults to Date.now. */
  readonly clock?: () => number;
  /** Override ESCALATION_ON for hard-page routing; defaults to ESCALATION_ON. */
  readonly escalationOn?: boolean;
  /** Override monthly escalation ceiling in US dollars; defaults to ESCALATION_MONTHLY_BUDGET_USD. */
  readonly escalationMonthlyBudgetUsd?: number;
  /** Override rolling daily escalation ceiling in US dollars; defaults to ESCALATION_DAILY_BUDGET_USD. */
  readonly escalationDailyBudgetUsd?: number;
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

function sum(items: readonly { readonly microUsd: number }[]): number {
  return items.reduce((total, item) => total + item.microUsd, 0);
}

/** Unique append-only ledger object run id for the Nth flushed batch of a run (first keeps `runId`). */
function ledgerRunId(runId: string, seq: number): string {
  if (seq === 1) {
    return runId;
  }
  const suffix = `-b${String(seq)}`;
  return `${runId.slice(0, 60 - suffix.length)}${suffix}`;
}

type PreparedItem = {
  readonly entry: QueueEntry;
  readonly customId: string;
  readonly microUsd: number;
  readonly bytes: number;
  readonly request: AiRequest;
  readonly promptVersion: ExtractPromptVersion | null;
  readonly model: string;
  readonly line: Extract<LedgerLine, 'pages' | 'escalation'>;
};

/** Partitions prepared items by model while preserving walk order within each model. */
function groupBatchesByModel(reserved: readonly PreparedItem[]): PreparedItem[][] {
  const byModel = new Map<string, PreparedItem[]>();
  for (const item of reserved) {
    const bucket = byModel.get(item.model);
    if (bucket === undefined) {
      byModel.set(item.model, [item]);
    } else {
      bucket.push(item);
    }
  }
  const groups: PreparedItem[][] = [];
  for (const items of byModel.values()) {
    appendAll(groups, groupBatches(items));
  }
  return groups;
}

type BuildOutcome =
  | {
      readonly kind: 'ok';
      readonly request: AiRequest;
      readonly estimatedTokens: number;
      readonly promptVersion: ExtractPromptVersion | null;
      readonly pageText: string | null;
    }
  | { readonly kind: 'too_large' }
  | { readonly kind: 'missing' };

async function buildEntryRequest(bucket: DataBucket, entry: QueueEntry): Promise<BuildOutcome> {
  try {
    const built = await requestForEntry(bucket, entry);
    return { kind: 'ok', ...built };
  } catch (error) {
    if (error instanceof PromptTooLargeError) {
      return { kind: 'too_large' };
    }
    if (error instanceof TextMissing || error instanceof PassANothingKept) {
      return { kind: 'missing' };
    }
    throw error;
  }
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
 * The entries `ai-submit --hourly` reserves and batches, in queue order: every urgent notice or
 * calendar entry plus every escalated entry (such as hard pages deferred earlier the same day when
 * open reservations hit the daily cap). Clean non-urgent pages stay queued for the daily run.
 */
export function selectHourly(
  entries: readonly QueueEntry[],
  crawlKinds: ReadonlyMap<string, ReadonlySet<QueuePageKind>> = new Map(),
  opts: { readonly escalationOn?: boolean } = {},
): QueueEntry[] {
  const urgentKeys = new Set(selectUrgent(entries, crawlKinds).map(queueKey));
  return entries
    .filter(
      (entry) =>
        urgentKeys.has(queueKey(entry)) ||
        escalationReasonForEntry(entry, {
          ...(opts.escalationOn === undefined ? {} : { escalationOn: opts.escalationOn }),
          purpose: 'extract',
        }) !== null,
    )
    .sort(compareQueue);
}

/** Strips `not_before` from a queue entry so it is eligible on the very next run of the day. */
function withoutNotBefore(entry: QueueEntry): QueueEntry {
  if (entry.not_before === undefined) {
    return entry;
  }
  const next = { ...entry };
  delete next.not_before;
  return next;
}

function resolvedNamesRank(entry: QueueEntry, outcome: BuildOutcome): number {
  if (entry.has_names === true) return 2;
  if (entry.has_names === false) return 0;
  if (outcome.kind !== 'ok' || outcome.pageText === null) return 1;
  if (hasOfficerNames(outcome.pageText)) return 2;
  // Only demote pages that actually look for holder names or are escalated roster reads;
  // notice/calendar/salary-only pages stay neutral.
  if (
    entry.fields.includes('holder_name') ||
    entry.page_kind === 'roster' ||
    entry.escalate !== undefined
  ) {
    return 0;
  }
  return 1;
}
/**
 * Incremental submit: checks the stopped file, merges incoming and change entries (persisting the
 * change cursor after the queue write), then processes queue candidates in bounded chunks. Inside
 * each chunk, requests are built once in bounded parallel, reserved in queue order, and submitted
 * with manifest-before-createBatch ordering, saving queue, ledger and month total after every
 * batch. Stops cleanly with `'time_budget'` when the wall-clock budget is reached.
 * On a dry-run bucket it walks chunks without provider calls or writes.
 */
export async function runSubmit(ctx: RunContext, deps: SubmitDeps): Promise<SubmitReport> {
  const { bucket, log } = ctx;
  const month = ledgerMonth(ctx.now);
  const capMicroUsd = shareMicroUsd(deps.budgetUsd);
  const workflow = deps.purpose === 'calibration' ? 'ai-calibrate' : 'ai-submit';
  const usesPool = isAiPool(deps.ai);

  let initialObjects: Awaited<ReturnType<typeof readLedgerObjects>> | null = null;
  let poolCtx: PipelinePoolContext | null = null;
  let staleShareStopped = false;
  if (usesPool) {
    initialObjects = await readLedgerObjects(bucket, month);
    poolCtx = await PipelinePoolContext.open({
      ctx,
      ai: deps.ai,
      month,
      totalCapMicroUsd: capMicroUsd,
      ledgerObjects: initialObjects,
      workflow,
      runIdPrefix: ctx.runId,
    });
    const startStopped = await poolCtx.checkStoppedOnStart();
    if (startStopped !== null) {
      log.info('ai_submit.stopped', { reason: startStopped });
      return {
        reserved: 0,
        batches: [],
        droppedTooLarge: 0,
        stopped: startStopped,
        exitCode: 0,
      };
    }
    if (!poolCtx.isTwoKeyMode) {
      const existing = await readStopped(bucket, month);
      if (existing?.reason === 'share_exhausted') {
        staleShareStopped = true;
      }
    }
  } else {
    const alreadyStopped = await readStopped(bucket, month);
    if (alreadyStopped !== null) {
      if (alreadyStopped.reason !== 'share_exhausted') {
        log.info('ai_submit.stopped', { reason: alreadyStopped.reason });
        return {
          reserved: 0,
          batches: [],
          droppedTooLarge: 0,
          stopped: alreadyStopped.reason,
          exitCode: 0,
        };
      }
      initialObjects = await readLedgerObjects(bucket, month);
      const state = monthState(initialObjects);
      if (state.settledMicroUsd + state.reservedMicroUsd >= capMicroUsd) {
        log.info('ai_submit.stopped', { reason: alreadyStopped.reason });
        return {
          reserved: 0,
          batches: [],
          droppedTooLarge: 0,
          stopped: alreadyStopped.reason,
          exitCode: 0,
        };
      }
      // The monthly cap is now above settled + reserved spend; resume and clear the stale stop
      // file once at least one queued entry fits the raised limit.
      staleShareStopped = true;
    }
  }

  const clock = deps.clock ?? Date.now;
  const startedAtMs = clock();
  const deadline =
    deps.budgetMinutes === undefined || deps.budgetMinutes === null
      ? null
      : startedAtMs + deps.budgetMinutes * 60_000;
  const chunkSize = Math.max(1, deps.chunkSize ?? SUBMIT_CHUNK_SIZE);
  const readConcurrency = Math.max(1, deps.readConcurrency ?? SUBMIT_READ_CONCURRENCY);

  const dryRun = bucket.dryRun;
  const urgent = deps.urgent === true;
  const hourly = deps.hourly === true;
  const urgentChanges = urgent || hourly;
  let changeCursorResult: ChangeEntriesCursorResult | null = null;
  let changes: readonly QueueEntry[];
  if (deps.changes !== undefined) {
    changes = await deps.changes(ctx, urgentChanges);
  } else if (deps.purpose === 'extract') {
    changeCursorResult = await readChangesWithCursor(ctx, { urgent: urgentChanges });
    changes = changeCursorResult.entries;
  } else {
    changes = [];
  }

  let queueEntries: QueueEntry[];
  if (dryRun) {
    queueEntries = (await mergedQueue(bucket, log, changes)).queue;
  } else {
    await mergeIncoming(bucket, log, changes);
    if (changeCursorResult !== null && changeCursorResult.cursorChanged) {
      await writeChangeCursor(bucket, urgentChanges, changeCursorResult.cursor);
    }
    queueEntries = await readQueue(bucket);
  }
  const queue = new Map(queueEntries.map((entry) => [queueKey(entry), entry]));

  const objects = initialObjects ?? (await readLedgerObjects(bucket, month));
  let currentState = monthState(objects);
  const labelsState = monthState(objects, 'labels');
  const escalationOn = deps.escalationOn ?? ESCALATION_ON;
  const escalationMonthlyCapMicroUsd = shareMicroUsd(
    deps.escalationMonthlyBudgetUsd ?? ESCALATION_MONTHLY_BUDGET_USD,
  );
  const escalationDailyCapMicroUsd = shareMicroUsd(
    deps.escalationDailyBudgetUsd ?? ESCALATION_DAILY_BUDGET_USD,
  );
  let escalationMonthState = monthState(objects, 'escalation');
  let escalationDayState = dayState(objects, ctx.today, 'escalation');

  // Skip entries already represented by an open batch or pending manifest so a run resuming
  // after a crash right after createBatch never submits or pays for the same entry twice.
  const inFlight = await inFlightKeys(bucket);
  const availableEntries =
    inFlight.size === 0
      ? queueEntries
      : queueEntries.filter((entry) => !inFlight.has(queueKey(entry)));

  const candidates = urgent
    ? selectUrgent(availableEntries, await crawlPageKinds(bucket, availableEntries))
    : hourly
      ? selectHourly(availableEntries, await crawlPageKinds(bucket, availableEntries), {
          escalationOn,
        })
      : deps.select
        ? deps.select(availableEntries)
        : [...availableEntries].sort(compareQueue);

  const batches: string[] = [];
  const kept: PreparedItem[] = [];
  let dryRunBatches = 0;
  let droppedTooLarge = 0;
  let textMissing = 0;
  let deferredEscalation = 0;
  let stopped: StopReason | null = null;
  let exitCode: 0 | 1 = 0;
  let batchSeq = 0;
  let ledgerSeq = 0;
  let unplacedMinMicroUsd = 1;

  for (let offset = 0; offset < candidates.length; offset += chunkSize) {
    if (deadline !== null && clock() >= deadline) {
      stopped = 'time_budget';
      break;
    }
    const chunk = candidates.slice(offset, offset + chunkSize);
    const ready = chunk.filter(
      (entry) => entry.not_before === undefined || entry.not_before <= ctx.today,
    );
    if (ready.length === 0) {
      continue;
    }

    const builtOutcomes: { readonly entry: QueueEntry; readonly outcome: BuildOutcome }[] = [];
    for await (const { row: entry, result: outcome } of fileGroups(
      ready,
      queueKey,
      (entry) => buildEntryRequest(bucket, entry),
      readConcurrency,
    )) {
      builtOutcomes.push({ entry, outcome });
    }
    // Prioritize pages with detected person/officer names ahead of empty pages before reserving
    // against daily and monthly caps, including pre-existing queue entries without `has_names`.
    // Preserve custom caller selection order (such as calibration) when `deps.select` is set.
    if (deps.select === undefined) {
      builtOutcomes.sort((a, b) => {
        const resubmit = Number(b.entry.resubmit === true) - Number(a.entry.resubmit === true);
        if (resubmit !== 0) return resubmit;
        const names = resolvedNamesRank(b.entry, b.outcome) - resolvedNamesRank(a.entry, a.outcome);
        if (names !== 0) return names;
        return compareQueue(a.entry, b.entry);
      });
    }

    const chunkReserved: PreparedItem[] = [];
    const chunkRemoved: string[] = [];
    const chunkDeferred: QueueEntry[] = [];
    let chunkReservedMicroUsd = 0;
    let chunkEscalationReservedMicroUsd = 0;
    let shareSkipped = false;
    let reservedAfterShareSkip = false;
    for (const { entry, outcome } of builtOutcomes) {
      if (outcome.kind === 'too_large') {
        chunkRemoved.push(queueKey(entry));
        droppedTooLarge += 1;
        continue;
      }
      if (outcome.kind === 'missing') {
        chunkRemoved.push(queueKey(entry));
        textMissing += 1;
        continue;
      }
      const customId = customIdFor(entry);
      const escalationReason = escalationReasonForEntry(entry, {
        escalationOn,
        purpose: deps.purpose,
        text: outcome.pageText,
      });
      const escalated = escalationReason !== null;
      const model = escalated ? ESCALATION_MODEL : AI_MODEL;
      const line: Extract<LedgerLine, 'pages' | 'escalation'> = escalated ? 'escalation' : 'pages';
      const request: AiRequest = escalated
        ? { ...outcome.request, model, maxTokens: ESCALATION_MAX_TOKENS }
        : outcome.request;
      const microUsd = escalated
        ? reservationMicroUsd(model, 'batch', outcome.estimatedTokens, ESCALATION_MAX_TOKENS)
        : reservationMicroUsd(
            AI_MODEL,
            'batch',
            outcome.estimatedTokens,
            reservedOutputTokens(EXTRACTION_MAX_TOKENS),
          );
      if (escalated) {
        const detectedNames =
          entry.has_names ??
          (outcome.pageText !== null ? hasOfficerNames(outcome.pageText) : undefined);
        const withNames = (target: QueueEntry): QueueEntry =>
          detectedNames === undefined ? target : { ...target, has_names: detectedNames };
        if (
          escalationMonthState.settledMicroUsd +
            escalationMonthState.reservedMicroUsd +
            chunkEscalationReservedMicroUsd +
            microUsd >
          escalationMonthlyCapMicroUsd
        ) {
          const settledExceedsMonth =
            escalationMonthState.settledMicroUsd + microUsd > escalationMonthlyCapMicroUsd;
          chunkDeferred.push(
            withNames(
              settledExceedsMonth
                ? {
                    ...entry,
                    escalate: escalationReason,
                    not_before: firstOfNextMonthUtc(ctx.now),
                  }
                : {
                    ...withoutNotBefore(entry),
                    escalate: escalationReason,
                  },
            ),
          );
          deferredEscalation += 1;
          continue;
        }
        if (
          escalationDayState.settledMicroUsd +
            escalationDayState.reservedMicroUsd +
            chunkEscalationReservedMicroUsd +
            microUsd >
          escalationDailyCapMicroUsd
        ) {
          // When open reservations pushed today over the daily cap, keep the entry ready for the
          // next hourly run of the same day after collect settles them at actual cost. Defer to
          // tomorrow only when already-settled spend leaves no room today.
          const settledExceedsDay =
            escalationDayState.settledMicroUsd + microUsd > escalationDailyCapMicroUsd;
          chunkDeferred.push(
            withNames(
              settledExceedsDay
                ? {
                    ...entry,
                    escalate: escalationReason,
                    not_before: nextUtcDay(ctx.now),
                  }
                : {
                    ...withoutNotBefore(entry),
                    escalate: escalationReason,
                  },
            ),
          );
          deferredEscalation += 1;
          continue;
        }
      }
      if (
        currentState.settledMicroUsd +
          currentState.reservedMicroUsd +
          chunkReservedMicroUsd +
          microUsd >
        capMicroUsd
      ) {
        if (escalated) {
          chunkDeferred.push({
            ...entry,
            escalate: escalationReason,
            not_before: firstOfNextMonthUtc(ctx.now),
          });
          deferredEscalation += 1;
          continue;
        }
        shareSkipped = true;
        continue;
      }
      const serialized = JSON.stringify({
        custom_id: customId,
        params: toMessageParams(model, request),
      });
      chunkReservedMicroUsd += microUsd;
      if (escalated) {
        chunkEscalationReservedMicroUsd += microUsd;
      } else if (shareSkipped) {
        reservedAfterShareSkip = true;
      }
      chunkReserved.push({
        entry,
        customId,
        microUsd,
        bytes: Buffer.byteLength(serialized, 'utf8') + 1,
        request,
        promptVersion: outcome.promptVersion,
        model,
        line,
      });
    }
    if (shareSkipped && !reservedAfterShareSkip) {
      stopped = 'share_exhausted';
    }

    const rawGroups = groupBatchesByModel(chunkReserved);
    let groups: PreparedItem[][] = rawGroups;
    if (poolCtx !== null && poolCtx.isTwoKeyMode) {
      groups = [];
      for (const rawGroup of rawGroups) {
        const split = poolCtx.splitGroupForKeys(rawGroup);
        appendAll(groups, split.groups);
        if (split.exhausted) {
          const placed = split.groups.reduce((n, g) => n + g.length, 0);
          const unplaced = rawGroup[placed];
          if (unplaced !== undefined) {
            unplacedMinMicroUsd = Math.max(unplacedMinMicroUsd, unplaced.microUsd);
          }
          stopped = poolCtx.exhaustedReason();
          break;
        }
      }
    }
    if (dryRun) {
      const keptDry = groups.flat();
      const dryMicroUsd = sum(keptDry);
      const dryEscalationMicroUsd = sum(keptDry.filter((item) => item.line === 'escalation'));
      dryRunBatches += groups.length;
      appendAll(kept, keptDry);
      currentState = {
        settledMicroUsd: currentState.settledMicroUsd,
        reservedMicroUsd: currentState.reservedMicroUsd + dryMicroUsd,
      };
      if (dryEscalationMicroUsd > 0) {
        escalationMonthState = {
          settledMicroUsd: escalationMonthState.settledMicroUsd,
          reservedMicroUsd: escalationMonthState.reservedMicroUsd + dryEscalationMicroUsd,
        };
        escalationDayState = {
          settledMicroUsd: escalationDayState.settledMicroUsd,
          reservedMicroUsd: escalationDayState.reservedMicroUsd + dryEscalationMicroUsd,
        };
      }
      if (stopped !== null) {
        break;
      }
      continue;
    }

    if (staleShareStopped && groups.length > 0) {
      await clearStopped(bucket, month);
      log.info('ai_submit.stopped_cleared', { month });
      staleShareStopped = false;
    }

    if (chunkRemoved.length > 0 || chunkDeferred.length > 0) {
      for (const key of chunkRemoved) {
        queue.delete(key);
      }
      for (const deferred of chunkDeferred) {
        queue.set(queueKey(deferred), deferred);
      }
      await writeQueue(bucket, [...queue.values()]);
    }

    let aborted = false;
    for (const group of groups) {
      const first = group[0];
      if (first === undefined) continue;
      const groupModel = first.model;
      const groupLine = first.line;
      const groupMicroUsd = sum(group);
      const items: AiBatchItem[] = group.map((item) => ({
        customId: item.customId,
        request: item.request,
        model: item.model,
      }));
      const manifest: Manifest = {
        run_id: ctx.runId,
        created_at: ctx.now.toISOString(),
        purpose: deps.purpose,
        model: groupModel,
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
          ...prompted(item.promptVersion ?? undefined),
        })),
      };
      batchSeq += 1;
      const pendingKey = bucketKeys.aiBatchPendingManifest(ctx.runId, batchSeq);

      if (poolCtx !== null) {
        const result = await poolCtx.submitBatch({
          items,
          entries: group.map((item) => ({
            customId: item.customId,
            microUsd: item.microUsd,
            line: item.line,
            model: item.model,
          })),
          writePending: () => writeManifest(bucket, pendingKey, manifest),
          deletePending: () => bucket.delete([pendingKey]),
        });
        if (!result.ok) {
          if (result.kind === 'exhausted') {
            stopped = result.reason;
            if (result.reason === 'workspace_limit') {
              log.warn('ai_submit.workspace_limit', { scope: 'all_keys' });
            }
            aborted = true;
            break;
          }
          if (result.kind === 'rejected') {
            log.error('ai_submit.batch_rejected', {
              status: result.error.status,
              errorType: result.error.errorType,
              key: result.key,
            });
            exitCode = 1;
            aborted = true;
            break;
          }
          log.error('ai_submit.batch_unknown', {
            status: result.error.status,
            errorType: result.error.errorType,
            key: result.key,
          });
          exitCode = 1;
          aborted = true;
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
          purpose: deps.purpose,
          items: group.length,
        });
        await bucket.delete([pendingKey]);
        for (const item of group) {
          queue.delete(queueKey(item.entry));
        }
        await writeQueue(bucket, [...queue.values()]);
        await writeMonthTotal(bucket, month, ctx.now, labelsCapOf(ctx.env), log);
        currentState = {
          settledMicroUsd: currentState.settledMicroUsd,
          reservedMicroUsd: currentState.reservedMicroUsd + groupMicroUsd,
        };
        if (groupLine === 'escalation') {
          escalationMonthState = {
            settledMicroUsd: escalationMonthState.settledMicroUsd,
            reservedMicroUsd: escalationMonthState.reservedMicroUsd + groupMicroUsd,
          };
          escalationDayState = {
            settledMicroUsd: escalationDayState.settledMicroUsd,
            reservedMicroUsd: escalationDayState.reservedMicroUsd + groupMicroUsd,
          };
        }
        batches.push(batchId);
        appendAll(kept, group);
        continue;
      }

      const batchSession = new LedgerSession({
        runId: ledgerRunId(ctx.runId, ledgerSeq + 1),
        workflow,
        now: ctx.now,
        capMicroUsd,
        state: currentState,
        labelsCapMicroUsd: null,
        labelsState,
        escalationCapMicroUsd: escalationMonthlyCapMicroUsd,
        escalationState: escalationMonthState,
        escalationDailyCapMicroUsd: escalationDailyCapMicroUsd,
        escalationDailyState: escalationDayState,
        newId,
      });
      const reservationIds: string[] = [];
      for (const item of group) {
        const reservation = batchSession.reserve(
          item.customId,
          item.microUsd,
          item.line,
          item.model,
        );
        if (!reservation.ok) {
          if (reservation.reason === 'share_exhausted') {
            stopped = 'share_exhausted';
          }
          aborted = true;
          break;
        }
        reservationIds.push(reservation.reservationId);
      }
      if (aborted) {
        break;
      }
      // Manifest exists before the batch is created so a crash never loses track of it.
      await writeManifest(bucket, pendingKey, manifest);
      let batchId: string;
      try {
        ({ batchId } = await deps.ai.createBatch(items));
      } catch (error) {
        if (error instanceof UsageLimitError) {
          await writeStopped(bucket, month, 'workspace_limit', ctx.now);
          await bucket.delete([pendingKey]);
          stopped = 'workspace_limit';
          log.warn('ai_submit.workspace_limit', { scope: error.scope });
          aborted = true;
          break;
        }
        if (error instanceof ProviderError && !error.retryable) {
          await bucket.delete([pendingKey]);
          log.error('ai_submit.batch_rejected', {
            status: error.status,
            errorType: error.errorType,
          });
          exitCode = 1;
          aborted = true;
          break;
        }
        if (error instanceof ProviderError) {
          // The batch may exist: keep the pending manifest for collect to adopt.
          log.error('ai_submit.batch_unknown', {
            status: error.status,
            errorType: error.errorType,
          });
          exitCode = 1;
          aborted = true;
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
      batchSession.assignBatch(reservationIds, batchId);
      for (const item of group) {
        queue.delete(queueKey(item.entry));
      }
      await writeQueue(bucket, [...queue.values()]);
      ledgerSeq += 1;
      const object = batchSession.toObject();
      if (object !== null) {
        await writeLedgerObject(bucket, month, object);
        await writeMonthTotal(bucket, month, ctx.now, labelsCapOf(ctx.env), log);
      }
      currentState = {
        settledMicroUsd: currentState.settledMicroUsd,
        reservedMicroUsd: currentState.reservedMicroUsd + groupMicroUsd,
      };
      if (groupLine === 'escalation') {
        escalationMonthState = {
          settledMicroUsd: escalationMonthState.settledMicroUsd,
          reservedMicroUsd: escalationMonthState.reservedMicroUsd + groupMicroUsd,
        };
        escalationDayState = {
          settledMicroUsd: escalationDayState.settledMicroUsd,
          reservedMicroUsd: escalationDayState.reservedMicroUsd + groupMicroUsd,
        };
      }
      batches.push(batchId);
      appendAll(kept, group);
    }

    if (aborted || stopped !== null) {
      break;
    }
  }

  if (dryRun) {
    log.info('ai_submit.dry_run', {
      urgent,
      entries: candidates.length,
      reserved: kept.length,
      batches: dryRunBatches,
      reservedMicroUsd: sum(kept),
    });
    return { reserved: kept.length, batches: [], droppedTooLarge, stopped, exitCode: 0 };
  }

  // A failed batch did not commit the reservations the refusal was counted against.
  if (exitCode === 1 && stopped === 'share_exhausted') {
    stopped = null;
  }
  if (staleShareStopped && kept.length === 0 && stopped === 'share_exhausted') {
    log.info('ai_submit.stopped', { reason: 'share_exhausted' });
    return {
      reserved: 0,
      batches: [],
      droppedTooLarge,
      stopped: 'share_exhausted',
      exitCode: 0,
    };
  }
  if (stopped === 'share_exhausted') {
    if (poolCtx !== null && poolCtx.isTwoKeyMode) {
      await poolCtx.recordStoppedIfNoRoom('share_exhausted', unplacedMinMicroUsd);
    } else {
      await writeStopped(bucket, month, 'share_exhausted', ctx.now);
    }
  }
  addRunCounts({
    urgent: urgent ? 1 : 0,
    hourly: hourly ? 1 : 0,
    reserved: kept.length,
    batches: batches.length,
  });
  log.info('ai_submit.done', {
    urgent,
    hourly,
    entries: candidates.length,
    reserved: kept.length,
    batches: batches.length,
    reservedMicroUsd: sum(kept),
    droppedTooLarge,
    textMissing,
    deferredEscalation,
    stopped,
    exitCode,
  });
  return { reserved: kept.length, batches, droppedTooLarge, stopped, exitCode };
}
