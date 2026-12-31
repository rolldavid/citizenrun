// Permanent self-updating engine spine:
// 1. All-season statutory handover calendar (`data/turnover-windows.yaml`) covering all 51
//    jurisdictions across January, Spring, Mid-Year, and Post-Election windows, driving automatic
//    post-turnover verification checkpoints (`term_start + 7d`, `+21d`, `+45d`).
// 2. 18-lane office retrieval routes (`OfficeFieldRouteSchema`) with automatic failover to an
//    independent public publisher fallback when `consecutive_failures >= 3` or site-health reports
//    a broken/dead/sold primary host.
// 3. Monotonic `gap_latch` guard that prevents any previously verified populated field from
//    silently regressing to null/empty without a verified vacancy, term-end, or redistricting
//    event — emitting a high-priority `gap_reopened_regression` alarm and retaining prior verified
//    state while triggering fallback or discovery recovery.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  IsoDateSchema,
  IsoInstantSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { evaluateChangeGuards } from '../../stages/derive/field-dependencies.ts';
import type {
  GuardViolation,
  ObservedChangeEvent,
} from '../../stages/derive/field-dependencies.ts';
import { RouteUrlSchema } from '../../stages/derive/office-watch.ts';
import type { OfficeWatchFieldName } from '../../stages/derive/office-watch.ts';
import { addCalendarDays } from '../../stages/shared/turnover.ts';
import { computeNextBodyReadOn } from '../../crawl/body-freshness-clock.ts';
import { normalizeHealthHost } from './site-health.ts';
import type { SiteHealthHostSnapshot, SiteHealthSnapshot } from './site-health.ts';

export const TURNOVER_WINDOWS_FILE = 'turnover-windows.yaml';

/** Number of consecutive primary failures that triggers automatic failover to `fallback_route`. */
export const FAILOVER_FAILURE_THRESHOLD = 3;

/** Default post-turnover verification checkpoints in days after statutory `term_start`. */
export const DEFAULT_POST_TURNOVER_OFFSETS_DAYS = [7, 21, 45] as const;

export { computeNextBodyReadOn };

/** All 18 engine-spine data lanes tracked per office for self-updating retrieval and gap latching. */
export const ENGINE_SPINE_DATA_LANES = [
  'office_inventory',
  'seats',
  'holder_name',
  'term_start',
  'term_end',
  'party',
  'next_election',
  'election_cycle',
  'candidates',
  'filing_window',
  'unopposed',
  'results',
  'past_terms',
  'vacancies',
  'boundary_map',
  'pay',
  'finance_ethics',
  'body_page_contact',
] as const;

export const EngineSpineDataLaneSchema = z.enum(ENGINE_SPINE_DATA_LANES);
export type EngineSpineDataLane = z.infer<typeof EngineSpineDataLaneSchema>;

/** Bridges each of the 18 engine-spine data lanes to its corresponding `office-watch` domain. */
export const ENGINE_SPINE_TO_OFFICE_WATCH_FIELD: Readonly<
  Record<EngineSpineDataLane, OfficeWatchFieldName>
> = Object.freeze({
  office_inventory: 'office_exists',
  seats: 'office_exists',
  holder_name: 'holder',
  term_start: 'term_and_next_election',
  term_end: 'term_and_next_election',
  party: 'party_or_nonpartisan',
  next_election: 'term_and_next_election',
  election_cycle: 'term_and_next_election',
  candidates: 'candidates',
  filing_window: 'how_to_run',
  unopposed: 'last_result',
  results: 'last_result',
  past_terms: 'holder',
  vacancies: 'holder',
  boundary_map: 'map',
  pay: 'pay',
  finance_ethics: 'finance_disclosure',
  body_page_contact: 'office_contact',
});

export const TURNOVER_SEASONS = ['january', 'spring', 'mid_year', 'post_election'] as const;
export const TurnoverSeasonSchema = z.enum(TURNOVER_SEASONS);
export type TurnoverSeason = z.infer<typeof TurnoverSeasonSchema>;

export const TURNOVER_OFFICE_KINDS = [
  'federal',
  'statewide',
  'legislature',
  'county_board',
  'county_office',
  'municipal_board',
  'township_board',
  'school_board',
  'special_district_board',
  'judicial',
  'party_precinct_committee',
] as const;
export const TurnoverOfficeKindSchema = z.enum(TURNOVER_OFFICE_KINDS);
export type TurnoverOfficeKind = z.infer<typeof TurnoverOfficeKindSchema>;

export const ElectionParitySchema = z.enum(['even', 'odd', 'annual']);
export type ElectionParity = z.infer<typeof ElectionParitySchema>;

const DAYS_IN_MONTH: Readonly<Record<number, number>> = {
  1: 31,
  2: 29,
  3: 31,
  4: 30,
  5: 31,
  6: 30,
  7: 31,
  8: 31,
  9: 30,
  10: 31,
  11: 30,
  12: 31,
};

function isValidMonthDay(value: string): boolean {
  const match = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u.exec(value);
  if (match === null) return false;
  const month = Number(match[1]);
  const day = Number(match[2]);
  return day <= (DAYS_IN_MONTH[month] ?? 0);
}

export const MonthDaySchema = z
  .string()
  .refine(isValidMonthDay, 'must be a valid MM-DD month-day string');

