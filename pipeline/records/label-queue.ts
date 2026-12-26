// The labels queue and its submit, `ai-submit --kind label` (PIPE-ai-label): reserve each queued
// label request on the `labels` line, then create batches, each manifest written before its batch
// exists (D-284). A refusal on the `labels` line stops label submissions only (PC12B-55). The
// rubric gate holds pass A and pass B while any issue has no rubric family (D-784); the screen,
// own-words and tag entries are submitted under it. Also the queue builders, order and
// re-labelling plan, and the records label source.
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  AI_MODEL,
  LABEL_MAX_TOKENS,
  LABEL_PROMPT_VERSION,
  LABEL_RETRY_MAX_TOKENS,
  LedgerSession,
  PROMPT_TOKEN_LIMIT,
  PromptTooLargeError,
  ProviderError,
  SCREEN_ISSUE_LINES,
  SCREEN_MAX_TOKENS,
  SCREEN_PROMPT_VERSION,
  UsageLimitError,
  assertWithinLimit,
  buildLabelARequest,
  buildLabelBRequest,
  buildOwnWordsRequest,
  buildTagOnlyRequest,
  estimateTokens,
  issueScreenJsonSchema,
  labelFixedBlock,
  labelReservationMicroUsd,
  minutesCustomId,
  monthState,
  ownWordsCustomId,
  ownWordsFixedBlock,
  screenFixedBlock,
  shareMicroUsd,
  splitTagDocument,
  tagOnlyCustomId,
  tagOnlyFixedBlock,
  toLabelMeasureInput,
  toMessageParams,
} from '@citizenrun/ai';
import type { AiBatchItem, AiClient, AiRequest, IssueLine, LabelVocabulary } from '@citizenrun/ai';
import { newId } from '@citizenrun/shared';
import { parseBodyKey } from '@citizenrun/shared/record';
import { z } from 'zod';
import { RECORDS_PREFIXES, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadIssues } from '../lib/data-files.ts';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import { loadRecordsBodies, loadRecordsFiles, loadRubricFiles } from '../lib/data-files-records.ts';
import { readIfPresentSync } from '../lib/data-files-yaml.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import type { RunContext } from '../lib/runner.ts';
import { writeManifest, writeOpenMarker } from '../extract/batch-files.ts';
import {
  ledgerMonth,
  readLabelsStopped,
  readLedgerObjects,
  writeLabelsStopped,
  writeLedgerObject,
  writeMonthTotal,
  writeStopped,
} from '../extract/ledger.ts';
import { PipelinePoolContext } from '../extract/pool-state.ts';
import type { LabelManifest } from '../extract/manifest.ts';
import { groupBatches } from '../extract/submit.ts';
import { readRecordsRows } from './io.ts';
import type { RecordsIngestStage } from './io.ts';
import { LabelQueueEntrySchema, Sha256, TIER_RANK, isMinutesKind } from './label-queue-entry.ts';
import type { LabelKind, LabelQueueEntry, QueueKind, TierRank } from './label-queue-entry.ts';
import { RecordsMeasureRowSchema, RecordsVersionRowSchema } from './rows.ts';
import type { RecordsMeasureRow } from './rows.ts';
import {
  labelVocabulary,
  loadRubricGateInputs,
  rubricFamilies,
  rubricForPrompt,
  rubricMissingIssues,
} from './rubric.ts';
import type { RubricGateInputs } from './rubric.ts';
import type { VersionRow } from './types.ts';
import { appendAll } from '../lib/arrays.ts';

export {
  LABEL_KINDS,
  LabelQueueEntrySchema,
  MINUTES_KINDS,
  QUEUE_KINDS,
  TIER_RANK,
  TierRankSchema,
  isMinutesKind,
} from './label-queue-entry.ts';
export type {
  LabelKind,
  LabelQueueEntry,
  MinutesKind,
  QueueKind,
  TierRank,
} from './label-queue-entry.ts';

/** The body order of the queue until `bodies.yaml` gives one: Congress first, then Washington. */
export const LABEL_BODY_ORDER: readonly string[] = [
  'us-house',
  'us-senate',
  'wa-house',
  'wa-senate',
];

const KIND_ORDER: Readonly<Record<QueueKind, number>> = {
  label_b: 0,
  label_a: 1,
  issue_screen: 2,
  own_words: 3,
  tag_only: 4,
  // The two minutes passes after the tags, as one group: they are queued together (D-942 O-Q).
  minutes_a: 5,
  minutes_b: 5,
};
/** The rank of an entry whose tier is not known: after every tier. */
const NO_TIER = 5;
const NDJSON_GZ_TYPE = 'application/gzip';

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * A holder's tier from the office type and its `level` in `data/office-types.yaml`: federal 0; a
 * state legislative seat 2 and any other state office 1; county 3; every other level 4.
 */
