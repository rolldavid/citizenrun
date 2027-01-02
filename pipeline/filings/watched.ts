// Watched registration and candidate pages: reads the daily crawl's change events for candidate
// lists, finance portals, and election notices. Public reports (`watchedRegistrationChanges`) carry
// only the host and day (never the URL path), while internal snapshot pointers
// (`watchedRegistrationSnapshots` and `resolvePublicPageChanges`) preserve the exact site,
// document URL, content hashes, and text-cache pointer so per-race extraction fans out to every
// dependent office without leaking URL paths into public reports.
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { load } from 'cheerio';
import {
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  StateCodeSchema,
  looksPersonal,
} from '@citizenrun/shared';
import { z } from 'zod';
import { CRAWL_CATEGORIES, readChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent, CrawlCategory, WatchedPageKind } from '../crawl/change-events.ts';
import { allCrawlStates } from '../crawl/daily.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { PAGE_MAX_BYTES } from '../lib/fetch/fetcher.ts';
import { readInMemory } from '../lib/fetch/recipes/json-export.ts';
import type { RunContext, StateCode } from '../lib/runner.ts';
import { loadTimezoneRegister } from '../lib/timezones.ts';
import {
  OFFICE_HEADER_KEYWORD_RE,
  extractCandidatePdfText,
  parseFreeListLines,
} from './adapters/table/parse.ts';
import { foldHeading } from './adapters/table/config.ts';
import { loadParseContext } from './context.ts';
import {
  DEFAULT_MAX_DISCOVERED_MEASURE_URLS_PER_STATE,
  fetchDiscoveredBallotMeasuresForState,
  selectDiscoveredBallotMeasureTargets,
  type DiscoveredBallotMeasureSource,
} from '../sources/measures/discovered-ballot-measures.ts';
import { discoveredFilingWatchUrls } from '../sources/other-lane-registry.ts';
import type { OtherLaneUrlEntry } from '../lib/held-discoveries.ts';
import { FilingFormatError } from './types.ts';
import type { ParseContext } from './types.ts';
import {
  FilingOfficeEntrySchema,
  evaluateFilingOfficeAlarms,
  isOpen,
  loadFilingOffices,
  localDate,
  officesWithoutAddressReport,
  openParallelTracksByState,
  resolveAuthorityZone,
} from './windows.ts';
import type {
  FilingOfficeAlarm,
  FilingOfficeEntry,
  FilingOfficeWatchCheck,
  FilingWindow,
  UnaddressedOfficeReportRow,
  ZoneResolver,
} from './windows.ts';

/** The page kinds whose changes are reported publicly as registration page changes. */
export const REGISTRATION_PAGE_KINDS: ReadonlySet<WatchedPageKind> = new Set<WatchedPageKind>([
  'candidate_list_page',
  'finance',
]);

/**
 * The page kinds whose changes and new baselines fan out into per-race candidate discovery work:
 * candidate list pages, campaign-finance registration portals, and election/filing notices.
 */
export const WATCHED_DISCOVERY_PAGE_KINDS: ReadonlySet<WatchedPageKind> = new Set<WatchedPageKind>([
  'candidate_list_page',
  'finance',
  'notice',
]);

/**
 * The event kinds reported publicly as a change of a watched page: `new` is a baseline capture and
 * is routed internally through snapshot pointers rather than reported as a public page change.
 */
const CHANGE_KINDS: ReadonlySet<ChangeEvent['kind']> = new Set<ChangeEvent['kind']>([
  'changed',
  'gone',
]);

/** All change-event kinds tracked internally for baseline capture, updates, and disappearance checks. */
export const WATCHED_DISCOVERY_EVENT_KINDS: ReadonlySet<ChangeEvent['kind']> = new Set<
  ChangeEvent['kind']
>(['new', 'changed', 'gone']);

const DiscoveryPageKindSchema = z.enum(['candidate_list_page', 'finance', 'notice']);
export type DiscoveryPageKind = z.infer<typeof DiscoveryPageKindSchema>;

const DiscoveryEventKindSchema = z.enum(['new', 'changed', 'gone']);
export type DiscoveryEventKind = z.infer<typeof DiscoveryEventKindSchema>;

/** One registration page that changed on one UTC day; it carries the host and never the path. */
export interface RegistrationPageChange {
  readonly state: string;
  readonly site_key: string;
  readonly category: CrawlCategory;
  readonly page_kind: WatchedPageKind;
  readonly host: string;
  readonly kind: 'changed' | 'gone';
  readonly day: string; // 'YYYY-MM-DD', the UTC day of `observed_at`
  readonly observed_at: string; // the day's first change event of the page
}

/**
 * Internal snapshot pointer for a watched candidate list, finance portal, or election notice.
 * Carries the exact site, document URL, content hashes, and stored text cache key for internal
 * per-race fan-out while public reports expose only the host.
 */
export const WatchedSnapshotPointerSchema = z
  .strictObject({
    pointer_id: Hex64Schema,
    state: StateCodeSchema,
    site_key: z.string().min(1).max(300),
    category: z.enum(CRAWL_CATEGORIES),
    page_kind: DiscoveryPageKindSchema,
    event_kind: DiscoveryEventKindSchema,
    host: z.string().min(1).max(253),
    url: SafeUrlSchema,
    day: IsoDateSchema,
    observed_at: IsoInstantSchema,
    previous_checked_at: IsoInstantSchema.nullable(),
    previous_change_sha256: Hex64Schema.nullable(),
    change_sha256: Hex64Schema.nullable(),
    text_sha256: Hex64Schema.nullable(),
    text_cache_key: z.string().min(1).max(200).nullable(),
    is_baseline: z.boolean(),
    is_disappearance: z.boolean(),
  })
  .refine((pointer) => pointer.is_baseline === (pointer.event_kind === 'new'), {
    message: 'is_baseline must be true strictly for new baseline events',
  })
  .refine((pointer) => pointer.is_disappearance === (pointer.event_kind === 'gone'), {
    message: 'is_disappearance must be true strictly for gone events',
  })
  .refine(
    (pointer) =>
      pointer.text_sha256 === null
        ? pointer.text_cache_key === null
        : pointer.text_cache_key === bucketKeys.textCache(pointer.text_sha256),
    {
      message: 'text_cache_key must match text_sha256',
    },
  );
export type WatchedSnapshotPointer = z.infer<typeof WatchedSnapshotPointerSchema>;

/** Stored per-state, per-day internal snapshot pointer index. */
export const WatchedSnapshotPointerIndexSchema = z.strictObject({
  version: z.literal(1),
  state: StateCodeSchema,
  day: IsoDateSchema,
  pointers: z.array(WatchedSnapshotPointerSchema),
});
export type WatchedSnapshotPointerIndex = z.infer<typeof WatchedSnapshotPointerIndexSchema>;

/**
 * A host-only public report entry that could not be matched to a stored internal snapshot pointer.
 * Retained explicitly so nothing is silently dropped when snapshot pointers lag or are missing.
 */
export const UnresolvedHostNoticeSchema = z.strictObject({
  state: StateCodeSchema,
  site_key: z.string().min(1).max(300),
  category: z.enum(CRAWL_CATEGORIES),
  page_kind: z.string().min(1).max(60),
  host: z.string().min(1).max(253),
  kind: z.enum(['changed', 'gone']),
  day: IsoDateSchema,
  observed_at: IsoInstantSchema,
  reason: z.literal('snapshot_pointer_missing'),
});
export type UnresolvedHostNotice = z.infer<typeof UnresolvedHostNoticeSchema>;

/** Result of resolving host-only public report entries back to internal document snapshot pointers. */
export const HostReportResolutionSchema = z.strictObject({
  resolved: z.array(WatchedSnapshotPointerSchema),
  unresolved: z.array(UnresolvedHostNoticeSchema),
});
export type HostReportResolution = z.infer<typeof HostReportResolutionSchema>;

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function comparePointers(a: WatchedSnapshotPointer, b: WatchedSnapshotPointer): number {
  return (
    byText(a.state, b.state) ||
    byText(a.day, b.day) ||
    byText(a.host, b.host) ||
    byText(a.site_key, b.site_key) ||
    byText(a.page_kind, b.page_kind) ||
    byText(a.event_kind, b.event_kind) ||
    byText(a.url, b.url) ||
    byText(a.pointer_id, b.pointer_id)
  );
}

function compareUnresolved(a: UnresolvedHostNotice, b: UnresolvedHostNotice): number {
  return (
    byText(a.state, b.state) ||
    byText(a.day, b.day) ||
    byText(a.host, b.host) ||
    byText(a.site_key, b.site_key) ||
    byText(a.page_kind, b.page_kind) ||
    byText(a.kind, b.kind) ||
    byText(a.observed_at, b.observed_at)
  );
}

function isDiscoveryPageKind(kind: WatchedPageKind): kind is DiscoveryPageKind {
  return WATCHED_DISCOVERY_PAGE_KINDS.has(kind);
}

/**
 * Deterministic pointer identity for one watched page event. Excludes `observed_at` so identical
 * replay deduplicates cleanly to a no-op, while two distinct events on the same host on the same
 * day (distinct URLs, distinct page kinds, distinct event kinds, or distinct content hashes) keep
 * separate identities and both survive.
 */
