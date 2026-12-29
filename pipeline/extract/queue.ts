// The AI queue (PIPE-ai-runner "Queue", D-285): one entry per text unit and pass. The crawl writes
// per-state incoming files; only the AI commands merge them into the queue, so it has one writer.
// `ai-submit` also merges the entries of the daily crawl's change events (PIPE-extract-on-change).
import {
  EXTRACTION_FIELDS,
  FIELD_FORMATS,
  PROMPT_TOKEN_LIMIT,
  allowedFieldKeys,
  estimateTokens,
} from '@citizenrun/ai';
import type { ExtractionField } from '@citizenrun/ai';
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SourceKeySchema,
  StateCodeSchema,
  text,
} from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import { holderFindingsStale, retryableFindingsStale } from './unit-versions.ts';

export const QueueRefSchema = z.strictObject({
  ref: z.string().regex(/^[oc]\d{1,3}$/),
  kind: z.enum(['office', 'contest']),
  key: z.string().min(1).max(300),
  label: text(300),
});
export type QueueRef = z.infer<typeof QueueRefSchema>;

/** The kinds of page stage 6 extracts; an entry built from a change event names its page's. */
export const QUEUE_PAGE_KINDS = ['site', 'notice', 'calendar', 'roster'] as const;
export type QueuePageKind = (typeof QUEUE_PAGE_KINDS)[number];

/** Why a queue entry is routed to the escalation model instead of the default model. */
export const ESCALATION_REASONS = [
  'pdf_scan',
  'empty_roster',
  'grounding_failed',
  'truncated',
  'dense_layout',
] as const;
export type EscalationReason = (typeof ESCALATION_REASONS)[number];

export const QueueEntrySchema = z.strictObject({
  text_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  pass: z.enum(['A', 'B']),
  url: SafeUrlSchema,
  state: StateCodeSchema,
  jurisdiction_keys: z.array(SourceKeySchema).min(1).max(50),
  refs: z.array(QueueRefSchema).min(1).max(200),
  fields: z.array(z.enum(EXTRACTION_FIELDS)).min(1).max(EXTRACTION_FIELDS.length),
  urgency_days: z.int().min(0).nullable(),
  population: z.int().min(0).nullable(),
  est_input_tokens: z.int().min(1).max(PROMPT_TOKEN_LIMIT),
  enqueued_at: IsoInstantSchema,
  content: z.enum(['text', 'pdf']),
  // The page kind the entry was built for (PIPE-extract-on-change); absent on the crawl's entries.
  page_kind: z.enum(QUEUE_PAGE_KINDS).optional(),
  resubmit: z.literal(true).optional(),
  not_before: IsoDateSchema.optional(),
  escalate: z.enum(ESCALATION_REASONS).optional(),
  // Whether person/officer names were detected in the page text; pages with names sort first.
  has_names: z.boolean().optional(),
});
export type QueueEntry = z.infer<typeof QueueEntrySchema>;

const NDJSON_GZ_TYPE = 'application/gzip';
const INCOMING_SUFFIX = '.ndjson.gz';

/** `<text_sha256>|<pass>`: the queue holds one entry per key. */
export function queueKey(e: Pick<QueueEntry, 'text_sha256' | 'pass'>): string {
  return `${e.text_sha256}|${e.pass}`;
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Nulls last; `dir` 1 ascending, -1 descending. */
function byNullable(a: number | null, b: number | null, dir: 1 | -1): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * dir;
}

function hasNamesRank(hasNames: boolean | undefined): number {
  if (hasNames === true) return 2;
  if (hasNames === false) return 0;
  return 1;
}

/**
 * Resubmitted first; pages with detected names ahead of pages without names; urgency ascending;
 * population descending; hash; pass A before B (D-285).
 */
export function compareQueue(a: QueueEntry, b: QueueEntry): number {
  const resubmit = Number(b.resubmit === true) - Number(a.resubmit === true);
  if (resubmit !== 0) return resubmit;
  const names = hasNamesRank(b.has_names) - hasNamesRank(a.has_names);
  if (names !== 0) return names;
  const urgency = byNullable(a.urgency_days, b.urgency_days, 1);
  if (urgency !== 0) return urgency;
  const population = byNullable(a.population, b.population, -1);
  if (population !== 0) return population;
  const hash = byString(a.text_sha256, b.text_sha256);
  if (hash !== 0) return hash;
  return byString(a.pass, b.pass);
}

