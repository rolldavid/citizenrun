// Filing windows: determines which states and which counties or cities have an open filing window
// at an instant, from stage 5's filing tracks plus the committed season table, using a single
// jurisdiction-aware civil-time clock shared by dispatch and freshness monitoring. A window is
// open from one day before a track opens to seven days after it closes, evaluated in the filing
// authority's time zone. Tracks with unknown closing dates emit provisional daily search and
// escalation tasks rather than disappearing silently. No line logs a key.
import { addDays } from '@citizenrun/rules';
import {
  IsoDateSchema,
  OpeningBasisSchema,
  effectiveOpeningDate,
  localDateTimeIn,
} from '@citizenrun/shared';
import type { OpeningBasis } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError } from '../lib/bucket.ts';
import { loadSeasonFilings } from '../lib/data-files.ts';
import type { SeasonFilingEntry } from '../lib/data-files.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import { loadTimezoneRegister, zoneForCounty, zoneForState } from '../lib/timezones.ts';
import type { TimezoneRegister } from '../lib/timezones.ts';
import { StageFileInvalid, listStageStates, loadStageRows } from '../stages/shared/stage-io.ts';

export type FilingWindow = {
  readonly state: string;
  readonly jurisdictionKey: string | null;
  readonly opensOn: string;
  readonly closesOn: string;
  readonly electionDate: string;
  /** Optional explicit IANA time zone for the filing authority in multi-zone states. */
  readonly timezone?: string | null;
};

/** A filing track joined to its election: the office it is for and the election's date. */
export type WindowTrack = {
  readonly officeSlug: string;
  readonly electionDate: string;
  readonly opensOn: string | null;
  readonly closesOn: string | null;
  readonly petitionOpens?: string | null;
  readonly openingBasis?: OpeningBasis | null;
};

/** The office of a track: its slug and the jurisdiction it belongs to. */
export type WindowOffice = {
  readonly slug: string;
  readonly jurisdictionKey: string;
  /** Optional explicit filing-authority IANA zone for multi-zone states. */
  readonly authorityZone?: string | null;
};

/** The open windows at an instant: states with an open statewide window, and open county or city jurisdictions. */
export type OpenWindows = { states: Set<string>; jurisdictions: Set<string> };

/** A source whose due run is decided: a filing adapter, a finance registration source or a snapshot-only list. */
export type DueSubject = {
  readonly state: string;
  /** Set for a county or city source (its data/sources.yaml `jurisdiction_key`); absent or null for a statewide one. */
  readonly jurisdictionKey?: string | null;
};

/** Resolves the IANA time zone for a state and optional local filing jurisdiction. */
export type ZoneResolver = (state: string, jurisdictionKey?: string | null) => string | null;

/** A recorded anomaly encountered while constructing filing windows from stage or season inputs. */
export type WindowAnomaly = {
  readonly state: string;
  readonly officeSlug: string | null;
  readonly jurisdictionKey: string | null;
  readonly electionDate: string | null;
  readonly opensOn: string | null;
  readonly closesOn: string | null;
  readonly kind: 'unknown_close_date' | 'malformed_window' | 'unmatched_office';
  readonly action: 'provisional_daily_search_and_escalate' | 'record_and_escalate';
  readonly detail: string;
};

/** A provisional daily search and escalation task emitted when a track has no known close date. */
export type ProvisionalSearchTask = {
  readonly state: string;
  readonly officeSlug: string;
  readonly jurisdictionKey: string | null;
  readonly electionDate: string;
  readonly cadence: 'daily';
  readonly escalate: true;
  readonly reason: 'unknown_close_date';
};

/** Complete result of evaluating filing windows through the shared jurisdiction-aware clock. */
export type EvaluatedFilingWindows = {
  readonly windows: readonly FilingWindow[];
  readonly open: OpenWindows;
  /** Every state with any open statewide or local filing window (or due season follow-up). */
  readonly openStates: ReadonlySet<string>;
  readonly anomalies: readonly WindowAnomaly[];
  readonly provisionalSearches: readonly ProvisionalSearchTask[];
};