export function snapshotPointerId(input: {
  readonly state: string;
  readonly site_key: string;
  readonly url: string;
  readonly page_kind: DiscoveryPageKind;
  readonly event_kind: DiscoveryEventKind;
  readonly day: string;
  readonly change_sha256: string | null;
  readonly text_sha256: string | null;
}): string {
  const payload = [
    input.state,
    input.site_key,
    input.url,
    input.page_kind,
    input.event_kind,
    input.day,
    input.change_sha256 ?? 'null',
    input.text_sha256 ?? 'null',
  ].join('\n');
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

/** `pipeline-state/filings/watched-pointers/<ST>/<YYYY-MM-DD>.json.gz`. */
export function watchedSnapshotPointerKey(state: string, day: string): string {
  const validState = StateCodeSchema.parse(state);
  const validDay = IsoDateSchema.parse(day);
  return `pipeline-state/filings/watched-pointers/${validState}/${validDay}.json.gz`;
}

/**
 * Builds an internal snapshot pointer from a crawl change event, or returns null when the event's
 * page kind is outside candidate-discovery scope.
 */
export function buildWatchedSnapshotPointer(
  event: ChangeEvent,
  opts: {
    readonly pageKinds?: ReadonlySet<WatchedPageKind>;
    readonly includeBaselines?: boolean;
  } = {},
): WatchedSnapshotPointer | null {
  const allowedKinds = opts.pageKinds ?? WATCHED_DISCOVERY_PAGE_KINDS;
  const includeBaselines = opts.includeBaselines ?? true;
  if (!allowedKinds.has(event.page_kind) || !isDiscoveryPageKind(event.page_kind)) {
    return null;
  }
  if (!includeBaselines && event.kind === 'new') {
    return null;
  }
  const day = event.observed_at.slice(0, 10);
  const pointerId = snapshotPointerId({
    state: event.state,
    site_key: event.site_key,
    url: event.url,
    page_kind: event.page_kind,
    event_kind: event.kind,
    day,
    change_sha256: event.change_sha256,
    text_sha256: event.text_sha256,
  });
  return WatchedSnapshotPointerSchema.parse({
    pointer_id: pointerId,
    state: event.state,
    site_key: event.site_key,
    category: event.category,
    page_kind: event.page_kind,
    event_kind: event.kind,
    host: event.host.toLowerCase(),
    url: event.url,
    day,
    observed_at: event.observed_at,
    previous_checked_at: event.previous_checked_at,
    previous_change_sha256: event.previous_change_sha256,
    change_sha256: event.change_sha256,
    text_sha256: event.text_sha256,
    text_cache_key: event.text_sha256 !== null ? bucketKeys.textCache(event.text_sha256) : null,
    is_baseline: event.kind === 'new',
    is_disappearance: event.kind === 'gone',
  });
}

/**
 * Pure idempotent collector for internal watched snapshot pointers. Replaying identical events
 * emits zero duplicates (keeping the earliest `observed_at`), while two distinct events on the
 * same host on the same day both survive.
 */
export function collectWatchedSnapshotPointers(
  events: readonly ChangeEvent[],
  opts: {
    readonly pageKinds?: ReadonlySet<WatchedPageKind>;
    readonly includeBaselines?: boolean;
    readonly existing?: readonly WatchedSnapshotPointer[];
  } = {},
): {
  readonly pointers: WatchedSnapshotPointer[];
  readonly added: number;
  readonly duplicates: number;
} {
  const byId = new Map<string, WatchedSnapshotPointer>();
  for (const pointer of opts.existing ?? []) {
    const valid = WatchedSnapshotPointerSchema.parse(pointer);
    const seen = byId.get(valid.pointer_id);
    if (seen === undefined || valid.observed_at < seen.observed_at) {
      byId.set(valid.pointer_id, valid);
    }
  }
  const initialIds = new Set(byId.keys());
  let added = 0;
  let duplicates = 0;

  for (const event of events) {
    const pointer = buildWatchedSnapshotPointer(event, opts);
    if (pointer === null) {
      continue;
    }
    const seen = byId.get(pointer.pointer_id);
    if (seen !== undefined) {
      duplicates += 1;
      if (pointer.observed_at < seen.observed_at) {
        byId.set(pointer.pointer_id, pointer);
      }
      continue;
    }
    byId.set(pointer.pointer_id, pointer);
    if (!initialIds.has(pointer.pointer_id)) {
      added += 1;
    }
  }

  return {
    pointers: [...byId.values()].sort(comparePointers),
    added,
    duplicates,
  };
}

/**
 * Projects an internal snapshot pointer onto the host-only public `RegistrationPageChange` shape
 * (strips the URL path and returns null for baseline `new` events or non-registration page kinds).
 */
export function toPublicRegistrationPageChange(
  pointer: WatchedSnapshotPointer,
): RegistrationPageChange | null {
  if (!REGISTRATION_PAGE_KINDS.has(pointer.page_kind) || pointer.event_kind === 'new') {
    return null;
  }
  return {
    state: pointer.state,
    site_key: pointer.site_key,
    category: pointer.category,
    page_kind: pointer.page_kind,
    host: pointer.host,
    kind: pointer.event_kind === 'gone' ? 'gone' : 'changed',
    day: pointer.day,
    observed_at: pointer.observed_at,
  };
}

/**
 * Resolves host-only public `RegistrationPageChange` notices internally via stored snapshot
 * pointers so per-race extraction receives the exact site key, document URL, and cached text key.
 * When multiple distinct pages or revisions changed on the same host on the same day, all matching
 * pointers are returned. Any report entry with no matching snapshot pointer is retained in
 * `unresolved` rather than dropped.
 */
export function resolvePublicPageChanges(
  reportChanges: readonly RegistrationPageChange[],
  pointers: readonly WatchedSnapshotPointer[],
): HostReportResolution {
  const validPointers = pointers.map((pointer) => WatchedSnapshotPointerSchema.parse(pointer));
  const resolvedById = new Map<string, WatchedSnapshotPointer>();
  const unresolvedByKey = new Map<string, UnresolvedHostNotice>();

  for (const report of reportChanges) {
    const reportHost = report.host.toLowerCase();
    const exactSiteMatches = validPointers.filter(
      (pointer) =>
        pointer.state === report.state &&
        pointer.day === report.day &&
        pointer.host.toLowerCase() === reportHost &&
        pointer.page_kind === report.page_kind &&
        pointer.event_kind === report.kind &&
        pointer.site_key === report.site_key,
    );
    const matches =
      exactSiteMatches.length > 0
        ? exactSiteMatches
        : validPointers.filter(
            (pointer) =>
              pointer.state === report.state &&
              pointer.day === report.day &&
              pointer.host.toLowerCase() === reportHost &&
              pointer.page_kind === report.page_kind &&
              pointer.event_kind === report.kind,
          );

    if (matches.length === 0) {
      const unresolvedKey = [
        report.state,
        report.day,
        reportHost,
        report.site_key,
        report.page_kind,
        report.kind,
      ].join('\n');
      const existing = unresolvedByKey.get(unresolvedKey);
      if (existing === undefined || report.observed_at < existing.observed_at) {
        unresolvedByKey.set(
          unresolvedKey,
          UnresolvedHostNoticeSchema.parse({
            state: report.state,
            site_key: report.site_key,
            category: report.category,
            page_kind: report.page_kind,
            host: reportHost,
            kind: report.kind,
            day: report.day,
            observed_at: report.observed_at,
            reason: 'snapshot_pointer_missing',
          }),
        );
      }
      continue;
    }

    for (const match of matches) {
      const seen = resolvedById.get(match.pointer_id);
      if (seen === undefined || match.observed_at < seen.observed_at) {
        resolvedById.set(match.pointer_id, match);
      }
    }
  }

  return HostReportResolutionSchema.parse({
    resolved: [...resolvedById.values()].sort(comparePointers),
    unresolved: [...unresolvedByKey.values()].sort(compareUnresolved),
  });
}

/** Reads the stored snapshot pointer index for one state and UTC day, or an empty index when absent. */
export async function readWatchedSnapshotPointers(
  bucket: DataBucket,
  state: string,
  day: string,
): Promise<WatchedSnapshotPointerIndex> {
  const validState = StateCodeSchema.parse(state);
  const validDay = IsoDateSchema.parse(day);
  const empty: WatchedSnapshotPointerIndex = {
    version: 1,
    state: validState,
    day: validDay,
    pointers: [],
  };
  const bytes = await bucket.getBytes(watchedSnapshotPointerKey(validState, validDay));
  if (bytes === null) {
    return empty;
  }
  try {
    const parsed = WatchedSnapshotPointerIndexSchema.safeParse(
      JSON.parse(gunzipSync(bytes).toString('utf8')),
    );
    return parsed.success && parsed.data.state === validState && parsed.data.day === validDay
      ? parsed.data
      : empty;
  } catch {
    return empty;
  }
}

/**
 * Persists internal snapshot pointers for one state and UTC day, idempotently merging with any
 * previously stored pointers so identical replays write nothing and earlier same-day events survive.
 */
export async function writeWatchedSnapshotPointers(
  bucket: DataBucket,
  state: string,
  day: string,
  pointers: readonly WatchedSnapshotPointer[],
): Promise<{ readonly key: string; readonly total: number; readonly added: number }> {
  const validState = StateCodeSchema.parse(state);
  const validDay = IsoDateSchema.parse(day);
  const key = watchedSnapshotPointerKey(validState, validDay);
  const before = await readWatchedSnapshotPointers(bucket, validState, validDay);
  const byId = new Map<string, WatchedSnapshotPointer>(
    before.pointers.map((pointer) => [pointer.pointer_id, pointer]),
  );
  let added = 0;
  let updated = false;

  for (const raw of pointers) {
    const pointer = WatchedSnapshotPointerSchema.parse(raw);
    if (pointer.state !== validState || pointer.day !== validDay) {
      throw new RangeError('snapshot pointer state and day must match target index key');
    }
    const existing = byId.get(pointer.pointer_id);
    if (existing === undefined) {
      byId.set(pointer.pointer_id, pointer);
      added += 1;
      updated = true;
    } else if (pointer.observed_at < existing.observed_at) {
      byId.set(pointer.pointer_id, pointer);
      updated = true;
    }
  }

  const merged = [...byId.values()].sort(comparePointers);
  if (updated) {
    const payload = WatchedSnapshotPointerIndexSchema.parse({
      version: 1,
      state: validState,
      day: validDay,
      pointers: merged,
    });
    await bucket.putBytes(
      key,
      gzipSync(Buffer.from(JSON.stringify(payload), 'utf8')),
      'application/gzip',
    );
  }
  return { key, total: merged.length, added };
}

/**
 * Reads crawl change events from `since` through `ctx.today` and returns deduplicated internal
 * snapshot pointers for changed candidate lists, finance pages, election notices, and new baselines.
 */
export async function watchedRegistrationSnapshots(
  ctx: RunContext,
  since: string,
  opts: {
    readonly states?: readonly StateCode[];
    readonly pageKinds?: ReadonlySet<WatchedPageKind>;
    readonly includeBaselines?: boolean;
  } = {},
): Promise<WatchedSnapshotPointer[]> {
  const events: ChangeEvent[] = [];
  const states = opts.states ?? allCrawlStates();
  for (const state of states) {
    for await (const event of readChangeEvents(ctx, state, since)) {
      events.push(event);
    }
  }
  return collectWatchedSnapshotPointers(events, opts).pointers;
}

/**
 * Resolves host-only public report changes using stored snapshot pointer indexes first, falling
 * back to raw crawl change events for any `(state, day)` not yet materialized in the pointer index.
 */
export async function resolvePublicPageChangesFromBucket(
  ctx: RunContext,
  reportChanges: readonly RegistrationPageChange[],
): Promise<HostReportResolution> {
  if (reportChanges.length === 0) {
    return { resolved: [], unresolved: [] };
  }
  const pairs = new Map<string, { readonly state: StateCode; readonly day: string }>();
  for (const report of reportChanges) {
    const validState = StateCodeSchema.parse(report.state);
    const validDay = IsoDateSchema.parse(report.day);
    pairs.set(`${validState}\n${validDay}`, { state: validState, day: validDay });
  }

  const pointersById = new Map<string, WatchedSnapshotPointer>();
  for (const { state, day } of pairs.values()) {
    const stored = await readWatchedSnapshotPointers(ctx.bucket, state, day);
    for (const pointer of stored.pointers) {
      pointersById.set(pointer.pointer_id, pointer);
    }
    if (stored.pointers.length === 0) {
      const dayEvents: ChangeEvent[] = [];
      for await (const event of readChangeEvents(
        { ...ctx, today: day < ctx.today ? ctx.today : day },
        state,
        day,
      )) {
        if (event.observed_at.slice(0, 10) === day) {
          dayEvents.push(event);
        }
      }
      for (const pointer of collectWatchedSnapshotPointers(dayEvents).pointers) {
        const seen = pointersById.get(pointer.pointer_id);
        if (seen === undefined || pointer.observed_at < seen.observed_at) {
          pointersById.set(pointer.pointer_id, pointer);
        }
      }
    }
  }

  return resolvePublicPageChanges(reportChanges, [...pointersById.values()]);
}

/**
 * Every state's (and `US`'s) change events from `since` (a UTC day) to the run's day of the pages
 * of kind `candidate_list_page` or `finance`, one entry per page and UTC day: two events of one
 * page on one day count once, the earlier kept. Sorted by state, day, site key, page kind, host.
 */
export async function watchedRegistrationChanges(
  ctx: RunContext,
  since: string,
): Promise<RegistrationPageChange[]> {
  const byPageDay = new Map<string, RegistrationPageChange>();
  for (const state of allCrawlStates()) {
    for await (const event of readChangeEvents(ctx, state, since)) {
      if (!REGISTRATION_PAGE_KINDS.has(event.page_kind) || !CHANGE_KINDS.has(event.kind)) {
        continue;
      }
      const day = event.observed_at.slice(0, 10);
      const key = `${event.url}\n${day}`;
      const seen = byPageDay.get(key);
      if (seen !== undefined && seen.observed_at <= event.observed_at) {
        continue;
      }
      byPageDay.set(key, {
        state: event.state,
        site_key: event.site_key,
        category: event.category,
        page_kind: event.page_kind,
        host: event.host,
        kind: event.kind === 'gone' ? 'gone' : 'changed',
        day,
        observed_at: event.observed_at,
      });
    }
  }
  return [...byPageDay.values()].sort(
    (a, b) =>
      byText(a.state, b.state) ||
      byText(a.day, b.day) ||
      byText(a.site_key, b.site_key) ||
      byText(a.page_kind, b.page_kind) ||
      byText(a.host, b.host) ||
      byText(a.observed_at, b.observed_at),
  );
}

// ---------------------------------------------------------------------------------------------
// Universal candidate-list section diff, routing, filing-page finder, parent-link watch & check

const CANDIDATE_SECTION_HINT_RE =
  /\b(?:candidate|candidates|filing|filings|ballot|offices?\s+up\s+for\s+election|nominees?)\b/iu;

const SECTION_NOISE_LINE_RE =
  /^(?:page\s+\d+(?:\s+of\s+\d+)?|printed\s+on\b.*|last\s+updated\b.*|copyright\b.*|\u00a9.*)$/iu;

const JOB_PORTAL_URL_RE =
  /(?:governmentjobs\.com|neogov\.com|myworkdayjobs\.com|icims\.com|greenhouse\.io|lever\.co|\/(?:jobs?|careers?|employment|human-?resources|hr\/openings?)(?:\/|$|\?))/iu;

const JOB_PORTAL_TEXT_RE =
  /\b(?:job\s+openings?|current\s+job\s+postings?|career\s+opportunities|apply\s+online\s+for\s+(?:a\s+)?job|employment\s+opportunities|human\s+resources\s+jobs|salary\s+range|hourly\s+rate|full[- ]time\s+positions?|part[- ]time\s+positions?|equal\s+opportunity\s+employer)\b/iu;

const NAME_ROW_CONTACT_RE =
  /(?:\b[\w.+-]+@[\w-]+\.[\w.-]+\b|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}|\bp\.?\s*o\.?\s+box\s+\d+)/iu;