/** The attributes two entries must share to be combined. */
export type QueueUnionAttribute = 'text_sha256' | 'pass' | 'content' | 'state';

/** A union of two entries that do not share their text, pass, content or state. */
export class QueueUnionMismatch extends Error {
  override readonly name = 'QueueUnionMismatch';
  /** The attributes that differ, in the order checked. */
  readonly differs: readonly QueueUnionAttribute[];

  constructor(differs: readonly QueueUnionAttribute[]) {
    super(
      `only entries of one text, pass, content and state are combined; these differ in ${differs.join(', ')}`,
    );
    this.differs = differs;
  }
}

function unionMismatch(a: QueueEntry, b: QueueEntry): QueueUnionAttribute[] {
  const attributes: readonly QueueUnionAttribute[] = ['text_sha256', 'pass', 'content', 'state'];
  return attributes.filter((attribute) => a[attribute] !== b[attribute]);
}

function minNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

function maxNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

/** Office refs o1..oN by key, then contest refs c1..cM by key. */
function renumber(refs: readonly QueueRef[]): QueueRef[] {
  const sorted = (kind: QueueRef['kind']) =>
    refs.filter((r) => r.kind === kind).sort((a, b) => byString(a.key, b.key));
  return [
    ...sorted('office').map((r, i) => ({ ...r, ref: `o${String(i + 1)}` })),
    ...sorted('contest').map((r, i) => ({ ...r, ref: `c${String(i + 1)}` })),
  ];
}

/** Characters of the ref and field lines a union adds to the larger entry's prompt. */
function addedChars(
  base: QueueEntry,
  refs: readonly QueueRef[],
  fields: readonly ExtractionField[],
): number {
  const baseRefKeys = new Set(base.refs.map((r) => r.key));
  const baseFields = new Set(base.fields);
  const baseRefs = refs.filter((r) => baseRefKeys.has(r.key));
  // The pairs the base already asked for, by ref key and field.
  const asked = new Set(
    allowedFieldKeys(baseRefs, [...baseFields]).map((key) => {
      const dot = key.indexOf('.');
      const ref = baseRefs.find((r) => r.ref === key.slice(0, dot));
      return `${ref?.key ?? ''}|${key.slice(dot + 1)}`;
    }),
  );
  let chars = 0;
  for (const ref of refs) {
    if (!baseRefKeys.has(ref.key)) {
      chars += `${ref.ref}: ${ref.label}\n`.length;
    }
  }
  for (const key of allowedFieldKeys(refs, fields)) {
    const dot = key.indexOf('.');
    const ref = refs.find((r) => r.ref === key.slice(0, dot));
    const field = key.slice(dot + 1) as ExtractionField;
    if (!asked.has(`${ref?.key ?? ''}|${field}`)) {
      chars += `${key}: ${FIELD_FORMATS[field]}\n`.length;
    }
  }
  return chars;
}

/** Of two page kinds, the one the urgent submission looks for first; absent when neither is set. */
const PAGE_KIND_RANK: readonly QueuePageKind[] = ['notice', 'calendar', 'roster', 'site'];

function unionPageKind(
  a: QueuePageKind | undefined,
  b: QueuePageKind | undefined,
): QueuePageKind | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return PAGE_KIND_RANK.indexOf(a) <= PAGE_KIND_RANK.indexOf(b) ? a : b;
}

/**
 * Combines two entries of one text and pass (PIPE-ai-runner "Queue"): pass A takes the union of
 * jurisdictions, refs (renumbered) and fields; pass B keeps the newer entry.
 */