export const TurnoverWindowSchema = z.strictObject({
  id: z.string().regex(/^[a-z]{2}-[a-z0-9-]+$/u, 'must be a lowercase state-prefixed slug'),
  state: StateCodeSchema,
  season: TurnoverSeasonSchema,
  office_kinds: z.array(TurnoverOfficeKindSchema).min(1),
  window_start_md: MonthDaySchema,
  window_end_md: MonthDaySchema,
  typical_term_start_md: MonthDaySchema,
  defer_until_md: MonthDaySchema.nullable().default(null),
  election_parity: ElectionParitySchema,
  citation: z.string().trim().min(1).max(300),
  notes: z.string().trim().min(1).max(400),
});
export type TurnoverWindow = z.infer<typeof TurnoverWindowSchema>;

export const TurnoverWindowsFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    verification_offsets_days: z.array(z.int().min(1).max(90)).min(1).max(10),
    windows: z.array(TurnoverWindowSchema).min(1),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.windows.forEach((win, index) => {
      if (seen.has(win.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['windows', index, 'id'],
          message: `duplicate turnover window id: ${win.id}`,
        });
      }
      seen.add(win.id);
      const expectedPrefix = `${win.state.toLowerCase()}-`;
      if (!win.id.startsWith(expectedPrefix)) {
        ctx.addIssue({
          code: 'custom',
          path: ['windows', index, 'id'],
          message: `window id must start with state prefix ${expectedPrefix}`,
        });
      }
    });
  });
export type TurnoverWindowsFile = z.infer<typeof TurnoverWindowsFileSchema>;

/** Checks that every one of the 50 states and DC has at least one statutory handover window. */
export function missingTurnoverJurisdictions(file: TurnoverWindowsFile): readonly StateCode[] {
  const present = new Set<string>(file.windows.map((w) => w.state));
  return PIPELINE_STATES.map((s) => s.code as StateCode).filter((code) => !present.has(code));
}

/** Loads `data/turnover-windows.yaml` synchronously, returning null when absent (for temp test dirs). */
export function loadTurnoverWindowsSync(dir: string = dataDir()): TurnoverWindowsFile | null {
  const path = join(dir, TURNOVER_WINDOWS_FILE);
  if (!existsSync(path)) return null;
  const text = readFileSync(path, 'utf8');
  return parseYamlWith(text, `data/${TURNOVER_WINDOWS_FILE}`, TurnoverWindowsFileSchema);
}

/** Async loader for `data/turnover-windows.yaml`, returning null when absent (for temp test dirs). */
export async function loadTurnoverWindows(
  dir: string = dataDir(),
): Promise<TurnoverWindowsFile | null> {
  const path = join(dir, TURNOVER_WINDOWS_FILE);
  if (!existsSync(path)) return null;
  const text = await readFile(path, 'utf8');
  return parseYamlWith(text, `data/${TURNOVER_WINDOWS_FILE}`, TurnoverWindowsFileSchema);
}

/** Loads `data/turnover-windows.yaml` and requires the file to exist and cover all 51 jurisdictions. */
export async function loadRequiredTurnoverWindows(
  dir: string = dataDir(),
): Promise<TurnoverWindowsFile> {
  const path = join(dir, TURNOVER_WINDOWS_FILE);
  const text = await readFile(path, 'utf8');
  const parsed = parseYamlWith(text, `data/${TURNOVER_WINDOWS_FILE}`, TurnoverWindowsFileSchema);
  const missing = missingTurnoverJurisdictions(parsed);
  if (missing.length > 0) {
    throw new Error(
      `data/${TURNOVER_WINDOWS_FILE} is missing statutory handover windows for: ${missing.join(', ')}`,
    );
  }
  return parsed;
}

// --- 18-Field Office Retrieval Route & Monotonic `gap_latch` Guard ------------------------------

export const RouteHealthSchema = z.enum(['healthy', 'degraded', 'broken']);
export type RouteHealth = z.infer<typeof RouteHealthSchema>;

export const RouteChannelSchema = z.strictObject({
  source_id: z.string().trim().min(1).max(160),
  publisher: z.string().trim().min(1).max(200),
  url: RouteUrlSchema.nullable().default(null),
  cadence_days: z.int().min(1).max(365),
  health: RouteHealthSchema,
  consecutive_failures: z.int().min(0).max(10_000),
  last_checked_at: IsoInstantSchema.nullable().default(null),
  last_succeeded_at: IsoInstantSchema.nullable().default(null),
});
export type RouteChannel = z.infer<typeof RouteChannelSchema>;

export const GapLatchStateSchema = z
  .strictObject({
    latched: z.boolean(),
    latched_at: IsoInstantSchema.nullable().default(null),
    latched_source: z.string().trim().min(1).max(300).nullable().default(null),
    latched_value_digest: z.string().trim().min(1).max(128).nullable().default(null),
    latched_summary: z.string().trim().min(1).max(400).nullable().default(null),
    reopened_alarm_active: z.boolean().default(false),
    last_alarm_at: IsoInstantSchema.nullable().default(null),
  })
  .superRefine((state, ctx) => {
    if (state.latched && (state.latched_at === null || state.latched_source === null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['latched_at'],
        message: 'a latched gap_latch requires both latched_at and latched_source',
      });
    }
  });
export type GapLatchState = z.infer<typeof GapLatchStateSchema>;