const VALID_SUFFIX_RE = /^(?:jr|sr|ii|iii|iv|v)\.?$/iu;

function cleanLine(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function looksLikeHtml(body: string): boolean {
  const head = body.trimStart().slice(0, 256).toLowerCase();
  return (
    head.startsWith('<') &&
    /<(?:!doctype|html|head|body|main|div|table|section|ul|h[1-6]|p)\b/u.test(head)
  );
}

/**
 * Extracts only the candidate-list section of an HTML or plain-text page, stripping site menus,
 * navigation bars, headers, footers, sidebars, and cookie banners so daily chrome edits do not
 * trigger false diffs.
 */
export function extractCandidateListSection(body: string): {
  readonly sectionText: string;
  readonly lines: readonly string[];
  readonly sectionSha256: string;
} {
  let rawLines: string[];
  if (looksLikeHtml(body)) {
    const $ = load(body);
    $(
      'script, style, noscript, nav, header, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"], .nav, .navbar, .menu, .sidebar, .breadcrumb, .breadcrumbs, .footer, .site-header, .site-footer, #header, #footer, #nav, #menu, #sidebar, .cookie-banner',
    ).remove();
    const candidates = $('main, [role="main"], article, #content, .content, .main-content, section')
      .toArray()
      .map((el) => $(el))
      .filter((el) => {
        const txt = cleanLine(el.text());
        return OFFICE_HEADER_KEYWORD_RE.test(txt) || CANDIDATE_SECTION_HINT_RE.test(txt);
      });
    // Pick the tightest container that still contains the candidate list.
    $('br').replaceWith('\n');
    $('tr, li, p, div, h1, h2, h3, h4, h5, h6, dt, dd').each((_, el) => {
      $(el).append('\n');
    });
    const bestContainer =
      candidates.length > 0
        ? candidates.reduce((best, cur) =>
            cleanLine(cur.text()).length < cleanLine(best.text()).length ? cur : best,
          )
        : null;
    const extractedText =
      bestContainer !== null
        ? bestContainer.text()
        : $('body').length > 0
          ? $('body').text()
          : $.text();
    rawLines = extractedText.split(/\r?\n/u).map(cleanLine);
  } else {
    rawLines = body.split(/[\r\n\f]+/u).map(cleanLine);
  }

  const lines = rawLines.filter((line) => line !== '' && !SECTION_NOISE_LINE_RE.test(line));
  const sectionText = lines.join('\n');
  return {
    sectionText,
    lines,
    sectionSha256: sha256Text(sectionText),
  };
}

/** Compares only the candidate-list section between a previous page body and a current page body. */
export function compareCandidateListSections(
  previousBody: string | null,
  currentBody: string,
): {
  readonly changed: boolean;
  readonly previousSha256: string | null;
  readonly currentSha256: string;
  readonly sectionText: string;
  readonly lines: readonly string[];
} {
  const current = extractCandidateListSection(currentBody);
  if (previousBody === null) {
    return {
      changed: true,
      previousSha256: null,
      currentSha256: current.sectionSha256,
      sectionText: current.sectionText,
      lines: current.lines,
    };
  }
  const previous = extractCandidateListSection(previousBody);
  return {
    changed: previous.sectionSha256 !== current.sectionSha256,
    previousSha256: previous.sectionSha256,
    currentSha256: current.sectionSha256,
    sectionText: current.sectionText,
    lines: current.lines,
  };
}

export interface AcceptedUniversalCandidate {
  readonly officeSlug: string;
  readonly officeText: string;
  readonly candidateName: string;
  readonly party: string | null;
  readonly filedOn: string | null;
  readonly electionDate: string;
  readonly voteFor: number | null;
}

export interface RejectedUniversalContest {
  readonly officeText: string;
  readonly candidateCount: number;
  readonly reason: 'no_matching_contest' | 'implausible_candidate_count';
}

export interface UniversalCandidatePageResult {
  readonly routed: boolean;
  readonly sectionChanged: boolean;
  readonly sectionSha256: string | null;
  readonly accepted: readonly AcceptedUniversalCandidate[];
  readonly rejectedContests: readonly RejectedUniversalContest[];
  readonly explicitNoCandidateContests: readonly string[];
  readonly needsReaderAlarm: boolean;
}

const STOP_OFFICE_WORDS = new Set([
  'of',
  'the',
  'for',
  'county',
  'city',
  'town',
  'village',
  'borough',
  'township',
  'district',
  'board',
  'member',
  'office',
  'seat',
]);

function officeTokens(text: string): Set<string> {
  return new Set(
    foldHeading(text)
      .replace(/[^a-z0-9 ]/gu, ' ')
      .split(/\s+/u)
      .filter((w) => w.length >= 2 && !STOP_OFFICE_WORDS.has(w)),
  );
}

function matchContestOffice(
  officeText: string,
  electionDate: string,
  jurisdictionKey: string | null,
  parse: ParseContext,
): { readonly slug: string; readonly seats: number | null } | null {
  const electionsOnDay = new Set(
    parse.elections.filter((e) => e.date === electionDate).map((e) => e.officeSlug),
  );
  if (electionsOnDay.size === 0) return null;

  const allowedJurisdictions = new Set<string>();
  if (jurisdictionKey !== null) {
    allowedJurisdictions.add(jurisdictionKey);
    for (const j of parse.jurisdictions) {
      if (j.parentKey === jurisdictionKey) {
        allowedJurisdictions.add(j.key);
      }
    }
  }

  const foldedQuery = foldHeading(officeText);
  const queryTokens = officeTokens(officeText);
  const candidates: {
    readonly slug: string;
    readonly seats: number | null;
    readonly score: number;
  }[] = [];

  for (const office of parse.offices) {
    if (!electionsOnDay.has(office.slug)) continue;
    if (allowedJurisdictions.size > 0 && !allowedJurisdictions.has(office.jurisdictionKey)) {
      continue;
    }
    const foldedTitle = foldHeading(office.title);
    if (
      foldedTitle === foldedQuery ||
      foldedTitle.includes(foldedQuery) ||
      foldedQuery.includes(foldedTitle)
    ) {
      candidates.push({ slug: office.slug, seats: office.seats, score: 100 });
      continue;
    }
    const titleTokens = officeTokens(office.title);
    let overlap = 0;
    for (const tok of queryTokens) {
      if (titleTokens.has(tok)) overlap += 1;
    }
    // Require exact numeric label agreement when the query names a specific district/ward number.
    const queryNums = [...foldedQuery.matchAll(/\b(\d+)\b/gu)].map((m) => m[1]);
    const titleNums = new Set([...foldedTitle.matchAll(/\b(\d+)\b/gu)].map((m) => m[1]));
    if (queryNums.length > 0 && !queryNums.every((n) => titleNums.has(n))) {
      continue;
    }
    if (overlap > 0 && overlap >= Math.min(queryTokens.size, titleTokens.size)) {
      candidates.push({ slug: office.slug, seats: office.seats, score: overlap });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score || byText(a.slug, b.slug));
  const [best, second] = candidates;
  if (best === undefined) return null;
  if (second !== undefined && second.score === best.score) {
    // Ambiguous match across two offices on the same day.
    return null;
  }
  return { slug: best.slug, seats: best.seats };
}

/**
 * Routes a changed `candidate_list_page` directly to the universal candidate reader.
 * Compares only the candidate-list section (ignoring daily site menu/footer edits), parses both
 * text/HTML free lists and PDF text, and accepts candidate names only when the office line matches
 * a contest of that jurisdiction on the target election day with a plausible candidate count.
 */
export async function routeChangedCandidateListPage(input: {
  readonly pointer: WatchedSnapshotPointer;
  readonly currentBody: string | Uint8Array;
  readonly previousBody?: string | null;
  readonly parse: ParseContext;
  readonly electionDate: string;
  readonly jurisdictionKey?: string | null;
  readonly maxCandidatesPerSeat?: number;
}): Promise<UniversalCandidatePageResult> {
  if (input.pointer.page_kind !== 'candidate_list_page' || input.pointer.is_disappearance) {
    return {
      routed: false,
      sectionChanged: false,
      sectionSha256: null,
      accepted: [],
      rejectedContests: [],
      explicitNoCandidateContests: [],
      needsReaderAlarm: false,
    };
  }

  let bodyText: string;
  if (typeof input.currentBody === 'string') {
    bodyText = input.currentBody;
  } else {
    const head = new TextDecoder('latin1').decode(input.currentBody.subarray(0, 16)).trimStart();
    if (head.startsWith('%PDF-')) {
      try {
        bodyText = await extractCandidatePdfText(input.currentBody);
      } catch (err) {
        if (err instanceof FilingFormatError || err instanceof Error) {
          return {
            routed: true,
            sectionChanged: true,
            sectionSha256: null,
            accepted: [],
            rejectedContests: [],
            explicitNoCandidateContests: [],
            needsReaderAlarm: true,
          };
        }
        throw err;
      }
    } else {
      bodyText = new TextDecoder('utf-8').decode(input.currentBody);
    }
  }

  const diff = compareCandidateListSections(input.previousBody ?? null, bodyText);
  if (!diff.changed) {
    return {
      routed: true,
      sectionChanged: false,
      sectionSha256: diff.currentSha256,
      accepted: [],
      rejectedContests: [],
      explicitNoCandidateContests: [],
      needsReaderAlarm: false,
    };
  }

  const parsed = parseFreeListLines(diff.lines);
  const perSeatLimit = input.maxCandidatesPerSeat ?? 10;
  const accepted: AcceptedUniversalCandidate[] = [];
  const rejectedContests: RejectedUniversalContest[] = [];
  const explicitNoCandidateContests: string[] = [];

  const entriesByOffice = new Map<string, (typeof parsed.entries)[number][]>();
  for (const entry of parsed.entries) {
    const list = entriesByOffice.get(entry.officeText) ?? [];
    list.push(entry);
    entriesByOffice.set(entry.officeText, list);
  }

  for (const contest of parsed.contests) {
    if (contest.explicitNoCandidates && contest.candidateCount === 0) {
      explicitNoCandidateContests.push(contest.officeText);
      continue;
    }
    const contestEntries = entriesByOffice.get(contest.officeText) ?? [];
    if (contestEntries.length === 0) continue;
    const matched = matchContestOffice(
      contest.officeText,
      input.electionDate,
      input.jurisdictionKey ?? null,
      input.parse,
    );
    if (matched === null) {
      rejectedContests.push({
        officeText: contest.officeText,
        candidateCount: contestEntries.length,
        reason: 'no_matching_contest',
      });
      continue;
    }
    const seatBasis = Math.max(1, matched.seats ?? contest.voteFor ?? 1);
    const maxPlausible = Math.max(12, seatBasis * perSeatLimit);
    if (contestEntries.length > maxPlausible) {
      rejectedContests.push({
        officeText: contest.officeText,
        candidateCount: contestEntries.length,
        reason: 'implausible_candidate_count',
      });
      continue;
    }
    for (const entry of contestEntries) {
      accepted.push({
        officeSlug: matched.slug,
        officeText: entry.officeText,
        candidateName: entry.candidateName,
        party: entry.party,
        filedOn: entry.filedOn,
        electionDate: input.electionDate,
        voteFor: entry.voteFor,
      });
    }
  }

  const needsReaderAlarm =
    diff.lines.length > 0 && accepted.length === 0 && explicitNoCandidateContests.length === 0;

  return {
    routed: true,
    sectionChanged: true,
    sectionSha256: diff.currentSha256,
    accepted,
    rejectedContests,
    explicitNoCandidateContests,
    needsReaderAlarm,
  };
}

// ---------------------------------------------------------------------------------------------
// Filing-page finder helper

export type FilingFinderPageKind = 'home' | 'election' | 'candidate';

export interface InspectedOfficePage {
  readonly kind: FilingFinderPageKind;
  readonly url: string;
  readonly html: string;
}

export interface FilingPageFinderEvaluation {
  readonly url: string;
  readonly kind: FilingFinderPageKind;
  readonly accepted: boolean;
  readonly candidateRowsNearOffice: number;
  readonly rejectedReason: 'job_portal' | 'insufficient_candidate_rows' | null;
}

export interface FilingPageFinderResult {
  readonly savedUrl: string | null;
  readonly savedKind: FilingFinderPageKind | null;
  readonly evaluations: readonly FilingPageFinderEvaluation[];
}

function isJobPortalPage(url: string, html: string): boolean {
  if (JOB_PORTAL_URL_RE.test(url)) return true;
  const $ = load(html);
  const titleAndHeadings = `${$('title').text()} ${$('h1, h2, h3').text()}`;
  if (
    /\b(?:jobs?|careers?|employment|human\s+resources|job\s+openings?)\b/iu.test(titleAndHeadings)
  ) {
    return true;
  }
  const bodyText = cleanLine($('body').text());
  return JOB_PORTAL_TEXT_RE.test(bodyText);
}

function looksLikeNameRow(text: string): boolean {
  const cleaned = cleanLine(text)
    .replace(/^(?:\d+[.)]\s+|[-•*]\s+)/u, '')
    .replace(/\s*\([^)]{1,24}\)\s*$/u, '')
    .trim();
  if (cleaned.length < 4 || cleaned.length > 80) return false;
  if (/\d/u.test(cleaned) || NAME_ROW_CONTACT_RE.test(cleaned)) return false;
  if (OFFICE_HEADER_KEYWORD_RE.test(cleaned)) return false;
  const words = cleaned.split(/\s+/u).filter((w) => w !== '');
  if (words.length < 2 || words.length > 5) return false;
  const last = words[words.length - 1] ?? '';
  if (/^[A-Za-z]\.?$/u.test(last) && !VALID_SUFFIX_RE.test(last)) return false;
  return words.every((w) => /^[A-Z][A-Za-z.'-]+$/u.test(w));
}

function countCandidateRowsNearOfficeKeyword(html: string): number {
  const section = extractCandidateListSection(html);
  const freeParsed = parseFreeListLines(section.lines);
  let count = freeParsed.entries.length;

  // Also check HTML table rows where an office keyword sits in the same row or header.
  const $ = load(html);
  let tableCount = 0;
  $('table').each((_, table) => {
    const tableText = cleanLine($(table).text());
    if (!OFFICE_HEADER_KEYWORD_RE.test(tableText)) return;
    const rows = $(table).find('tr').toArray();
    for (const tr of rows) {
      const cells = $(tr)
        .children('td')
        .toArray()
        .map((td) => cleanLine($(td).text()));
      if (cells.length === 0) continue;
      if (cells.some((cell) => looksLikeNameRow(cell))) {
        tableCount += 1;
      }
    }
  });
  count = Math.max(count, tableCount);
  return count;
}

const FINDER_KIND_PRIORITY: Readonly<Record<FilingFinderPageKind, number>> = {
  candidate: 3,
  election: 2,
  home: 1,
};

/**
 * Reusable filing-page finder: inspects a filing office's home page, election page, and candidate
 * page, explicitly rejecting job portals, and saves a URL only when at least 3 candidate-name rows
 * appear near an office keyword.
 */
export function inspectFilingOfficePages(
  pages: readonly InspectedOfficePage[],
  opts: { readonly minNameRows?: number } = {},
): FilingPageFinderResult {
  const minRows = opts.minNameRows ?? 3;
  const evaluations: FilingPageFinderEvaluation[] = [];

  for (const page of pages) {
    if (isJobPortalPage(page.url, page.html)) {
      evaluations.push({
        url: page.url,
        kind: page.kind,
        accepted: false,
        candidateRowsNearOffice: 0,
        rejectedReason: 'job_portal',
      });
      continue;
    }
    const candidateRowsNearOffice = countCandidateRowsNearOfficeKeyword(page.html);
    const accepted = candidateRowsNearOffice >= minRows;
    evaluations.push({
      url: page.url,
      kind: page.kind,
      accepted,
      candidateRowsNearOffice,
      rejectedReason: accepted ? null : 'insufficient_candidate_rows',
    });
  }

  const best = evaluations
    .filter((ev) => ev.accepted)
    .sort(
      (a, b) =>
        FINDER_KIND_PRIORITY[b.kind] - FINDER_KIND_PRIORITY[a.kind] ||
        b.candidateRowsNearOffice - a.candidateRowsNearOffice ||
        byText(a.url, b.url),
    )[0];

  return {
    savedUrl: best?.url ?? null,
    savedKind: best?.kind ?? null,
    evaluations,
  };
}

// ---------------------------------------------------------------------------------------------
// Parent-page link watching (dated & opaque/numeric filenames, never walking sequential IDs)

export type WatchedLinkKind = 'dated_filename' | 'opaque_id' | 'stable_path';

export interface ParentPageCandidateLink {
  readonly url: string;
  readonly label: string;
  readonly linkKind: WatchedLinkKind;
}

const CANDIDATE_LINK_RE =
  /(?:candidate|filing|nominee|umova|uocava|ballot|offices?-?(?:up|to-?be)|election-?notice|petition)/iu;

const DATED_FILENAME_RE =
  /(?:20\d{2}[-_./]?(?:0?[1-9]|1[0-2])(?:[-_./]?(?:0?[1-9]|[12]\d|3[01]))?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-_ ]+\d{1,2}[-_ ,]+20\d{2}|\b20\d{2}\b.*\.(?:pdf|xlsx?|csv|docx?))/iu;

const OPAQUE_ID_RE =
  /(?:\/documentcenter\/view\/\d+|\/getmedia\/[0-9a-f-]{8,}\/|drive\.google\.com\/file\/d\/[a-z0-9_-]+|\/download_file\/view\/\d+|\/node\/\d+|_\d{4,}\.(?:pdf|xlsx?|csv)$)/iu;

function classifyLinkKind(url: string): WatchedLinkKind {
  if (OPAQUE_ID_RE.test(url)) return 'opaque_id';
  if (DATED_FILENAME_RE.test(url)) return 'dated_filename';
  return 'stable_path';
}

/** Extracts https candidate/election links from a parent filing-office page. */
export function extractParentPageLinks(html: string, baseUrl: string): ParentPageCandidateLink[] {
  const $ = load(html);
  const byUrl = new Map<string, ParentPageCandidateLink>();
  $('a[href]').each((_, anchor) => {
    const href = $(anchor).attr('href')?.trim() ?? '';
    if (
      href === '' ||
      href.startsWith('#') ||
      href.startsWith('mailto:') ||
      href.startsWith('tel:')
    ) {
      return;
    }
    let resolved: string;
    try {
      const parsed = new URL(href, baseUrl);
      if (parsed.protocol !== 'https:') return;
      parsed.hash = '';
      resolved = parsed.href;
    } catch {
      return;
    }
    const label = cleanLine($(anchor).text());
    const relevant =
      CANDIDATE_LINK_RE.test(label) ||
      CANDIDATE_LINK_RE.test(resolved) ||
      /\.(?:pdf|xlsx?|csv)(?:$|\?)/iu.test(resolved);
    if (!relevant) return;
    if (!byUrl.has(resolved)) {
      byUrl.set(resolved, {
        url: resolved,
        label,
        linkKind: classifyLinkKind(resolved),
      });
    }
  });
  return [...byUrl.values()].sort((a, b) => byText(a.url, b.url));
}

/** Compares candidate/election links on a parent page across snapshots (supports dated & opaque links). */
export function diffParentPageLinks(
  previousHtml: string,
  currentHtml: string,
  baseUrl: string,
): {
  readonly added: readonly ParentPageCandidateLink[];
  readonly removed: readonly ParentPageCandidateLink[];
  readonly unchanged: readonly ParentPageCandidateLink[];
} {
  const prev = new Map(extractParentPageLinks(previousHtml, baseUrl).map((l) => [l.url, l]));
  const curr = new Map(extractParentPageLinks(currentHtml, baseUrl).map((l) => [l.url, l]));
  const added: ParentPageCandidateLink[] = [];
  const removed: ParentPageCandidateLink[] = [];
  const unchanged: ParentPageCandidateLink[] = [];
  for (const [url, link] of curr) {
    if (prev.has(url)) unchanged.push(link);
    else added.push(link);
  }
  for (const [url, link] of prev) {
    if (!curr.has(url)) removed.push(link);
  }
  return {
    added: added.sort((a, b) => byText(a.url, b.url)),
    removed: removed.sort((a, b) => byText(a.url, b.url)),
    unchanged: unchanged.sort((a, b) => byText(a.url, b.url)),
  };
}

/**
 * Guard that detects sequential numeric ID enumeration (e.g., `/DocumentCenter/View/100`, `101`, `102`).
 * Filing-office watchers must follow parent-page links and never walk sequential file numbers.
 */
export function isSequentialIdWalk(urls: readonly string[]): boolean {
  const byPrefix = new Map<string, number[]>();
  for (const url of urls) {
    const match = /^(.*\/(?:view|file|document|download)\/)(\d+)(?:\/.*)?$/iu.exec(url);
    if (match?.[1] === undefined || match[2] === undefined) continue;
    const list = byPrefix.get(match[1].toLowerCase()) ?? [];
    list.push(Number(match[2]));
    byPrefix.set(match[1].toLowerCase(), list);
  }
  for (const nums of byPrefix.values()) {
    const sorted = [...new Set(nums)].sort((a, b) => a - b);
    let run = 1;
    for (let i = 1; i < sorted.length; i += 1) {
      if ((sorted[i] ?? 0) === (sorted[i - 1] ?? 0) + 1) {
        run += 1;
        if (run >= 3) return true;
      } else {
        run = 1;
      }
    }
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// 4-outcome candidate-list vs election-result reconciliation

export type ListVsResultOutcome = 'found' | 'no_vote_held' | 'body_not_in_result' | 'not_found';

export interface ListedCandidateCheckInput {
  readonly candidateName: string;
  readonly office: string;
  readonly body: string;
}

export interface ElectionResultCandidateInput {
  readonly candidateName: string;
  readonly office: string;
  readonly body: string;
}

export interface ListVsResultItem {
  readonly candidateName: string;
  readonly office: string;
  readonly body: string;
  readonly outcome: ListVsResultOutcome;
  readonly matchedResultName: string | null;
  readonly surnameEditDistance: number | null;
}

export interface ListVsResultReconciliation {
  readonly items: readonly ListVsResultItem[];
  readonly counts: Readonly<Record<ListVsResultOutcome, number>>;
}

function normKey(text: string): string {
  return foldHeading(text)
    .replace(/[^a-z0-9 ]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function splitFirstLast(name: string): { readonly first: string; readonly last: string } {
  const cleaned = normKey(name);
  const parts = cleaned.split(' ').filter((p) => p !== '' && !VALID_SUFFIX_RE.test(p));
  if (parts.length === 0) return { first: '', last: '' };
  if (parts.length === 1) return { first: parts[0] ?? '', last: parts[0] ?? '' };
  return { first: parts[0] ?? '', last: parts[parts.length - 1] ?? '' };
}

/** Standard Levenshtein edit distance between two lowercase strings. */
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const curr: number[] = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min((prev[j] ?? i) + 1, (curr[j - 1] ?? j) + 1, (prev[j - 1] ?? i) + cost);
    }
    prev = curr;
  }
  return prev[b.length] ?? 0;
}

/**
 * Reconciles candidates from a filing-office candidate list against an election result file,
 * classifying each candidate into one of four outcomes: `found` (exact or 1-letter surname edit
 * distance for the same office), `no_vote_held` (cancelled/unopposed contest), `body_not_in_result`
 * (body omitted from the result copy), or `not_found` (genuine discrepancy).
 */
export function reconcileCandidateListAgainstResult(input: {
  readonly listedCandidates: readonly ListedCandidateCheckInput[];
  readonly resultCandidates: readonly ElectionResultCandidateInput[];
  readonly noVoteHeldBodies?: ReadonlySet<string>;
  readonly noVoteHeldContests?: ReadonlySet<string>;
  readonly resultBodies?: ReadonlySet<string>;
}): ListVsResultReconciliation {
  const noVoteBodies = new Set([...(input.noVoteHeldBodies ?? [])].map(normKey));
  const noVoteContests = new Set([...(input.noVoteHeldContests ?? [])].map(normKey));
  const knownResultBodies = new Set<string>(
    [...(input.resultBodies ?? []), ...input.resultCandidates.map((r) => r.body)].map(normKey),
  );

  const resultsByBodyOffice = new Map<
    string,
    {
      readonly rawName: string;
      readonly first: string;
      readonly last: string;
      readonly full: string;
    }[]
  >();
  for (const r of input.resultCandidates) {
    const key = `${normKey(r.body)}|${normKey(r.office)}`;
    const list = resultsByBodyOffice.get(key) ?? [];
    const parts = splitFirstLast(r.candidateName);
    list.push({
      rawName: r.candidateName,
      first: parts.first,
      last: parts.last,
      full: normKey(r.candidateName),
    });
    resultsByBodyOffice.set(key, list);
  }

  const counts: Record<ListVsResultOutcome, number> = {
    found: 0,
    no_vote_held: 0,
    body_not_in_result: 0,
    not_found: 0,
  };
  const items: ListVsResultItem[] = [];

  for (const listed of input.listedCandidates) {
    const bodyKey = normKey(listed.body);
    const officeKey = normKey(listed.office);
    const contestKey = `${bodyKey}|${officeKey}`;
    const full = normKey(listed.candidateName);
    const parts = splitFirstLast(listed.candidateName);
    const pool = resultsByBodyOffice.get(contestKey) ?? [];

    let matchedName: string | null = null;
    let matchedDist: number | null = null;
    for (const candidate of pool) {
      if (candidate.full === full) {
        matchedName = candidate.rawName;
        matchedDist = 0;
        break;
      }
      const sameGiven =
        parts.first !== '' &&
        candidate.first !== '' &&
        (parts.first === candidate.first || parts.first[0] === candidate.first[0]);
      if (sameGiven && parts.last !== '' && candidate.last !== '') {
        const dist = editDistance(parts.last, candidate.last);
        if (dist <= 1 && (matchedDist === null || dist < matchedDist)) {
          matchedName = candidate.rawName;
          matchedDist = dist;
        }
      }
    }

    let outcome: ListVsResultOutcome;
    if (matchedName !== null) {
      outcome = 'found';
    } else if (
      noVoteBodies.has(bodyKey) ||
      noVoteContests.has(officeKey) ||
      noVoteContests.has(contestKey)
    ) {
      outcome = 'no_vote_held';
    } else if (!knownResultBodies.has(bodyKey)) {
      outcome = 'body_not_in_result';
    } else {
      outcome = 'not_found';
    }

    counts[outcome] += 1;
    items.push({
      candidateName: listed.candidateName,
      office: listed.office,
      body: listed.body,
      outcome,
      matchedResultName: matchedName,
      surnameEditDistance: matchedDist,
    });
  }

  return { items, counts };
}

/**
 * Returns verified official candidate & election-notice watch URLs (`candidates_and_notices`)
 * from `data/discovered/other-lane-urls.json` for `state` (or nationwide when omitted).
 */
export function watchedDiscoveredFilingUrls(state?: string): readonly OtherLaneUrlEntry[] {
  return discoveredFilingWatchUrls(state !== undefined ? { state } : {});
}

/**
 * Returns tonight's rotating slice of verified official `county_ballot_measures` watch URLs for
 * `state` (default `DEFAULT_MAX_DISCOVERED_MEASURE_URLS_PER_STATE = 20`).
 */
export function watchedDiscoveredBallotMeasureUrls(
  state: string,
  today: string,
  maxUrls: number = DEFAULT_MAX_DISCOVERED_MEASURE_URLS_PER_STATE,
): readonly DiscoveredBallotMeasureSource[] {
  return selectDiscoveredBallotMeasureTargets(state, { today, maxUrls });
}

/**
 * Collects tonight's rotating slice of verified official county ballot measures for `state`
 * through the polite fetcher and persists zero-PII measure index records into `ctx.bucket`.
 */
export function collectDiscoveredBallotMeasuresForState(
  ctx: RunContext,
  state: string,
  opts: {
    readonly maxUrls?: number;
    readonly excludedHosts?: ReadonlySet<string>;
    readonly sources?: readonly DiscoveredBallotMeasureSource[];
  } = {},
) {
  return fetchDiscoveredBallotMeasuresForState(ctx, state, opts);
}

function normalizeWatchUrlKey(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    if (parsed.protocol !== 'https:') return null;
    parsed.hash = '';
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.replace(/\/+$/u, '');
    }
    return parsed.href.toLowerCase();
  } catch {
    return null;
  }
}