export function unionEntries(a: QueueEntry, b: QueueEntry): QueueEntry {
  const differs = unionMismatch(a, b);
  if (differs.length > 0) {
    throw new QueueUnionMismatch(differs);
  }
  const [older, newer] = a.enqueued_at > b.enqueued_at ? [b, a] : [a, b];
  if (a.pass === 'B') {
    return newer;
  }
  const pageKind = unionPageKind(a.page_kind, b.page_kind);
  const refsByKey = new Map<string, QueueRef>();
  for (const ref of [...older.refs, ...newer.refs]) {
    refsByKey.set(ref.key, ref);
  }
  const refs = renumber([...refsByKey.values()]);
  const fieldSet = new Set<ExtractionField>([...a.fields, ...b.fields]);
  const fields = EXTRACTION_FIELDS.filter((field) => fieldSet.has(field));
  const larger = a.est_input_tokens >= b.est_input_tokens ? a : b;
  // Submit recomputes the exact figure from the text before it reserves; the queue's bound holds.
  const estimate = Math.min(
    PROMPT_TOKEN_LIMIT,
    larger.est_input_tokens + estimateTokens(addedChars(larger, refs, fields)),
  );
  const resubmit = a.resubmit === true || b.resubmit === true;
  const escalate = a.escalate ?? b.escalate;
  const hasNames =
    a.has_names === true || b.has_names === true
      ? true
      : a.has_names === false || b.has_names === false
        ? false
        : undefined;
  const notBefore =
    a.not_before === undefined
      ? b.not_before
      : b.not_before === undefined || a.not_before > b.not_before
        ? a.not_before
        : b.not_before;
  return {
    text_sha256: a.text_sha256,
    pass: a.pass,
    url: newer.url,
    state: a.state,
    jurisdiction_keys: [...new Set([...a.jurisdiction_keys, ...b.jurisdiction_keys])].sort(
      byString,
    ),
    refs,
    fields,
    urgency_days: minNullable(a.urgency_days, b.urgency_days),
    population: maxNullable(a.population, b.population),
    est_input_tokens: estimate,
    enqueued_at: newer.enqueued_at,
    content: a.content,
    ...(pageKind === undefined ? {} : { page_kind: pageKind }),
    ...(resubmit ? { resubmit: true as const } : {}),
    ...(notBefore === undefined ? {} : { not_before: notBefore }),
    ...(escalate === undefined ? {} : { escalate }),
    ...(hasNames === undefined ? {} : { has_names: hasNames }),
  };
}

/** One pair of entries with the same key that could not be combined, as its log line names it. */
export type QueueUnionMismatchSample = {
  /** The first 12 hex characters of the text's hash: enough to find it, short of the log's mask. */
  readonly textHashPrefix: string;
  readonly pass: QueueEntry['pass'];
  readonly differs: readonly QueueUnionAttribute[];
  readonly queued: { readonly state: string; readonly content: QueueEntry['content'] };
  readonly incoming: { readonly state: string; readonly content: QueueEntry['content'] };
};

/** What combining a queued entry with a later one of the same key gives. */
export type CombinedEntry =
  | { readonly kind: 'union'; readonly entry: QueueEntry }
  | { readonly kind: 'refused' }
  | { readonly kind: 'mismatch'; readonly sample: QueueUnionMismatchSample };

/**
 * The union of a queued entry and a later one of the same key; `refused` when the union is past
 * the schema's bounds, `mismatch` when the two do not share their content or state (one text found
 * in two states). In both cases the caller keeps the queued entry.
 */
export function combineEntries(queued: QueueEntry, incoming: QueueEntry): CombinedEntry {
  let union: QueueEntry;
  try {
    union = unionEntries(queued, incoming);
  } catch (error) {
    if (!(error instanceof QueueUnionMismatch)) throw error;
    return {
      kind: 'mismatch',
      sample: {
        textHashPrefix: queued.text_sha256.slice(0, 12),
        pass: queued.pass,
        differs: error.differs,
        queued: { state: queued.state, content: queued.content },
        incoming: { state: incoming.state, content: incoming.content },
      },
    };
  }
  return QueueEntrySchema.safeParse(union).success
    ? { kind: 'union', entry: union }
    : { kind: 'refused' };
}

/** Samples a `ai_queue.union_mismatch` line carries; the count covers every pair. */
const MISMATCH_SAMPLES_LOGGED = 20;

/** One warn line for the pairs that could not be combined, naming each attribute that differs. */
export function logUnionMismatches(
  log: Logger,
  step: 'merge' | 'collect',
  samples: readonly QueueUnionMismatchSample[],
): void {
  if (samples.length === 0) return;
  log.warn('ai_queue.union_mismatch', {
    step,
    entries: samples.length,
    samples: samples.slice(0, MISMATCH_SAMPLES_LOGGED),
  });
}

async function readEntries(bucket: DataBucket, key: string): Promise<QueueEntry[] | null> {
  const found = await bucket.getStream(key);
  if (found === null) {
    return null;
  }
  const entries: QueueEntry[] = [];
  for await (const entry of readNdjsonGz(found.body, QueueEntrySchema)) {
    entries.push(entry);
  }
  return entries;
}

function encodeEntries(entries: readonly QueueEntry[]): Uint8Array {
  return encodeNdjsonGz(entries.map((entry) => QueueEntrySchema.parse(entry)));
}