export function holderTierRank(officeTypeId: string, level: string | null): TierRank {
  if (level === 'federal') return TIER_RANK.federal;
  if (level === 'state') {
    return officeTypeId === 'state-house' || officeTypeId === 'state-senate'
      ? TIER_RANK.state_legislature
      : TIER_RANK.statewide;
  }
  return level === 'county' ? TIER_RANK.county : TIER_RANK.local;
}

/**
 * A body's tier: Congress 0, a state chamber 2, a local body 3 when one of its office types is a
 * county office (`levelOf`), else 4.
 */
export function bodyTierRank(
  body: Pick<RecordsBodyEntry, 'tier' | 'office_type_ids'>,
  levelOf: (officeTypeId: string) => string | null,
): TierRank {
  if (body.tier === 'congress') return TIER_RANK.federal;
  if (body.tier === 'state') return TIER_RANK.state_legislature;
  return body.office_type_ids.some((id) => levelOf(id) === 'county')
    ? TIER_RANK.county
    : TIER_RANK.local;
}

/** A body's tier from its key alone, for a body `bodies.yaml` does not list. */
function tierOfBodyKey(body: string): number {
  const chamber = parseBodyKey(body);
  if (chamber !== null) {
    return chamber.scope === 'US' ? TIER_RANK.federal : TIER_RANK.state_legislature;
  }
  return body.startsWith('legistar:') ? TIER_RANK.local : NO_TIER;
}

/** What 5.2's order reads from the registry: each body's `sort` and tier. */
export type LabelQueueBodies = {
  readonly sort: ReadonlyMap<string, number>;
  readonly tier: ReadonlyMap<string, TierRank>;
};

const OfficeLevelRowsSchema = z.array(
  z.looseObject({ id: z.string().min(1), level: z.string().min(1) }),
);

/** Each body's `sort` and tier: the `bodies.yaml` entries and each office type's level. */
export function labelQueueBodies(
  bodies: readonly RecordsBodyEntry[],
  levels: ReadonlyMap<string, string>,
): LabelQueueBodies {
  return {
    sort: new Map(bodies.map((body) => [body.key, body.sort])),
    tier: new Map(
      bodies.map((body) => [body.key, bodyTierRank(body, (id) => levels.get(id) ?? null)]),
    ),
  };
}

let registry: LabelQueueBodies | null | undefined;

/** The repository's registry, read once; null when `bodies.yaml` is absent (milestone 3). */
function registryBodies(): LabelQueueBodies | null {
  if (registry === undefined) {
    const dir = dataDir();
    const bodies = loadRecordsBodies(dir);
    const path = join(dir, 'office-types.yaml');
    const text = readIfPresentSync(path);
    const levels = new Map(
      (text === null ? [] : parseYamlWith(text, path, OfficeLevelRowsSchema)).map((row) => [
        row.id,
        row.level,
      ]),
    );
    registry = bodies === null ? null : labelQueueBodies(bodies, levels);
  }
  return registry;
}

/** An entry's tier: its body's (the registry's, else from the key); a null body's, its own. */
function entryTier(entry: LabelQueueEntry, tiers: ReadonlyMap<string, TierRank> | null): number {
  if (entry.body === null) return entry.tier ?? NO_TIER;
  return tiers?.get(entry.body) ?? tierOfBodyKey(entry.body);
}

/** Newest roll call first, none last; then the hash. */
function byVoteThenHash(a: LabelQueueEntry, b: LabelQueueEntry): number {
  if (a.last_vote_on !== b.last_vote_on) {
    if (a.last_vote_on === null) return 1;
    if (b.last_vote_on === null) return -1;
    return byString(b.last_vote_on, a.last_vote_on);
  }
  return byString(a.text_sha256, b.text_sha256);
}

/**
 * The minutes passes' order (R4): the population of the body's jurisdiction, largest first, none
 * last; then the newest meeting first, none last; then the hash; then pass A before pass B.
 */
function byMinutesOrder(a: LabelQueueEntry, b: LabelQueueEntry): number {
  if (a.population !== b.population) {
    if (a.population === undefined) return 1;
    if (b.population === undefined) return -1;
    return b.population - a.population;
  }
  if (a.last_vote_on !== b.last_vote_on) {
    if (a.last_vote_on === null) return 1;
    if (b.last_vote_on === null) return -1;
    return byString(b.last_vote_on, a.last_vote_on);
  }
  const hash = byString(a.text_sha256, b.text_sha256);
  return hash !== 0 ? hash : byString(a.kind, b.kind);
}

