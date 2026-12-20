// `ai-collect` (PIPE-ai-runner "Collect", D-284): adopt orphan batches, then for every ended batch
// store its results, write a findings file per item, settle each reservation once in its own month,
// put failed items back in the queue, queue pass B, rebuild the touched states' `s06-extract`
// output, and write the ledger with the month total last. Label batches settle on the `labels`
// line and minutes batches on the `minutes` line (D-942 O-Q). Donor category batches (D-946) go to
// PIPE-money-categories' collect and settle on the `donors` line. Position summary batches
// (PIPE-ai-summary) go to the summary collect and settle on the `summaries` line.
import { gunzipSync } from 'node:zlib';
import {
  AI_MODEL,
  EXTRACTION_FIELDS,
  LedgerSession,
  PROMPT_TOKEN_LIMIT,
  SECOND_PASS_FIELDS,
  allowedFieldKeys,
  costMicroUsd,
  estimateExtractionTokens,
  estimateSecondPassTokens,
  monthState,
  parseExtraction,
  parseSecondPass,
  shareMicroUsd,
} from '@citizenrun/ai';
import type {
  AiBatchResult,
  AiClient,
  AiUsage,
  ExtractionField,
  ExtractionPage,
  LedgerLine,
  LedgerObject,
  ReserveEntry,
} from '@citizenrun/ai';
import { newId, StateCodeSchema } from '@citizenrun/shared';
import { fileGroups } from './parallel-files.ts';
import { z } from 'zod';
import type { Logger } from '@citizenrun/shared';
import { storeText } from '../crawlers/text-store.ts';
import { DonorCollector } from '../money/categories/collect.ts';
import { loadParties } from '../lib/data-files.ts';
import {
  collectSummaryItem,
  rawBatchResults,
  summaryResultLines,
  writeSummaryResults,
} from '../records/summary-collect.ts';
import { SummaryManifestSchema, SummaryOpenMarkerSchema } from '../records/summary-queue.ts';
import type { SummaryManifest } from '../records/summary-queue.ts';
import { summaryBannedTerms } from '../records/summary-verify.ts';
import { collectLabelItem } from '../records/label-collect.ts';
import { enqueueLabels } from '../records/label-queue.ts';
import type { LabelQueueEntry } from '../records/label-queue.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadCategoryFiles } from '../lib/data-files-categories.ts';
import type { CategoryFiles } from '../lib/data-files-categories.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import { readStageMeta } from '../lib/runner.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { listStageStates, loadStageRows } from '../stages/shared/stage-io.ts';
import {
  BatchResultLineSchema,
  UsageSchema,
  listOpenMarkers,
  writeBatchResults,
  writeOpenMarker,
} from './batch-files.ts';
import type { BatchResultLine } from './batch-files.ts';
import { readFindings, writeFindings } from './findings-file.ts';
import { collectMinutesItem } from './minutes-collect.ts';
import { AnyManifestSchema } from './manifest.ts';
import type { AnyManifest } from './manifest.ts';
import type { Finding, FindingsFile } from './findings-file.ts';
import { keptFindings } from './findings.ts';
import {
  donorsCapOf,
  labelsCapOf,
  ledgerMonth,
  minutesCapOf,
  readLedgerObjects,
  summariesCapOf,
  writeLedgerObject,
  writeMonthTotal,
} from './ledger.ts';
import { combineEntries, logUnionMismatches, queueKey, readQueue, writeQueue } from './queue.ts';
import type { QueueEntry, QueueRef, QueueUnionMismatchSample } from './queue.ts';
import { mergeIncoming } from './queue.ts';
import { appendAll } from '../lib/arrays.ts';

export type CollectDeps = {
  readonly ai: AiClient;
  readonly budgetUsd: number;
  /** Return any states that kept an older stage. A rejected promise aborts collection. */
  readonly rebuildStates: (
    ctx: RunContext,
    states: readonly string[],
  ) => Promise<void> | Promise<readonly string[]>;
  /** The donor category files a donor batch is grounded under; the data folder's when absent. */
  readonly categoryFiles?: () => Promise<CategoryFiles>;
  /** SUMMARY_BANNED_TERMS for a position summary batch; built from data/parties.yaml when absent. */
  readonly summaryBannedTerms?: () => Promise<readonly string[]>;
};

export type CollectReport = {
  readonly ended: number;
  readonly open: number;
  readonly items: number;
  readonly settledMicroUsd: number;
  readonly requeued: number;
  readonly passB: number;
  readonly adopted: number;
  readonly states: readonly string[];
  readonly exitCode: 0 | 1;
};