/** The queue; an absent file is empty. */
export async function readQueue(bucket: DataBucket): Promise<QueueEntry[]> {
  return (await readEntries(bucket, bucketKeys.aiQueue())) ?? [];
}

/** Writes the queue in queue order, each entry validated first. */
export async function writeQueue(
  bucket: DataBucket,
  entries: readonly QueueEntry[],
): Promise<void> {
  const sorted = [...entries].sort(compareQueue);
  await bucket.putBytes(bucketKeys.aiQueue(), encodeEntries(sorted), NDJSON_GZ_TYPE);
}

/**
 * The crawl's write: the state's entries under this run's incoming key, then every older incoming
 * file of the state deleted, since the new one holds every unit of the state still needing a pass.
 */
export async function writeIncoming(
  bucket: DataBucket,
  state: string,
  runId: string,
  entries: readonly QueueEntry[],
): Promise<void> {
  const key = bucketKeys.aiQueueIncoming(state, runId);
  await bucket.putBytes(key, encodeEntries(entries), NDJSON_GZ_TYPE);
  const older: string[] = [];
  for await (const info of bucket.list(bucketKeys.aiQueueIncomingPrefix(state))) {
    if (info.key !== key) {
      older.push(info.key);
    }
  }
  if (older.length > 0) {
    await bucket.delete(older);
  }
}

/**
 * True when the text and pass already have a current findings file (D-285 rule 2). A pass A file
 * that kept a holder name under a prompt version before `extract-v3`, for a text now asked with
 * `extract-v3`, is not current: the text is extracted once more (D-1017).
 */
export async function findingsExist(
  bucket: DataBucket,
  textSha256: string,
  pass: 'A' | 'B',
): Promise<boolean> {
  const file = await bucket.getJson(bucketKeys.findings(textSha256, pass), z.unknown());
  if (file === null) {
    return false;
  }
  if (pass === 'B') {
    return !retryableFindingsStale(file);
  }
  return !(await holderFindingsStale(bucket, file));
}

export type MergeCounts = {
  readonly files: number;
  readonly merged: number;
  readonly skippedDone: number;
};

const OPEN_MARKER_SUFFIX = '.json';

/** What the in-flight check reads of a page manifest; a label manifest does not parse. */
const InFlightManifestSchema = z.object({
  purpose: z.enum(['extract', 'calibration']),
  items: z.array(z.object({ text_sha256: z.string(), pass: z.enum(['A', 'B']) })),
});

/**
 * The queue keys of every entry in a batch that is open or pending (its manifest written, its
 * results not yet collected). A change event read again on a later run never resubmits a text
 * whose request is still in flight.
 */
export async function inFlightKeys(bucket: DataBucket): Promise<ReadonlySet<string>> {
  const manifests: string[] = [];
  const openPrefix = bucketKeys.aiBatchOpenPrefix();
  for await (const info of bucket.list(openPrefix)) {
    const name = info.key.slice(openPrefix.length);
    if (name.endsWith(OPEN_MARKER_SUFFIX) && !name.includes('/')) {
      manifests.push(bucketKeys.aiBatchManifest(name.slice(0, -OPEN_MARKER_SUFFIX.length)));
    }
  }
  for await (const info of bucket.list(bucketKeys.aiBatchPendingPrefix())) {
    if (info.key.endsWith(OPEN_MARKER_SUFFIX)) {
      manifests.push(info.key);
    }
  }
  const keys = new Set<string>();
  for (const key of manifests.sort(byString)) {
    const parsed = InFlightManifestSchema.safeParse(await bucket.getJson(key, z.unknown()));
    if (!parsed.success) continue;
    for (const item of parsed.data.items) {
      keys.add(queueKey(item));
    }
  }
  return keys;
}

/**
 * The incoming files, and the entries built from the daily crawl's change events, merged into the
 * queue in memory: the merged queue, the keys read and the counts. Both sources are merged alike:
 * an entry whose text and pass have current findings is skipped, any other is combined with the
 * queued entry of its key (PIPE-extract-on-change). A change entry whose request is in flight is
 * also skipped. Nothing is written; `mergeIncoming` writes and deletes.
 */
export async function mergedQueue(
  bucket: DataBucket,
  log: Logger,
  changes: readonly QueueEntry[] = [],
): Promise<
  {
    readonly queue: QueueEntry[];
    readonly keys: readonly string[];
    readonly changesMerged: number;
  } & MergeCounts
