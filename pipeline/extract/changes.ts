// Stage 6's AI step on the daily crawl (PIPE-extract-on-change; D-945 item 1): the change events
// the daily crawl writes name the pages whose text changed; each changed page that stage 6 selected
// gives one pass A queue entry per text unit with no current findings, built as the crawl builds
// its incoming entries (refs, fields, `urgency_days`, `population`, `content`), so the queue's merge
// treats both alike. An unchanged page writes no event and makes no request: the extract step
// re-grounds its facts against the stored text (PIPE-text-extract step 4).
import { gunzipSync } from 'node:zlib';
import { CONTEST_FIELDS, EXTRACTION_FIELDS } from '@citizenrun/ai';
import type { ExtractionField } from '@citizenrun/ai';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  ChangeEventSchema,
  SHARD_KEY,
  changeEventKeys,
  readChangeEvents,
} from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import { comparePageTextNames } from '../crawl/name-diff.ts';
import type { GoverningBodyRole, GoverningBodyRow } from '../crawl/registry-schema.ts';
import { readCrawlInputs } from '../crawlers/inputs.ts';
import type { CrawlInputs } from '../crawlers/inputs.ts';
import { readPageIndex } from '../crawlers/page-index.ts';
import {
  contestRefsFor,
  officeRefsBySlug,
  officeRefsFor,
  toQueueRefs,
  urgencyDays,
} from '../crawlers/refs.ts';
import type { ContestScope } from '../crawlers/refs.ts';
import { pageKindOf } from '../crawlers/select.ts';
import { unitsForPage } from '../crawlers/units.ts';
import type { KeptPage } from '../crawlers/units.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { NdjsonLineError, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { loadStateBodies } from '../stages/local/bodies.ts';
import { fileGroups } from './parallel-files.ts';
import type { QueueEntry, QueuePageKind } from './queue.ts';
import type { PageIndexRow } from './stage6-files.ts';

/** Days before today whose change events each run reads, with today's: yesterday's crawl too. */
export const CHANGE_LOOKBACK_DAYS = 1;

/** The page kinds `ai-submit --urgent` builds entries for (PIPE-extract-on-change). */
export const URGENT_PAGE_KINDS: ReadonlySet<QueuePageKind> = new Set(['notice', 'calendar']);

const ALL_FIELDS: readonly ExtractionField[] = EXTRACTION_FIELDS;
const DATE_FIELDS: readonly ExtractionField[] = EXTRACTION_FIELDS.filter((field) =>
  CONTEST_FIELDS.has(field),
);
/** `body:<role>`: a registered body page no code parser read, extracted by the AI passes. */
const BODY_AI_REASON = 'body:';
const DAY_MS = 86_400_000;
const CHANGE_FILE_SUFFIX = '.ndjson.gz';
const CHANGE_KEY_DAY = /^pipeline-state\/changes\/[A-Z]{2}\/(\d{4}-\d{2}-\d{2})\//;
const STATE_READ_CONCURRENCY = 8;

/** Fingerprint of one processed change-event shard file. */
export const ChangeCursorFileSchema = z.strictObject({
  last_modified: IsoInstantSchema,
  size: z.int().min(0),
});
export type ChangeCursorFile = z.infer<typeof ChangeCursorFileSchema>;

/** Persisted cursor of already-processed change-event shard files for active lookback days. */
export const ChangeCursorSchema = z.strictObject({
  version: z.literal(1),
  updated_at: IsoInstantSchema,
  files: z.record(z.string().min(1).max(200), ChangeCursorFileSchema),
});
export type ChangeCursor = z.infer<typeof ChangeCursorSchema>;

/** Reads the change-events cursor for daily or urgent mode; an absent or invalid file is null. */
export async function readChangeCursor(
  bucket: DataBucket,
  urgent: boolean,
): Promise<ChangeCursor | null> {
  return bucket.readIndexFile(
    bucketKeys.aiChangeCursor(urgent ? 'urgent' : 'daily'),
    ChangeCursorSchema,
  );
}