function filingOfficeLevelForKind(kind: string): FilingOfficeEntry['level'] {
  const lower = kind.trim().toLowerCase();
  if (lower === 'state') return 'state';
  if (lower === 'county') return 'county';
  if (lower === 'city') return 'city';
  if (lower === 'town' || lower === 'township') return 'town';
  if (lower === 'school_district') return 'school_district';
  if (lower === 'special_district') return 'special_district';
  return 'other';
}

function discoveredFilingOfficeSlug(entry: OtherLaneUrlEntry, normalizedUrl: string): string {
  const hash = createHash('sha256').update(normalizedUrl).digest('hex').slice(0, 10);
  const base = `${entry.state.toLowerCase()}-${entry.body}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 64);
  return `discovered-${base || entry.state.toLowerCase()}-${hash}`;
}

/**
 * Converts verified official `candidates_and_notices` entries from `other-lane-urls.json` into
 * deduplicated `FilingOfficeEntry` watch targets ready for `runFilingOfficeWatchStep`.
 */
export function discoveredFilingOffices(
  entries: readonly OtherLaneUrlEntry[] = watchedDiscoveredFilingUrls(),
): readonly FilingOfficeEntry[] {
  const out: FilingOfficeEntry[] = [];
  const seenUrls = new Set<string>();
  const seenIds = new Set<string>();

  for (const entry of entries) {
    const normalized = normalizeWatchUrlKey(entry.url);
    if (normalized === null || seenUrls.has(normalized)) continue;
    let watchUrl: string;
    try {
      const parsed = new URL(entry.url.trim());
      if (parsed.protocol === 'http:') parsed.protocol = 'https:';
      parsed.hash = '';
      watchUrl = parsed.href;
    } catch {
      continue;
    }
    const id = discoveredFilingOfficeSlug(entry, normalized);
    if (seenIds.has(id)) continue;
    const jurisdictionKey = /^census:\d{6}$/u.test(entry.unit_key) ? entry.unit_key : null;
    const parsedEntry = FilingOfficeEntrySchema.safeParse({
      id,
      state: entry.state,
      name: entry.body.slice(0, 200),
      jurisdiction_key: jurisdictionKey,
      level: filingOfficeLevelForKind(entry.kind),
      contests_covered: ['local'],
      watch_url: watchUrl,
      first_signal_route: null,
      proof_route: null,
      backup_route: null,
      link_watch_mode: 'unknown',
      last_checked_on: null,
      last_new_candidate_on: null,
      seats_estimated: 0,
      proven: false,
    });
    if (!parsedEntry.success) continue;
    seenUrls.add(normalized);
    seenIds.add(id);
    out.push(parsedEntry.data);
  }
  return out;
}

/**
 * Merges curated `filing-offices.yaml` entries with official discovered filing/candidate URLs
 * (`watchedDiscoveredFilingUrls`), keeping curated entries first and skipping any discovered URL
 * already covered by a curated office.
 */
export function mergeDiscoveredFilingOffices(
  offices: readonly FilingOfficeEntry[],
  discovered: readonly OtherLaneUrlEntry[],
): readonly FilingOfficeEntry[] {
  const coveredUrls = new Set<string>();
  const seenIds = new Set<string>();
  for (const office of offices) {
    seenIds.add(office.id);
    for (const candidateUrl of [
      office.watch_url,
      office.proof_route,
      office.first_signal_route,
      office.backup_route,
    ]) {
      if (candidateUrl === null) continue;
      const key = normalizeWatchUrlKey(candidateUrl);
      if (key !== null) coveredUrls.add(key);
    }
  }
  const extra = discoveredFilingOffices(discovered).filter((entry) => {
    if (seenIds.has(entry.id)) return false;
    const key = entry.watch_url === null ? null : normalizeWatchUrlKey(entry.watch_url);
    return key !== null && !coveredUrls.has(key);
  });
  return [...offices, ...extra];
}

// ---------------------------------------------------------------------------------------------
// DN-214: Parked-page `/lander` guard and weekly federal `.gov` domain comparison helper,
// plus DN-49 / DN-50 / DN-233 local watch schedules.

const PARKED_LANDER_MAX_BYTES = 500;
const PARKED_LANDER_REDIRECT_RE =
  /(?:http-equiv\s*=\s*["']?refresh["']?[^>]*\/lander|location(?:\.href|\.replace|\.assign)?\s*[=(]\s*["'][^"']*\/lander|window\.location[^;\n]*\/lander|href\s*=\s*["'][^"']*\/lander["'])/iu;

/**
 * Parked-domain guard (`DN-214`): returns `true` when an HTTP `200` response body is shorter
 * than 500 bytes and only redirects/jumps to `/lander`. Callers treat such responses as dead
 * rather than accepting them as live official government pages.
 */
export function isParkedLanderResponse(status: number, body: string | Uint8Array): boolean {
  if (status !== 200) return false;
  const byteLength = typeof body === 'string' ? Buffer.byteLength(body, 'utf8') : body.byteLength;
  if (byteLength >= PARKED_LANDER_MAX_BYTES) return false;
  const text = typeof body === 'string' ? body : Buffer.from(body).toString('utf8');
  return PARKED_LANDER_REDIRECT_RE.test(text);
}

export interface FederalDotGovCityRecord {
  readonly domain: string;
  readonly state: string;
  readonly city: string;
  readonly domainType?: string;
}

export interface DotGovDomainComparisonResult {
  readonly missingFromSiteTables: readonly FederalDotGovCityRecord[];
  readonly alreadyPresentCount: number;
  readonly skippedNonCityCount: number;
}

function normalizeHost(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === '') return '';
  try {
    const url = /^https?:\/\//u.test(trimmed) ? new URL(trimmed) : new URL(`https://${trimmed}/`);
    return url.hostname.replace(/^www\./u, '');
  } catch {
    return trimmed.replace(/^www\./u, '').replace(/\/.*$/u, '');
  }
}