export const OfficeFieldRouteSchema = z
  .strictObject({
    field: EngineSpineDataLaneSchema,
    primary_route: RouteChannelSchema,
    fallback_route: RouteChannelSchema.nullable().default(null),
    active_route: z.enum(['primary', 'fallback']).default('primary'),
    gap_latch: GapLatchStateSchema,
  })
  .superRefine((route, ctx) => {
    if (route.fallback_route !== null) {
      const samePublisher =
        route.fallback_route.publisher.trim().toLowerCase() ===
        route.primary_route.publisher.trim().toLowerCase();
      if (samePublisher) {
        ctx.addIssue({
          code: 'custom',
          path: ['fallback_route', 'publisher'],
          message: 'fallback_route must belong to an independent public publisher',
        });
      }
      if (route.fallback_route.source_id === route.primary_route.source_id) {
        ctx.addIssue({
          code: 'custom',
          path: ['fallback_route', 'source_id'],
          message: 'fallback_route source_id must differ from primary_route source_id',
        });
      }
    }
  });
export type OfficeFieldRoute = z.infer<typeof OfficeFieldRouteSchema>;

export const OfficeSpineWatchSchema = z
  .strictObject({
    office_key: z.string().trim().min(1).max(300),
    office_slug: SlugSchema,
    state: StateCodeSchema,
    unit_key: SourceKeySchema,
    office_kind: TurnoverOfficeKindSchema,
    term_start: IsoDateSchema.nullable().default(null),
    field_routes: z.array(OfficeFieldRouteSchema).min(1).max(ENGINE_SPINE_DATA_LANES.length),
  })
  .superRefine((watch, ctx) => {
    const seen = new Set<string>();
    watch.field_routes.forEach((route, index) => {
      if (seen.has(route.field)) {
        ctx.addIssue({
          code: 'custom',
          path: ['field_routes', index, 'field'],
          message: `duplicate field route for lane ${route.field}`,
        });
      }
      seen.add(route.field);
    });
  });
export type OfficeSpineWatch = z.infer<typeof OfficeSpineWatchSchema>;

export const GapClearanceEventKindSchema = z.enum([
  'verified_vacancy',
  'verified_term_end',
  'verified_redistricting',
]);
export type GapClearanceEventKind = z.infer<typeof GapClearanceEventKindSchema>;

export const GapClearanceEventSchema = z.strictObject({
  kind: GapClearanceEventKindSchema,
  effective_on: IsoDateSchema,
  citation_or_url: z.string().trim().min(1).max(600),
});
export type GapClearanceEvent = z.infer<typeof GapClearanceEventSchema>;

export type GapReopenedRegressionAlarm = {
  readonly code: 'gap_reopened_regression';
  readonly severity: 'high';
  readonly office_key: string;
  readonly field: EngineSpineDataLane;
  readonly latched_at: string;
  readonly latched_source: string;
  readonly latched_value_digest: string | null;
  readonly observed_at: string;
  readonly observed_source: string;
  readonly retained_prior_state: true;
  readonly trigger_fallback: boolean;
  readonly trigger_discovery_clock: boolean;
  readonly message: string;
};

export type GapLatchEvaluationInput = {
  readonly office_key: string;
  readonly route: OfficeFieldRoute;
  readonly observed_value: unknown;
  readonly observed_at: string;
  readonly observed_source: string;
  readonly observed_summary?: string | null | undefined;
  readonly clearance_event?: GapClearanceEvent | null | undefined;
};

export type GapLatchEvaluationResult = {
  readonly status:
    'latched' | 'retained_on_regression' | 'cleared_by_verified_event' | 'remains_unlatched';
  readonly next_route: OfficeFieldRoute;
  readonly retained_prior_state: boolean;
  readonly alarm: GapReopenedRegressionAlarm | null;
  readonly trigger_fallback: boolean;
  readonly trigger_discovery_clock: boolean;
};

function isEmptyObservedValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

function stableCanonicalJson(value: unknown): string {
  if (value === undefined) return '';
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableCanonicalJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableCanonicalJson(v)}`).join(',')}}`;
}

/** Deterministic digest of a verified populated field value for monotonic latch auditing. */
export function digestObservedFieldValue(value: unknown): string {
  const canonical = typeof value === 'string' ? value.trim() : stableCanonicalJson(value);
  return createHash('sha256').update(canonical).digest('hex').slice(0, 32);
}

/**
 * Evaluates monotonic `gap_latch` semantics for a single office+field observation:
 * - Non-empty verified values latch (or refresh) the field and clear any active regression alarm.
 * - Null/empty values on a latched field are ONLY accepted when accompanied by a verified
 *   `verified_vacancy`, `verified_term_end`, or `verified_redistricting` event.
 * - Any unverified drop to null/empty emits a high-priority `gap_reopened_regression` alarm,
 *   retains the prior verified state, and triggers fallback (when configured) or discovery clock.
 */