/** Persists the change-events cursor for daily or urgent mode. */
export async function writeChangeCursor(
  bucket: DataBucket,
  urgent: boolean,
  cursor: ChangeCursor,
): Promise<void> {
  await bucket.putJson(
    bucketKeys.aiChangeCursor(urgent ? 'urgent' : 'daily'),
    cursor,
    ChangeCursorSchema,
  );
}

function isShardFile(key: string, prefix: string): boolean {
  if (!key.startsWith(prefix) || !key.endsWith(CHANGE_FILE_SUFFIX)) {
    return false;
  }
  return SHARD_KEY.test(key.slice(prefix.length, key.length - CHANGE_FILE_SUFFIX.length));
}

function daysBetween(since: string, until: string): string[] {
  const out: string[] = [];
  const end = new Date(`${until}T00:00:00.000Z`).getTime();
  for (let at = new Date(`${since}T00:00:00.000Z`).getTime(); at <= end; at += DAY_MS) {
    out.push(new Date(at).toISOString().slice(0, 10));
  }
  return out;
}

function sameCursorFiles(
  a: Readonly<Record<string, ChangeCursorFile>>,
  b: Readonly<Record<string, ChangeCursorFile>>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    const left = a[key];
    const right = b[key];
    if (
      left === undefined ||
      right === undefined ||
      left.last_modified !== right.last_modified ||
      left.size !== right.size
    ) {
      return false;
    }
  }
  return true;
}

/** What `changeEntries` reads besides the events: the state's crawl inputs and its bodies. */
export type ChangeInputs = {
  /** The state's crawl inputs; `previousIndex` is stage 6's page index. */
  readonly crawl: CrawlInputs;
  readonly bodies: readonly GoverningBodyRow[];
};

export type ChangeCounts = {
  /** Events read, after keeping the latest of each URL. */
  events: number;
  /** The latest event of the URL says the page is gone. */
  gone: number;
  /** A page stage 6 did not select, or selected as a kind this run does not build. */
  not_selected: number;
  /** Stage 6 already holds this text for the page, so its own entries cover it. */
  known: number;
  /** A selected page with no office or contest to ask about. */
  no_refs: number;
  /** The event's stored text is not in the bucket. */
  text_missing: number;
  /** The stored text is empty: a PDF with no text layer, which the crawl sends as a document. */
  empty_text: number;
  /** Changed roster pages whose extracted names and vacancy mentions did not change. */
  names_unchanged: number;
  /** Changed roster pages whose new text lost all names with no vacancy language (read fault). */
  layout_loss: number;
  /** Units whose findings are current: no request. */
  rechecked: number;
  entries: number;
};

