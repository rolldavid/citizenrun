// Stage 6's AI step on the daily crawl (PIPE-extract-on-change; D-945 item 1): the change events
// the daily crawl writes name the pages whose text changed; each changed page that stage 6 selected
// gives one pass A queue entry per text unit with no current findings, built as the crawl builds
// its incoming entries (refs, fields, `urgency_days`, `population`, `content`), so the queue's merge
// treats both alike. An unchanged page writes no event and makes no request: the extract step
// re-grounds its facts against the stored text (PIPE-text-extract step 4).
import { gunzipSync } from 'node:zlib';
import { CONTEST_FIELDS, EXTRACTION_FIELDS } from '@citizenrun/ai';
import type { ExtractionField } from '@citizenrun/ai';
import { readChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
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
import { NdjsonLineError } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { loadStateBodies } from '../stages/local/bodies.ts';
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

/**
 * The change entries of one state since `since`: nothing is read beyond the events and the page
 * index unless a changed page is one stage 6 selected and holds another text for. A change file
 * that does not parse skips the state with a warning; the crawl's incoming files still cover it.
 */
export async function stateChangeEntries(
  ctx: RunContext,
  state: string,
  opts: {
    readonly since: string;
    readonly kinds?: ReadonlySet<QueuePageKind>;
    readonly inputs?: ChangeInputsReader;
  },
): Promise<{ readonly entries: readonly QueueEntry[]; readonly counts: ChangeCounts }> {
  let events: ChangeEvent[];
  try {
    events = await readStateChanges(ctx, state, opts.since);
  } catch (error) {
    if (error instanceof NdjsonLineError) {
      ctx.log.warn('ai_changes.unreadable', { state, line: error.lineNumber });
      return { entries: [], counts: emptyCounts() };
    }
    throw error;
  }
  if (events.length === 0) {
    return { entries: [], counts: emptyCounts() };
  }
  const index = await readPageIndex(ctx.bucket, state);
  if (!events.some((event) => typeof candidateRow(event, index) !== 'string')) {
    const counts = emptyCounts();
    for (const event of events) {
      counts.events += 1;
      const reason = candidateRow(event, index);
      if (typeof reason === 'string') counts[reason] += 1;
    }
    return { entries: [], counts };
  }
  const inputs = await (opts.inputs ?? readChangeInputs)(ctx, state);
  return changeEntries(ctx, events, inputs, opts.kinds === undefined ? {} : { kinds: opts.kinds });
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
  const since = changesSince(ctx.today);
  const states = opts.states ?? PIPELINE_STATES.map((row) => row.code);
  const entries: QueueEntry[] = [];
  const total = emptyCounts();
  for (const state of states) {
    const result = await stateChangeEntries(ctx, state, {
      since,
      ...(opts.urgent ? { kinds: URGENT_PAGE_KINDS } : {}),
      ...(opts.inputs === undefined ? {} : { inputs: opts.inputs }),
    });
    for (const entry of result.entries) entries.push(entry);
    for (const name of Object.keys(total) as (keyof ChangeCounts)[]) {
      total[name] += result.counts[name];
    }
  }
  ctx.log.info('ai_changes.read', { since, urgent: opts.urgent, ...total });
  return entries;
}