export function evaluateGapLatch(input: GapLatchEvaluationInput): GapLatchEvaluationResult {
  const observedAt = IsoInstantSchema.parse(input.observed_at);
  const { route } = input;
  const currentLatch = route.gap_latch;

  if (!isEmptyObservedValue(input.observed_value)) {
    const digest = digestObservedFieldValue(input.observed_value);
    const nextRoute: OfficeFieldRoute = {
      ...route,
      gap_latch: {
        latched: true,
        latched_at: observedAt,
        latched_source: input.observed_source,
        latched_value_digest: digest,
        latched_summary: input.observed_summary ?? currentLatch.latched_summary,
        reopened_alarm_active: false,
        last_alarm_at: currentLatch.last_alarm_at,
      },
    };
    return {
      status: 'latched',
      next_route: nextRoute,
      retained_prior_state: false,
      alarm: null,
      trigger_fallback: false,
      trigger_discovery_clock: false,
    };
  }

  // Observed value is null or empty.
  if (!currentLatch.latched) {
    return {
      status: 'remains_unlatched',
      next_route: route,
      retained_prior_state: false,
      alarm: null,
      trigger_fallback: false,
      trigger_discovery_clock: false,
    };
  }

  // Previously latched field dropped to empty: permit clearing ONLY on a verified lifecycle event.
  if (input.clearance_event != null) {
    GapClearanceEventSchema.parse(input.clearance_event);
    const nextRoute: OfficeFieldRoute = {
      ...route,
      gap_latch: {
        latched: false,
        latched_at: null,
        latched_source: null,
        latched_value_digest: null,
        latched_summary: null,
        reopened_alarm_active: false,
        last_alarm_at: currentLatch.last_alarm_at,
      },
    };
    return {
      status: 'cleared_by_verified_event',
      next_route: nextRoute,
      retained_prior_state: false,
      alarm: null,
      trigger_fallback: false,
      trigger_discovery_clock: false,
    };
  }

  // Unverified regression! Retain prior verified state and raise high-priority alarm.
  const hasIndependentFallback =
    route.fallback_route !== null && route.fallback_route.health !== 'broken';
  const triggerFallback = hasIndependentFallback;
  const triggerDiscoveryClock = !hasIndependentFallback;
  const latchedAt = currentLatch.latched_at ?? observedAt;
  const latchedSource = currentLatch.latched_source ?? 'unknown';

  const alarm: GapReopenedRegressionAlarm = {
    code: 'gap_reopened_regression',
    severity: 'high',
    office_key: input.office_key,
    field: route.field,
    latched_at: latchedAt,
    latched_source: latchedSource,
    latched_value_digest: currentLatch.latched_value_digest,
    observed_at: observedAt,
    observed_source: input.observed_source,
    retained_prior_state: true,
    trigger_fallback: triggerFallback,
    trigger_discovery_clock: triggerDiscoveryClock,
    message: `Latched field ${route.field} for ${input.office_key} dropped to empty from ${input.observed_source} without a verified vacancy, term-end, or redistricting event; retaining prior verified state from ${latchedSource}.`,
  };

  const nextRoute: OfficeFieldRoute = {
    ...route,
    active_route: triggerFallback ? 'fallback' : route.active_route,
    gap_latch: {
      ...currentLatch,
      reopened_alarm_active: true,
      last_alarm_at: observedAt,
    },
  };

  return {
    status: 'retained_on_regression',
    next_route: nextRoute,
    retained_prior_state: true,
    alarm,
    trigger_fallback: triggerFallback,
    trigger_discovery_clock: triggerDiscoveryClock,
  };
}

export type FieldChangeGuardObservation = {
  readonly route: OfficeFieldRoute;
  readonly observed_value: unknown;
  readonly observed_at: string;
  readonly observed_source: string;
  readonly observed_summary?: string | null | undefined;
  readonly clearance_event?: GapClearanceEvent | null | undefined;
};

export type EvaluateFieldChangeGuardsInput = {
  readonly office_key: string;
  readonly change_event?: ObservedChangeEvent | null | undefined;
  readonly field_observations: readonly FieldChangeGuardObservation[];
};

export type EvaluateFieldChangeGuardsResult = {
  readonly accepted: boolean;
  readonly domain_violations: readonly GuardViolation[];
  readonly gap_latch_alarms: readonly GapReopenedRegressionAlarm[];
  readonly retained_fields: readonly EngineSpineDataLane[];
  readonly fallback_triggers: readonly EngineSpineDataLane[];
  readonly discovery_clock_triggers: readonly EngineSpineDataLane[];
  readonly updated_routes: readonly OfficeFieldRoute[];
};

/**
 * Combined change-guard evaluator uniting `field-dependencies` domain guards with monotonic
 * `gap_latch` regression protection across all observed office data lanes.
 */
export function evaluateFieldChangeGuards(
  input: EvaluateFieldChangeGuardsInput,
): EvaluateFieldChangeGuardsResult {
  const domainViolations =
    input.change_event != null ? evaluateChangeGuards(input.change_event) : [];
  const alarms: GapReopenedRegressionAlarm[] = [];
  const retainedFields: EngineSpineDataLane[] = [];
  const fallbackTriggers: EngineSpineDataLane[] = [];
  const discoveryClockTriggers: EngineSpineDataLane[] = [];
  const updatedRoutes: OfficeFieldRoute[] = [];

  for (const obs of input.field_observations) {
    const result = evaluateGapLatch({
      office_key: input.office_key,
      route: obs.route,
      observed_value: obs.observed_value,
      observed_at: obs.observed_at,
      observed_source: obs.observed_source,
      observed_summary: obs.observed_summary,
      clearance_event: obs.clearance_event,
    });
    updatedRoutes.push(result.next_route);
    if (result.alarm !== null) alarms.push(result.alarm);
    if (result.retained_prior_state) retainedFields.push(obs.route.field);
    if (result.trigger_fallback) fallbackTriggers.push(obs.route.field);
    if (result.trigger_discovery_clock) discoveryClockTriggers.push(obs.route.field);
  }

  return {
    accepted: domainViolations.length === 0 && alarms.length === 0,
    domain_violations: domainViolations,
    gap_latch_alarms: alarms,
    retained_fields: retainedFields,
    fallback_triggers: fallbackTriggers,
    discovery_clock_triggers: discoveryClockTriggers,
    updated_routes: updatedRoutes,
  };
}