const MS_PER_DAY = 86_400_000;
/** A listed batch older than this is not matched to a pending manifest (PIPE-ai-runner). */
const ORPHAN_BATCH_MAX_DAYS = 29;
/** A pending manifest older than this that matches no batch is deleted (PIPE-ai-runner). */
const PENDING_MAX_DAYS = 30;
/** The provider's most recent batches listed for orphan adoption. */
const ORPHAN_LIST_LIMIT = 100;
const MANIFEST_SUFFIX = '/manifest.json';
/** The stages whose `office_refs` hold the offices of a state (PIPE-crawl-extract). */
const OFFICE_STAGES: readonly StageId[] = ['s02-known', 's02-coops', 's04-expand'];

const ZERO_USAGE: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `AiBatchResult` as a results line, copied so the stored line is exactly the received result. */
function toResultLine(result: AiBatchResult): BatchResultLine {
  switch (result.type) {
    case 'succeeded': {
      const outcome = result.outcome;
      const usage = { ...outcome.usage };
      switch (outcome.kind) {
        case 'end_turn':
          return {
            customId: result.customId,
            type: 'succeeded',
            outcome: {
              kind: 'end_turn',
              blocks: outcome.blocks.map((block) => ({
                text: block.text,
                citedTexts: [...block.citedTexts],
              })),
              usage,
            },
          };
        case 'other_stop':
          return {
            customId: result.customId,
            type: 'succeeded',
            outcome: { kind: 'other_stop', stopReason: outcome.stopReason, usage },
          };
        case 'refusal':
        case 'max_tokens':
          return {
            customId: result.customId,
            type: 'succeeded',
            outcome: { kind: outcome.kind, usage },
          };
      }
      break;
    }
    case 'errored':
      return { customId: result.customId, type: 'errored', errorType: result.errorType };
    case 'canceled':
    case 'expired':
      return { customId: result.customId, type: result.type };
  }
  throw new Error('a batch result of no known kind');
}

/** The stop reason a succeeded result past the stored line's bounds is recorded with. */
export const RESULT_INVALID = 'result_invalid';

/**
 * The line stored for one result. A result past the line's bounds never stops the batch: a
 * succeeded one keeps its usage, so it settles at its cost, and is recorded as another stop
 * (findings `invalid`); any other becomes `errored`, settled at 0 and re-queued. A result whose
 * custom id is not one of ours matches no item and is left out. Each is logged with the paths and
 * issue codes that failed, never the text.
 */
function storedResultLine(
  log: Logger,
  batchId: string,
  index: number,
  result: AiBatchResult,
): BatchResultLine | null {
  const line = toResultLine(result);
  const parsed = BatchResultLineSchema.safeParse(line);
  if (parsed.success) {
    return line;
  }
  const issues = parsed.error.issues.slice(0, 10).map((issue) => ({
    at: issue.path.map(String).join('.'),
    issue: issue.code,
  }));
  const usage = result.type === 'succeeded' ? UsageSchema.safeParse(result.outcome.usage) : null;
  const replacement: BatchResultLine =
    usage?.success === true
      ? {
          customId: result.customId,
          type: 'succeeded',
          outcome: { kind: 'other_stop', stopReason: RESULT_INVALID, usage: usage.data },
        }
      : { customId: result.customId, type: 'errored', errorType: RESULT_INVALID };
  const kept = BatchResultLineSchema.safeParse(replacement).success;
  log.warn('ai_collect.result_invalid', {
    batchId,
    index,
    type: result.type,
    recordedAs: kept ? (replacement.type === 'succeeded' ? 'other_stop' : 'errored') : 'dropped',
    issues,
  });
  return kept ? replacement : null;
}

/** The stored lines of a page, label, minutes or donor batch's results, in the order received. */
function batchResultLines(
  log: Logger,
  batchId: string,
  results: readonly AiBatchResult[],
): BatchResultLine[] {
  const lines: BatchResultLine[] = [];
  for (const [index, result] of results.entries()) {
    const line = storedResultLine(log, batchId, index, result);
    if (line !== null) lines.push(line);
  }
  return lines;
}

/** Every manifest collect reads: AnyManifestSchema's and the position summary manifest. */
const CollectManifestSchema = z.union([AnyManifestSchema, SummaryManifestSchema]);
type CollectManifest = AnyManifest | SummaryManifest;

/** A page, label, minutes, donor category or position summary manifest; null when absent. */
async function readAnyManifest(bucket: DataBucket, key: string): Promise<CollectManifest | null> {
  return bucket.getJson(key, CollectManifestSchema);
}