/** The day before a track opens counts as open. */
export const WINDOW_LEAD_DAYS = 1;
/** Days after a track closes during which its window still counts as open, for withdrawals. */
export const WINDOW_GRACE_DAYS = 7;
/** Lookback before `closesOn` when a track has no opening date on file. */
export const UNKNOWN_OPEN_LOOKBACK_DAYS = 90;
/** The UTC hour of the daily run (09:29 UTC). */
export const DAILY_HOUR_UTC = 9;
/** The `state` of a national source (the FEC), due on the daily run only. */
const NATIONAL_STATE = 'US';
const COUNTY_KEY_RE = /^county:(\d{5})$/;

/** The key of a statewide office's jurisdiction. */
function stateJurisdictionKey(state: string): string {
  return `state:${state}`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function isValidIsoDate(value: string | null | undefined): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Resolves the civil IANA time zone for a filing authority using county-level overrides in
 * multi-zone states when a `county:<GEOID>` jurisdiction key is supplied, falling back to the
 * state's default time zone.
 */
export function resolveAuthorityZone(
  register: TimezoneRegister,
  state: string,
  jurisdictionKey: string | null = null,
  explicitZone: string | null = null,
): string | null {
  if (explicitZone !== null && explicitZone.length > 0) {
    return explicitZone;
  }
  if (jurisdictionKey !== null) {
    const match = COUNTY_KEY_RE.exec(jurisdictionKey);
    if (match?.[1] !== undefined) {
      return zoneForCounty(register, state, match[1]);
    }
  }
  return zoneForState(register, state);
}

/**
 * Builds filing windows from tracks and offices while explicitly recording unknown closing dates,
 * malformed date bounds, and unmatched offices. Tracks with an unknown closing date receive a
 * provisional daily search and escalation task so they never vanish silently.
 */
export function inspectWindowsFromTracks(
  state: string,
  tracks: readonly WindowTrack[],
  offices: readonly WindowOffice[],
): {
  readonly windows: FilingWindow[];
  readonly anomalies: WindowAnomaly[];
  readonly provisionalSearches: ProvisionalSearchTask[];
} {
  const officeBySlug = new Map(offices.map((office) => [office.slug, office]));
  const statewide = stateJurisdictionKey(state);
  const windows = new Map<string, FilingWindow>();
  const anomalies: WindowAnomaly[] = [];
  const provisionalSearches: ProvisionalSearchTask[] = [];
  const provisionalSeen = new Set<string>();

  for (const track of tracks) {
    const office = officeBySlug.get(track.officeSlug);
    const jurisdictionKey =
      office === undefined
        ? null
        : office.jurisdictionKey === statewide
          ? null
          : office.jurisdictionKey;

    if (track.closesOn === null) {
      anomalies.push({
        state,
        officeSlug: track.officeSlug,
        jurisdictionKey,
        electionDate: isValidIsoDate(track.electionDate) ? track.electionDate : null,
        opensOn: track.opensOn,
        closesOn: null,
        kind: 'unknown_close_date',
        action: 'provisional_daily_search_and_escalate',
        detail:
          'filing track has no closing date; assigned provisional daily search and escalation',
      });
      const provKey = `${state}|${track.officeSlug}|${jurisdictionKey ?? ''}|${track.electionDate}`;
      if (!provisionalSeen.has(provKey)) {
        provisionalSeen.add(provKey);
        provisionalSearches.push({
          state,
          officeSlug: track.officeSlug,
          jurisdictionKey,
          electionDate: track.electionDate,
          cadence: 'daily',
          escalate: true,
          reason: 'unknown_close_date',
        });
      }
      continue;
    }

    if (!isValidIsoDate(track.closesOn) || !isValidIsoDate(track.electionDate)) {
      anomalies.push({
        state,
        officeSlug: track.officeSlug,
        jurisdictionKey,
        electionDate: isValidIsoDate(track.electionDate) ? track.electionDate : null,
        opensOn: track.opensOn,
        closesOn: track.closesOn,
        kind: 'malformed_window',
        action: 'record_and_escalate',
        detail: 'filing track has malformed closing or election date',
      });
      continue;
    }

    if (track.opensOn !== null && !isValidIsoDate(track.opensOn)) {
      anomalies.push({
        state,
        officeSlug: track.officeSlug,
        jurisdictionKey,
        electionDate: track.electionDate,
        opensOn: track.opensOn,
        closesOn: track.closesOn,
        kind: 'malformed_window',
        action: 'record_and_escalate',
        detail: 'filing track has malformed opening date',
      });
      continue;
    }

    if (office === undefined) {
      anomalies.push({
        state,
        officeSlug: track.officeSlug,
        jurisdictionKey: null,
        electionDate: track.electionDate,
        opensOn: track.opensOn,
        closesOn: track.closesOn,
        kind: 'unmatched_office',
        action: 'record_and_escalate',
        detail: 'filing track office slug not found in office inventory',
      });
      continue;
    }

    const opensOn =
      effectiveOpeningDate({
        opens_on: track.opensOn,
        closes_on: track.closesOn,
        petition_opens: track.petitionOpens ?? null,
        opening_basis: track.openingBasis ?? null,
      }) ?? addDays(track.closesOn, -UNKNOWN_OPEN_LOOKBACK_DAYS);

    if (opensOn > track.closesOn) {
      anomalies.push({
        state,
        officeSlug: track.officeSlug,
        jurisdictionKey,
        electionDate: track.electionDate,
        opensOn,
        closesOn: track.closesOn,
        kind: 'malformed_window',
        action: 'record_and_escalate',
        detail: 'filing window opens after it closes',
      });
      continue;
    }

    const id = JSON.stringify([jurisdictionKey, opensOn, track.closesOn]);
    const found = windows.get(id);
    if (found === undefined || track.electionDate < found.electionDate) {
      windows.set(id, {
        state,
        jurisdictionKey,
        opensOn,
        closesOn: track.closesOn,
        electionDate: track.electionDate,
        ...(office.authorityZone !== undefined ? { timezone: office.authorityZone } : {}),
      });
    }
  }

  return {
    windows: [...windows.values()].sort(
      (a, b) =>
        byteOrder(a.jurisdictionKey ?? '', b.jurisdictionKey ?? '') ||
        byteOrder(a.opensOn, b.opensOn) ||
        byteOrder(a.closesOn, b.closesOn),
    ),
    anomalies: anomalies.sort(
      (a, b) =>
        byteOrder(a.state, b.state) ||
        byteOrder(a.officeSlug ?? '', b.officeSlug ?? '') ||
        byteOrder(a.kind, b.kind),
    ),
    provisionalSearches: provisionalSearches.sort(
      (a, b) =>
        byteOrder(a.state, b.state) ||
        byteOrder(a.officeSlug, b.officeSlug) ||
        byteOrder(a.electionDate, b.electionDate),
    ),
  };
}

/**
 * One window per distinct (jurisdiction of the track's office, opens_on, closes_on), with the
 * earliest election date among its tracks. A statewide office's window has `jurisdictionKey` null.
 * When `opens_on` is null and `closes_on` is known, `opens_on` falls back to `closes_on - 90 days`
 * so tracks with no statutory opening date stay in hourly polling before filing closes. A track
 * with `closes_on` null, or whose office is not listed, gives no window.
 * Pure; the windows are sorted by jurisdiction, then opening and closing dates.
 */
export function windowsFromTracks(
  state: string,
  tracks: readonly WindowTrack[],
  offices: readonly WindowOffice[],
): FilingWindow[] {
  return inspectWindowsFromTracks(state, tracks, offices).windows;
}

/** Open when `opens_on - 1 day <= today <= closes_on + 7 days`; `today` is the local date in the authority's zone. */
export function isOpen(window: FilingWindow, today: string): boolean {
  if (
    !isValidIsoDate(window.opensOn) ||
    !isValidIsoDate(window.closesOn) ||
    !isValidIsoDate(today)
  ) {
    return false;
  }
  if (window.opensOn > window.closesOn) {
    return false;
  }
  return (
    addDays(window.opensOn, -WINDOW_LEAD_DAYS) <= today &&
    today <= addDays(window.closesOn, WINDOW_GRACE_DAYS)
  );
}

/** The local date at `now` in `zone`; the fallback zone (America/New_York) when the zone is null. */
export function localDate(now: Date, zone: string | null): string {
  return localDateTimeIn(zone, now).date;
}

/**
 * The open windows among `windows` at `now`, each window evaluated in its filing authority's civil
 * time zone (explicit `window.timezone`, else `zoneOf(window.state, window.jurisdictionKey)`). Pure.
 */
export function openAmong(
  windows: readonly FilingWindow[],
  now: Date,
  zoneOf: ZoneResolver,
): OpenWindows {
  const states = new Set<string>();
  const jurisdictions = new Set<string>();
  const dayByZone = new Map<string, string>();
  for (const window of windows) {
    const zone = window.timezone ?? zoneOf(window.state, window.jurisdictionKey);
    const cacheKey = zone ?? '__default__';
    let day = dayByZone.get(cacheKey);
    if (day === undefined) {
      day = localDate(now, zone);
      dayByZone.set(cacheKey, day);
    }
    if (!isOpen(window, day)) {
      continue;
    }
    if (window.jurisdictionKey === null) {
      states.add(window.state);
    } else {
      jurisdictions.add(window.jurisdictionKey);
    }
  }
  return { states, jurisdictions };
}

/**
 * Shared jurisdiction-aware slot evaluator used by both filing dispatch and freshness checks.
 * Combines track-derived windows, committed season windows, and season follow-up exceptions while
 * recording unknown/malformed windows and provisional daily search tasks.
 */
export function evaluateFilingWindows(input: {
  readonly windows: readonly FilingWindow[];
  readonly seasonEntries?: readonly SeasonFilingEntry[];
  readonly now: Date;
  readonly zoneOf: ZoneResolver;
  readonly anomalies?: readonly WindowAnomaly[];
  readonly provisionalSearches?: readonly ProvisionalSearchTask[];
}): EvaluatedFilingWindows {
  const seasonWindows =
    input.seasonEntries === undefined ? [] : windowsFromSeasonFilings(input.seasonEntries);
  const allWindows = [...input.windows, ...seasonWindows];
  const open = openAmong(allWindows, input.now, input.zoneOf);
  const openStates = new Set<string>(open.states);

  for (const window of allWindows) {
    if (window.jurisdictionKey !== null && open.jurisdictions.has(window.jurisdictionKey)) {
      openStates.add(window.state);
    }
  }

  for (const entry of input.seasonEntries ?? []) {
    const zone = input.zoneOf(entry.state, entry.jurisdiction_key);
    if (isSeasonWatchDue(entry, input.now, zone)) {
      if (entry.jurisdiction_key === null) {
        open.states.add(entry.state);
      } else {
        open.jurisdictions.add(entry.jurisdiction_key);
      }
      openStates.add(entry.state);
    }
  }

  return {
    windows: allWindows,
    open,
    openStates,
    anomalies: input.anomalies ?? [],
    provisionalSearches: input.provisionalSearches ?? [],
  };
}

// The fields read from each stage row; z.object drops the rest of the row.
const TrackFields = z.object({
  election_key: z.string(),
  opens_on: IsoDateSchema.nullable(),
  closes_on: IsoDateSchema.nullable(),
  petition_opens: IsoDateSchema.nullable().optional(),
  opening_basis: OpeningBasisSchema.optional(),
});
const ElectionFields = z.object({
  source_key: z.string(),
  office_key: z.string(),
  election_date: IsoDateSchema,
});
const OfficeFields = z.object({ slug: z.string(), jurisdiction_key: z.string() });

/** The stages whose offices and elections stage 5 computes tracks for. */
const OFFICE_STAGES: readonly StageId[] = ['s02-known', 's04-expand'];

/** A file's rows, or none when the state's output is missing, does not list it, or does not match its `_meta.json`. */
async function rowsOrNone<T>(
  ctx: RunContext,
  stage: StageId,
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<readonly T[]> {
  try {
    return (await loadStageRows(ctx, stage, state, name, schema)) ?? [];
  } catch (error) {
    if (error instanceof StageFileInvalid || error instanceof BucketJsonError) {
      ctx.log.warn('filings.windows_incomplete', { stage, state, file: name });
      return [];
    }
    throw error;
  }
}

/** The windows, anomalies, and provisional searches of one state from stage 5 tracks. */
export async function inspectStateWindows(
  ctx: RunContext,
  state: string,
): Promise<{
  readonly windows: FilingWindow[];
  readonly anomalies: WindowAnomaly[];
  readonly provisionalSearches: ProvisionalSearchTask[];
}> {
  const tracks = await rowsOrNone(ctx, 's05-deadlines', state, 'filing_tracks', TrackFields);
  if (tracks.length === 0) {
    return { windows: [], anomalies: [], provisionalSearches: [] };
  }
  const elections = new Map<string, { officeSlug: string; date: string }>();
  const offices: WindowOffice[] = [];
  for (const stage of OFFICE_STAGES) {
    for (const row of await rowsOrNone(ctx, stage, state, 'elections', ElectionFields)) {
      if (!elections.has(row.source_key)) {
        elections.set(row.source_key, { officeSlug: row.office_key, date: row.election_date });
      }
    }
    for (const row of await rowsOrNone(ctx, stage, state, 'offices', OfficeFields)) {
      offices.push({ slug: row.slug, jurisdictionKey: row.jurisdiction_key });
    }
  }
  const joined: WindowTrack[] = [];
  for (const track of tracks) {
    const election = elections.get(track.election_key);
    if (election !== undefined) {
      joined.push({
        officeSlug: election.officeSlug,
        electionDate: election.date,
        opensOn: track.opens_on,
        closesOn: track.closes_on,
        ...(track.petition_opens !== undefined ? { petitionOpens: track.petition_opens } : {}),
        ...(track.opening_basis !== undefined ? { openingBasis: track.opening_basis } : {}),
      });
    }
  }
  return inspectWindowsFromTracks(state, joined, offices);
}

/** The windows of one state from its latest complete stage 5 tracks and the elections and offices they are for. */
export async function stateWindows(ctx: RunContext, state: string): Promise<FilingWindow[]> {
  return (await inspectStateWindows(ctx, state)).windows;
}

/**
 * Converts rows of the committed 2027 season table (`data/filings/season-2027.yaml`) into
 * `FilingWindow` entries. When `opens_on` is null, falls back to `closes_on - 90 days` so hourly
 * polling stays active through the closing window and post-close grace period.
 */
export function windowsFromSeasonFilings(entries: readonly SeasonFilingEntry[]): FilingWindow[] {
  return entries.map((entry) => ({
    state: entry.state,
    jurisdictionKey: entry.jurisdiction_key,
    opensOn: entry.opens_on ?? addDays(entry.closes_on, -UNKNOWN_OPEN_LOOKBACK_DAYS),
    closesOn: entry.closes_on,
    electionDate: entry.election_date,
  }));
}

/**
 * True when `now` falls inside a season entry's intensive hourly watch window or on one of its
 * scheduled post-close follow-up dates, evaluated in `zone` (the filing authority's civil time zone).
 */
export function isSeasonWatchDue(
  entry: SeasonFilingEntry,
  now: Date,
  zone: string | null,
): boolean {
  const day = localDate(now, zone);
  return (
    (entry.hourly_watch_from <= day && day <= entry.hourly_watch_to) ||
    entry.follow_up_dates.includes(day)
  );
}

/** A vote day listed in the season table that has no matching contest in the calendar. */
export type SeasonCalendarGap = {
  readonly id: string;
  readonly state: string;
  readonly place: string;
  readonly electionDate: string;
  readonly role: 'election_date' | 'general_date';
};

/**
 * Compares every vote day in the season table against known calendar contests. When calendar items
 * or season entries specify authority (`authority` / `jurisdictionKey`), `office`, or
 * `electionKind`, those fields must match so another jurisdiction's contest on the same date in
 * the same state cannot mask a missing local contest.
 */
export function findSeasonCalendarGaps(
  entries: readonly SeasonFilingEntry[],
  calendar: readonly {
    readonly state: string;
    readonly electionDate: string;
    readonly authority?: string | null;
    readonly jurisdictionKey?: string | null;
    readonly office?: string | null;
    readonly electionKind?: string | null;
  }[],
): SeasonCalendarGap[] {
  const matchesContest = (
    entry: SeasonFilingEntry,
    targetDate: string,
    role: 'election_date' | 'general_date',
  ): boolean => {
    const expectedAuthority = entry.jurisdiction_key ?? stateJurisdictionKey(entry.state);
    const expectedKind = role === 'general_date' ? 'general' : entry.election_kind;
    return calendar.some((item) => {
      if (item.state !== entry.state || item.electionDate !== targetDate) {
        return false;
      }
      const itemAuthority = item.authority ?? item.jurisdictionKey ?? null;
      if (itemAuthority !== null) {
        if (itemAuthority !== expectedAuthority) {
          return false;
        }
      } else if (entry.jurisdiction_key !== null) {
        // A local season entry cannot be satisfied by an unscoped state-only contest record.
        return false;
      }
      if (item.electionKind !== undefined && item.electionKind !== null) {
        if (item.electionKind !== expectedKind) {
          return false;
        }
      }
      return true;
    });
  };

  const gaps: SeasonCalendarGap[] = [];
  for (const entry of entries) {
    if (!matchesContest(entry, entry.election_date, 'election_date')) {
      gaps.push({
        id: entry.id,
        state: entry.state,
        place: entry.place,
        electionDate: entry.election_date,
        role: 'election_date',
      });
    }
    if (entry.general_date !== null && !matchesContest(entry, entry.general_date, 'general_date')) {
      gaps.push({
        id: entry.id,
        state: entry.state,
        place: entry.place,
        electionDate: entry.general_date,
        role: 'general_date',
      });
    }
  }
  return gaps;
}

export type OpenWindowsDeps = {
  /** The filing authority's civil zone, null when it has none; data/timezones.yaml when not given. */
  readonly zoneOf?: ZoneResolver;
  /** Extra windows merged with stage 5 tracks; when provided, replaces the default season table. */
  readonly extraWindows?: readonly FilingWindow[];
  /** Explicit season entries; defaults to `data/filings/season-2027.yaml` when `extraWindows` is unset. */
  readonly seasonEntries?: readonly SeasonFilingEntry[];
};

/**
 * Unified jurisdiction-aware filing window clock shared by filing dispatch and freshness checks.
 * Evaluates every state's latest stage 5 tracks plus the committed season table (including
 * follow-up exceptions) in each filing authority's civil time zone, while recording unknown or
 * malformed windows and provisional daily search tasks.
 */
export async function openWindowStateClock(
  ctx: RunContext,
  now: Date = ctx.now,
  deps: OpenWindowsDeps = {},
): Promise<EvaluatedFilingWindows> {
  let zoneOf = deps.zoneOf;
  if (zoneOf === undefined) {
    const register = await loadTimezoneRegister();
    zoneOf = (state, jurisdictionKey = null) =>
      resolveAuthorityZone(register, state, jurisdictionKey);
  }
  const seasonEntries =
    deps.seasonEntries ?? (deps.extraWindows === undefined ? await loadSeasonFilings() : []);
  const windows: FilingWindow[] = [...(deps.extraWindows ?? [])];
  const anomalies: WindowAnomaly[] = [];
  const provisionalSearches: ProvisionalSearchTask[] = [];
  for (const state of await listStageStates(ctx, 's05-deadlines')) {
    if (state !== NATIONAL_STATE) {
      const inspected = await inspectStateWindows(ctx, state);
      windows.push(...inspected.windows);
      anomalies.push(...inspected.anomalies);
      provisionalSearches.push(...inspected.provisionalSearches);
    }
  }
  return evaluateFilingWindows({
    windows,
    seasonEntries,
    now,
    zoneOf,
    anomalies,
    provisionalSearches,
  });
}

/**
 * The open windows at `now` from every state's latest stage 5 output plus the committed season
 * table (`data/filings/season-2027.yaml`). A state with no stage 5 output, or an incomplete one,
 * still inherits any open season-table window.
 */
export async function openWindows(
  ctx: RunContext,
  now: Date,
  deps: OpenWindowsDeps = {},
): Promise<OpenWindows> {
  return (await openWindowStateClock(ctx, now, deps)).open;
}

/**
 * Every state with an open statewide or local filing window (or due season watch) at `now`,
 * computed by the unified jurisdiction-aware filing window clock.
 */
export async function openWindowStates(
  ctx: RunContext,
  now: Date = ctx.now,
  deps: OpenWindowsDeps = {},
): Promise<ReadonlySet<string>> {
  return (await openWindowStateClock(ctx, now, deps)).openStates;
}

/**
 * Whether a source is due on the run at `now`: a national source only on the 09:29 UTC run; a
 * county or city source every run while its jurisdiction's window is open; a statewide source
 * every run while its state has an open statewide window; any other only on the 09:29 UTC run.
 */
export function dueThisRun(subject: DueSubject, open: OpenWindows, now: Date): boolean {
  const daily = now.getUTCHours() === DAILY_HOUR_UTC;
  if (subject.state === NATIONAL_STATE) {
    return daily;
  }
  const jurisdictionKey = subject.jurisdictionKey ?? null;
  const windowOpen =
    jurisdictionKey === null
      ? open.states.has(subject.state)
      : open.jurisdictions.has(jurisdictionKey);
  return windowOpen || daily;
}