// --- All-Season Handover Window Evaluation & Post-Turnover Verification -------------------------

/**
 * Returns true when `md` (`MM-DD`) falls within `[startMd, endMd]`, cleanly handling year-wrapping
 * windows such as `12-20` through `01-15`.
 */
export function isMonthDayInWindow(md: string, startMd: string, endMd: string): boolean {
  if (startMd <= endMd) {
    return md >= startMd && md <= endMd;
  }
  return md >= startMd || md <= endMd;
}

function parityMatchesYear(parity: ElectionParity, termYear: number): boolean {
  if (parity === 'annual') return true;
  // An election held in an even year seats January handovers in the following odd year, and
  // same-year post-election / spring handovers in the election year itself. Allow any year for
  // window matching unless specifically filtered; parity metadata guides exact anchor resolution.
  return Number.isInteger(termYear);
}

/**
 * Resolves the canonical ISO `term_start` anchor date (`YYYY-MM-DD`) for a turnover window relative
 * to `today`, handling December->January wrap-around windows cleanly.
 */
export function resolveWindowTermStart(
  window: Pick<TurnoverWindow, 'window_start_md' | 'window_end_md' | 'typical_term_start_md'>,
  today: string,
  explicitTermStart: string | null = null,
): string {
  const parsedToday = IsoDateSchema.parse(today);
  if (explicitTermStart !== null && IsoDateSchema.safeParse(explicitTermStart).success) {
    return explicitTermStart;
  }
  const year = Number.parseInt(parsedToday.slice(0, 4), 10);
  const todayMd = parsedToday.slice(5, 10);
  const wrapsYear = window.window_start_md > window.window_end_md;
  if (wrapsYear) {
    // e.g. window 12-20..01-15 with typical_term_start_md 01-01:
    // on 2026-12-28 -> 2027-01-01; on 2027-01-05 -> 2027-01-01.
    if (todayMd >= window.window_start_md && window.typical_term_start_md <= window.window_end_md) {
      return `${String(year + 1)}-${window.typical_term_start_md}`;
    }
    if (todayMd <= window.window_end_md && window.typical_term_start_md >= window.window_start_md) {
      return `${String(year - 1)}-${window.typical_term_start_md}`;
    }
  }
  return `${String(year)}-${window.typical_term_start_md}`;
}

/** Computes exact post-turnover verification ISO dates (`term_start + 7d`, `+21d`, `+45d` by default). */
export function postTurnoverCheckDates(
  termStart: string,
  offsetsDays: readonly number[] = DEFAULT_POST_TURNOVER_OFFSETS_DAYS,
): readonly { readonly offset_days: number; readonly date: string }[] {
  const parsed = IsoDateSchema.parse(termStart);
  return [...offsetsDays]
    .sort((a, b) => a - b)
    .map((offset) => ({
      offset_days: offset,
      date: addCalendarDays(parsed, offset),
    }));
}

/** Returns every statutory handover window matching `(state, officeKind)` active on `today`. */
export function findActiveTurnoverWindows(
  turnoverWindows: TurnoverWindowsFile,
  state: string,
  officeKind: TurnoverOfficeKind,
  today: string,
): readonly TurnoverWindow[] {
  const parsedToday = IsoDateSchema.parse(today);
  const upperState = state.trim().toUpperCase();
  const md = parsedToday.slice(5, 10);
  const year = Number.parseInt(parsedToday.slice(0, 4), 10);
  return turnoverWindows.windows.filter(
    (win) =>
      win.state === upperState &&
      win.office_kinds.includes(officeKind) &&
      parityMatchesYear(win.election_parity, year) &&
      isMonthDayInWindow(md, win.window_start_md, win.window_end_md),
  );
}

/**
 * Computes an all-season handover deferral date (`YYYY-MM-DD`) when `today` falls before a
 * matching statutory handover window's `defer_until_md`, or null outside deferral windows.
 */
export function turnoverWindowDeferralDate(
  turnoverWindows: TurnoverWindowsFile,
  state: string,
  officeKind: TurnoverOfficeKind,
  today: string,
): string | null {
  const active = findActiveTurnoverWindows(turnoverWindows, state, officeKind, today);
  if (active.length === 0) return null;
  const parsedToday = IsoDateSchema.parse(today);
  const year = Number.parseInt(parsedToday.slice(0, 4), 10);
  const todayMd = parsedToday.slice(5, 10);
  let latest: string | null = null;
  for (const win of active) {
    if (win.defer_until_md === null) continue;
    const wrapsYear = win.window_start_md > win.window_end_md;
    let candidateDate: string;
    if (wrapsYear && todayMd >= win.window_start_md && win.defer_until_md <= win.window_end_md) {
      candidateDate = `${String(year + 1)}-${win.defer_until_md}`;
    } else {
      candidateDate = `${String(year)}-${win.defer_until_md}`;
    }
    if (parsedToday < candidateDate && (latest === null || candidateDate > latest)) {
      latest = candidateDate;
    }
  }
  return latest;
}

// --- Daily Self-Updating Engine Dispatch Planner ------------------------------------------------