> {
  const listed: string[] = [];
  for await (const info of bucket.list(bucketKeys.aiQueueIncomingPrefix())) {
    if (info.key.endsWith(INCOMING_SUFFIX)) {
      listed.push(info.key);
    }
  }
  listed.sort(byString);
  const byKey = new Map<string, QueueEntry>();
  for (const entry of await readQueue(bucket)) {
    byKey.set(queueKey(entry), entry);
  }
  const keys: string[] = [];
  let merged = 0;
  let skippedDone = 0;
  let refused = 0;
  const mismatches: QueueUnionMismatchSample[] = [];
  /** One entry of either source into the queue; true when it was added or combined. */
  const mergeOne = async (entry: QueueEntry): Promise<boolean> => {
    if (await findingsExist(bucket, entry.text_sha256, entry.pass)) {
      skippedDone += 1;
      return false;
    }
    const id = queueKey(entry);
    const existing = byKey.get(id);
    if (existing === undefined) {
      byKey.set(id, entry);
      merged += 1;
      return true;
    }
    const combined = combineEntries(existing, entry);
    if (combined.kind === 'union') {
      byKey.set(id, combined.entry);
      merged += 1;
      return true;
    }
    if (combined.kind === 'refused') {
      // A union past the schema's bounds (jurisdictions or refs) keeps the queued entry.
      refused += 1;
    } else {
      // One text in two states (or as text and as PDF) keeps the queued entry; one bad pair
      // never stops the merge.
      mismatches.push(combined.sample);
    }
    return false;
  };
  for (const key of listed) {
    // A key the crawl replaced between the list and the read is skipped.
    const entries = await readEntries(bucket, key);
    if (entries === null) {
      continue;
    }
    keys.push(key);
    for (const entry of entries) {
      await mergeOne(entry);
    }
  }
  let changesMerged = 0;
  if (changes.length > 0) {
    const inFlight = await inFlightKeys(bucket);
    let skippedInFlight = 0;
    for (const entry of changes) {
      if (inFlight.has(queueKey(entry))) {
        skippedInFlight += 1;
        continue;
      }
      if (await mergeOne(QueueEntrySchema.parse(entry))) {
        changesMerged += 1;
      }
    }
    log.info('ai_queue.changes_merged', {
      entries: changes.length,
      merged: changesMerged,
      skippedInFlight,
    });
  }
  if (refused > 0) {
    log.warn('ai_queue.union_refused', { entries: refused });
  }
  logUnionMismatches(log, 'merge', mismatches);
  return {
    queue: [...byKey.values()],
    keys,
    files: keys.length,
    merged,
    skippedDone,
    changesMerged,
  };
}

/**
 * Run first by every AI command, never by the crawl: merges the incoming files (and, for
 * `ai-submit`, the change entries), writes the queue, then deletes the files read. A crash between
 * the write and the delete repeats an idempotent union.
 */
export async function mergeIncoming(
  bucket: DataBucket,
  log: Logger,
  changes: readonly QueueEntry[] = [],
): Promise<{ readonly files: number; readonly merged: number; readonly skippedDone: number }> {
  const result = await mergedQueue(bucket, log, changes);
  if (result.keys.length > 0 || result.changesMerged > 0) {
    await writeQueue(bucket, result.queue);
    await bucket.delete(result.keys);
  }
  const counts = { files: result.files, merged: result.merged, skippedDone: result.skippedDone };
  log.info('ai_queue.merged', counts);
  return counts;
}

/**
 * Merges entries into the queue (PIPE-field-report-loop): each into the queued entry of its key
 * with the pass A union, or added when there is none; then the queue is written in queue order.
 * A union past the schema's bounds, or of entries that differ in state or content, keeps the queued
 * entry. Run only inside the `pipeline-ai` group, like the AI commands.
 */
export async function upsertQueueEntries(
  bucket: DataBucket,
  entries: readonly QueueEntry[],
): Promise<{ added: number; merged: number }> {
  const byKey = new Map<string, QueueEntry>();
  for (const entry of await readQueue(bucket)) {
    byKey.set(queueKey(entry), entry);
  }
  let added = 0;
  let merged = 0;
  for (const entry of entries) {
    const id = queueKey(entry);
    const existing = byKey.get(id);
    if (existing === undefined) {
      byKey.set(id, QueueEntrySchema.parse(entry));
      added += 1;
      continue;
    }
    const combined = combineEntries(existing, entry);
    if (combined.kind === 'union') {
      byKey.set(id, combined.entry);
      merged += 1;
    }
  }
  await writeQueue(bucket, [...byKey.values()]);
  return { added, merged };
}