/**
 * Weekly federal `.gov` registry comparison helper (`DN-214`). Compares municipal/city `.gov`
 * domains published in the federal CISA `.gov` list against our stored official site table
 * entries (`[state, unitKey, url, strictFlag]`) so newly registered `.gov` city sites surface
 * automatically for onboarding with strict identity checking (`1`).
 */
export function diffFederalDotGovDomains(
  federalDomains: readonly FederalDotGovCityRecord[],
  existingSiteTableEntries: readonly (readonly [string, string, string, number])[],
): DotGovDomainComparisonResult {
  const knownHosts = new Set<string>();
  for (const [, , url] of existingSiteTableEntries) {
    const host = normalizeHost(url);
    if (host !== '') knownHosts.add(host);
  }

  const missing: FederalDotGovCityRecord[] = [];
  const seenMissing = new Set<string>();
  let alreadyPresentCount = 0;
  let skippedNonCityCount = 0;

  for (const record of federalDomains) {
    const host = normalizeHost(record.domain);
    if (host === '' || !host.endsWith('.gov')) {
      skippedNonCityCount += 1;
      continue;
    }
    if (
      record.domainType !== undefined &&
      record.domainType.trim() !== '' &&
      !/^(?:city|municipal|municipality|town|village|borough)$/iu.test(record.domainType.trim())
    ) {
      skippedNonCityCount += 1;
      continue;
    }
    if (knownHosts.has(host)) {
      alreadyPresentCount += 1;
      continue;
    }
    if (seenMissing.has(host)) continue;
    seenMissing.add(host);
    missing.push({
      domain: host,
      state: record.state.trim().toUpperCase(),
      city: record.city.trim(),
      ...(record.domainType !== undefined ? { domainType: record.domainType } : {}),
    });
  }

  missing.sort(
    (a, b) => byText(a.state, b.state) || byText(a.city, b.city) || byText(a.domain, b.domain),
  );

  return {
    missingFromSiteTables: missing,
    alreadyPresentCount,
    skippedNonCityCount,
  };
}