export type PromotedFallbackRecord = {
  readonly office_key: string;
  readonly field: EngineSpineDataLane;
  readonly primary_source_id: string;
  readonly primary_publisher: string;
  readonly fallback_source_id: string;
  readonly fallback_publisher: string;
  readonly reason: 'consecutive_failures' | 'primary_marked_broken' | 'site_health_dead_or_sold';
  readonly consecutive_failures: number;
};

export type SiteHealthRecoveryItem = {
  readonly office_key: string;
  readonly field: EngineSpineDataLane;
  readonly source_id: string;
  readonly host: string | null;
  readonly reason:
    | 'primary_broken_fallback_promoted'
    | 'primary_broken_no_fallback'
    | 'site_health_dead'
    | 'site_health_sold'
    | 'site_health_changed';
  readonly fallback_promoted: boolean;
  readonly severity: 'high' | 'medium';
};

export type PostTurnoverVerificationTask = {
  readonly office_key: string;
  readonly office_slug: string;
  readonly state: string;
  readonly office_kind: TurnoverOfficeKind;
  readonly window_id: string;
  readonly season: TurnoverSeason;
  readonly term_start: string;
  readonly checkpoint_offset_days: number;
  readonly scheduled_for: string;
  readonly due_today: boolean;
  readonly citation: string;
  readonly target_fields: readonly EngineSpineDataLane[];
};

export type EngineDispatchAction =
  | 'promote_fallback_and_refresh'
  | 'recover_latched_gap'
  | 'post_turnover_verification'
  | 'site_health_recovery'
  | 'verify_changed_host'
  | 'verify_primary_recovery'
  | 'routine_refresh';

export type EngineDispatchTask = {
  readonly office_key: string;
  readonly office_slug: string;
  readonly state: string;
  readonly field: EngineSpineDataLane;
  readonly action: EngineDispatchAction;
  readonly priority: 1 | 2 | 3 | 4;
  readonly route_used: 'primary' | 'fallback' | 'discovery';
  readonly source_id: string | null;
  readonly url: string | null;
  readonly reason: string;
};

export type DailyEngineDispatchPlan = {
  readonly day: string;
  readonly dispatches: readonly EngineDispatchTask[];
  readonly promoted_fallbacks: readonly PromotedFallbackRecord[];
  readonly site_health_recovery_queue: readonly SiteHealthRecoveryItem[];
  readonly post_turnover_verifications: readonly PostTurnoverVerificationTask[];
  readonly gap_latch_recoveries: readonly EngineDispatchTask[];
  readonly summary: {
    readonly total_offices: number;
    readonly total_dispatches: number;
    readonly promoted_fallbacks: number;
    readonly site_health_recoveries: number;
    readonly post_turnover_checks_scheduled: number;
    readonly post_turnover_checks_due_today: number;
    readonly gap_latch_recoveries: number;
  };
};

const POST_TURNOVER_TARGET_FIELDS: readonly EngineSpineDataLane[] = Object.freeze([
  'holder_name',
  'term_start',
  'term_end',
  'vacancies',
  'body_page_contact',
]);

function daysBetweenIsoDays(earlier: string, later: string): number {
  const e = Date.parse(`${earlier}T00:00:00.000Z`);
  const l = Date.parse(`${later}T00:00:00.000Z`);
  if (Number.isNaN(e) || Number.isNaN(l)) return Number.POSITIVE_INFINITY;
  return Math.floor((l - e) / 86_400_000);
}

function isChannelUnhealthyBySiteHealth(
  channel: RouteChannel,
  healthByHost: ReadonlyMap<string, SiteHealthHostSnapshot>,
): SiteHealthHostSnapshot | null {
  if (channel.url === null) return null;
  const host = normalizeHealthHost(channel.url);
  if (host === '') return null;
  return healthByHost.get(host) ?? null;
}

/**
 * Deterministic daily dispatch planner for the permanent self-updating engine spine:
 * - Automatically promotes an independent `fallback_route` when a primary route reaches
 *   `consecutive_failures >= 3`, is marked `broken`, or its host is `dead`/`sold` in `siteHealth`
 *   — NEVER silently dropping coverage.
 * - Feeds broken, dead, sold, and nameserver-changed primaries into `site_health_recovery_queue`.
 * - Schedules post-turnover verification checks (`term_start + 3d`, `+10d`, `+21d`) for every
 *   office whose `(state, office_kind)` enters a handover window in `data/turnover-windows.yaml`
 *   or hits a scheduled post-turnover checkpoint on `today`.
 * - Schedules high-priority recovery for any office+field with an active `gap_latch` alarm.
 */