/** The stored text a request sent, exactly as stored; null when it is not in the bucket. */
async function readStoredText(ctx: RunContext, textSha256: string): Promise<string | null> {
  const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(textSha256));
  return bytes === null ? null : gunzipSync(bytes).toString('utf8');
}

/** The first day of the UTC month after `now`, as `YYYY-MM-DD`. */
function firstOfNextMonth(now: Date): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return next.toISOString().slice(0, 10);
}

/** The text split at the line break nearest its middle, or at the middle character without one. */
export function splitAtMiddle(text: string): readonly [string, string] {
  const middle = Math.floor(text.length / 2);
  let best = -1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) {
    if (best === -1 || Math.abs(i - middle) < Math.abs(best - middle)) {
      best = i;
    }
  }
  if (best === -1) {
    return [text.slice(0, middle), text.slice(middle)];
  }
  return [text.slice(0, best), text.slice(best + 1)];
}

function extractionRefs(refs: readonly QueueRef[]): ExtractionPage['refs'] {
  return refs.map(({ ref, kind, label }) => ({ ref, kind, label }));
}

function textPage(
  entry: QueueEntry,
  refs: readonly QueueRef[],
  fields: readonly ExtractionField[],
  text: string,
  today: string,
): ExtractionPage {
  return {
    url: entry.url,
    state: entry.state,
    retrievedOn: today,
    content: { kind: 'text', text },
    refs: extractionRefs(refs),
    fields,
  };
}

/** `<ref>.<field>:` keys a pass B entry asked for: the act-on pairs its pass A file kept. */
function secondPassKeys(entry: QueueEntry, passA: FindingsFile | null): string[] {
  const kept = new Set((passA?.findings ?? []).map((f) => `${f.ref}.${f.field}`));
  const keys: string[] = [];
  for (const ref of entry.refs) {
    for (const field of entry.fields) {
      if (kept.has(`${ref.ref}.${field}`)) {
        keys.push(`${ref.ref}.${field}`);
      }
    }
  }
  return keys;
}

/**
 * True when a pass A text with kept findings needs pass B: it has no pass B file yet, or its pass B
 * file did not ask a `(ref, field)` pair pass B re-reads that pass A now kept (a text extracted
 * once more under `extract-v3` kept a holder's seat or term end; D-1017).
 */
async function passBWanted(
  bucket: DataBucket,
  textSha256: string,
  refs: readonly QueueRef[],
  findings: readonly Finding[],
): Promise<boolean> {
  const b = await readFindings(bucket, textSha256, 'B');
  if (b === null) {
    return true;
  }
  const keyOf = new Map(refs.map((ref) => [ref.ref, ref.key]));
  const asked = new Set<string>();
  for (const ref of b.refs) {
    for (const field of b.fields) {
      asked.add(JSON.stringify([ref.key, field]));
    }
  }
  return findings.some(
    (f) =>
      SECOND_PASS_FIELDS.has(f.field) &&
      !asked.has(JSON.stringify([keyOf.get(f.ref) ?? '', f.field])),
  );
}

/** The pass B entry of a pass A text with kept findings pass B re-reads, or null (PIPE-second-pass). */
function passBEntry(
  entry: QueueEntry,
  findings: readonly Finding[],
  text: string,
  now: Date,
): QueueEntry | null {
  const actOn = findings.filter((f) => SECOND_PASS_FIELDS.has(f.field));
  if (actOn.length === 0) {
    return null;
  }
  const refIds = new Set(actOn.map((f) => f.ref));
  const fieldSet = new Set<ExtractionField>(actOn.map((f) => f.field));
  const refs = entry.refs.filter((ref) => refIds.has(ref.ref));
  const fields = EXTRACTION_FIELDS.filter((field) => fieldSet.has(field));
  const kept = new Set(actOn.map((f) => `${f.ref}.${f.field}`));
  const lines: string[] = [];
  for (const ref of refs) {
    for (const field of fields) {
      if (kept.has(`${ref.ref}.${field}`)) {
        lines.push(`${ref.ref}.${field}:`);
      }
    }
  }
  const estimate = estimateSecondPassTokens(
    textPage(entry, refs, fields, text, now.toISOString().slice(0, 10)),
    lines,
  );
  if (estimate > PROMPT_TOKEN_LIMIT) {
    return null;
  }
  return {
    text_sha256: entry.text_sha256,
    pass: 'B',
    url: entry.url,
    state: entry.state,
    jurisdiction_keys: [...entry.jurisdiction_keys],
    refs,
    fields,
    urgency_days: entry.urgency_days,
    population: entry.population,
    est_input_tokens: estimate,
    enqueued_at: now.toISOString(),
    content: 'text',
  };
}