export interface LocalElectionWatchRule {
  readonly key: string;
  readonly state: StateCode;
  readonly cadence: 'daily' | 'weekly';
  readonly windowStart: string | null;
  readonly windowEnd: string | null;
  readonly electionDate: string | null;
  readonly registryKeys: readonly string[];
  readonly notes: string;
}

/**
 * Scheduled watch rules for early-2027 local candidate & notice portals (`DN-49`, `DN-50`,
 * `DN-233`).
 */
export const SPRING_2027_LOCAL_WATCH_RULES: readonly LocalElectionWatchRule[] = [
  {
    key: 'dn-233-ga-springfield-weekly-watch',
    state: 'GA',
    cadence: 'weekly',
    windowStart: '2026-12-30',
    windowEnd: '2027-03-31',
    electionDate: null,
    registryKeys: ['ga-springfield-city-clerk'],
    notes:
      'City of Springfield council seat vacant from 2026-12-31 with special election due in March 2027; exact election day and qualifying dates NOT announced yet (do not assume 2027-03-16).',
  },
  {
    key: 'dn-50-md-municipal-portal-daily',
    state: 'MD',
    cadence: 'daily',
    windowStart: '2026-12-30',
    windowEnd: '2027-11-30',
    electionDate: null,
    registryKeys: ['md-sbe-municipal-elections-2027'],
    notes:
      'Maryland State Board of Elections municipal elections portal; compare filenames daily, open new notices and *Voting.pdf files, drop clerk PII, and alarm if *Voting.pdf is absent 14 calendar days / 10 business days after filing close.',
  },
  {
    key: 'dn-49-nh-march-towns-daily',
    state: 'NH',
    cadence: 'daily',
    windowStart: '2027-01-20',
    windowEnd: '2027-02-09',
    electionDate: '2027-03-09',
    registryKeys: [
      'nh-derry-town-clerk',
      'nh-windham-town-clerk',
      'nh-strafford-town-clerk',
      'nh-rollinsford-town-clerk',
      'nh-newmarket-town-clerk',
      'nh-hampstead-town-clerk',
      'nh-bradford-town-clerk',
      'nh-greenfield-town-clerk',
      'nh-middleton-town-clerk',
    ],
    notes:
      'NH March 2027 town & school filing window Jan 20–29, 2027; watch daily through Feb 2 and recheck Feb 9 / Mar 1.',
  },
  {
    key: 'dn-49-vt-march-towns-daily',
    state: 'VT',
    cadence: 'daily',
    windowStart: '2027-01-25',
    windowEnd: '2027-02-12',
    electionDate: '2027-03-02',
    registryKeys: [
      'vt-hardwick-town-clerk',
      'vt-fair-haven-town-clerk',
      'vt-moretown-town-clerk',
      'vt-brattleboro-town-clerk',
    ],
    notes:
      'VT March 2027 Town Meeting Day petitions close Jan 25, 2027 at 5:00 p.m.; watch daily Jan 26–Feb 12 for sample ballots. Excludes Stowe (refuses our tool).',
  },
  {
    key: 'mo-wildwood-april-2027-watch',
    state: 'MO',
    cadence: 'daily',
    windowStart: '2026-12-08',
    windowEnd: '2027-01-26',
    electionDate: '2027-04-06',
    registryKeys: ['mo-wildwood-city-clerk'],
    notes:
      'Wildwood MO statutory filing closes January 5, 2027 at 5:00 p.m. CT across eight wards (WARD ONE through WARD EIGHT) with incumbent asterisk markers and printed as-of date; read on January 5, 6, and 20.',
  },
  {
    key: 'mo-springfield-april-2027-watch',
    state: 'MO',
    cadence: 'daily',
    windowStart: '2026-12-08',
    windowEnd: '2027-01-26',
    electionDate: '2027-04-06',
    registryKeys: ['mo-springfield-city-clerk'],
    notes:
      'Springfield MO charter filing closes Tuesday January 19, 2027 (not January 5); home-page news item reports candidate count and names in text. Read on January 5, 6, and 20.',
  },
];

// ---------------------------------------------------------------------------------------------
// Missouri municipal watched-page parsers (Wildwood 8-ward page & Springfield charter news item)

const WILDWOOD_WORD_NUMBERS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
});

const MONTH_NAME_TO_NUM: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
});

const COUNT_WORDS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
});

function parsePrintedMonthDate(text: string): string | null {
  const m =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  const month = MONTH_NAME_TO_NUM[m[1].toLowerCase()];
  if (month === undefined) return null;
  return `${m[3]}-${month}-${String(Number(m[2])).padStart(2, '0')}`;
}

function cleanMoCandidateName(raw: string): string | null {
  const trimmed = cleanLine(raw)
    .replace(/^[-•*–—\d.)\s]+|[–—:;,\s]+$/gu, '')
    .replace(/\s*\((?:incumbent|i)\)\s*$/iu, '')
    .trim();
  if (trimmed.length < 4 || trimmed.length > 80) return null;
  if (/\d/u.test(trimmed) || NAME_ROW_CONTACT_RE.test(trimmed) || looksPersonal(trimmed)) {
    return null;
  }
  const tokens = trimmed.split(/\s+/u).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 5) return null;
  const validToken =
    /^(?:[A-Z][A-Za-z'’.-]*,?|Jr\.?|Sr\.?|II|III|IV|V|de|del|la|le|van|von|St\.?)$/u;
  if (!tokens.every((t) => validToken.test(t))) return null;
  if (
    /^(?:ward|city|council|election|municipal|general|april|january|december|candidate|candidates|incumbent|filing|filings|zone|seat|none|no)\b/iu.test(
      trimmed,
    )
  ) {
    return null;
  }
  return trimmed;
}

export interface WildwoodCandidateEntry {
  readonly ward: number;
  readonly officeText: string;
  readonly candidateName: string;
  readonly isIncumbent: boolean;
  readonly asOfDate: string | null;
  readonly electionDate: '2027-04-06';
  readonly sourceUrl: string;
}

/**
 * Parses the City of Wildwood MO municipal elections candidate list (`WARD ONE`..`WARD EIGHT`),
 * recording incumbent asterisk (`*`) markers and the printed `(as of ...)` date while dropping any
 * personal contact strings in memory.
 */
export function parseWildwoodMunicipalFilingsHtml(
  html: string,
  sourceUrl = 'https://cityofwildwood.com/2245/Municipal-Elections-and-Voting',
): {
  readonly asOfDate: string | null;
  readonly candidates: readonly WildwoodCandidateEntry[];
} {
  const $ = load(html);
  $('script, style, noscript, nav, header, footer').remove();
  $('br').replaceWith('\n');
  $('h1, h2, h3, h4, h5, h6, p, li, tr, div').each((_, el) => {
    $(el).append('\n');
  });
  const lines = $.root()
    .text()
    .split(/\r?\n/u)
    .map(cleanLine)
    .filter((l) => l !== '');

  let asOfDate: string | null = null;
  for (const line of lines) {
    if (/\bas\s+of\b/iu.test(line)) {
      const parsed = parsePrintedMonthDate(line);
      if (parsed !== null) {
        asOfDate = parsed;
        break;
      }
    }
  }

  let currentWard: number | null = null;
  const candidates: WildwoodCandidateEntry[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    const wardMatch = /^WARD\s+(ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|[1-8])\b/iu.exec(line);
    if (wardMatch?.[1] !== undefined) {
      const rawWard = wardMatch[1].toLowerCase();
      currentWard = WILDWOOD_WORD_NUMBERS[rawWard] ?? Number(rawWard);
      continue;
    }
    if (currentWard === null) continue;
    if (
      /^\*?\s*denotes\s+incumbent|^\*+\s*incumbent\b|\bas\s+of\b|\bfiling\s+(?:opens|closes)\b/iu.test(
        line,
      )
    ) {
      continue;
    }
    if (/^(?:no\s+candidates?|none)\b/iu.test(line)) continue;

    const isIncumbent = /\*/u.test(line) || /\(incumbent\)/iu.test(line);
    const stripped = line.replace(/\*/gu, '').replace(/\s+[-–—]\s+.*$/u, '');
    const candidateName = cleanMoCandidateName(stripped);
    if (candidateName === null) continue;

    const key = `${String(currentWard)}|${candidateName.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      ward: currentWard,
      officeText: `City Council Ward ${String(currentWard)}`,
      candidateName,
      isIncumbent,
      asOfDate,
      electionDate: '2027-04-06',
      sourceUrl,
    });
  }

  return { asOfDate, candidates };
}

export interface SpringfieldNewsCandidateEntry {
  readonly officeText: string;
  readonly candidateName: string;
  readonly electionDate: '2027-04-06';
  readonly closesOn: '2027-01-19';
  readonly sourceUrl: string;
}

/**
 * Parses a Springfield MO home-page/newsflash candidate filing item: reads the headline/lead count
 * and extracts candidate names (and seat/zone labels when printed) from the story text while
 * dropping any contact/PII strings. Preserves Springfield's January 19 charter closing date.
 */
export function parseSpringfieldCouncilNewsHtml(
  html: string,
  sourceUrl = 'https://www.springfieldmo.gov',
): {
  readonly announcedCount: number | null;
  readonly publishedDate: string | null;
  readonly candidates: readonly SpringfieldNewsCandidateEntry[];
} {
  const $ = load(html);
  $('script, style, noscript, nav, header, footer').remove();
  $('br').replaceWith('\n');
  $('h1, h2, h3, h4, p, li, tr').each((_, el) => {
    $(el).append('\n');
  });
  const text = $.root().text();
  const lines = text
    .split(/\r?\n/u)
    .map(cleanLine)
    .filter((l) => l !== '');

  let announcedCount: number | null = null;
  for (const line of lines) {
    const countMatch =
      /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\s+candidates?\s+(?:have\s+)?fil(?:e|ed)\b/iu.exec(
        line,
      );
    if (countMatch?.[1] !== undefined) {
      const token = countMatch[1].toLowerCase();
      announcedCount = COUNT_WORDS[token] ?? Number(token);
      break;
    }
  }

  let publishedDate: string | null = null;
  for (const line of lines) {
    if (/\b(?:posted|published|updated|as\s+of|date)\b/iu.test(line)) {
      const parsed = parsePrintedMonthDate(line);
      if (parsed !== null) {
        publishedDate = parsed;
        break;
      }
    }
  }

  const candidates: SpringfieldNewsCandidateEntry[] = [];
  const seen = new Set<string>();
  let currentOffice = 'City Council';

  const recordCandidate = (rawName: string, office: string): void => {
    const name = cleanMoCandidateName(rawName);
    if (name === null) return;
    const key = `${office.toLowerCase()}|${name.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({
      officeText: office,
      candidateName: name,
      electionDate: '2027-04-06',
      closesOn: '2027-01-19',
      sourceUrl,
    });
  };

  for (const line of lines) {
    const seatMatch =
      /\b(Mayor|General\s+Seat\s+[A-D]|Zone\s+[1-4](?:\s+Councilmember)?|City\s+Council(?:\s+(?:Zone\s+[1-4]|General\s+Seat\s+[A-D]))?)\b/iu.exec(
        line,
      );
    if (seatMatch?.[1] !== undefined && line.length < 140) {
      const normalizedOffice = cleanLine(seatMatch[1]);
      // Pattern: "Zone 1: Jordan Brooks" or "Jordan Brooks - General Seat A" or "Jordan Brooks (Zone 2)"
      const colonIdx = line.indexOf(':');
      if (colonIdx !== -1 && colonIdx < 40) {
        currentOffice = normalizedOffice;
        const afterColon = line.slice(colonIdx + 1).trim();
        for (const piece of afterColon.split(/\s*(?:,|;| and )\s*/u)) {
          recordCandidate(piece, currentOffice);
        }
        continue;
      }
      const dashParts = line.split(/\s+[-–—]\s+/u);
      if (dashParts.length >= 2) {
        const left = dashParts[0] ?? '';
        const right = dashParts[1] ?? '';
        if (cleanMoCandidateName(left) !== null) {
          recordCandidate(left, normalizedOffice);
          continue;
        }
        if (cleanMoCandidateName(right) !== null) {
          recordCandidate(right, normalizedOffice);
          continue;
        }
      }
      const parenMatch = /^([A-Z][A-Za-z'’.-]+(?:\s+[A-Z][A-Za-z'’.-]+){1,4})\s*\(([^)]+)\)/u.exec(
        line,
      );
      if (parenMatch?.[1] !== undefined) {
        recordCandidate(parenMatch[1], normalizedOffice);
        continue;
      }
      if (line.length <= 50) {
        currentOffice = normalizedOffice;
        continue;
      }
    }

    // Inline sentence form: "The candidates are Alex One, Jordan Two, Casey Three and Morgan Four."
    const inlineList =
      /\b(?:candidates?\s+(?:are|include|who\s+(?:have\s+)?filed(?:\s+petitions?)?\s+(?:are|include))|filed(?:\s+petitions?)?(?:\s+so\s+far)?\s*(?::|are|include))\s+([^.]+)\.?/iu.exec(
        line,
      );
    if (inlineList?.[1] !== undefined) {
      for (const piece of inlineList[1].split(/\s*(?:,\s*and\s+|,\s*|\s+and\s+)\s*/u)) {
        const forOffice =
          /^(.+?)\s+for\s+(Mayor|General\s+Seat\s+[A-D]|Zone\s+[1-4]|City\s+Council.*)$/iu.exec(
            piece.trim(),
          );
        if (forOffice?.[1] !== undefined && forOffice[2] !== undefined) {
          recordCandidate(forOffice[1], cleanLine(forOffice[2]));
        } else {
          recordCandidate(piece, currentOffice);
        }
      }
      continue;
    }

    // Standalone bullet line under a seat heading.
    if (currentOffice !== 'City Council' && line.length <= 60) {
      recordCandidate(line, currentOffice);
    }
  }

  return { announcedCount, publishedDate, candidates };
}

