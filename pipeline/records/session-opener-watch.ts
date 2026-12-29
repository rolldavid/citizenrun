// Nightly 2027 legislature session opener watch: queries each state's 2027 session address once
// per night through 2027-02-02, records `opened` vs `not_opened` (verifying 2027 content so
// carried-over prior-year pages do not fool the watch), and raises an alarm whenever a state's
// scheduled opening day has passed and its 2027 address still does not answer with 2027 content.
import { IsoDateSchema, IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { writeRecordsState } from './io.ts';
import { SESSION_CALENDAR_2027 } from './session-calendar.ts';
import type { SessionCalendarEntry } from './session-calendar.ts';

/** Nightly watch runs automatically through this date (Alabama's regular session opener). */
export const SESSION_OPENER_WATCH_UNTIL = '2027-02-02';

/** Persisted watch state in bucket storage. */
export const SESSION_OPENER_WATCH_KEY = `${RECORDS_PREFIXES.state}session-opener-watch.json`;

export const SessionOpenerStatusSchema = z.enum(['opened', 'not_opened']);
export type SessionOpenerStatus = z.infer<typeof SessionOpenerStatusSchema>;

export const SessionOpenerReasonSchema = z.enum([
  'already_opened',
  'year_marker_found',
  'stale_prior_year_only',
  'empty_body',
  'http_error',
  'fetch_refused',
  'fetch_failed',
]);
export type SessionOpenerReason = z.infer<typeof SessionOpenerReasonSchema>;

export const SessionOpenerEntryStateSchema = z.strictObject({
  state: StateCodeSchema,
  first_day: IsoDateSchema,
  url: z.string().min(1).max(2000),
  status: SessionOpenerStatusSchema,
  reason: SessionOpenerReasonSchema,
  opened_at: IsoDateSchema.nullable(),
  checked_at: IsoInstantSchema,
  alarm: z.boolean(),
});
export type SessionOpenerEntryState = z.infer<typeof SessionOpenerEntryStateSchema>;

export const SessionOpenerWatchStateSchema = z.strictObject({
  updated_at: IsoInstantSchema,
  watch_until: IsoDateSchema,
  states: z.record(StateCodeSchema, SessionOpenerEntryStateSchema),
});
export type SessionOpenerWatchState = z.infer<typeof SessionOpenerWatchStateSchema>;

export type SessionOpenerCheckResult = {
  readonly state: string;
  readonly firstDay: string;
  readonly url: string;
  readonly status: SessionOpenerStatus;
  readonly reason: SessionOpenerReason;
  readonly openedAt: string | null;
  readonly alarm: boolean;
};

export type SessionOpenerWatchReport = {
  readonly today: string;
  readonly watchUntil: string;
  readonly active: boolean;
  readonly entries: readonly SessionOpenerCheckResult[];
  readonly openedCount: number;
  readonly notOpenedCount: number;
  readonly alarms: readonly SessionOpenerCheckResult[];
  readonly alarm: boolean;
};

const PRIOR_YEAR_RE = /\b(2025|2026)\b/u;

/** True when a JSON/RSS/HTML body carries no substantive items (empty array/object or itemless feed). */
function isEmptyPayload(body: string, contentType: string): boolean {
  const trimmed = body.trim();
  if (trimmed === '') return true;
  if (contentType.includes('json') || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed) && parsed.length === 0) return true;
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        !Array.isArray(parsed) &&
        Object.keys(parsed).length === 0
      ) {
        return true;
      }
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'value' in parsed &&
        Array.isArray((parsed as { value?: unknown }).value) &&
        (parsed as { value: unknown[] }).value.length === 0
      ) {
        return true;
      }
    } catch {
      // Not valid JSON; fall through to text checks.
    }
  }
  if (
    (contentType.includes('xml') || contentType.includes('rss') || trimmed.startsWith('<?xml')) &&
    /<(rss|feed)\b/iu.test(trimmed) &&
    !/<(item|entry)\b/iu.test(trimmed)
  ) {
    return true;
  }
  return false;
}

/**
 * Classifies a 200 OK body for a state's 2027 session watch URL.
 * Rejects empty bodies and pages that only display 2025/2026 content with no 2027/session marker
 * (a common failure mode where a portal serves last year's page before switching over).
 */
export function classifySessionOpenerBody(
  body: string,
  contentType: string,
  entry: Pick<SessionCalendarEntry, 'sessionMarkers'>,
): { readonly status: SessionOpenerStatus; readonly reason: SessionOpenerReason } {
  if (isEmptyPayload(body, contentType)) {
    return { status: 'not_opened', reason: 'empty_body' };
  }
  const lower = body.toLowerCase();
  const markers = entry.sessionMarkers.length > 0 ? entry.sessionMarkers : ['2027'];
  const hasMarker = markers.some((marker) => {
    const token = marker.trim().toLowerCase();
    if (token === '') return false;
    if (/^\d{4}$/u.test(token)) {
      return new RegExp(`(?<!\\d)${token}(?!\\d)`, 'u').test(lower);
    }
    return lower.includes(token);
  });
  if (hasMarker) {
    return { status: 'opened', reason: 'year_marker_found' };
  }
  if (PRIOR_YEAR_RE.test(body)) {
    return { status: 'not_opened', reason: 'stale_prior_year_only' };
  }
  return { status: 'not_opened', reason: 'empty_body' };
}

