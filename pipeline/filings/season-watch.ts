// Executable season-watch exception scheduler, authority-scoped calendar gap detection, and
// midnight-spanning ordered change feeder for per-race watched page fan-out.
//
// 1. Schedules `isSeasonWatchDue` checks (including post-close follow-up dates outside ordinary
//    7-day grace windows) in each filing authority's civil time zone.
// 2. Detects calendar gaps strictly by `(authority, office, electionKind, date)` — with separate
//    general, runoff, and remainder-term contest links — so another jurisdiction's election on the
//    same day in the same state never hides a missing-place warning.
// 3. Feeds ordered, underlying registration/page change events across UTC midnight with a durable
//    cursor and overlap window directly into `fanOutWatchedPageChanges`, preserving every distinct
//    same-day and midnight-spanning revision rather than collapsing to one summary per URL/day.
import {
  ElectionKindSchema,
  IsoDateSchema,
  IsoInstantSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type { ElectionKind } from '@citizenrun/shared';
import { z } from 'zod';
import { readChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import { allCrawlStates } from '../crawl/daily.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadSeasonFilings } from '../lib/data-files.ts';
import type { SeasonFilingEntry } from '../lib/data-files.ts';
import {
  evaluatePaCountyNoticeAlarms,
  readPaLycomingOfficesNotice,
} from '../sources/pa-lycoming-offices-notice.ts';
export { evaluatePaCountyNoticeAlarms, readPaLycomingOfficesNotice };
import type { RunContext, StateCode } from '../lib/runner.ts';
import { loadTimezoneRegister } from '../lib/timezones.ts';
import type { OfficeCoverageRecord } from './office-coverage.ts';
import { fanOutWatchedPageChanges } from './registration-events.ts';
import type {
  FanOutWatchedPagesResult,
  PerRaceExtractionWorkItem,
  WatchedSiteScopeBinding,
} from './registration-events.ts';
import {
  WATCHED_DISCOVERY_PAGE_KINDS,
  buildWatchedSnapshotPointer,
  readWatchedSnapshotPointers,
} from './watched.ts';
import type { WatchedSnapshotPointer } from './watched.ts';
import {
  isOpen,
  isSeasonWatchDue,
  localDate,
  resolveAuthorityZone,
  windowsFromSeasonFilings,
} from './windows.ts';
import type { ZoneResolver } from './windows.ts';

const SEASON_WATCH_RECEIPT_PREFIX = 'pipeline-state/filings/season-watch/';
const ORDERED_CHANGES_CURSOR_KEY = 'pipeline-state/filings/watched-changes-cursor.json';
const DEFAULT_OVERLAP_MINUTES = 15;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

// ---------------------------------------------------------------------------------------------
// 1. Scheduled caller for `isSeasonWatchDue` (including follow-ups outside ordinary grace)

export type SeasonWatchDueKind = 'hourly_watch' | 'follow_up_exception' | 'ordinary_window';

export const SeasonWatchDispatchSchema = z.strictObject({
  entry_id: z.string().min(1).max(120),
  state: StateCodeSchema,
  authority: z.string().min(1).max(160),
  place: z.string().min(1).max(200),
  readers: z.array(z.string().min(1).max(100)),
  due_kind: z.enum(['hourly_watch', 'follow_up_exception', 'ordinary_window']),
  outside_ordinary_grace: z.boolean(),
  local_date: IsoDateSchema,
  timezone: z.string().min(1).max(80),
  closes_on: IsoDateSchema,
  election_date: IsoDateSchema.nullable(),
  list_url: z.string().min(1).max(500),
  watch_signal: z.string().min(1).max(500),
});
export type SeasonWatchDispatch = z.infer<typeof SeasonWatchDispatchSchema>;

export const SeasonWatchRunReceiptSchema = z.strictObject({
  version: z.literal(1),
  evaluated_at: IsoInstantSchema,
  dispatches: z.array(SeasonWatchDispatchSchema),
});
export type SeasonWatchRunReceipt = z.infer<typeof SeasonWatchRunReceiptSchema>;

/** `pipeline-state/filings/season-watch/<YYYY-MM-DD>.json`. */
export function seasonWatchReceiptKey(day: string): string {
  return `${SEASON_WATCH_RECEIPT_PREFIX}${IsoDateSchema.parse(day)}.json`;
}

/**
 * Pure: evaluates every season-table entry at `now` using `isSeasonWatchDue` and `isOpen` in the
 * filing authority's civil time zone. Explicitly triggers scheduled follow-up exceptions even when
 * the follow-up date falls outside the ordinary 7-day post-close grace period.
 */
export function evaluateSeasonWatchSchedule(input: {
  readonly entries: readonly SeasonFilingEntry[];
  readonly now: Date;
  readonly zoneOf: ZoneResolver;
  readonly states?: readonly string[] | null;
}): SeasonWatchDispatch[] {
  const inScope = (state: string): boolean =>
    input.states === undefined || input.states === null || input.states.includes(state);

  const dispatches: SeasonWatchDispatch[] = [];
  for (const entry of input.entries) {
    if (!inScope(entry.state)) {
      continue;
    }
    const timezone = input.zoneOf(entry.state, entry.jurisdiction_key) ?? 'America/New_York';
    const day = localDate(input.now, timezone);
    const window = windowsFromSeasonFilings([entry])[0];
    const inOrdinaryWindow = window !== undefined && isOpen(window, day);
    const seasonDue = isSeasonWatchDue(entry, input.now, timezone);

    if (!seasonDue && !inOrdinaryWindow) {
      continue;
    }

    const inHourlyRange = entry.hourly_watch_from <= day && day <= entry.hourly_watch_to;
    const isFollowUp = entry.follow_up_dates.includes(day);
    const dueKind: SeasonWatchDueKind = isFollowUp
      ? 'follow_up_exception'
      : inHourlyRange
        ? 'hourly_watch'
        : 'ordinary_window';

    dispatches.push(
      SeasonWatchDispatchSchema.parse({
        entry_id: entry.id,
        state: entry.state,
        authority: entry.jurisdiction_key ?? `state:${entry.state}`,
        place: entry.place,
        readers: [...entry.readers],
        due_kind: dueKind,
        outside_ordinary_grace: isFollowUp && !inOrdinaryWindow,
        local_date: day,
        timezone,
        closes_on: entry.closes_on,
        election_date: entry.election_date,
        list_url: entry.list_url,
        watch_signal: entry.watch_signal,
      }),
    );
  }

  return dispatches.sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.authority, b.authority) ||
      byteOrder(a.entry_id, b.entry_id),
  );
}

