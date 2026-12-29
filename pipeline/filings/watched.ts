// Watched registration and candidate pages: reads the daily crawl's change events for candidate
// lists, finance portals, and election notices. Public reports (`watchedRegistrationChanges`) carry
// only the host and day (never the URL path), while internal snapshot pointers
// (`watchedRegistrationSnapshots` and `resolvePublicPageChanges`) preserve the exact site,
// document URL, content hashes, and text-cache pointer so per-race extraction fans out to every
// dependent office without leaking URL paths into public reports.
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import { z } from 'zod';
import { CRAWL_CATEGORIES, readChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent, CrawlCategory, WatchedPageKind } from '../crawl/change-events.ts';
import { allCrawlStates } from '../crawl/daily.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext, StateCode } from '../lib/runner.ts';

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