/**
 * 5.2's order with the body places given: the kind (pass B, pass A, the screen, own words, tags,
 * then the minutes passes in their own order, byMinutesOrder);
 * the tier rank; the body's place (a body with none after the placed ones of its tier by key, a
 * null body after every body of its tier); the newest roll call first, none last; the hash.
 */
function queueComparator(
  place: (body: string) => number | undefined,
  tiers: ReadonlyMap<string, TierRank> | null,
): (a: LabelQueueEntry, b: LabelQueueEntry) => number {
  const rank = (body: string | null): readonly [number, number] => {
    if (body === null) return [2, 0];
    const at = place(body);
    return at === undefined ? [1, 0] : [0, at];
  };
  return (a, b) => {
    const kind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (kind !== 0) return kind;
    if (isMinutesKind(a.kind)) return byMinutesOrder(a, b);
    const tier = entryTier(a, tiers) - entryTier(b, tiers);
    if (tier !== 0) return tier;
    const [groupA, atA] = rank(a.body);
    const [groupB, atB] = rank(b.body);
    if (groupA !== groupB) return groupA - groupB;
    if (atA !== atB) return atA - atB;
    if (a.body !== null && b.body !== null && a.body !== b.body) return byString(a.body, b.body);
    return byVoteThenHash(a, b);
  };
}

/**
 * PC12B-54 as amended (5.2): pass B, then pass A, the screen, own words, then tags; within a kind
 * by tier rank (`TIER_RANK`); then by the body's `sort` in `bodies.yaml` (in milestone 3, with no
 * `bodies.yaml`, its place in LABEL_BODY_ORDER), any other body after them by key, a null body
 * last; then the newest roll call first, none last; then the hash. The queue is written and
 * submitted in this order.
 */
export function compareLabelQueue(a: LabelQueueEntry, b: LabelQueueEntry): number {
  if (defaultCompare === undefined) {
    const bodies = registryBodies();
    defaultCompare =
      bodies === null
        ? queueComparator((body) => {
            const index = LABEL_BODY_ORDER.indexOf(body);
            return index === -1 ? undefined : index;
          }, null)
        : queueComparator((body) => bodies.sort.get(body), bodies.tier);
  }
  return defaultCompare(a, b);
}

let defaultCompare: ((a: LabelQueueEntry, b: LabelQueueEntry) => number) | undefined;

/** `<kind>|<text_sha256>`: the queue holds one entry per key. */
export function labelQueueKey(e: Pick<LabelQueueEntry, 'kind' | 'text_sha256'>): string {
  return `${e.kind}|${e.text_sha256}`;
}

/**
 * L + 40 hex + A or B for the label passes, S + 40 hex for a screen, W + 40 hex for own words, T +
 * 40 hex for a local tag (PC12B-53), M + 40 hex + A or B for the minutes passes.
 */
export function customIdForLabel(e: Pick<LabelQueueEntry, 'kind' | 'text_sha256'>): string {
  const hex = e.text_sha256.slice(0, 40);
  switch (e.kind) {
    case 'label_a':
      return `L${hex}A`;
    case 'label_b':
      return `L${hex}B`;
    case 'issue_screen':
      return `S${hex}`;
    case 'own_words':
      return ownWordsCustomId(e.text_sha256);
    case 'tag_only':
      return tagOnlyCustomId(e.text_sha256);
    case 'minutes_a':
      return minutesCustomId(e.text_sha256, 'A');
    case 'minutes_b':
      return minutesCustomId(e.text_sha256, 'B');
  }
}

export type FindingsPass = 'LA' | 'LB' | 'S' | 'W' | 'T' | 'MA' | 'MB';

/** The findings pass of a kind: `LA`, `LB`, `S`, `W`, `T`, `MA` or `MB`. */
export function findingsPassOf(kind: QueueKind): FindingsPass {
  switch (kind) {
    case 'label_a':
      return 'LA';
    case 'label_b':
      return 'LB';
    case 'issue_screen':
      return 'S';
    case 'own_words':
      return 'W';
    case 'tag_only':
      return 'T';
    case 'minutes_a':
      return 'MA';
    case 'minutes_b':
      return 'MB';
  }
}