/**
 * Scheduled runner for `data/filings/season-2027.yaml` exceptions: evaluates due watches via
 * `isSeasonWatchDue` and persists a receipt under `pipeline-state/filings/season-watch/`.
 */
export async function runSeasonWatchChecks(
  ctx: RunContext,
  opts: {
    readonly entries?: readonly SeasonFilingEntry[];
    readonly zoneOf?: ZoneResolver;
    readonly states?: readonly string[] | null;
  } = {},
): Promise<SeasonWatchRunReceipt> {
  const entries = opts.entries ?? (await loadSeasonFilings());
  let zoneOf = opts.zoneOf;
  if (zoneOf === undefined) {
    const register = await loadTimezoneRegister();
    zoneOf = (state, jurisdictionKey = null) =>
      resolveAuthorityZone(register, state, jurisdictionKey);
  }
  const dispatches = evaluateSeasonWatchSchedule({
    entries,
    now: ctx.now,
    zoneOf,
    ...(opts.states !== undefined ? { states: opts.states } : {}),
  });
  const receipt = SeasonWatchRunReceiptSchema.parse({
    version: 1,
    evaluated_at: ctx.now.toISOString(),
    dispatches,
  });
  if (!ctx.bucket.dryRun) {
    await ctx.bucket.putJson(
      seasonWatchReceiptKey(ctx.today),
      receipt,
      SeasonWatchRunReceiptSchema,
    );
  }
  ctx.log.info('filings.season_watch_done', {
    due: dispatches.length,
    followUpExceptions: dispatches.filter((d) => d.due_kind === 'follow_up_exception').length,
    outsideGrace: dispatches.filter((d) => d.outside_ordinary_grace).length,
  });
  return receipt;
}