type FoundReservation = {
  readonly month: string;
  readonly entry: ReserveEntry;
  readonly settled: boolean;
};

/** The ledger of the months collect reads and writes: objects, reservations and sessions. */
class CollectLedger {
  readonly #ctx: RunContext;
  readonly #cap: number;
  readonly #objects = new Map<string, readonly LedgerObject[]>();
  readonly #sessions = new Map<string, LedgerSession>();
  readonly #settledNow = new Set<string>();
  readonly #reservations = new Map<string, FoundReservation>();
  settledMicroUsd = 0;

  constructor(ctx: RunContext, budgetUsd: number) {
    this.#ctx = ctx;
    this.#cap = shareMicroUsd(budgetUsd);
  }

  async load(month: string): Promise<readonly LedgerObject[]> {
    let objects = this.#objects.get(month);
    if (objects === undefined) {
      objects = await readLedgerObjects(this.#ctx.bucket, month);
      this.#objects.set(month, objects);
      // Preserve the first open reservation across loaded months. A settled match
      // is a fallback only. Index once instead of rescanning a month per result.
      const settled = new Set<string>();
      for (const object of objects)
        for (const entry of object.entries)
          if (entry.kind === 'settle') settled.add(entry.reservation_id);
      for (const object of objects)
        for (const entry of object.entries) {
          if (entry.kind !== 'reserve') continue;
          const key = JSON.stringify([entry.batch_id, entry.custom_id]);
          const previous = this.#reservations.get(key);
          const closed = settled.has(entry.reservation_id);
          if (!previous || (previous.settled && !closed))
            this.#reservations.set(key, { month, entry, settled: closed });
        }
    }
    return objects;
  }

  /** The reservation of a batch item in the loaded months; an open one before a settled one. */
  find(batchId: string, customId: string): FoundReservation | null {
    return this.#reservations.get(JSON.stringify([batchId, customId])) ?? null;
  }

  async session(month: string): Promise<LedgerSession> {
    let session = this.#sessions.get(month);
    if (session === undefined) {
      session = new LedgerSession({
        runId: this.#ctx.runId,
        workflow: 'ai-collect',
        now: this.#ctx.now,
        capMicroUsd: this.#cap,
        state: monthState(await this.load(month)),
        labelsCapMicroUsd: null,
        labelsState: monthState(await this.load(month), 'labels'),
        newId,
      });
      this.#sessions.set(month, session);
    }
    return session;
  }

  /**
   * Settles the item's reservation in its month, once: a reservation with a settle entry is left
   * alone; an item with none gets the manifest's reservation, in the manifest's month, first. The
   * settle goes to the reservation's line; a missing reservation is recorded on `line`.
   */
  async settle(
    manifest: Pick<CollectManifest, 'created_at'>,
    batchId: string,
    item: { readonly custom_id: string; readonly reserved_micro_usd: number },
    usage: AiUsage,
    microUsd: number,
    line: LedgerLine = 'pages',
  ): Promise<void> {
    const manifestMonth = ledgerMonth(new Date(manifest.created_at));
    await this.load(manifestMonth);
    const found = this.find(batchId, item.custom_id);
    if (found?.settled === true) {
      return;
    }
    let month: string;
    let reservationId: string;
    let reservedLine: LedgerLine = line;
    if (found === null) {
      month = manifestMonth;
      reservationId = (await this.session(month)).recordReserve(
        item.custom_id,
        batchId,
        item.reserved_micro_usd,
        line,
      );
    } else {
      month = found.month;
      reservationId = found.entry.reservation_id;
      reservedLine = found.entry.line;
    }
    if (this.#settledNow.has(reservationId)) {
      return;
    }
    this.#settledNow.add(reservationId);
    (await this.session(month)).settle(reservationId, { microUsd, usage }, reservedLine);
    this.settledMicroUsd += microUsd;
  }

  /** Each month's object, then the month totals last (PIPE-ai-ledger). */
  async writeObjects(): Promise<readonly string[]> {
    const written: string[] = [];
    for (const [month, session] of [...this.#sessions].sort((a, b) => byString(a[0], b[0]))) {
      const object = session.toObject();
      if (object !== null) {
        await writeLedgerObject(this.#ctx.bucket, month, object);
        written.push(month);
      }
    }
    return written;
  }
}

/** The offices of a state by slug, from the stages that create offices. */
async function officeRefsOf(
  ctx: RunContext,
  state: string,
): Promise<ReadonlyMap<string, OfficeRefRow>> {
  const refs = new Map<string, OfficeRefRow>();
  for (const stage of OFFICE_STAGES) {
    for (const row of (await loadStageRows(
      ctx,
      stage,
      state,
      OFFICE_REFS_FILE,
      OfficeRefRowSchema,
    )) ?? []) {
      if (!refs.has(row.slug)) {
        refs.set(row.slug, row);
      }
    }
  }
  return refs;
}

/**
 * Collect step 1: a pending manifest whose custom ids are exactly an ended, recent, unmanifested
 * batch's result ids is adopted; one older than 30 days that matches nothing is deleted. Returns
 * the results read from the adopted batches, by batch id.
 */
async function adoptOrphans(
  ctx: RunContext,
  ai: AiClient,
): Promise<{ readonly adopted: number; readonly results: Map<string, AiBatchResult[]> }> {
  const { bucket, log } = ctx;
  const results = new Map<string, AiBatchResult[]>();
  const pendingKeys: string[] = [];
  for await (const info of bucket.list(bucketKeys.aiBatchPendingPrefix())) {
    if (info.key.endsWith(MANIFEST_SUFFIX)) {
      pendingKeys.push(info.key);
    }
  }
  if (pendingKeys.length === 0) {
    return { adopted: 0, results };
  }
  pendingKeys.sort(byString);
  const pending = new Map<string, CollectManifest>();
  for (const key of pendingKeys) {
    const manifest = await readAnyManifest(bucket, key);
    if (manifest !== null) {
      pending.set(key, manifest);
    }
  }
  let adopted = 0;
  const now = ctx.now.getTime();
  for (const batch of await ai.listBatches({ limit: ORPHAN_LIST_LIMIT })) {
    if (pending.size === 0) break;
    const age = now - Date.parse(batch.createdAt);
    if (batch.status !== 'ended' || !(age <= ORPHAN_BATCH_MAX_DAYS * MS_PER_DAY)) continue;
    if ((await bucket.head(bucketKeys.aiBatchManifest(batch.batchId))) !== null) continue;
    const raw = await rawBatchResults(ai, batch.batchId);
    const ids = new Set(raw.map((result) => result.customId));
    const match = [...pending].find(
      ([, manifest]) =>
        manifest.items.length === ids.size &&
        manifest.items.every((item) => ids.has(item.custom_id)),
    );
    if (match === undefined) continue;
    const [key, manifest] = match;
    if (manifest.purpose === 'summaries') {
      // PIPE-ai-summary: the summary manifest and marker keep their own schemas.
      await bucket.putJson(
        bucketKeys.aiBatchManifest(batch.batchId),
        { ...manifest, batch_id: batch.batchId },
        SummaryManifestSchema,
      );
      await bucket.putJson(
        bucketKeys.aiBatchOpen(batch.batchId),
        {
          batch_id: batch.batchId,
          created_at: manifest.created_at,
          purpose: manifest.purpose,
          items: manifest.items.length,
        },
        SummaryOpenMarkerSchema,
      );
    } else {
      await bucket.putJson(
        bucketKeys.aiBatchManifest(batch.batchId),
        { ...manifest, batch_id: batch.batchId },
        AnyManifestSchema,
      );
      await writeOpenMarker(bucket, {
        batch_id: batch.batchId,
        created_at: manifest.created_at,
        purpose: manifest.purpose,
        items: manifest.items.length,
      });
    }
    await bucket.delete([key]);
    pending.delete(key);
    results.set(batch.batchId, raw);
    adopted += 1;
    log.info('ai_collect.orphan_adopted', { batchId: batch.batchId });
  }
  const stale = [...pending]
    .filter(([, manifest]) => now - Date.parse(manifest.created_at) > PENDING_MAX_DAYS * MS_PER_DAY)
    .map(([key]) => key);
  if (stale.length > 0) {
    await bucket.delete(stale);
    log.info('ai_collect.pending_deleted', { manifests: stale.length });
  }
  return { adopted, results };
}

/** Crawl states whose page index changed after their `s06-extract` output, or which have none. */
async function recheckedStates(ctx: RunContext): Promise<string[]> {
  const states: string[] = [];
  for (const state of await listStageStates(ctx, 's06-crawl')) {
    const meta = await readStageMeta(ctx.bucket, 's06-extract', state);
    if (meta === null) {
      states.push(state);
      continue;
    }
    const index = await ctx.bucket.head(bucketKeys.pages(state));
    if (index !== null && index.lastModified.getTime() > Date.parse(meta.finished_at)) {
      states.push(state);
    }
  }
  return states;
}

/** PIPE-ai-runner "Collect", steps 1 to 5, in order. */
export async function runCollect(ctx: RunContext, deps: CollectDeps): Promise<CollectReport> {
  const { bucket, log } = ctx;
  const { ai } = deps;
  await mergeIncoming(bucket, log);
  const orphans = await adoptOrphans(ctx, ai);

  const ledger = new CollectLedger(ctx, deps.budgetUsd);
  const thisMonth = ledgerMonth(ctx.now);
  const lastMonth = ledgerMonth(
    new Date(Date.UTC(ctx.now.getUTCFullYear(), ctx.now.getUTCMonth() - 1, 1)),
  );
  await ledger.load(thisMonth);
  await ledger.load(lastMonth);

  const officeRefs = new Map<string, ReadonlyMap<string, OfficeRefRow>>();
  const officeRefsFor = async (state: string) => {
    let refs = officeRefs.get(state);
    if (refs === undefined) {
      refs = await officeRefsOf(ctx, state);
      officeRefs.set(state, refs);
    }
    return refs;
  };

  const toQueue: QueueEntry[] = [];
  const toLabelQueue: LabelQueueEntry[] = [];
  let labelItems = 0;
  let minutesItems = 0;
  let donorItems = 0;
  let summaryItems = 0;
  let summariesWritten = 0;
  let bannedTerms: readonly string[] | null = null;
  let donors: DonorCollector | null = null;
  const processed: string[] = [];
  const touched = new Set<string>();
  let ended = 0;
  let open = 0;
  let items = 0;
  let requeued = 0;
  let passB = 0;
  let missingResults = 0;
  let textMissing = 0;
  let exitCode: 0 | 1 = 0;
  const nextMonth = firstOfNextMonth(ctx.now);

  for (const batchId of await listOpenMarkers(bucket)) {
    const info = await ai.retrieveBatch(batchId);
    if (info.status !== 'ended') {
      open += 1;
      continue;
    }
    const manifest = await readAnyManifest(bucket, bucketKeys.aiBatchManifest(batchId));
    if (manifest === null) {
      log.error('ai_collect.manifest_missing', { batchId });
      exitCode = 1;
      continue;
    }
    const raw = orphans.results.get(batchId) ?? (await rawBatchResults(ai, batchId));
    if (manifest.purpose === 'summaries') {
      // PIPE-ai-summary: the results stored as received, then each answer verified into its
      // findings file and settled on the `summaries` line.
      const summaryLines = summaryResultLines(log, raw);
      await writeSummaryResults(bucket, batchId, summaryLines);
      ended += 1;
      bannedTerms ??= await (
        deps.summaryBannedTerms ?? (async () => summaryBannedTerms(await loadParties()))
      )();
      const byId = new Map(summaryLines.map((line) => [line.customId, line]));
      for (const item of manifest.items) {
        items += 1;
        summaryItems += 1;
        const result = byId.get(item.custom_id);
        if (result === undefined) missingResults += 1;
        const collected = await collectSummaryItem(ctx, manifest, item, result, bannedTerms);
        if (collected.findings !== null) summariesWritten += 1;
        await ledger.settle(
          manifest,
          batchId,
          item,
          collected.settle.usage,
          collected.settle.microUsd,
          'summaries',
        );
      }
      processed.push(batchId);
      continue;
    }
    // Collect step 2: the results are stored as received before any findings file is written. A
    // donor batch's answers quote private texts (12b invariant 6), so they are not stored.
    const lines = batchResultLines(log, batchId, raw);
    if (manifest.purpose !== 'donors') await writeBatchResults(bucket, batchId, lines);
    const byCustomId = new Map(lines.map((line) => [line.customId, line]));
    ended += 1;

    if (manifest.purpose === 'donors') {
      // PIPE-money-categories: grounded into the cache, settled on the `donors` line.
      donors ??= await DonorCollector.open(
        ctx,
        await (deps.categoryFiles ?? (() => loadCategoryFiles()))(),
      );
      for (const item of manifest.items) {
        items += 1;
        donorItems += 1;
        const result = byCustomId.get(item.custom_id);
        if (result === undefined) missingResults += 1;
        const settle = donors.item(manifest, item, result);
        await ledger.settle(manifest, batchId, item, settle.usage, settle.microUsd, 'donors');
      }
      processed.push(batchId);
      continue;
    }

    if (manifest.purpose === 'labels') {
      // PIPE-ai-label: every label kind is collected here, settled on the `labels` line.
      // Different texts have disjoint findings. Keep passes on the same
      // text serial, and preserve submission order for the queue and ledger.
      const groups = fileGroups(
        manifest.items,
        (item) => item.text_sha256,
        (item) =>
          collectLabelItem(
            ctx,
            manifest,
            item,
            byCustomId.get(item.custom_id) ?? {
              customId: item.custom_id,
              type: 'errored',
              errorType: 'missing',
            },
          ),
        8,
      );
      for await (const { row: item, result: collected } of groups) {
        items += 1;
        labelItems += 1;
        if (!byCustomId.has(item.custom_id)) missingResults += 1;
        appendAll(toLabelQueue, collected.requeue);
        await ledger.settle(
          manifest,
          batchId,
          item,
          collected.settle.usage,
          collected.settle.microUsd,
          'labels',
        );
      }
      processed.push(batchId);
      continue;
    }

    if (manifest.purpose === 'minutes') {
      // The two minutes passes: findings MA and MB, settled on the `minutes` line.
      for (const item of manifest.items) {
        items += 1;
        minutesItems += 1;
        const result = byCustomId.get(item.custom_id);
        if (result === undefined) missingResults += 1;
        const collected = await collectMinutesItem(
          ctx,
          manifest,
          item,
          result ?? { customId: item.custom_id, type: 'errored', errorType: 'missing' },
        );
        appendAll(toLabelQueue, collected.requeue);
        await ledger.settle(
          manifest,
          batchId,
          item,
          collected.settle.usage,
          collected.settle.microUsd,
          'minutes',
        );
      }
      processed.push(batchId);
      continue;
    }

    for (const item of manifest.items) {
      items += 1;
      const entry = item.entry;
      touched.add(entry.state);
      const result = byCustomId.get(item.custom_id);
      const base = {
        text_sha256: item.text_sha256,
        pass: item.pass,
        url: entry.url,
        state: entry.state,
        jurisdiction_keys: entry.jurisdiction_keys,
        refs: item.refs,
        fields: item.fields,
        content: entry.content,
        batch_id: batchId,
        custom_id: item.custom_id,
        model: AI_MODEL,
        prompt_version: item.prompt_version ?? manifest.prompt_versions[item.pass],
        collected_at: ctx.now.toISOString(),
      };
      if (result === undefined || result.type !== 'succeeded') {
        // errored, canceled or expired (or absent): settled at 0 and put back in the queue.
        if (result === undefined) missingResults += 1;
        await ledger.settle(manifest, batchId, item, ZERO_USAGE, 0);
        toQueue.push(result?.type === 'expired' ? { ...entry, resubmit: true } : entry);
        requeued += 1;
        continue;
      }
      const outcome = result.outcome;
      const cost = costMicroUsd(AI_MODEL, 'batch', outcome.usage);
      if (outcome.kind === 'refusal') {
        // D-284: a refusal is recorded as "no value".
        await writeFindings(bucket, { ...base, status: 'no_value', findings: [], dropped: {} });
      } else if (outcome.kind === 'other_stop') {
        await writeFindings(bucket, { ...base, status: 'invalid', findings: [], dropped: {} });
      } else if (outcome.kind === 'max_tokens') {
        await writeFindings(bucket, { ...base, status: 'truncated', findings: [], dropped: {} });
        if (item.pass === 'A' && entry.content === 'text') {
          const text = await readStoredText(ctx, item.text_sha256);
          if (text === null) {
            textMissing += 1;
          } else {
            // P8-42: two halves, each its own text unit, waiting for the next month.
            for (const half of splitAtMiddle(text)) {
              if (half === '') continue;
              const sha = await storeText(bucket, half);
              toQueue.push({
                text_sha256: sha,
                pass: 'A',
                url: entry.url,
                state: entry.state,
                jurisdiction_keys: [...entry.jurisdiction_keys],
                refs: [...item.refs],
                fields: [...item.fields],
                urgency_days: entry.urgency_days,
                population: entry.population,
                est_input_tokens: estimateExtractionTokens(
                  textPage(entry, item.refs, item.fields, half, ctx.today),
                ),
                enqueued_at: ctx.now.toISOString(),
                content: 'text',
                not_before: nextMonth,
              });
              requeued += 1;
            }
          }
        }
      } else {
        let text: string | null = null;
        if (entry.content === 'text') {
          text = await readStoredText(ctx, item.text_sha256);
          if (text === null) {
            // Grounding reads only the text that was sent; without it nothing grounds.
            textMissing += 1;
            text = '';
          }
        }
        const refs = extractionRefs(item.refs);
        const parsed =
          item.pass === 'A'
            ? parseExtraction(outcome, allowedFieldKeys(refs, item.fields))
            : parseSecondPass(
                outcome,
                secondPassKeys(entry, await readFindings(bucket, item.text_sha256, 'A')),
              );
        const kept =
          parsed.kind === 'invalid'
            ? { findings: [], dropped: {} }
            : keptFindings(parsed, item.pass, text, {
                today: ctx.today,
                refsByRef: new Map(item.refs.map((ref) => [ref.ref, ref])),
                officeRefs: await officeRefsFor(entry.state),
              });
        const status = parsed.kind === 'invalid' ? 'invalid' : 'ok';
        await writeFindings(bucket, {
          ...base,
          status,
          findings: kept.findings,
          dropped: kept.dropped,
        });
        if (
          status === 'ok' &&
          item.pass === 'A' &&
          entry.content === 'text' &&
          text !== null &&
          (await passBWanted(bucket, item.text_sha256, item.refs, kept.findings))
        ) {
          // Native PDFs get no pass B: scanned documents are not citable (PIPE-second-pass).
          const second = passBEntry(entry, kept.findings, text, ctx.now);
          if (second !== null) {
            toQueue.push(second);
            passB += 1;
          }
        }
      }
      await ledger.settle(manifest, batchId, item, outcome.usage, cost);
    }
    processed.push(batchId);
  }

  // Collect step 6: the queue is written once with every re-queued and pass B entry.
  if (toQueue.length > 0) {
    const queue = new Map((await readQueue(bucket)).map((entry) => [queueKey(entry), entry]));
    const mismatches: QueueUnionMismatchSample[] = [];
    for (const entry of toQueue) {
      const key = queueKey(entry);
      const existing = queue.get(key);
      if (existing === undefined) {
        queue.set(key, entry);
        continue;
      }
      const combined = combineEntries(existing, entry);
      if (combined.kind === 'union') {
        queue.set(key, combined.entry);
      } else if (combined.kind === 'mismatch') {
        mismatches.push(combined.sample);
      }
    }
    logUnionMismatches(log, 'collect', mismatches);
    await writeQueue(bucket, [...queue.values()]);
  }

  // Re-queued and pass B label entries, added once per run.
  const labelQueued =
    toLabelQueue.length > 0
      ? await enqueueLabels(bucket, toLabelQueue)
      : { added: 0, skippedDone: 0 };

  // The donor categories' cache and queue, each written once.
  if (donors !== null) await donors.finish();

  // Collect step 5: facts rebuilt from all findings of the touched and re-checked states.
  // A concurrent crawl can keep one state's prior output. Retain just its
  // retry, even when the page index itself has not changed. A failed retry
  // write leaves batch markers intact. No provider resubmission is needed.
  const retryKey = 'pipeline-state/ai/extract-retries.json';
  const retrySchema = z.array(StateCodeSchema);
  const retries = await bucket.getJson(retryKey, retrySchema);
  const states = [
    ...new Set([...touched, ...(retries ?? []), ...(await recheckedStates(ctx))]),
  ].sort(byString);
  log.info('ai_collect.rebuild_start', {
    states: states.length,
    ended,
    items,
    retries: retries?.length ?? 0,
  });
  if (states.length > 0) {
    const failed = await deps.rebuildStates(ctx, states);
    if (failed?.length) {
      const next = [...new Set(failed)].sort(byString);
      if (next.some((state) => !states.includes(state)))
        throw Error('Unknown state in extraction retry');
      await bucket.putJson(retryKey, next, retrySchema);
      log.warn('ai_collect.rebuild_deferred', { states: next.length });
      exitCode = 1;
    } else if (retries?.length) {
      await bucket.delete([retryKey]);
    }
  }

  // Collect step 4: the ledger objects, then the markers, then each month's total last.
  const months = await ledger.writeObjects();
  const markers = processed.map((id) => bucketKeys.aiBatchOpen(id));
  if (markers.length > 0) {
    await bucket.delete(markers);
  }
  for (const month of months) {
    await writeMonthTotal(
      bucket,
      month,
      ctx.now,
      labelsCapOf(ctx.env),
      log,
      donorsCapOf(ctx.env),
      minutesCapOf(ctx.env),
      summariesCapOf(ctx.env),
    );
  }

  const report: CollectReport = {
    ended,
    open,
    items,
    settledMicroUsd: ledger.settledMicroUsd,
    requeued,
    passB,
    adopted: orphans.adopted,
    states,
    exitCode,
  };
  log.info('ai_collect.done', {
    ended,
    open,
    items,
    settledMicroUsd: report.settledMicroUsd,
    requeued,
    passB,
    adopted: orphans.adopted,
    states: states.length,
    missingResults,
    textMissing,
    labelItems,
    minutesItems,
    donorItems,
    summaryItems,
    summariesWritten,
    labelsQueued: labelQueued.added,
    exitCode,
  });
  return report;
}