// ---------------------------------------------------------------------------------------------
// Filing-office address book watcher (501 filing offices, priority windows, checksums & alarms)

const OFFICE_WATCH_STATE_KEY = 'pipeline-state/filings/office-watch-state.json';
const OFFICE_WATCH_TEXT_PREFIX = 'pipeline-state/filings/office-watch/';
const DEFAULT_MAX_OFFICE_WATCH_REQUESTS = 40;
const CLOSING_DAY_RECHECK_MS = 50 * 60 * 1000;
const OPEN_WINDOW_NO_READ_ALARM_HOURS = 48;

/**
 * Spring 2027 priority filing windows ordered by earliest close date so the filing-office watcher
 * covers MO and WI (Jan 5), IL (Feb 4), and PA (Mar 9) first even if a state's stage-5 file lags.
 */
export const PRIORITY_FILING_OFFICE_WINDOWS: readonly FilingWindow[] = Object.freeze([
  {
    state: 'MO',
    jurisdictionKey: null,
    opensOn: '2026-12-08',
    closesOn: '2027-01-05',
    electionDate: '2027-04-06',
  },
  {
    state: 'WI',
    jurisdictionKey: null,
    opensOn: '2026-12-01',
    closesOn: '2027-01-05',
    electionDate: '2027-04-06',
  },
  {
    state: 'IL',
    jurisdictionKey: null,
    opensOn: '2026-12-14',
    closesOn: '2027-02-04',
    electionDate: '2027-04-06',
  },
  {
    state: 'PA',
    jurisdictionKey: null,
    opensOn: '2027-02-16',
    closesOn: '2027-03-09',
    electionDate: '2027-05-18',
  },
]);

const FilingOfficeWatchEntryStateSchema = z.strictObject({
  last_checked_at: IsoInstantSchema.nullable(),
  last_checked_on: IsoDateSchema.nullable(),
  last_section_sha256: Hex64Schema.nullable(),
  last_new_candidate_on: IsoDateSchema.nullable(),
  candidate_count: z.int().min(0),
  explicit_no_candidates: z.boolean(),
  last_status: z.enum([
    'ok',
    'unchanged',
    'parked_lander',
    'job_portal',
    'refused',
    'challenge',
    'disallowed',
    'fetch_failed',
  ]),
});
type FilingOfficeWatchEntryState = z.infer<typeof FilingOfficeWatchEntryStateSchema>;

const FilingOfficeWatchStateFileSchema = z.strictObject({
  version: z.literal(1),
  updated_at: IsoInstantSchema,
  offices: z.record(z.string().min(1).max(160), FilingOfficeWatchEntryStateSchema),
});

export interface FilingOfficeWatchRunOptions {
  /** Directory containing `filings/filing-offices.yaml` (defaults to repo `data/`). */
  readonly dataDir?: string;
  /** Optional explicit list of filing offices (defaults to `loadFilingOffices()`). */
  readonly offices?: readonly FilingOfficeEntry[];
  /**
   * Whether to merge official discovered candidate/filing watch URLs from
   * `data/discovered/other-lane-urls.json` (`watchedDiscoveredFilingUrls`). Defaults to `true`
   * when `opts.offices` is omitted and `false` when tests supply an explicit `opts.offices` list.
   */
  readonly includeDiscoveredFilingUrls?: boolean;
  /** Optional state filter (null/undefined for all open-window states). */
  readonly states?: readonly string[] | null;
  /** Bounded per-run HTTP request cap (defaults to 40). */
  readonly maxRequests?: number;
  /** Optional pre-computed open filing windows (merged with `PRIORITY_FILING_OFFICE_WINDOWS`). */
  readonly windows?: readonly FilingWindow[];
  /** Optional timezone resolver override. */
  readonly zoneOf?: ZoneResolver;
  /** Optional per-state ParseContext map override (avoids bucket stage reads in unit tests). */
  readonly parseByState?: ReadonlyMap<string, ParseContext>;
}

export interface FilingOfficeWatchRunResult {
  readonly officesLoaded: number;
  readonly openWindowOffices: number;
  readonly dueOffices: number;
  readonly fetched: number;
  readonly changed: number;
  readonly pointersWritten: number;
  readonly acceptedCandidates: readonly (AcceptedUniversalCandidate & {
    readonly officeId: string;
    readonly state: string;
  })[];
  readonly pointers: readonly WatchedSnapshotPointer[];
  readonly alarms: readonly FilingOfficeAlarm[];
  readonly stale48hOfficeIds: readonly string[];
  readonly unaddressedOffices: readonly UnaddressedOfficeReportRow[];
  readonly rejectedJobPortals: readonly string[];
}

function officeWatchTextKey(officeId: string): string {
  return `${OFFICE_WATCH_TEXT_PREFIX}${officeId}.txt`;
}

function resolveOfficeOpenWindow(
  office: FilingOfficeEntry,
  windows: readonly FilingWindow[],
  now: Date,
  zoneOf: ZoneResolver,
): FilingWindow | null {
  const zone = zoneOf(office.state, office.jurisdiction_key);
  const day = localDate(now, zone);
  const matching = windows
    .filter((win) => {
      if (win.state !== office.state) return false;
      if (
        win.jurisdictionKey !== null &&
        office.jurisdiction_key !== null &&
        win.jurisdictionKey !== office.jurisdiction_key
      ) {
        return false;
      }
      return isOpen(win, day);
    })
    .sort((a, b) => byText(a.closesOn, b.closesOn) || byText(a.electionDate, b.electionDate));
  return matching[0] ?? null;
}

function isOfficeCheckDue(
  win: FilingWindow,
  entryState: FilingOfficeWatchEntryState | undefined,
  now: Date,
  localDay: string,
): boolean {
  if (entryState === undefined || entryState.last_checked_at === null) {
    return true;
  }
  const onClosingDay = localDay === win.closesOn;
  if (onClosingDay) {
    const elapsedMs = now.getTime() - Date.parse(entryState.last_checked_at);
    return Number.isNaN(elapsedMs) || elapsedMs >= CLOSING_DAY_RECHECK_MS;
  }
  return entryState.last_checked_on !== localDay;
}

/**
 * Hourly filing-office address-book watcher (`data/filings/filing-offices.yaml`):
 * - loads all 501 filing offices via `loadFilingOffices`;
 * - selects offices with an open filing window, prioritizing earliest closing dates (MO & WI Jan 5,
 *   IL Feb 4, PA Mar 9) and the 159 proven offices first;
 * - polls each open-window office once per day (hourly on closing day) within a bounded per-run
 *   request budget, respecting robots.txt and host refusals;
 * - checks unproven pages with `inspectFilingOfficePages` (rejecting job portals);
 * - stores normalized candidate-list text + SHA-256 checksum, persists `WatchedSnapshotPointer`
 *   records for changed pages, and hands changed pages to `routeChangedCandidateListPage`;
 * - evaluates all three filing-office alarms via `evaluateFilingOfficeAlarms` plus the 48-hour
 *   open-window no-read alarm.
 */