// ---------------------------------------------------------------------------------------------
// 2. Authority-scoped calendar gap detection: (authority, office, electionKind, date)

export const CalendarLinkRoleSchema = z.enum([
  'election_date',
  'general_date',
  'runoff_date',
  'remainder_term_date',
]);
export type CalendarLinkRole = z.infer<typeof CalendarLinkRoleSchema>;

export type SeasonCalendarElectionKind = ElectionKind | 'runoff';

/** Authority-scoped season expectation including separate general, runoff, and remainder-term links. */
export type AuthoritySeasonExpectation = {
  readonly id: string;
  readonly state: string;
  readonly authority: string;
  readonly place: string;
  readonly office: string;
  readonly electionKind: SeasonCalendarElectionKind;
  readonly electionDate: string | null;
  readonly generalDate?: string | null;
  readonly runoffDate?: string | null;
  readonly remainderTermDate?: string | null;
};

/** One modeled contest in the calendar, strictly scoped by authority, office, kind, and date. */
export type AuthorityCalendarContest = {
  readonly state: string;
  readonly authority: string;
  readonly office: string;
  readonly electionKind: SeasonCalendarElectionKind;
  readonly electionDate: string;
  readonly termKind?: 'regular' | 'remainder' | null;
};

export type AuthoritySeasonCalendarGap = {
  readonly id: string;
  readonly state: string;
  readonly authority: string;
  readonly place: string;
  readonly office: string;
  readonly electionKind: SeasonCalendarElectionKind;
  readonly electionDate: string;
  readonly role: CalendarLinkRole;
};

/** Converts a committed `SeasonFilingEntry` into an authority-scoped calendar expectation. */
export function expectationFromSeasonEntry(
  entry: SeasonFilingEntry,
  opts: {
    readonly office?: string;
    readonly runoffDate?: string | null;
    readonly remainderTermDate?: string | null;
  } = {},
): AuthoritySeasonExpectation {
  return {
    id: entry.id,
    state: entry.state,
    authority: entry.jurisdiction_key ?? `state:${entry.state}`,
    place: entry.place,
    office: opts.office ?? entry.offices_summary,
    electionKind: ElectionKindSchema.parse(entry.election_kind),
    electionDate: entry.election_date,
    generalDate: entry.general_date,
    runoffDate: opts.runoffDate ?? null,
    remainderTermDate: opts.remainderTermDate ?? null,
  };
}

/**
 * Detects calendar gaps strictly by `(authority, office, electionKind, date)` (plus term kind for
 * remainder-term links). Another jurisdiction in the same state holding an election on the same
 * date NEVER erases a missing-place warning.
 */