/**
 * `labels/findings/<text_sha256>/<pass>.json`, the own-words `W`, tag `T` and minutes `MA` and
 * `MB` passes included.
 */
export function labelFindingsKey(textSha256: string, pass: FindingsPass): string {
  if (pass === 'LA' || pass === 'LB' || pass === 'S') {
    return bucketKeys.labelFindings(textSha256, pass);
  }
  return `${RECORDS_PREFIXES.findings}${Sha256.parse(textSha256)}/${pass}.json`;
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
      labelFindingsKey(parsed.text_sha256, findingsPassOf(parsed.kind)),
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
  /**
   * The rubric gate's inputs (D-784), read once per `ai-submit` run; when absent, data/issues.yaml
   * and data/rubric/ are read. The spike's submit never reads them.
   */
  rubric?: () => Promise<RubricGateInputs>;
};
export type LabelSubmitReport = {
  reserved: number;
  batches: readonly string[];
  dropped: number;
  stopped: 'workspace_limit' | 'share_exhausted' | 'labels_exhausted' | null;
  exitCode: 0 | 1;
};

type ReservedLabel = {
  readonly entry: LabelQueueEntry & { readonly kind: LabelKind };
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

/** A queue entry of a kind on the `labels` line. */
function isLabelEntry(entry: LabelQueueEntry): entry is LabelQueueEntry & { kind: LabelKind } {
  return !isMinutesKind(entry.kind);
}

function isLabelPass(kind: QueueKind): boolean {
  return kind === 'label_a' || kind === 'label_b';
}

/**
 * The rubric gate (D-784): for `ai-submit`, true while any issue of data/issues.yaml has no rubric
 * family, logged once with the count of issues missing and of pass A and pass B entries left.
 */
async function rubricHold(
  ctx: RunContext,
  deps: LabelSubmitDeps,
  queue: readonly LabelQueueEntry[],
): Promise<boolean> {
  if (deps.workflow !== 'ai-submit') return false;
  const inputs = await (deps.rubric ?? (() => loadRubricGateInputs()))();
  const missing = rubricMissingIssues(inputs.issueIds, inputs.files);
  if (missing.length === 0) return false;
  ctx.log.warn('ai.skipped', {
    command: 'ai-submit --kind label',
    reason: 'rubric_incomplete',
    missing: missing.length,
    held: queue.filter((entry) => isLabelPass(entry.kind)).length,
  });
  return true;
}

/**
 * Submit in PIPE-ai-runner's order: the two stopped files, the rubric gate, the month's state of
 * both lines, the reservation walk on `labels`, the batches with their manifests and markers, the
 * stopped file, the ledger object, the month totals last. On a dry-run bucket it stops after the
 * walk.
 */
export async function runLabelSubmit(
  ctx: RunContext,
  deps: LabelSubmitDeps,
): Promise<LabelSubmitReport> {
  const { bucket, log } = ctx;
  const month = ledgerMonth(ctx.now);
  const runId = labelRunId(ctx.runId);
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
    log.info('label_submit.stopped', { reason: pipelineStopped });
    return { reserved: 0, batches: [], dropped: 0, stopped: pipelineStopped, exitCode: 0 };
  }
  const labelsStopped = await readLabelsStopped(bucket, month);
  if (labelsStopped !== null) {
    log.info('label_submit.stopped', { reason: labelsStopped.reason });
    return { reserved: 0, batches: [], dropped: 0, stopped: labelsStopped.reason, exitCode: 0 };
  }

  const queueEntries = await readLabelQueue(bucket);
  // D-784: before any reservation; held entries stay in the queue exactly as they are.
  const holdLabels = await rubricHold(ctx, deps, queueEntries);

  const labelsCap = shareMicroUsd(deps.labelsBudgetUsd);
  const session = new LedgerSession({
    runId,
    workflow: deps.workflow,
    now: ctx.now,
    capMicroUsd,
    state: monthState(objects),
    labelsCapMicroUsd: labelsCap,
    labelsState: monthState(objects, 'labels'),
    newId,
  });

  const queue = new Map(queueEntries.map((entry) => [labelQueueKey(entry), entry]));
  // The minutes passes are submitted on their own line by `ai-submit --kind minutes`.
  const candidates = deps
    .select([...queueEntries].sort(compareLabelQueue))
    .filter(isLabelEntry)
    .filter((entry) => !(holdLabels && isLabelPass(entry.kind)));
  const reserved: ReservedLabel[] = [];
  const removed: string[] = [];
  let tooLarge = 0;
  let textMissing = 0;
  // A tag document not in the cache: the next records-build queues the entry again.
  let tagTextMissing = 0;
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
      if (entry.kind === 'tag_only') tagTextMissing += 1;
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
    log.info('label_submit.dry_run', {
      entries: candidates.length,
      reserved: dryReserved.length,
      batches: groups.length,
      reservedMicroUsd: sum(dryReserved),
      tooLarge,
      textMissing,
      tagTextMissing,
      stopped,
    });
    return { reserved: dryReserved.length, batches: [], dropped, stopped, exitCode: 0 };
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
        // The family versions of the rubric block a label pass is sent with.
        ...(isLabelPass(item.entry.kind)
          ? { family_versions: { ...deps.vocabulary.rubricVersions } }
          : {}),
      })),
    };
    const pendingKey = bucketKeys.aiBatchPendingManifest(runId, index + 1);
    if (poolCtx.isTwoKeyMode) {
      const result = await poolCtx.submitBatch({
        items,
        entries: group.map((item) => ({
          customId: item.customId,
          microUsd: item.microUsd,
          line: 'labels',
        })),
        writePending: () => writeManifest(bucket, pendingKey, manifest),
        deletePending: () => bucket.delete([pendingKey]),
      });
      if (!result.ok) {
        if (result.kind === 'exhausted') {
          stopped = result.reason;
          if (result.reason === 'workspace_limit') {
            log.warn('label_submit.workspace_limit', { scope: 'all_keys' });
          }
          break;
        }
        if (result.kind === 'rejected') {
          log.error('label_submit.batch_rejected', {
            status: result.error.status,
            errorType: result.error.errorType,
            key: result.key,
          });
          exitCode = 1;
          break;
        }
        log.error('label_submit.batch_unknown', {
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
        purpose: 'labels',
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
    appendAll(kept, group);
  }

  // A failed batch dropped the reservations the refusal was counted against: nothing is spent.
  if (exitCode === 1 && (stopped === 'share_exhausted' || stopped === 'labels_exhausted')) {
    stopped = null;
  }
  if (stopped === 'share_exhausted') {
    if (poolCtx.isTwoKeyMode) {
      await poolCtx.recordStoppedIfNoRoom('share_exhausted', unplacedMinMicroUsd);
    } else {
      await writeStopped(bucket, month, 'share_exhausted', ctx.now);
    }
  } else if (stopped === 'labels_exhausted') {
    // PC12B-55: label submissions stop; the page queue goes on.
    await writeLabelsStopped(bucket, month, ctx.now);
  }
  const object = poolCtx.isTwoKeyMode ? null : session.toObject();
  if (object !== null) {
    await writeLedgerObject(bucket, month, object);
  }
  if (object !== null || batches.length > 0 || stopped !== null) {
    await writeMonthTotal(bucket, month, ctx.now, labelsCap, log);
  }
  log.info('label_submit.done', {
    entries: candidates.length,
    reserved: kept.length,
    batches: batches.length,
    reservedMicroUsd: sum(kept),
    tooLarge,
    textMissing,
    tagTextMissing,
    stopped,
    exitCode,
  });
  return { reserved: kept.length, batches, dropped, stopped, exitCode };
}

// --- the queue builders, order and re-labelling plan ------------------------------------------

/** One text unit to label: a version's text, or one division of a larger bill. */
export type LabelAJob = {
  readonly body: string;
  readonly versionKey: string;
  readonly textSha256: string;
  readonly textChars: number;
  readonly lastVoteOn: string | null;
};
/** One issue-screen request: its block text, the text's hash, the measure keys in item order. */
export type ScreenBlock = {
  readonly body: string;
  readonly text: string;
  readonly sha256: string;
  readonly items: readonly string[];
  readonly lastVoteOn: string | null;
};
export type OwnWordsPage = {
  readonly pageUrl: string;
  readonly textSha256: string;
  readonly textChars: number;
  /** The page owner's tier (`holderTierRank`), which places the entry in 5.2's order. */
  readonly tier?: TierRank;
};
/** One local matter to tag: body, version, the tag document's hash and length, last vote. */
export type TagJob = {
  readonly body: string;
  readonly versionKey: string;
  readonly textSha256: string;
  readonly textChars: number;
  readonly lastVoteOn: string | null;
};

/** PIPE-text-extract rule 6: the fixed block and the variable text at 2.5 characters a token. */
function estimate(fixedBlockChars: number, textChars: number): number {
  return Math.max(1, Math.ceil((fixedBlockChars + textChars) / 2.5));
}

/**
 * D-282: a request estimated above the limit is refused before it is sent, so it is not queued;
 * the queue's schema holds no larger estimate.
 */
function underLimit(entry: LabelQueueEntry): boolean {
  return entry.est_input_tokens <= PROMPT_TOKEN_LIMIT;
}

/** One `label_a` entry per text unit (a division is its own unit). */
export function labelAEntries(
  jobs: readonly LabelAJob[],
  fixedBlockChars: number,
  now: Date,
): LabelQueueEntry[] {
  return jobs
    .map((job): LabelQueueEntry => ({
      kind: 'label_a',
      text_sha256: job.textSha256,
      body: job.body,
      version_key: job.versionKey,
      items: null,
      page_url: null,
      last_vote_on: job.lastVoteOn,
      est_input_tokens: estimate(fixedBlockChars, job.textChars),
      attempt: 1,
      enqueued_at: now.toISOString(),
    }))
    .filter(underLimit);
}

/** One `issue_screen` entry per block, its items the block's measure keys. */
export function screenEntries(
  blocks: readonly ScreenBlock[],
  fixedBlockChars: number,
  now: Date,
): LabelQueueEntry[] {
  return blocks
    .map((block): LabelQueueEntry => ({
      kind: 'issue_screen',
      text_sha256: block.sha256,
      body: block.body,
      version_key: null,
      items: [...block.items],
      page_url: null,
      last_vote_on: block.lastVoteOn,
      est_input_tokens: estimate(fixedBlockChars, block.text.length),
      attempt: 1,
      enqueued_at: now.toISOString(),
    }))
    .filter(underLimit);
}

/** One `own_words` entry per page, with no body, its page URL and, when known, its owner's tier. */
export function ownWordsEntries(
  pages: readonly OwnWordsPage[],
  fixedBlockChars: number,
  now: Date,
): LabelQueueEntry[] {
  return pages
    .map((page): LabelQueueEntry => ({
      kind: 'own_words',
      text_sha256: page.textSha256,
      body: null,
      version_key: null,
      items: null,
      page_url: page.pageUrl,
      last_vote_on: null,
      est_input_tokens: estimate(fixedBlockChars, page.textChars),
      attempt: 1,
      enqueued_at: now.toISOString(),
      ...(page.tier === undefined ? {} : { tier: page.tier }),
    }))
    .filter(underLimit);
}

/**
 * One `tag_only` entry per local matter (PIPE-ai-label): its body, its version and its last vote;
 * the estimate is the fixed block and the tag document at 2.5 characters a token.
 */
export function tagOnlyEntries(
  jobs: readonly TagJob[],
  fixedBlockChars: number,
  now: Date,
): LabelQueueEntry[] {
  return jobs
    .map((job): LabelQueueEntry => ({
      kind: 'tag_only',
      text_sha256: job.textSha256,
      body: job.body,
      version_key: job.versionKey,
      items: null,
      page_url: null,
      last_vote_on: job.lastVoteOn,
      est_input_tokens: estimate(fixedBlockChars, job.textChars),
      attempt: 1,
      enqueued_at: now.toISOString(),
    }))
    .filter(underLimit);
}

/**
 * The queue with `added` merged in: one entry per kind and text; an added entry whose text already
 * has findings for its pass is dropped unless its hash is in `relabel` (never for a tag: a tag
 * reads the issue list, not the rubric); a queued entry is kept as it is, with its `enqueued_at`.
 */
export function mergeLabelsQueue(
  existing: readonly LabelQueueEntry[],
  added: readonly LabelQueueEntry[],
  hasFindings: (textSha256: string, pass: FindingsPass) => boolean,
  relabel: ReadonlySet<string>,
): LabelQueueEntry[] {
  const merged = new Map<string, LabelQueueEntry>();
  for (const entry of existing) {
    const key = labelQueueKey(entry);
    if (!merged.has(key)) merged.set(key, entry);
  }
  for (const entry of added) {
    const key = labelQueueKey(entry);
    if (merged.has(key)) continue;
    const done = hasFindings(entry.text_sha256, findingsPassOf(entry.kind));
    // A tag reads the issue list and a minutes pass the minutes, never the rubric.
    const neverRelabelled = entry.kind === 'tag_only' || isMinutesKind(entry.kind);
    if (done && (neverRelabelled || !relabel.has(entry.text_sha256))) continue;
    merged.set(key, entry);
  }
  return [...merged.values()];
}

/**
 * 5.2's order with the body order of `bodies.yaml`: pass B, pass A, the screen, own words, tags;
 * within a kind by tier rank (each body's from `bodyTiers`, else the repository's registry, else
 * its key; a null body's from the entry's `tier`, none after every tier), then by the body's
 * `sort` (a body with none after them by key, a null body after every body of its tier), then the
 * newest roll call first (none last), then the hash. The same entries give the same order.
 */
export function orderLabelsQueue(
  entries: readonly LabelQueueEntry[],
  bodySort: ReadonlyMap<string, number>,
  bodyTiers?: ReadonlyMap<string, TierRank>,
): LabelQueueEntry[] {
  const tiers = bodyTiers ?? registryBodies()?.tier ?? null;
  return [...entries].sort(queueComparator((body) => bodySort.get(body), tiers));
}

/** The issue of a family id: the part before its first dot. */
function issueOfFamily(familyId: string): string {
  const dot = familyId.indexOf('.');
  return dot === -1 ? familyId : familyId.slice(0, dot);
}

/**
 * The texts to label again (PIPE-rubric step 4): a text holding a label of an issue whose family
 * set changed, or one of whose families' versions in `current` differs from the version its
 * findings were made under. A model change re-queues nothing by itself, and a text tagged to no
 * changed issue is never re-queued.
 */
export function relabelPlan(
  labelled: readonly {
    textSha256: string;
    issueIds: readonly string[];
    familyVersions: Readonly<Record<string, string>>;
  }[],
  current: ReadonlyMap<string, string>,
  familiesByIssue: ReadonlyMap<string, readonly string[]>,
): ReadonlySet<string> {
  const out = new Set<string>();
  for (const text of labelled) {
    const changed = text.issueIds.some((issue) => {
      const now = [...(familiesByIssue.get(issue) ?? [])].sort(byString);
      const then = Object.keys(text.familyVersions)
        .filter((family) => issueOfFamily(family) === issue)
        .sort(byString);
      if (now.length !== then.length || now.some((family, i) => family !== then[i])) {
        return true;
      }
      return now.some((family) => current.get(family) !== text.familyVersions[family]);
    });
    if (changed) out.add(text.textSha256);
  }
  return out;
}

// --- the records label source of `ai-submit --kind label` --------------------------------------

type ScopeRows = {
  readonly versions: ReadonlyMap<string, VersionRow>;
  readonly measures: ReadonlyMap<string, RecordsMeasureRow>;
};

const LABEL_IDENTIFIER_MAX = 60;
const LABEL_TITLE_MAX = 2000;
const LABEL_VERSION_CODE_MAX = 13;

function clip(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max);
}

async function readCachedText(bucket: DataBucket, textSha256: string): Promise<string | null> {
  const bytes = await bucket.getBytes(bucketKeys.textCache(textSha256));
  return bytes === null ? null : gunzipSync(bytes).toString('utf8');
}

async function collectRows<T>(
  rows: AsyncIterable<T>,
  key: (row: T) => string,
): Promise<Map<string, T>> {
  const out = new Map<string, T>();
  for await (const row of rows) out.set(key(row), row);
  return out;
}

/**
 * The records label source: the resolver building each queue entry's request, the vocabulary of
 * the rubric (with every issue of data/issues.yaml, so the screen answers over all of them) and no
 * held entry. A label pass reads its version and measure rows from the newest ingest output of
 * its body's scope; every request reads its text from `cache/text/` exactly as stored. A tag
 * request reads the screen's issue lines and the tag document; a document with no text part is
 * treated as missing.
 */
export async function recordsLabelSource(
  ctx: RunContext,
  opts: { readonly repoRoot?: string } = {},
): Promise<{
  resolve: LabelResolver;
  vocabulary: LabelSubmitDeps['vocabulary'];
  held: ReadonlySet<string>;
}> {
  const root = opts.repoRoot ?? repoRoot();
  const dir = join(root, 'data');
  const issues = [...(await loadIssues(dir))].sort((a, b) => a.sort - b.sort);
  const issueIds = issues.map((issue) => issue.id);
  const issueLines: IssueLine[] = issues.map((issue) => ({ id: issue.id, name: issue.name }));
  const families = rubricFamilies(await loadRubricFiles(dir), issueIds);
  const vocabulary = { ...labelVocabulary(families), issues: issueIds };
  const labelBlock = labelFixedBlock(rubricForPrompt(families));
  const labelBlockTokens = estimateTokens(labelBlock.length);
  const screenBlock = screenFixedBlock();
  const screenBlockTokens = estimateTokens(screenBlock.length);
  const ownWordsBlockTokens = estimateTokens(ownWordsFixedBlock(issueLines).length);
  const tagBlockTokens = estimateTokens(tagOnlyFixedBlock(SCREEN_ISSUE_LINES).length);
  const bodies = new Map((loadRecordsFiles(root).bodies ?? []).map((body) => [body.key, body]));
  const scopes = new Map<string, Promise<ScopeRows>>();

  const scopeOf = (body: string): { stage: RecordsIngestStage; scope: string } | null => {
    const entry = bodies.get(body);
    const scope = entry?.scope ?? parseBodyKey(body)?.scope ?? null;
    if (scope === null) return null;
    const congress = entry === undefined ? scope === 'US' : entry.tier === 'congress';
    return { stage: congress ? 's13-records-congress' : 's13-records-openstates', scope };
  };

  const rowsOf = (stage: RecordsIngestStage, scope: string): Promise<ScopeRows> => {
    const key = `${stage}|${scope}`;
    let found = scopes.get(key);
    if (found === undefined) {
      found = (async () => ({
        versions: await collectRows(
          readRecordsRows(ctx, stage, scope, 'measure_versions', RecordsVersionRowSchema),
          (row) => row.source_key,
        ),
        measures: await collectRows(
          readRecordsRows(ctx, stage, scope, 'measures', RecordsMeasureRowSchema),
          (row) => row.source_key,
        ),
      }))();
      scopes.set(key, found);
    }
    return found;
  };

  const resolve: LabelResolver = async (entry, cache) => {
    // A minutes pass is never a label request: `ai-submit --kind minutes` builds it.
    if (isMinutesKind(entry.kind)) return null;
    const text = await readCachedText(ctx.bucket, entry.text_sha256);
    if (text === null) return null;
    switch (entry.kind) {
      case 'own_words': {
        if (entry.page_url === null) return null;
        const request = buildOwnWordsRequest(
          { pageUrl: entry.page_url, retrieved: entry.enqueued_at.slice(0, 10), text },
          issueLines,
        );
        return { request, fixedTokens: ownWordsBlockTokens, basis: null };
      }
      case 'tag_only': {
        // The cached document is exactly what is sent: the title line, then the matter's text.
        const matter = splitTagDocument(text);
        if (matter.text === '') return null;
        const { request } = buildTagOnlyRequest(
          tagOnlyCustomId(entry.text_sha256),
          matter,
          SCREEN_ISSUE_LINES,
        );
        return { request, fixedTokens: tagBlockTokens, basis: null };
      }
      case 'issue_screen': {
        const estimatedPromptTokens = estimateTokens(screenBlock.length + text.length);
        assertWithinLimit(estimatedPromptTokens);
        // The block text is screenUserText of the items (PIPE-issue-screen step 2), so this is
        // the request buildIssueScreenRequest builds from them.
        const request: AiRequest = {
          system: screenBlock,
          content: [{ type: 'text', text }],
          maxTokens: SCREEN_MAX_TOKENS,
          outputSchema: issueScreenJsonSchema(issueIds, entry.items?.length ?? 0),
          estimatedPromptTokens,
          thinking: 'disabled',
          cacheSystem: false,
        };
        return { request, fixedTokens: screenBlockTokens, basis: null };
      }
      case 'label_a':
      case 'label_b': {
        const where = entry.body === null ? null : scopeOf(entry.body);
        const rows = where === null ? null : await rowsOf(where.stage, where.scope);
        const version =
          entry.version_key === null ? undefined : rows?.versions.get(entry.version_key);
        const measure = version === undefined ? undefined : rows?.measures.get(version.measure_key);
        const basis = version?.text_basis ?? null;
        if (basis === null || measure === undefined) {
          ctx.log.warn('label_source.version_missing', { bodyKey: entry.body });
          return null;
        }
        const input = toLabelMeasureInput({
          body: entry.body,
          identifier: clip(measure.identifier, LABEL_IDENTIFIER_MAX),
          title: clip(measure.title === '' ? measure.identifier : measure.title, LABEL_TITLE_MAX),
          versionCode: clip(version?.version_code ?? '', LABEL_VERSION_CODE_MAX),
          basis,
          text,
        });
        const options = { maxTokens: labelMaxTokens(entry), cache };
        const request =
          entry.kind === 'label_a'
            ? buildLabelARequest(input, labelBlock, vocabulary, options)
            : buildLabelBRequest(input, labelBlock, options);
        return { request, fixedTokens: labelBlockTokens, basis };
      }
    }
  };

  return { resolve, vocabulary, held: new Set() };
}