function emptyCounts(): ChangeCounts {
  return {
    events: 0,
    gone: 0,
    not_selected: 0,
    known: 0,
    no_refs: 0,
    text_missing: 0,
    empty_text: 0,
    names_unchanged: 0,
    layout_loss: 0,
    rechecked: 0,
    entries: 0,
  };
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The latest event of each URL, in URL order: a later day or a later line replaces an earlier. */
export function latestEvents(events: Iterable<ChangeEvent>): ChangeEvent[] {
  const byUrl = new Map<string, ChangeEvent>();
  for (const event of events) {
    byUrl.set(event.url, event);
  }
  return [...byUrl.values()].sort((a, b) => byString(a.url, b.url));
}

/** The state's change events from `since` (YYYY-MM-DD) to today, the latest of each URL. */
export async function readStateChanges(
  ctx: RunContext,
  state: string,
  since: string,
): Promise<ChangeEvent[]> {
  const events: ChangeEvent[] = [];
  for await (const event of readChangeEvents(ctx, state, since)) {
    events.push(event);
  }
  return latestEvents(events);
}

/** The first day whose events a run reads: `CHANGE_LOOKBACK_DAYS` before `today`. */
export function changesSince(today: string): string {
  const at = new Date(`${today}T00:00:00.000Z`).getTime() - CHANGE_LOOKBACK_DAYS * DAY_MS;
  return new Date(at).toISOString().slice(0, 10);
}

type Kept = Omit<KeptPage, 'rawSha256' | 'kind' | 'url'>;

/** The kept-page values of a site's page, as the crawl gives them. */
function siteKept(
  ctx: RunContext,
  inputs: CrawlInputs,
  key: string,
  kind: 'site' | 'notice' | 'roster',
): Kept {
  return {
    state: inputs.state,
    jurisdictionKey: key,
    pageKind: kind,
    refs: toQueueRefs(
      officeRefsFor([key], inputs),
      kind === 'notice' ? contestRefsFor({ kind: 'jurisdiction', key }, inputs, ctx.now) : [],
    ),
    fields: ALL_FIELDS,
    urgencyDays: urgencyDays([key], inputs, ctx.now),
    population: inputs.jurisdictions.get(key)?.population ?? null,
  };
}

/** The kept-page values of a template calendar page, as the crawl gives them; null when unlisted. */
function calendarKept(ctx: RunContext, inputs: CrawlInputs, url: string): Kept | null {
  const entry = inputs.template?.template.calendar_pages.find((page) => page.url === url);
  if (entry === undefined) {
    return null;
  }
  const scope: ContestScope =
    entry.scope === 'state' ? { kind: 'state' } : { kind: 'jurisdiction_kind', value: entry.scope };
  const stateKey = `state:${inputs.state}`;
  const keys =
    scope.kind === 'jurisdiction_kind'
      ? [...inputs.jurisdictions.values()]
          .filter((j) => j.kind === scope.value)
          .map((j) => j.source_key)
      : [stateKey];
  return {
    state: inputs.state,
    jurisdictionKey: stateKey,
    pageKind: 'calendar',
    refs: toQueueRefs([], contestRefsFor(scope, inputs, ctx.now)),
    fields: DATE_FIELDS,
    urgencyDays: urgencyDays(keys, inputs, ctx.now),
    population: inputs.jurisdictions.get(stateKey)?.population ?? null,
  };
}

/** The kept-page values of the template's statewide roster page, as the crawl gives them. */
function rosterKept(ctx: RunContext, inputs: CrawlInputs, url: string): Kept {
  const stateKey = `state:${inputs.state}`;
  const keys = new Set(
    (inputs.template?.template.statewide ?? [])
      .filter((entry) => entry.roster_url === url)
      .map((entry) => entry.key),
  );
  const slugs = inputs.officeRefs
    .filter(
      (ref) =>
        ref.jurisdiction_key === stateKey &&
        ref.template_key !== null &&
        keys.has(ref.template_key),
    )
    .map((ref) => ref.slug);
  return {
    state: inputs.state,
    jurisdictionKey: stateKey,
    pageKind: 'roster',
    refs: toQueueRefs(officeRefsBySlug(slugs, inputs), []),
    fields: ALL_FIELDS,
    urgencyDays: urgencyDays([stateKey], inputs, ctx.now),
    population: inputs.jurisdictions.get(stateKey)?.population ?? null,
  };
}

/** The kept-page values of a registered body page, as the crawl gives them. */
function bodyKept(
  ctx: RunContext,
  inputs: CrawlInputs,
  body: GoverningBodyRow,
  role: GoverningBodyRole,
): Kept {
  const unit = body.unit_key;
  const types = new Set(body.office_type_ids);
  const slugs = inputs.offices
    .filter((office) => office.jurisdiction_key === unit && types.has(office.office_type_id))
    .map((office) => office.slug);
  return {
    state: inputs.state,
    jurisdictionKey: unit,
    pageKind: role === 'members' ? 'roster' : 'site',
    refs: toQueueRefs(officeRefsBySlug(slugs, inputs), []),
    fields: ALL_FIELDS,
    urgencyDays: urgencyDays([unit], inputs, ctx.now),
    population: inputs.jurisdictions.get(unit)?.population ?? null,
  };
}

/** The first body to list each URL keeps it, as in the crawl. */
function bodyPagesOf(
  bodies: readonly GoverningBodyRow[],
): Map<string, { readonly body: GoverningBodyRow; readonly role: GoverningBodyRole }> {
  const pages = new Map<string, { body: GoverningBodyRow; role: GoverningBodyRole }>();
  for (const body of bodies) {
    for (const page of body.pages) {
      if (!pages.has(page.url)) {
        pages.set(page.url, { body, role: page.role });
      }
    }
  }
  return pages;
}

/** The kept-page values of a selected index row, or null when the crawl would not extract it. */
function keptFor(
  ctx: RunContext,
  inputs: ChangeInputs,
  row: PageIndexRow,
  bodyPages: ReturnType<typeof bodyPagesOf>,
): Kept | null {
  if (row.reason.startsWith(BODY_AI_REASON)) {
    const entry = bodyPages.get(row.url);
    return entry === undefined ? null : bodyKept(ctx, inputs.crawl, entry.body, entry.role);
  }
  const kind = pageKindOf(row.reason);
  if (kind === 'site' || kind === 'notice') {
    return siteKept(ctx, inputs.crawl, row.jurisdiction_key, kind);
  }
  if (kind === 'roster') {
    // A site's own roster page (`roster:<score>`); `roster_url` is the template's statewide one.
    return row.reason === 'roster_url'
      ? rosterKept(ctx, inputs.crawl, row.url)
      : siteKept(ctx, inputs.crawl, row.jurisdiction_key, 'roster');
  }
  if (kind === 'calendar') {
    return calendarKept(ctx, inputs.crawl, row.url);
  }
  return null;
}

/** The page kind a selected row is extracted as, or null when it is not one stage 6 extracts. */
function rowPageKind(
  row: PageIndexRow,
  bodyPages: ReturnType<typeof bodyPagesOf>,
): QueuePageKind | null {
  if (row.reason.startsWith(BODY_AI_REASON)) {
    const entry = bodyPages.get(row.url);
    if (entry === undefined) return null;
    return entry.role === 'members' ? 'roster' : 'site';
  }
  return pageKindOf(row.reason);
}

/** A changed page stage 6 selected and holds another text for; null with the reason it is not. */
function candidateRow(
  event: ChangeEvent,
  index: ReadonlyMap<string, PageIndexRow>,
): { readonly row: PageIndexRow; readonly textSha256: string } | keyof ChangeCounts {
  if (event.kind === 'gone' || event.text_sha256 === null) {
    return 'gone';
  }
  const row = index.get(event.url);
  if (row?.selected !== true) {
    return 'not_selected';
  }
  if (row.text_sha256 === event.text_sha256) {
    return 'known';
  }
  return { row, textSha256: event.text_sha256 };
}

/**
 * The pass A entries of the changed pages among `events` (one state's, the latest of each URL):
 * for each page stage 6 selected whose new text it does not hold yet, the page's units built from
 * the stored new text exactly as the crawl builds them, one entry per unit with no current
 * findings, each naming its page kind. With `kinds`, only pages of those kinds.
 */
export async function changeEntries(
  ctx: RunContext,
  events: readonly ChangeEvent[],
  inputs: ChangeInputs,
  opts: { readonly kinds?: ReadonlySet<QueuePageKind> } = {},
): Promise<{ readonly entries: readonly QueueEntry[]; readonly counts: ChangeCounts }> {
  const counts = emptyCounts();
  const bodyPages = bodyPagesOf(inputs.bodies);
  const entries: QueueEntry[] = [];
  for (const event of events) {
    counts.events += 1;
    const found = candidateRow(event, inputs.crawl.previousIndex);
    if (typeof found === 'string') {
      counts[found] += 1;
      continue;
    }
    const { row, textSha256 } = found;
    const pageKind = rowPageKind(row, bodyPages);
    const kept =
      pageKind === null || (opts.kinds !== undefined && !opts.kinds.has(pageKind))
        ? null
        : keptFor(ctx, inputs, row, bodyPages);
    if (kept === null) {
      counts.not_selected += 1;
      continue;
    }
    if (kept.refs.length === 0) {
      counts.no_refs += 1;
      continue;
    }
    const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(textSha256));
    if (bytes === null) {
      counts.text_missing += 1;
      continue;
    }
    const text = gunzipSync(bytes).toString('utf8');
    if (text.trim() === '') {
      counts.empty_text += 1;
      continue;
    }
    if (
      (kept.pageKind === 'roster' || event.page_kind === 'roster') &&
      event.previous_text_sha256 !== null
    ) {
      const oldBytes = await ctx.bucket.getBytes(bucketKeys.textCache(event.previous_text_sha256));
      if (oldBytes !== null) {
        const oldText = gunzipSync(oldBytes).toString('utf8');
        const diff = comparePageTextNames(oldText, text);
        if (!diff.shouldExtract) {
          if (diff.kind === 'layout_loss') {
            counts.layout_loss += 1;
          } else {
            counts.names_unchanged += 1;
          }
          continue;
        }
      }
    }
    const page: KeptPage = {
      ...kept,
      url: row.url,
      rawSha256: row.raw_sha256 ?? textSha256,
      kind: row.kind,
    };
    const result = await unitsForPage(ctx, page, { kind: 'text', text, textSha256 });
    counts.rechecked += result.rechecked;
    for (const entry of result.entries) {
      entries.push({ ...entry, page_kind: kept.pageKind });
    }
  }
  counts.entries = entries.length;
  return { entries, counts };
}