export function findAuthorityScopedCalendarGaps(
  expectations: readonly AuthoritySeasonExpectation[],
  calendar: readonly AuthorityCalendarContest[],
): AuthoritySeasonCalendarGap[] {
  const hasMatch = (query: {
    readonly authority: string;
    readonly office: string;
    readonly electionKind: SeasonCalendarElectionKind;
    readonly electionDate: string;
    readonly requireRemainderTerm?: boolean;
  }): boolean =>
    calendar.some(
      (item) =>
        item.authority === query.authority &&
        item.office === query.office &&
        item.electionKind === query.electionKind &&
        item.electionDate === query.electionDate &&
        (query.requireRemainderTerm === true ? item.termKind === 'remainder' : true),
    );

  const gaps: AuthoritySeasonCalendarGap[] = [];
  for (const exp of expectations) {
    if (
      exp.electionDate !== null &&
      !hasMatch({
        authority: exp.authority,
        office: exp.office,
        electionKind: exp.electionKind,
        electionDate: exp.electionDate,
      })
    ) {
      gaps.push({
        id: exp.id,
        state: exp.state,
        authority: exp.authority,
        place: exp.place,
        office: exp.office,
        electionKind: exp.electionKind,
        electionDate: exp.electionDate,
        role: 'election_date',
      });
    }

    if (
      exp.generalDate !== undefined &&
      exp.generalDate !== null &&
      !hasMatch({
        authority: exp.authority,
        office: exp.office,
        electionKind: 'general',
        electionDate: exp.generalDate,
      })
    ) {
      gaps.push({
        id: exp.id,
        state: exp.state,
        authority: exp.authority,
        place: exp.place,
        office: exp.office,
        electionKind: 'general',
        electionDate: exp.generalDate,
        role: 'general_date',
      });
    }

    if (
      exp.runoffDate !== undefined &&
      exp.runoffDate !== null &&
      !hasMatch({
        authority: exp.authority,
        office: exp.office,
        electionKind: 'runoff',
        electionDate: exp.runoffDate,
      })
    ) {
      gaps.push({
        id: exp.id,
        state: exp.state,
        authority: exp.authority,
        place: exp.place,
        office: exp.office,
        electionKind: 'runoff',
        electionDate: exp.runoffDate,
        role: 'runoff_date',
      });
    }

    if (
      exp.remainderTermDate !== undefined &&
      exp.remainderTermDate !== null &&
      !hasMatch({
        authority: exp.authority,
        office: exp.office,
        electionKind: 'special',
        electionDate: exp.remainderTermDate,
        requireRemainderTerm: true,
      })
    ) {
      gaps.push({
        id: exp.id,
        state: exp.state,
        authority: exp.authority,
        place: exp.place,
        office: exp.office,
        electionKind: 'special',
        electionDate: exp.remainderTermDate,
        role: 'remainder_term_date',
      });
    }
  }

  return gaps.sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.authority, b.authority) ||
      byteOrder(a.electionDate, b.electionDate) ||
      byteOrder(a.id, b.id) ||
      byteOrder(a.role, b.role),
  );
}

// ---------------------------------------------------------------------------------------------
// 3. Midnight-spanning ordered change feeder into `fanOutWatchedPageChanges`

export const OrderedChangeCursorSchema = z.strictObject({
  version: z.literal(1),
  last_observed_at: IsoInstantSchema,
  overlap_minutes: z.int().min(0).max(1440),
  processed_pointer_ids: z.array(z.string().min(1).max(128)),
  updated_at: IsoInstantSchema,
});
export type OrderedChangeCursor = z.infer<typeof OrderedChangeCursorSchema>;

/** `pipeline-state/filings/watched-changes-cursor.json`. */
export function orderedChangesCursorKey(): string {
  return ORDERED_CHANGES_CURSOR_KEY;
}

/** Reads the durable ordered-change cursor from the bucket, or null when absent. */
export async function readOrderedChangeCursor(
  bucket: DataBucket,
): Promise<OrderedChangeCursor | null> {
  return bucket.readIndexFile(orderedChangesCursorKey(), OrderedChangeCursorSchema);
}

/** Writes the durable ordered-change cursor to the bucket. */
export async function writeOrderedChangeCursor(
  bucket: DataBucket,
  cursor: OrderedChangeCursor,
): Promise<void> {
  await bucket.putJson(
    orderedChangesCursorKey(),
    OrderedChangeCursorSchema.parse(cursor),
    OrderedChangeCursorSchema,
  );
}

/**
 * Selects ordered underlying registration/candidate/notice change events since a durable cursor
 * (with configurable overlap window to catch midnight-spanning and late-arriving changes),
 * preserving every distinct content revision on the same URL and UTC day rather than collapsing
 * to a UTC-day summary.
 */