/** Reads the saved opener watch state, or null when absent or unreadable. */
export async function readSessionOpenerWatchState(
  ctx: RunContext,
): Promise<SessionOpenerWatchState | null> {
  try {
    return await ctx.bucket.getJson(SESSION_OPENER_WATCH_KEY, SessionOpenerWatchStateSchema);
  } catch (error) {
    if (!(error instanceof BucketJsonError)) throw error;
    ctx.log.warn('records.session_opener_watch_unreadable', {});
    return null;
  }
}

export type SessionOpenerWatchOptions = {
  /** Calendar entries to watch; defaults to SESSION_CALENDAR_2027. */
  readonly calendar?: readonly SessionCalendarEntry[];
  /** Watch cutoff date (inclusive); defaults to 2027-02-02. */
  readonly watchUntil?: string;
  /** Run even after `watchUntil` (e.g., manual checks for March/April openers). */
  readonly force?: boolean;
  /** Optional subset of states to check. */
  readonly states?: ReadonlySet<string>;
};

/**
 * Checks each state's 2027 session address once per night through `watchUntil`.
 * States already confirmed `opened` in persisted state remain `opened` without re-fetching.
 * Any state whose `firstDay` has passed (`today > firstDay`) and is still `not_opened` raises an alarm.
 */
export async function checkSessionOpeners(
  ctx: RunContext,
  opts: SessionOpenerWatchOptions = {},
): Promise<SessionOpenerWatchReport> {
  const calendar = opts.calendar ?? SESSION_CALENDAR_2027;
  const watchUntil = opts.watchUntil ?? SESSION_OPENER_WATCH_UNTIL;
  const active = opts.force === true || ctx.today <= watchUntil;
  const prior = await readSessionOpenerWatchState(ctx);
  const selected =
    opts.states === undefined
      ? calendar
      : calendar.filter((entry) => opts.states?.has(entry.state));

  const results: SessionOpenerCheckResult[] = [];
  const nextStates: Record<string, SessionOpenerEntryState> = { ...(prior?.states ?? {}) };

  if (!active) {
    for (const entry of selected) {
      const saved = prior?.states[entry.state];
      const status: SessionOpenerStatus = saved?.status ?? 'not_opened';
      const reason: SessionOpenerReason = saved?.reason ?? 'empty_body';
      const openedAt = saved?.opened_at ?? null;
      const alarm = status === 'not_opened' && ctx.today > entry.firstDay;
      results.push({
        state: entry.state,
        firstDay: entry.firstDay,
        url: entry.watchUrl,
        status,
        reason,
        openedAt,
        alarm,
      });
    }
    const alarms = results.filter((r) => r.alarm);
    return {
      today: ctx.today,
      watchUntil,
      active: false,
      entries: results,
      openedCount: results.filter((r) => r.status === 'opened').length,
      notOpenedCount: results.filter((r) => r.status === 'not_opened').length,
      alarms,
      alarm: alarms.length > 0,
    };
  }

  for (const entry of selected) {
    const saved = prior?.states[entry.state];
    if (saved?.status === 'opened') {
      const result: SessionOpenerCheckResult = {
        state: entry.state,
        firstDay: entry.firstDay,
        url: entry.watchUrl,
        status: 'opened',
        reason: 'already_opened',
        openedAt: saved.opened_at ?? ctx.today,
        alarm: false,
      };
      results.push(result);
      nextStates[entry.state] = {
        ...saved,
        checked_at: ctx.now.toISOString(),
        alarm: false,
      };
      continue;
    }

    const fetched = await ctx.fetcher.fetch({ url: entry.watchUrl, class: 'crawl' });
    let status: SessionOpenerStatus = 'not_opened';
    let reason: SessionOpenerReason = 'fetch_failed';
    if (fetched.kind === 'ok') {
      const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
      const body = bytes === null ? '' : Buffer.from(bytes).toString('utf8');
      const classified = classifySessionOpenerBody(body, fetched.contentType ?? '', entry);
      status = classified.status;
      reason = classified.reason;
    } else if (fetched.kind === 'disallowed' || fetched.kind === 'challenge') {
      reason = 'fetch_refused';
    } else if (fetched.kind === 'error' && fetched.status !== null) {
      reason = 'http_error';
    }

    const openedAt = status === 'opened' ? ctx.today : null;
    const alarm = status === 'not_opened' && ctx.today > entry.firstDay;
    const result: SessionOpenerCheckResult = {
      state: entry.state,
      firstDay: entry.firstDay,
      url: entry.watchUrl,
      status,
      reason,
      openedAt,
      alarm,
    };
    results.push(result);
    nextStates[entry.state] = {
      state: entry.state,
      first_day: entry.firstDay,
      url: entry.watchUrl,
      status,
      reason,
      opened_at: openedAt,
      checked_at: ctx.now.toISOString(),
      alarm,
    };
  }

  const statePayload: SessionOpenerWatchState = {
    updated_at: ctx.now.toISOString(),
    watch_until: watchUntil,
    states: nextStates,
  };
  await writeRecordsState(
    ctx,
    SESSION_OPENER_WATCH_KEY,
    [statePayload],
    SessionOpenerWatchStateSchema,
  );

  const alarms = results.filter((r) => r.alarm);
  ctx.log.info('records.session_opener_watch', {
    checked: results.length,
    opened: results.filter((r) => r.status === 'opened').length,
    notOpened: results.filter((r) => r.status === 'not_opened').length,
    alarms: alarms.length,
  });
  return {
    today: ctx.today,
    watchUntil,
    active: true,
    entries: results,
    openedCount: results.filter((r) => r.status === 'opened').length,
    notOpenedCount: results.filter((r) => r.status === 'not_opened').length,
    alarms,
    alarm: alarms.length > 0,
  };
}