/** How `changeEntriesSince` reads a state's inputs; the crawl's own readers unless a test gives one. */
export type ChangeInputsReader = (ctx: RunContext, state: string) => Promise<ChangeInputs>;

async function readChangeInputs(ctx: RunContext, state: string): Promise<ChangeInputs> {
  return { crawl: await readCrawlInputs(ctx, state), bodies: await loadStateBodies(ctx, state) };
}

/** Reads unread or updated shard files for one state from `since` to today, skipping files already in `seenFiles`. */
async function readStateChangesWithCursor(
  ctx: RunContext,
  state: string,
  since: string,
  seenFiles: Readonly<Record<string, ChangeCursorFile>>,
): Promise<{
  readonly events: ChangeEvent[];
  readonly readFiles: Readonly<Record<string, ChangeCursorFile>>;
  readonly skippedFiles: number;
}> {
  const events: ChangeEvent[] = [];
  const readFiles: Record<string, ChangeCursorFile> = {};
  let skippedFiles = 0;
  for (const d of daysBetween(since, ctx.today)) {
    const prefix = changeEventKeys.dayPrefix(state, d);
    const objects: { readonly key: string; readonly lastModified: Date; readonly size: number }[] =
      [];
    for await (const object of ctx.bucket.list(prefix)) {
      if (isShardFile(object.key, prefix)) {
        objects.push(object);
      }
    }
    objects.sort((a, b) => byString(a.key, b.key));
    for (const object of objects) {
      const fingerprint: ChangeCursorFile = {
        last_modified: object.lastModified.toISOString(),
        size: object.size,
      };
      const seen = seenFiles[object.key];
      if (
        seen !== undefined &&
        seen.last_modified === fingerprint.last_modified &&
        seen.size === fingerprint.size
      ) {
        skippedFiles += 1;
        continue;
      }
      const found = await ctx.bucket.getStream(object.key);
      if (found === null) {
        continue;
      }
      for await (const event of readNdjsonGz(found.body, ChangeEventSchema)) {
        events.push(event);
      }
      readFiles[object.key] = fingerprint;
    }
  }
  return { events: latestEvents(events), readFiles, skippedFiles };
}