export function selectOrderedWatchedChanges(input: {
  readonly events: readonly ChangeEvent[];
  readonly cursor: OrderedChangeCursor | null;
  readonly now: Date;
  readonly overlapMinutes?: number;
  readonly includeBaselines?: boolean;
}): {
  readonly pointers: readonly WatchedSnapshotPointer[];
  readonly nextCursor: OrderedChangeCursor;
  readonly skippedAlreadyProcessed: number;
} {
  const overlapMinutes =
    input.overlapMinutes ?? input.cursor?.overlap_minutes ?? DEFAULT_OVERLAP_MINUTES;
  const includeBaselines = input.includeBaselines ?? true;
  const windowStartMs =
    input.cursor === null
      ? Number.NEGATIVE_INFINITY
      : Date.parse(input.cursor.last_observed_at) - overlapMinutes * MINUTE_MS;

  const alreadyProcessed = new Set(input.cursor?.processed_pointer_ids ?? []);
  const selectedById = new Map<string, WatchedSnapshotPointer>();
  let skippedAlreadyProcessed = 0;

  for (const event of input.events) {
    const observedMs = Date.parse(event.observed_at);
    if (Number.isNaN(observedMs) || observedMs < windowStartMs) {
      continue;
    }
    const pointer = buildWatchedSnapshotPointer(event, {
      pageKinds: WATCHED_DISCOVERY_PAGE_KINDS,
      includeBaselines,
    });
    if (pointer === null) {
      continue;
    }
    if (alreadyProcessed.has(pointer.pointer_id)) {
      skippedAlreadyProcessed += 1;
      continue;
    }
    const seen = selectedById.get(pointer.pointer_id);
    if (seen === undefined || pointer.observed_at < seen.observed_at) {
      selectedById.set(pointer.pointer_id, pointer);
    }
  }

  // Chronological order across midnight so addition -> correction -> withdrawal order is preserved.
  const pointers = [...selectedById.values()].sort(
    (a, b) =>
      byteOrder(a.observed_at, b.observed_at) ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.url, b.url) ||
      byteOrder(a.pointer_id, b.pointer_id),
  );

  const maxObservedAt = pointers.reduce<string>(
    (latest, p) => (p.observed_at > latest ? p.observed_at : latest),
    input.cursor?.last_observed_at ?? input.now.toISOString(),
  );

  const retainedProcessedIds = new Set<string>(alreadyProcessed);
  for (const p of pointers) {
    retainedProcessedIds.add(p.pointer_id);
  }

  const nextCursor = OrderedChangeCursorSchema.parse({
    version: 1,
    last_observed_at: maxObservedAt,
    overlap_minutes: overlapMinutes,
    processed_pointer_ids: [...retainedProcessedIds].sort(byteOrder),
    updated_at: input.now.toISOString(),
  });

  return { pointers, nextCursor, skippedAlreadyProcessed };
}

/**
 * Feeds ordered midnight-spanning underlying change events (never collapsed UTC-day summaries)
 * through the durable cursor into `fanOutWatchedPageChanges`, preserving every distinct revision
 * and every covered contest on shared county/state URLs.
 */
export function fanOutOrderedWatchedChanges(input: {
  readonly events: readonly ChangeEvent[];
  readonly cursor: OrderedChangeCursor | null;
  readonly now: Date;
  readonly coverageRecords: readonly OfficeCoverageRecord[];
  readonly siteScopes?: readonly WatchedSiteScopeBinding[];
  readonly existingWork?: readonly PerRaceExtractionWorkItem[];
  readonly overlapMinutes?: number;
  readonly includeBaselines?: boolean;
}): {
  readonly orderedPointers: readonly WatchedSnapshotPointer[];
  readonly fanOut: FanOutWatchedPagesResult;
  readonly nextCursor: OrderedChangeCursor;
  readonly skippedAlreadyProcessed: number;
} {
  const selected = selectOrderedWatchedChanges({
    events: input.events,
    cursor: input.cursor,
    now: input.now,
    ...(input.overlapMinutes !== undefined ? { overlapMinutes: input.overlapMinutes } : {}),
    ...(input.includeBaselines !== undefined ? { includeBaselines: input.includeBaselines } : {}),
  });

  const fanOut = fanOutWatchedPageChanges({
    now: input.now.toISOString(),
    snapshots: selected.pointers,
    coverageRecords: input.coverageRecords,
    ...(input.siteScopes !== undefined ? { siteScopes: input.siteScopes } : {}),
    ...(input.existingWork !== undefined ? { existingWork: input.existingWork } : {}),
  });

  return {
    orderedPointers: selected.pointers,
    fanOut,
    nextCursor: selected.nextCursor,
    skippedAlreadyProcessed: selected.skippedAlreadyProcessed,
  };
}

/**
 * Reads raw underlying crawl change events from the bucket spanning the durable cursor (including
 * the prior UTC day whenever overlap crosses midnight) and fans them out into per-race work items.
 */