export function planDailyEngineDispatch(
  watches: readonly OfficeSpineWatch[],
  siteHealth: SiteHealthSnapshot | null,
  turnoverWindows: TurnoverWindowsFile,
  today: string,
): DailyEngineDispatchPlan {
  const parsedToday = IsoDateSchema.parse(today);
  const offsets =
    turnoverWindows.verification_offsets_days.length > 0
      ? turnoverWindows.verification_offsets_days
      : DEFAULT_POST_TURNOVER_OFFSETS_DAYS;
  const maxOffset = Math.max(...offsets);

  const healthByHost = new Map<string, SiteHealthHostSnapshot>();
  for (const entry of siteHealth?.entries ?? []) {
    const normalized = normalizeHealthHost(entry.host);
    if (normalized !== '') healthByHost.set(normalized, entry);
  }

  const dispatches: EngineDispatchTask[] = [];
  const promotedFallbacks: PromotedFallbackRecord[] = [];
  const siteHealthRecoveryQueue: SiteHealthRecoveryItem[] = [];
  const postTurnoverVerifications: PostTurnoverVerificationTask[] = [];
  const gapLatchRecoveries: EngineDispatchTask[] = [];

  const sortedWatches = [...watches].sort((a, b) => a.office_key.localeCompare(b.office_key));

  for (const watch of sortedWatches) {
    // 1. All-season statutory turnover window & post-turnover verification checkpoints (+3d/+10d/+21d)
    const candidateWindows = turnoverWindows.windows.filter(
      (win) => win.state === watch.state && win.office_kinds.includes(watch.office_kind),
    );
    const seenCheckpoints = new Set<string>();
    let hasPostTurnoverDueToday = false;

    for (const win of candidateWindows) {
      const todayMd = parsedToday.slice(5, 10);
      const inWindow = isMonthDayInWindow(todayMd, win.window_start_md, win.window_end_md);
      const explicitMatchesWindow =
        watch.term_start !== null &&
        isMonthDayInWindow(watch.term_start.slice(5, 10), win.window_start_md, win.window_end_md);
      const anchorTermStart = resolveWindowTermStart(
        win,
        parsedToday,
        explicitMatchesWindow ? watch.term_start : null,
      );
      const checkpoints = postTurnoverCheckDates(anchorTermStart, offsets);
      const lastCheckpointDate = addCalendarDays(anchorTermStart, maxOffset);
      const inVerificationSpan =
        parsedToday >= anchorTermStart && parsedToday <= lastCheckpointDate;

      if (!inWindow && !inVerificationSpan) continue;

      for (const cp of checkpoints) {
        const cpKey = `${watch.office_key}|${cp.date}`;
        if (seenCheckpoints.has(cpKey)) continue;
        seenCheckpoints.add(cpKey);
        const dueToday = cp.date === parsedToday;
        if (dueToday) hasPostTurnoverDueToday = true;
        postTurnoverVerifications.push({
          office_key: watch.office_key,
          office_slug: watch.office_slug,
          state: watch.state,
          office_kind: watch.office_kind,
          window_id: win.id,
          season: win.season,
          term_start: anchorTermStart,
          checkpoint_offset_days: cp.offset_days,
          scheduled_for: cp.date,
          due_today: dueToday,
          citation: win.citation,
          target_fields: POST_TURNOVER_TARGET_FIELDS,
        });
      }
    }

    // 2. Per-lane route health, automatic fallback promotion, gap_latch recovery, and cadence refresh
    const sortedRoutes = [...watch.field_routes].sort((a, b) => a.field.localeCompare(b.field));
    for (const route of sortedRoutes) {
      const primary = route.primary_route;
      const fallback = route.fallback_route;
      const primaryHealthSnap = isChannelUnhealthyBySiteHealth(primary, healthByHost);
      const fallbackHealthSnap =
        fallback !== null ? isChannelUnhealthyBySiteHealth(fallback, healthByHost) : null;

      const primaryDeadOrSold =
        primaryHealthSnap?.status === 'dead' || primaryHealthSnap?.status === 'sold';
      const primaryHostChanged = primaryHealthSnap?.status === 'changed';
      const primaryHostRepaired = primaryHealthSnap?.status === 'repaired';

      const primaryBrokenByCount = primary.consecutive_failures >= FAILOVER_FAILURE_THRESHOLD;
      const primaryMarkedBroken = primary.health === 'broken';
      const primaryBroken = primaryDeadOrSold || primaryBrokenByCount || primaryMarkedBroken;

      const usableFallback =
        fallback !== null &&
        fallback.health !== 'broken' &&
        fallback.consecutive_failures < FAILOVER_FAILURE_THRESHOLD &&
        fallbackHealthSnap?.status !== 'dead' &&
        fallbackHealthSnap?.status !== 'sold'
          ? fallback
          : null;
      const fallbackUsable = usableFallback !== null;

      // High-priority monotonic gap_latch regression recovery
      if (route.gap_latch.reopened_alarm_active) {
        const activeFallback =
          usableFallback !== null && (primaryBroken || route.active_route === 'fallback')
            ? usableFallback
            : null;
        const task: EngineDispatchTask = {
          office_key: watch.office_key,
          office_slug: watch.office_slug,
          state: watch.state,
          field: route.field,
          action: 'recover_latched_gap',
          priority: 1,
          route_used:
            activeFallback !== null ? 'fallback' : primaryBroken ? 'discovery' : 'primary',
          source_id:
            activeFallback !== null
              ? activeFallback.source_id
              : primaryBroken
                ? null
                : primary.source_id,
          url: activeFallback !== null ? activeFallback.url : primaryBroken ? null : primary.url,
          reason: 'gap_reopened_regression_alarm_active',
        };
        gapLatchRecoveries.push(task);
        dispatches.push(task);
      }

      if (primaryBroken) {
        const failoverReason: PromotedFallbackRecord['reason'] = primaryDeadOrSold
          ? 'site_health_dead_or_sold'
          : primaryBrokenByCount
            ? 'consecutive_failures'
            : 'primary_marked_broken';

        const recoveryReason: SiteHealthRecoveryItem['reason'] =
          primaryHealthSnap?.status === 'sold'
            ? 'site_health_sold'
            : primaryHealthSnap?.status === 'dead'
              ? 'site_health_dead'
              : fallbackUsable
                ? 'primary_broken_fallback_promoted'
                : 'primary_broken_no_fallback';

        siteHealthRecoveryQueue.push({
          office_key: watch.office_key,
          field: route.field,
          source_id: primary.source_id,
          host: primary.url !== null ? normalizeHealthHost(primary.url) || null : null,
          reason: recoveryReason,
          fallback_promoted: fallbackUsable,
          severity: fallbackUsable ? 'medium' : 'high',
        });

        if (usableFallback !== null) {
          promotedFallbacks.push({
            office_key: watch.office_key,
            field: route.field,
            primary_source_id: primary.source_id,
            primary_publisher: primary.publisher,
            fallback_source_id: usableFallback.source_id,
            fallback_publisher: usableFallback.publisher,
            reason: failoverReason,
            consecutive_failures: primary.consecutive_failures,
          });
          dispatches.push({
            office_key: watch.office_key,
            office_slug: watch.office_slug,
            state: watch.state,
            field: route.field,
            action: 'promote_fallback_and_refresh',
            priority: 1,
            route_used: 'fallback',
            source_id: usableFallback.source_id,
            url: usableFallback.url,
            reason: `auto_failover:${failoverReason}`,
          });
        } else {
          dispatches.push({
            office_key: watch.office_key,
            office_slug: watch.office_slug,
            state: watch.state,
            field: route.field,
            action: 'site_health_recovery',
            priority: 1,
            route_used: 'discovery',
            source_id: null,
            url: null,
            reason: `no_healthy_fallback:${recoveryReason}`,
          });
        }
        continue;
      }

      if (primaryHostChanged) {
        siteHealthRecoveryQueue.push({
          office_key: watch.office_key,
          field: route.field,
          source_id: primary.source_id,
          host: primary.url !== null ? normalizeHealthHost(primary.url) || null : null,
          reason: 'site_health_changed',
          fallback_promoted: false,
          severity: 'medium',
        });
        dispatches.push({
          office_key: watch.office_key,
          office_slug: watch.office_slug,
          state: watch.state,
          field: route.field,
          action: 'verify_changed_host',
          priority: 2,
          route_used: 'primary',
          source_id: primary.source_id,
          url: primary.url,
          reason: 'ns_provider_changed',
        });
        continue;
      }

      if (
        route.active_route === 'fallback' &&
        (primaryHostRepaired ||
          (primary.health === 'healthy' && primary.consecutive_failures === 0))
      ) {
        dispatches.push({
          office_key: watch.office_key,
          office_slug: watch.office_slug,
          state: watch.state,
          field: route.field,
          action: 'verify_primary_recovery',
          priority: 3,
          route_used: 'primary',
          source_id: primary.source_id,
          url: primary.url,
          reason: primaryHostRepaired ? 'site_health_repaired' : 'primary_healthy_restore_check',
        });
        continue;
      }

      if (hasPostTurnoverDueToday && POST_TURNOVER_TARGET_FIELDS.includes(route.field)) {
        const activeChannel =
          route.active_route === 'fallback' && fallback !== null ? fallback : primary;
        dispatches.push({
          office_key: watch.office_key,
          office_slug: watch.office_slug,
          state: watch.state,
          field: route.field,
          action: 'post_turnover_verification',
          priority: 2,
          route_used:
            route.active_route === 'fallback' && fallback !== null ? 'fallback' : 'primary',
          source_id: activeChannel.source_id,
          url: activeChannel.url,
          reason: 'scheduled_post_turnover_checkpoint',
        });
        continue;
      }

      // Routine cadence check
      const activeChannel =
        route.active_route === 'fallback' && fallback !== null ? fallback : primary;
      const lastDay = activeChannel.last_checked_at?.slice(0, 10) ?? null;
      const dueForRoutine =
        lastDay === null || daysBetweenIsoDays(lastDay, parsedToday) >= activeChannel.cadence_days;
      if (dueForRoutine) {
        dispatches.push({
          office_key: watch.office_key,
          office_slug: watch.office_slug,
          state: watch.state,
          field: route.field,
          action: 'routine_refresh',
          priority: 4,
          route_used:
            route.active_route === 'fallback' && fallback !== null ? 'fallback' : 'primary',
          source_id: activeChannel.source_id,
          url: activeChannel.url,
          reason: lastDay === null ? 'never_checked' : 'cadence_elapsed',
        });
      }
    }
  }

  dispatches.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.office_key.localeCompare(b.office_key) ||
      a.field.localeCompare(b.field) ||
      a.action.localeCompare(b.action),
  );
  postTurnoverVerifications.sort(
    (a, b) =>
      a.scheduled_for.localeCompare(b.scheduled_for) ||
      a.office_key.localeCompare(b.office_key) ||
      a.window_id.localeCompare(b.window_id),
  );

  return {
    day: parsedToday,
    dispatches,
    promoted_fallbacks: promotedFallbacks,
    site_health_recovery_queue: siteHealthRecoveryQueue,
    post_turnover_verifications: postTurnoverVerifications,
    gap_latch_recoveries: gapLatchRecoveries,
    summary: {
      total_offices: sortedWatches.length,
      total_dispatches: dispatches.length,
      promoted_fallbacks: promotedFallbacks.length,
      site_health_recoveries: siteHealthRecoveryQueue.length,
      post_turnover_checks_scheduled: postTurnoverVerifications.length,
      post_turnover_checks_due_today: postTurnoverVerifications.filter((v) => v.due_today).length,
      gap_latch_recoveries: gapLatchRecoveries.length,
    },
  };
}