/**
 * The change entries of one state since `since`: nothing is read beyond the events and the page
 * index unless a changed page is one stage 6 selected and holds another text for. Shard files
 * matching `seenFiles` are skipped without reading their contents. A change file that does not
 * parse skips the state with a warning; the crawl's incoming files still cover it.
 */
export async function stateChangeEntries(
  ctx: RunContext,
  state: string,
  opts: {
    readonly since: string;
    readonly kinds?: ReadonlySet<QueuePageKind>;
    readonly inputs?: ChangeInputsReader;
    readonly seenFiles?: Readonly<Record<string, ChangeCursorFile>>;
  },
): Promise<{
  readonly entries: readonly QueueEntry[];
  readonly counts: ChangeCounts;
  readonly readFiles: Readonly<Record<string, ChangeCursorFile>>;
  readonly skippedFiles: number;
}> {
  let events: ChangeEvent[];
  let readFiles: Readonly<Record<string, ChangeCursorFile>>;
  let skippedFiles: number;
  try {
    ({ events, readFiles, skippedFiles } = await readStateChangesWithCursor(
      ctx,
      state,
      opts.since,
      opts.seenFiles ?? {},
    ));
  } catch (error) {
    if (error instanceof NdjsonLineError) {
      ctx.log.warn('ai_changes.unreadable', { state, line: error.lineNumber });
      return { entries: [], counts: emptyCounts(), readFiles: {}, skippedFiles: 0 };
    }
    throw error;
  }
  if (events.length === 0) {
    return { entries: [], counts: emptyCounts(), readFiles, skippedFiles };
  }
  const index = await readPageIndex(ctx.bucket, state);
  if (!events.some((event) => typeof candidateRow(event, index) !== 'string')) {
    const counts = emptyCounts();
    for (const event of events) {
      counts.events += 1;
      const reason = candidateRow(event, index);
      if (typeof reason === 'string') counts[reason] += 1;
    }
    return { entries: [], counts, readFiles, skippedFiles };
  }
  const inputs = await (opts.inputs ?? readChangeInputs)(ctx, state);
  const built = await changeEntries(
    ctx,
    events,
    inputs,
    opts.kinds === undefined ? {} : { kinds: opts.kinds },
  );
  return { ...built, readFiles, skippedFiles };
}