export async function runFilingOfficeWatchStep(
  ctx: RunContext,
  opts: FilingOfficeWatchRunOptions = {},
): Promise<FilingOfficeWatchRunResult> {
  const baseOffices = opts.offices ?? (await loadFilingOffices(opts.dataDir));
  const includeDiscovered = opts.includeDiscoveredFilingUrls ?? opts.offices === undefined;
  const offices = includeDiscovered
    ? mergeDiscoveredFilingOffices(baseOffices, watchedDiscoveredFilingUrls())
    : baseOffices;
  const stateFilter =
    opts.states !== undefined && opts.states !== null && opts.states.length > 0
      ? new Set(opts.states)
      : null;

  let zoneOf = opts.zoneOf;
  if (zoneOf === undefined) {
    const register = await loadTimezoneRegister();
    zoneOf = (state, jurisdictionKey = null) =>
      resolveAuthorityZone(register, state, jurisdictionKey);
  }

  let discoveredWindows: readonly FilingWindow[] = [];
  if (opts.windows === undefined) {
    try {
      const evaluated = await openParallelTracksByState(ctx, ctx.now, { zoneOf });
      discoveredWindows = evaluated.openWindowList;
    } catch {
      discoveredWindows = [];
    }
  }
  const allWindows: readonly FilingWindow[] = [
    ...(opts.windows ?? discoveredWindows),
    ...PRIORITY_FILING_OFFICE_WINDOWS,
  ];

  const storedState = (await ctx.bucket.readIndexFile(
    OFFICE_WATCH_STATE_KEY,
    FilingOfficeWatchStateFileSchema,
  )) ?? {
    version: 1 as const,
    updated_at: ctx.now.toISOString(),
    offices: {},
  };
  const nextOfficesState: Record<string, FilingOfficeWatchEntryState> = { ...storedState.offices };

  const openItems: {
    readonly office: FilingOfficeEntry;
    readonly window: FilingWindow;
    readonly localDay: string;
    readonly targetUrl: string | null;
  }[] = [];
  const windowsByOfficeId = new Map<string, FilingWindow>();

  for (const office of offices) {
    if (stateFilter !== null && !stateFilter.has(office.state)) continue;
    const win = resolveOfficeOpenWindow(office, allWindows, ctx.now, zoneOf);
    if (win === null) continue;
    windowsByOfficeId.set(office.id, win);
    const localDay = localDate(ctx.now, zoneOf(office.state, office.jurisdiction_key));
    openItems.push({
      office,
      window: win,
      localDay,
      targetUrl: office.proof_route ?? office.watch_url,
    });
  }

  // Prioritize: earliest close date (MO/WI Jan 5, IL Feb 4, PA Mar 9), then proven offices first,
  // then estimated seats descending, then deterministic office id.
  openItems.sort(
    (a, b) =>
      byText(a.window.closesOn, b.window.closesOn) ||
      Number(b.office.proven) - Number(a.office.proven) ||
      b.office.seats_estimated - a.office.seats_estimated ||
      byText(a.office.state, b.office.state) ||
      byText(a.office.id, b.office.id),
  );

  const dueItems = openItems.filter(
    (item) =>
      item.targetUrl !== null &&
      isOfficeCheckDue(item.window, nextOfficesState[item.office.id], ctx.now, item.localDay),
  );

  const maxRequests = Math.max(0, opts.maxRequests ?? DEFAULT_MAX_OFFICE_WATCH_REQUESTS);
  const parseCache = new Map<string, ParseContext>(opts.parseByState ?? []);
  const refusedHosts = new Set<string>();
  const pointersByState = new Map<string, WatchedSnapshotPointer[]>();
  const allPointers: WatchedSnapshotPointer[] = [];
  const acceptedCandidates: (AcceptedUniversalCandidate & {
    readonly officeId: string;
    readonly state: string;
  })[] = [];
  const rejectedJobPortals: string[] = [];

  let fetched = 0;
  let changed = 0;

  for (const item of dueItems) {
    if (fetched >= maxRequests) break;
    const url = item.targetUrl;
    if (url === null) continue;

    let host: string;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (refusedHosts.has(host)) continue;

    fetched += 1;
    const prevState = nextOfficesState[item.office.id];
    const answer = await readInMemory(
      ctx.fetcher,
      {
        url,
        class: 'adapter',
        method: 'GET',
        state: item.office.state,
        purpose: `filing-office-watch:${item.office.id}`,
      },
      PAGE_MAX_BYTES,
    );

    if (answer.kind !== 'read') {
      const statusKind =
        answer.kind === 'challenge'
          ? 'challenge'
          : answer.kind === 'disallowed'
            ? 'disallowed'
            : answer.kind === 'error' && (answer.status === 403 || answer.status === 429)
              ? 'refused'
              : 'fetch_failed';
      if (statusKind === 'challenge' || statusKind === 'refused' || statusKind === 'disallowed') {
        refusedHosts.add(host);
      }
      nextOfficesState[item.office.id] = {
        last_checked_at: ctx.now.toISOString(),
        last_checked_on: item.localDay,
        last_section_sha256: prevState?.last_section_sha256 ?? null,
        last_new_candidate_on:
          prevState?.last_new_candidate_on ?? item.office.last_new_candidate_on,
        candidate_count: prevState?.candidate_count ?? 0,
        explicit_no_candidates: prevState?.explicit_no_candidates ?? false,
        last_status: statusKind,
      };
      continue;
    }

    if (isParkedLanderResponse(200, answer.bytes)) {
      nextOfficesState[item.office.id] = {
        last_checked_at: ctx.now.toISOString(),
        last_checked_on: item.localDay,
        last_section_sha256: prevState?.last_section_sha256 ?? null,
        last_new_candidate_on:
          prevState?.last_new_candidate_on ?? item.office.last_new_candidate_on,
        candidate_count: prevState?.candidate_count ?? 0,
        explicit_no_candidates: prevState?.explicit_no_candidates ?? false,
        last_status: 'parked_lander',
      };
      continue;
    }

    const head = new TextDecoder('latin1').decode(answer.bytes.subarray(0, 16)).trimStart();
    const isPdf = head.startsWith('%PDF-');
    const currentText = isPdf
      ? await extractCandidatePdfText(answer.bytes)
      : new TextDecoder('utf-8').decode(answer.bytes);

    // For unproven offices, run the filing-page finder to reject job portals before routing.
    if (!item.office.proven && !isPdf) {
      const inspected = inspectFilingOfficePages([{ kind: 'candidate', url, html: currentText }]);
      if (inspected.evaluations.some((ev) => ev.rejectedReason === 'job_portal')) {
        rejectedJobPortals.push(item.office.id);
        nextOfficesState[item.office.id] = {
          last_checked_at: ctx.now.toISOString(),
          last_checked_on: item.localDay,
          last_section_sha256: prevState?.last_section_sha256 ?? null,
          last_new_candidate_on:
            prevState?.last_new_candidate_on ?? item.office.last_new_candidate_on,
          candidate_count: prevState?.candidate_count ?? 0,
          explicit_no_candidates: prevState?.explicit_no_candidates ?? false,
          last_status: 'job_portal',
        };
        continue;
      }
    }

    const prevTextBytes = await ctx.bucket.getBytes(officeWatchTextKey(item.office.id));
    const prevBody = prevTextBytes !== null ? new TextDecoder('utf-8').decode(prevTextBytes) : null;
    const diff = compareCandidateListSections(prevBody, currentText);

    if (!ctx.bucket.dryRun && diff.changed) {
      await ctx.bucket.putBytes(
        officeWatchTextKey(item.office.id),
        Buffer.from(diff.sectionText, 'utf8'),
        'text/plain; charset=utf-8',
      );
    }

    if (!diff.changed) {
      nextOfficesState[item.office.id] = {
        last_checked_at: ctx.now.toISOString(),
        last_checked_on: item.localDay,
        last_section_sha256: diff.currentSha256,
        last_new_candidate_on:
          prevState?.last_new_candidate_on ?? item.office.last_new_candidate_on,
        candidate_count: prevState?.candidate_count ?? 0,
        explicit_no_candidates: prevState?.explicit_no_candidates ?? false,
        last_status: 'unchanged',
      };
      continue;
    }

    changed += 1;
    const eventKind: DiscoveryEventKind = prevBody === null ? 'new' : 'changed';
    const pointerId = snapshotPointerId({
      state: item.office.state,
      site_key: `filing-office:${item.office.id}`,
      url,
      page_kind: 'candidate_list_page',
      event_kind: eventKind,
      day: ctx.today,
      change_sha256: diff.currentSha256,
      text_sha256: diff.currentSha256,
    });
    const pointer = WatchedSnapshotPointerSchema.parse({
      pointer_id: pointerId,
      state: item.office.state,
      site_key: `filing-office:${item.office.id}`,
      category: 'election_authority',
      page_kind: 'candidate_list_page',
      event_kind: eventKind,
      host,
      url,
      day: ctx.today,
      observed_at: ctx.now.toISOString(),
      previous_checked_at: prevState?.last_checked_at ?? null,
      previous_change_sha256: prevState?.last_section_sha256 ?? null,
      change_sha256: diff.currentSha256,
      text_sha256: diff.currentSha256,
      text_cache_key: bucketKeys.textCache(diff.currentSha256),
      is_baseline: eventKind === 'new',
      is_disappearance: false,
    });
    allPointers.push(pointer);
    const stateList = pointersByState.get(item.office.state) ?? [];
    stateList.push(pointer);
    pointersByState.set(item.office.state, stateList);

    let parse = parseCache.get(item.office.state);
    if (parse === undefined) {
      parse = await loadParseContext(ctx, item.office.state, ctx.today);
      parseCache.set(item.office.state, parse);
    }
    const routed = await routeChangedCandidateListPage({
      pointer,
      currentBody: currentText,
      previousBody: prevBody,
      parse,
      electionDate: item.window.electionDate,
      jurisdictionKey: item.office.jurisdiction_key,
    });
    for (const cand of routed.accepted) {
      acceptedCandidates.push({
        ...cand,
        officeId: item.office.id,
        state: item.office.state,
      });
    }

    const nextCandidateCount =
      routed.accepted.length > 0 ? routed.accepted.length : (prevState?.candidate_count ?? 0);
    const nextNewCandidateOn =
      routed.accepted.length > 0
        ? item.localDay
        : (prevState?.last_new_candidate_on ?? item.office.last_new_candidate_on);

    nextOfficesState[item.office.id] = {
      last_checked_at: ctx.now.toISOString(),
      last_checked_on: item.localDay,
      last_section_sha256: diff.currentSha256,
      last_new_candidate_on: nextNewCandidateOn,
      candidate_count: nextCandidateCount,
      explicit_no_candidates: routed.explicitNoCandidateContests.length > 0,
      last_status: 'ok',
    };
  }

  let pointersWritten = 0;
  if (!ctx.bucket.dryRun) {
    for (const [state, list] of pointersByState) {
      const wrote = await writeWatchedSnapshotPointers(ctx.bucket, state, ctx.today, list);
      pointersWritten += wrote.added;
    }
    await ctx.bucket.putJson(
      OFFICE_WATCH_STATE_KEY,
      FilingOfficeWatchStateFileSchema.parse({
        version: 1,
        updated_at: ctx.now.toISOString(),
        offices: nextOfficesState,
      }),
      FilingOfficeWatchStateFileSchema,
    );
  }

  // Evaluate the 3 filing-office alarms + 48-hour open-window no-read alarm.
  const alarmChecks: FilingOfficeWatchCheck[] = [];
  const stale48hOfficeIds: string[] = [];
  const staleCutoffMs = ctx.now.getTime() - OPEN_WINDOW_NO_READ_ALARM_HOURS * 3_600_000;

  for (const item of openItems) {
    const stateRec = nextOfficesState[item.office.id];
    alarmChecks.push({
      office: item.office,
      window: item.window,
      candidateCount: stateRec?.candidate_count ?? 0,
      explicitNoCandidates: stateRec?.explicit_no_candidates ?? false,
      lastNewCandidateOn: stateRec?.last_new_candidate_on ?? item.office.last_new_candidate_on,
    });
    const lastReadIso =
      stateRec?.last_checked_at ??
      (item.office.last_checked_on !== null
        ? `${item.office.last_checked_on}T00:00:00.000Z`
        : null);
    if (lastReadIso === null || Date.parse(lastReadIso) < staleCutoffMs) {
      stale48hOfficeIds.push(item.office.id);
    }
  }

  const { alarms } = evaluateFilingOfficeAlarms(alarmChecks, ctx.today);
  const unaddressedOffices = officesWithoutAddressReport(offices, windowsByOfficeId);

  ctx.log.info('filings.office_book_watch', {
    officesLoaded: offices.length,
    openWindowOffices: openItems.length,
    dueOffices: dueItems.length,
    fetched,
    changed,
    pointersWritten,
    acceptedCandidates: acceptedCandidates.length,
    alarms: alarms.length,
    stale48hAlarms: stale48hOfficeIds.length,
    unaddressedOffices: unaddressedOffices.length,
    rejectedJobPortals: rejectedJobPortals.length,
  });

  return {
    officesLoaded: offices.length,
    openWindowOffices: openItems.length,
    dueOffices: dueItems.length,
    fetched,
    changed,
    pointersWritten,
    acceptedCandidates,
    pointers: allPointers,
    alarms,
    stale48hOfficeIds: stale48hOfficeIds.sort(byText),
    unaddressedOffices,
    rejectedJobPortals: rejectedJobPortals.sort(byText),
  };
}