export async function runOrderedWatchedChangesFanOut(
  ctx: RunContext,
  input: {
    readonly coverageRecords: readonly OfficeCoverageRecord[];
    readonly siteScopes?: readonly WatchedSiteScopeBinding[];
    readonly existingWork?: readonly PerRaceExtractionWorkItem[];
    readonly states?: readonly StateCode[];
    readonly overlapMinutes?: number;
  },
): Promise<{
  readonly orderedPointers: readonly WatchedSnapshotPointer[];
  readonly fanOut: FanOutWatchedPagesResult;
  readonly nextCursor: OrderedChangeCursor;
}> {
  const cursor = await readOrderedChangeCursor(ctx.bucket);
  const overlapMinutes = input.overlapMinutes ?? cursor?.overlap_minutes ?? DEFAULT_OVERLAP_MINUTES;
  const sinceMs =
    cursor === null
      ? Date.parse(`${ctx.today}T00:00:00.000Z`) - DAY_MS
      : Date.parse(cursor.last_observed_at) - overlapMinutes * MINUTE_MS;
  const sinceDay = new Date(sinceMs).toISOString().slice(0, 10);

  const states = input.states ?? allCrawlStates();
  const events: ChangeEvent[] = [];
  const storedPointerEvents: WatchedSnapshotPointer[] = [];
  const cursorProcessed = new Set(cursor?.processed_pointer_ids ?? []);
  const daysToCheck = sinceDay === ctx.today ? [ctx.today] : [sinceDay, ctx.today];
  for (const state of states) {
    for await (const event of readChangeEvents(ctx, state, sinceDay)) {
      events.push(event);
    }
    for (const day of daysToCheck) {
      const idx = await readWatchedSnapshotPointers(ctx.bucket, state, day);
      for (const pointer of idx.pointers) {
        if (!cursorProcessed.has(pointer.pointer_id)) {
          storedPointerEvents.push(pointer);
        }
      }
    }
  }

  const result = fanOutOrderedWatchedChanges({
    events,
    cursor,
    now: ctx.now,
    coverageRecords: input.coverageRecords,
    overlapMinutes,
    ...(input.siteScopes !== undefined ? { siteScopes: input.siteScopes } : {}),
    ...(input.existingWork !== undefined ? { existingWork: input.existingWork } : {}),
  });

  if (storedPointerEvents.length === 0) {
    if (!ctx.bucket.dryRun) {
      await writeOrderedChangeCursor(ctx.bucket, result.nextCursor);
    }
    return {
      orderedPointers: result.orderedPointers,
      fanOut: result.fanOut,
      nextCursor: result.nextCursor,
    };
  }

  const mergedById = new Map<string, WatchedSnapshotPointer>();
  for (const p of result.orderedPointers) mergedById.set(p.pointer_id, p);
  for (const p of storedPointerEvents) {
    if (!mergedById.has(p.pointer_id)) mergedById.set(p.pointer_id, p);
  }
  const mergedPointers = [...mergedById.values()].sort(
    (a, b) =>
      byteOrder(a.observed_at, b.observed_at) ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.url, b.url) ||
      byteOrder(a.pointer_id, b.pointer_id),
  );
  const mergedFanOut = fanOutWatchedPageChanges({
    now: ctx.now.toISOString(),
    snapshots: mergedPointers,
    coverageRecords: input.coverageRecords,
    ...(input.siteScopes !== undefined ? { siteScopes: input.siteScopes } : {}),
    ...(input.existingWork !== undefined ? { existingWork: input.existingWork } : {}),
  });
  const nextProcessed = new Set(result.nextCursor.processed_pointer_ids);
  let latestObserved = result.nextCursor.last_observed_at;
  for (const p of mergedPointers) {
    nextProcessed.add(p.pointer_id);
    if (p.observed_at > latestObserved) latestObserved = p.observed_at;
  }
  const mergedCursor = OrderedChangeCursorSchema.parse({
    ...result.nextCursor,
    last_observed_at: latestObserved,
    processed_pointer_ids: [...nextProcessed].sort(byteOrder),
  });

  if (!ctx.bucket.dryRun) {
    await writeOrderedChangeCursor(ctx.bucket, mergedCursor);
  }

  return {
    orderedPointers: mergedPointers,
    fanOut: mergedFanOut,
    nextCursor: mergedCursor,
  };
}