export type ChangeEntriesCursorResult = {
  readonly entries: readonly QueueEntry[];
  readonly cursor: ChangeCursor;
  readonly cursorChanged: boolean;
  readonly skippedFiles: number;
};

/**
 * Reads change entries across all states using the persisted change-events cursor so already
 * processed shard files are skipped. Returns the updated cursor without writing it so the caller
 * can persist it only after the queue write succeeds.
 */
export async function readChangesWithCursor(
  ctx: RunContext,
  opts: {
    readonly urgent: boolean;
    readonly states?: readonly string[];
    readonly inputs?: ChangeInputsReader;
  },
): Promise<ChangeEntriesCursorResult> {
  const since = changesSince(ctx.today);
  const states = opts.states ?? PIPELINE_STATES.map((row) => row.code);
  const existing = await readChangeCursor(ctx.bucket, opts.urgent);
  const seenFiles = existing?.files ?? {};
  const entries: QueueEntry[] = [];
  const total = emptyCounts();
  const nextFiles: Record<string, ChangeCursorFile> = {};
  for (const [key, fingerprint] of Object.entries(seenFiles)) {
    const day = CHANGE_KEY_DAY.exec(key)?.[1];
    if (day !== undefined && day >= since) {
      nextFiles[key] = fingerprint;
    }
  }
  let skippedFiles = 0;
  for await (const { result } of fileGroups(
    states,
    (state) => state,
    (state) =>
      stateChangeEntries(ctx, state, {
        since,
        seenFiles,
        ...(opts.urgent ? { kinds: URGENT_PAGE_KINDS } : {}),
        ...(opts.inputs === undefined ? {} : { inputs: opts.inputs }),
      }),
    STATE_READ_CONCURRENCY,
  )) {
    for (const entry of result.entries) entries.push(entry);
    for (const name of Object.keys(total) as (keyof ChangeCounts)[]) {
      total[name] += result.counts[name];
    }
    skippedFiles += result.skippedFiles;
    for (const [key, fingerprint] of Object.entries(result.readFiles)) {
      nextFiles[key] = fingerprint;
    }
  }
  const cursorChanged = !sameCursorFiles(seenFiles, nextFiles);
  const cursor: ChangeCursor = {
    version: 1,
    updated_at: ctx.now.toISOString(),
    files: Object.fromEntries(Object.entries(nextFiles).sort(([a], [b]) => byString(a, b))),
  };
  ctx.log.info('ai_changes.read', { since, urgent: opts.urgent, ...total, skippedFiles });
  return { entries, cursor, cursorChanged, skippedFiles };
}

/**
 * The change entries of every state from the lookback's first day to today: every changed page
 * for the daily run, notice and calendar pages only for `--urgent`. One count line is logged.
 */
export async function changeEntriesSince(
  ctx: RunContext,
  opts: {
    readonly urgent: boolean;
    readonly states?: readonly string[];
    readonly inputs?: ChangeInputsReader;
  },
): Promise<readonly QueueEntry[]> {
  return (await readChangesWithCursor(ctx, opts)).entries;
}
