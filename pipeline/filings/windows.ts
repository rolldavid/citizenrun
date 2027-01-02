// Filing windows: determines which states and which counties or cities have an open filing window
// at an instant, from stage 5's filing tracks plus the committed season table, using a single
// jurisdiction-aware civil-time clock shared by dispatch and freshness monitoring. A window is
// open from one day before a track opens to seven days after it closes, evaluated in the filing
// authority's time zone. Tracks with unknown closing dates emit provisional daily search and
// escalation tasks rather than disappearing silently. No line logs a key.
import { join } from 'node:path';
import { addDays } from '@citizenrun/rules';
import {
  IsoDateSchema,
  OpeningBasisSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
  effectiveOpeningDate,
  localDateTimeIn,
} from '@citizenrun/shared';
import type { OpeningBasis } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError } from '../lib/bucket.ts';
import { loadSeasonFilings } from '../lib/data-files.ts';
import type { SeasonFilingEntry } from '../lib/data-files.ts';
import { dataDir as defaultDataDir } from '../lib/paths.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import { loadTimezoneRegister, zoneForCounty, zoneForState } from '../lib/timezones.ts';
import type { TimezoneRegister } from '../lib/timezones.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { loadFlCityVoteDays } from '../sources/fl-local-election-calendar.ts';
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
  readonly track?: string | null;
  readonly contestKind?: string | null;
  readonly party?: string | null;
  readonly districtKey?: string | null;
  readonly termClass?: 'regular' | 'remainder' | null;
};

/** One track's independently evaluated filing window on an office. */
export type ParallelTrackWindow = {
  readonly officeSlug: string;
  readonly electionDate: string;
  readonly contestKind: string | null;
  readonly track: string | null;
  readonly opensOn: string;
  readonly closesOn: string;
  readonly party?: string | null;
  readonly districtKey?: string | null;
  readonly termClass?: 'regular' | 'remainder' | null;
};

/** Parallel-track overlap diagnostics for a single office within a cycle. */
export type ParallelTrackOverlap = {
  readonly officeSlug: string;
  readonly generalBeforePrimary: boolean;
  readonly writeInAfterRegularClose: boolean;
  readonly petitionBeforeOpen: boolean;
};

/** An issuer with an open filing window that has no registered filing adapter or snapshot source. */
export type FilingDiscoveryTask = {
  readonly state: string;
  readonly jurisdictionKey: string | null;
  readonly issuer: string;
  readonly opensOn: string;
  readonly closesOn: string;
  readonly electionDate: string;
  readonly reason: 'uncovered_open_filing_window';
};

/** The office of a track: its slug and the jurisdiction it belongs to. */
export type WindowOffice = {
  readonly slug: string;
  readonly jurisdictionKey: string;
  readonly districtKey?: string | null;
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

    const baseOpensOn =
      effectiveOpeningDate({
        opens_on: track.opensOn,
        closes_on: track.closesOn,
        petition_opens: track.petitionOpens ?? null,
        opening_basis: track.openingBasis ?? null,
      }) ?? addDays(track.closesOn, -UNKNOWN_OPEN_LOOKBACK_DAYS);
    const opensOn =
      isValidIsoDate(track.petitionOpens) && track.petitionOpens < baseOpensOn
        ? track.petitionOpens
        : baseOpensOn;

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
 * Resolves each track's own independent `(opensOn, closesOn)` window without collapsing sibling
 * tracks on the same office or cycle. A track whose regular close has passed never closes an
 * independent general track, a linked primary track, a special-election track, a runoff track,
 * or a later same-cycle write-in track.
 */
export function parallelTrackWindows(tracks: readonly WindowTrack[]): ParallelTrackWindow[] {
  const out: ParallelTrackWindow[] = [];
  for (const track of tracks) {
    if (track.closesOn === null) continue;
    const baseOpensOn =
      effectiveOpeningDate({
        opens_on: track.opensOn,
        closes_on: track.closesOn,
        petition_opens: track.petitionOpens ?? null,
        opening_basis: track.openingBasis ?? null,
      }) ?? addDays(track.closesOn, -UNKNOWN_OPEN_LOOKBACK_DAYS);
    const opensOn =
      track.petitionOpens !== undefined &&
      track.petitionOpens !== null &&
      track.petitionOpens < baseOpensOn
        ? track.petitionOpens
        : baseOpensOn;
    out.push({
      officeSlug: track.officeSlug,
      electionDate: track.electionDate,
      contestKind: track.contestKind ?? null,
      track: track.track ?? null,
      opensOn,
      closesOn: track.closesOn,
      ...(track.party !== undefined ? { party: track.party } : {}),
      ...(track.districtKey !== undefined ? { districtKey: track.districtKey } : {}),
      ...(track.termClass !== undefined ? { termClass: track.termClass } : {}),
    });
  }
  return out.sort(
    (a, b) =>
      byteOrder(a.officeSlug, b.officeSlug) ||
      byteOrder(a.electionDate, b.electionDate) ||
      byteOrder(a.contestKind ?? '', b.contestKind ?? '') ||
      byteOrder(a.track ?? '', b.track ?? '') ||
      byteOrder(a.opensOn, b.opensOn) ||
      byteOrder(a.closesOn, b.closesOn),
  );
}

/**
 * Returns every filing track independently open on `today` (using `opensOn - 1 <= today <= closesOn + 7`).
 * Closing one track on an office never closes parallel general, primary, special, runoff, or write-in tracks.
 */
export function openParallelTracks(
  tracks: readonly WindowTrack[],
  today: string,
): ParallelTrackWindow[] {
  return parallelTrackWindows(tracks).filter(
    (win) =>
      addDays(win.opensOn, -WINDOW_LEAD_DAYS) <= today &&
      today <= addDays(win.closesOn, WINDOW_GRACE_DAYS),
  );
}

/**
 * Detects offices whose linked tracks overlap in ways that must remain open independently:
 * - `generalBeforePrimary`: a general/independent route opens or closes before the earliest linked
 *   primary election date in the same calendar year.
 * - `writeInAfterRegularClose`: a same-cycle write-in deadline closes strictly after a regular
 *   (non-write-in) track on the same election closes.
 * - `petitionBeforeOpen`: petition availability precedes the application opening date.
 */
export function detectParallelTrackOverlaps(
  tracks: readonly WindowTrack[],
): ParallelTrackOverlap[] {
  const byOffice = new Map<string, WindowTrack[]>();
  for (const track of tracks) {
    const list = byOffice.get(track.officeSlug) ?? [];
    list.push(track);
    byOffice.set(track.officeSlug, list);
  }
  const overlaps: ParallelTrackOverlap[] = [];
  for (const [officeSlug, officeTracks] of byOffice) {
    const earliestPrimaryByYear = new Map<string, string>();
    for (const t of officeTracks) {
      if (t.contestKind === 'primary' || t.track === 'party_primary') {
        const year = t.electionDate.slice(0, 4);
        const prev = earliestPrimaryByYear.get(year);
        if (prev === undefined || t.electionDate < prev) {
          earliestPrimaryByYear.set(year, t.electionDate);
        }
      }
    }

    let generalBeforePrimary = false;
    let writeInAfterRegularClose = false;
    let petitionBeforeOpen = false;

    const regularCloseByElection = new Map<string, string>();
    for (const t of officeTracks) {
      if (
        t.petitionOpens !== undefined &&
        t.petitionOpens !== null &&
        t.opensOn !== null &&
        t.petitionOpens < t.opensOn
      ) {
        petitionBeforeOpen = true;
      }
      if (t.closesOn === null) continue;
      if (t.track !== 'write_in') {
        const prev = regularCloseByElection.get(t.electionDate);
        if (prev === undefined || t.closesOn > prev) {
          regularCloseByElection.set(t.electionDate, t.closesOn);
        }
      }
      if (t.contestKind === 'general' || t.track === 'independent') {
        const year = t.electionDate.slice(0, 4);
        const primaryDate = earliestPrimaryByYear.get(year);
        if (primaryDate !== undefined) {
          const openDate = effectiveOpeningDate({
            opens_on: t.opensOn,
            closes_on: t.closesOn,
            petition_opens: t.petitionOpens ?? null,
            opening_basis: t.openingBasis ?? null,
          });
          const earliestStart =
            t.petitionOpens !== undefined &&
            t.petitionOpens !== null &&
            (openDate === null || t.petitionOpens < openDate)
              ? t.petitionOpens
              : openDate;
          if (t.closesOn < primaryDate || (earliestStart !== null && earliestStart < primaryDate)) {
            generalBeforePrimary = true;
          }
        }
      }
    }

    for (const t of officeTracks) {
      if (t.track !== 'write_in' || t.closesOn === null) continue;
      const regularClose = regularCloseByElection.get(t.electionDate);
      if (regularClose !== undefined && t.closesOn > regularClose) {
        writeInAfterRegularClose = true;
      }
    }

    if (generalBeforePrimary || writeInAfterRegularClose || petitionBeforeOpen) {
      overlaps.push({
        officeSlug,
        generalBeforePrimary,
        writeInAfterRegularClose,
        petitionBeforeOpen,
      });
    }
  }
  return overlaps.sort((a, b) => byteOrder(a.officeSlug, b.officeSlug));
}

/**
 * One window per distinct (jurisdiction of the track's office, opens_on, closes_on), with the
 * earliest election date among its tracks. Built on `parallelTrackWindows` so transport polling
 * stays grouped by jurisdiction while every parallel track (primary, general/independent, special,
 * runoff, write-in, early petition circulation) keeps its own opening and closing bounds.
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
  track: z.string().nullable().optional(),
});
const ElectionFields = z.object({
  source_key: z.string(),
  office_key: z.string(),
  election_date: IsoDateSchema,
  kind: z.string().nullable().optional(),
  party: z.string().nullable().optional(),
});
const OfficeFields = z.object({
  slug: z.string(),
  jurisdiction_key: z.string(),
  district_key: z.string().nullable().optional(),
});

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

/** Joined stage-5 tracks and stage-2/4 offices for one state. */
export async function stateTrackInputs(
  ctx: RunContext,
  state: string,
): Promise<{ readonly tracks: WindowTrack[]; readonly offices: WindowOffice[] }> {
  const tracks = await rowsOrNone(ctx, 's05-deadlines', state, 'filing_tracks', TrackFields);
  if (tracks.length === 0) {
    return { tracks: [], offices: [] };
  }
  const elections = new Map<
    string,
    { officeSlug: string; date: string; kind: string | null; party: string | null }
  >();
  const offices: WindowOffice[] = [];
  const districtByOffice = new Map<string, string | null>();
  for (const stage of OFFICE_STAGES) {
    for (const row of await rowsOrNone(ctx, stage, state, 'elections', ElectionFields)) {
      if (!elections.has(row.source_key)) {
        elections.set(row.source_key, {
          officeSlug: row.office_key,
          date: row.election_date,
          kind: row.kind ?? null,
          party: row.party ?? null,
        });
      }
    }
    for (const row of await rowsOrNone(ctx, stage, state, 'offices', OfficeFields)) {
      offices.push({
        slug: row.slug,
        jurisdictionKey: row.jurisdiction_key,
        ...(row.district_key !== undefined ? { districtKey: row.district_key } : {}),
      });
      if (!districtByOffice.has(row.slug) && row.district_key !== undefined) {
        districtByOffice.set(row.slug, row.district_key);
      }
    }
  }
  const joined: WindowTrack[] = [];
  for (const track of tracks) {
    const election = elections.get(track.election_key);
    if (election !== undefined) {
      const districtKey = districtByOffice.get(election.officeSlug);
      joined.push({
        officeSlug: election.officeSlug,
        electionDate: election.date,
        opensOn: track.opens_on,
        closesOn: track.closes_on,
        ...(track.petition_opens !== undefined ? { petitionOpens: track.petition_opens } : {}),
        ...(track.opening_basis !== undefined ? { openingBasis: track.opening_basis } : {}),
        ...(track.track !== undefined ? { track: track.track } : {}),
        ...(election.kind !== null ? { contestKind: election.kind } : {}),
        ...(election.party !== null ? { party: election.party } : {}),
        ...(districtKey !== undefined ? { districtKey } : {}),
      });
    }
  }
  return { tracks: joined, offices };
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
  const { tracks, offices } = await stateTrackInputs(ctx, state);
  if (tracks.length === 0) {
    return { windows: [], anomalies: [], provisionalSearches: [] };
  }
  return inspectWindowsFromTracks(state, tracks, offices);
}

/** The windows of one state from its latest complete stage 5 tracks and the elections and offices they are for. */
export async function stateWindows(ctx: RunContext, state: string): Promise<FilingWindow[]> {
  return (await inspectStateWindows(ctx, state)).windows;
}

/**
 * Evaluates a state's grouped transport polling windows alongside its independently open
 * parallel tracks and overlap diagnostics on `today`.
 */
export async function stateParallelTracks(
  ctx: RunContext,
  state: string,
  today: string,
): Promise<{
  readonly windows: FilingWindow[];
  readonly openTracks: ParallelTrackWindow[];
  readonly overlaps: ParallelTrackOverlap[];
}> {
  const { tracks, offices } = await stateTrackInputs(ctx, state);
  if (tracks.length === 0) {
    return { windows: [], openTracks: [], overlaps: [] };
  }
  return {
    windows: windowsFromTracks(state, tracks, offices),
    openTracks: openParallelTracks(tracks, today),
    overlaps: detectParallelTrackOverlaps(tracks),
  };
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
    electionDate: entry.election_date ?? entry.closes_on,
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
    if (
      entry.election_date !== null &&
      !matchesContest(entry, entry.election_date, 'election_date')
    ) {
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
 * Evaluates all states' open transport windows (`open`, `openStates`), active parallel tracks
 * (`parallelTracks`), overlap diagnostics (`overlaps`), and open window records (`openWindowList`)
 * at `now`. Transport polling stays grouped by jurisdiction while every parallel track stays
 * addressable independently.
 */
export async function openParallelTracksByState(
  ctx: RunContext,
  now: Date,
  deps: OpenWindowsDeps = {},
): Promise<{
  readonly open: OpenWindows;
  readonly openStates: Set<string>;
  readonly parallelTracks: Map<string, ParallelTrackWindow[]>;
  readonly overlaps: Map<string, ParallelTrackOverlap[]>;
  readonly openWindowList: FilingWindow[];
}> {
  let zoneOf = deps.zoneOf;
  if (zoneOf === undefined) {
    const register = await loadTimezoneRegister();
    zoneOf = (state, jurisdictionKey = null) =>
      resolveAuthorityZone(register, state, jurisdictionKey);
  }
  const seasonEntries =
    deps.seasonEntries ?? (deps.extraWindows === undefined ? await loadSeasonFilings() : []);
  const extraWindows = [...(deps.extraWindows ?? []), ...windowsFromSeasonFilings(seasonEntries)];
  const byState = new Map<string, FilingWindow[]>();
  for (const window of extraWindows) {
    if (window.state === NATIONAL_STATE) {
      continue;
    }
    const list = byState.get(window.state) ?? [];
    list.push(window);
    byState.set(window.state, list);
  }
  const parallelTracks = new Map<string, ParallelTrackWindow[]>();
  const overlaps = new Map<string, ParallelTrackOverlap[]>();
  for (const state of await listStageStates(ctx, 's05-deadlines')) {
    if (state === NATIONAL_STATE) {
      continue;
    }
    const day = localDate(now, zoneOf(state, null));
    const evaluated = await stateParallelTracks(ctx, state, day);
    const list = byState.get(state) ?? [];
    list.push(...evaluated.windows);
    byState.set(state, list);
    if (evaluated.openTracks.length > 0) {
      parallelTracks.set(state, evaluated.openTracks);
    }
    if (evaluated.overlaps.length > 0) {
      overlaps.set(state, evaluated.overlaps);
    }
  }
  const open: OpenWindows = { states: new Set(), jurisdictions: new Set() };
  const openStates = new Set<string>();
  const openWindowList: FilingWindow[] = [];
  for (const [state, stateList] of byState) {
    for (const win of stateList) {
      const zone = win.timezone ?? zoneOf(win.state, win.jurisdictionKey);
      const day = localDate(now, zone);
      if (isOpen(win, day)) {
        openWindowList.push(win);
      }
    }
    const found = openAmong(stateList, now, zoneOf);
    for (const key of found.states) open.states.add(key);
    for (const key of found.jurisdictions) open.jurisdictions.add(key);
    if (found.states.size > 0 || found.jurisdictions.size > 0) {
      openStates.add(state);
    }
  }
  for (const entry of seasonEntries) {
    const zone = zoneOf(entry.state, entry.jurisdiction_key);
    if (isSeasonWatchDue(entry, now, zone)) {
      if (entry.jurisdiction_key === null) {
        open.states.add(entry.state);
      } else {
        open.jurisdictions.add(entry.jurisdiction_key);
      }
      openStates.add(entry.state);
    }
  }
  openWindowList.sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.jurisdictionKey ?? '', b.jurisdictionKey ?? '') ||
      byteOrder(a.opensOn, b.opensOn) ||
      byteOrder(a.closesOn, b.closesOn),
  );
  return { open, openStates, parallelTracks, overlaps, openWindowList };
}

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
 * Finds every issuer with an open filing window at `now` that has neither a covering registered
 * filing adapter nor an active snapshot-only source, queuing each for discovery.
 *
 * Weekly-sweep turnover deferrals (such as holding roster refreshes through a statutory handover
 * date) are specific to officeholder turnover checks and intentionally never suppress filing-window
 * evaluation or uncovered-issuer discovery here.
 */
export function findUncoveredOpenFilingIssuers(input: {
  readonly windows: readonly FilingWindow[];
  readonly now: Date;
  readonly zoneOf: ZoneResolver;
  readonly coveredStates: ReadonlySet<string>;
  readonly coveredJurisdictions: ReadonlySet<string>;
  /** Informational weekly-sweep turnover holds; never suppress filing checks or discovery. */
  readonly weeklySweepTurnoverDeferrals?: ReadonlyMap<string, string>;
}): FilingDiscoveryTask[] {
  const seen = new Set<string>();
  const tasks: FilingDiscoveryTask[] = [];
  for (const win of input.windows) {
    if (win.state === NATIONAL_STATE) {
      continue;
    }
    const zone = win.timezone ?? input.zoneOf(win.state, win.jurisdictionKey);
    const day = localDate(input.now, zone);
    if (!isOpen(win, day)) {
      continue;
    }
    const covered =
      win.jurisdictionKey === null
        ? input.coveredStates.has(win.state)
        : input.coveredJurisdictions.has(win.jurisdictionKey);
    if (covered) {
      continue;
    }
    const issuer = win.jurisdictionKey ?? stateJurisdictionKey(win.state);
    const dedupeKey = `${win.state}|${issuer}|${win.opensOn}|${win.closesOn}|${win.electionDate}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    tasks.push({
      state: win.state,
      jurisdictionKey: win.jurisdictionKey,
      issuer,
      opensOn: win.opensOn,
      closesOn: win.closesOn,
      electionDate: win.electionDate,
      reason: 'uncovered_open_filing_window',
    });
  }
  return tasks.sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.issuer, b.issuer) ||
      byteOrder(a.opensOn, b.opensOn) ||
      byteOrder(a.closesOn, b.closesOn),
  );
}

export type MissingVoteDayBody = {
  readonly state: string;
  readonly jurisdictionKey: string;
  readonly bodyKind?: string | null;
  readonly schedule?: string | null;
  readonly seats?: number;
};

export type MissingVoteDayStateSummary = {
  readonly state: string;
  readonly bodiesWithoutVoteDay: number;
  readonly seatsWithoutVoteDay: number;
  readonly jurisdictions: readonly string[];
};

/** Statutory spring election calendar metadata for annual/spring local government body kinds. */
export type SpringCalendarState = 'NY' | 'MA' | 'ME' | 'SD' | 'MD' | 'WV' | 'SC';

export const SPRING_CALENDAR_STATES: ReadonlySet<SpringCalendarState> = new Set([
  'NY',
  'MA',
  'ME',
  'SD',
  'MD',
  'WV',
  'SC',
]);

export type StatutorySpringCalendarRule = {
  readonly state: SpringCalendarState;
  readonly bodyKind: string;
  readonly schedules: readonly string[];
  /** Statutory spring 2027 election date when fixed by state law, or null when set by town warrant/charter/ordinance. */
  readonly statutorySpringDate2027: string | null;
  readonly windowStart2027: string;
  readonly windowEnd2027: string;
  readonly citation: string;
  readonly sourceUrl: string;
};

/** Verified statutory spring 2027 election calendar rules for yearly/spring local bodies across NY, MA, ME, SD, MD, WV, and SC. */
export const STATUTORY_SPRING_CALENDARS: readonly StatutorySpringCalendarRule[] = Object.freeze([
  {
    state: 'NY',
    bodyKind: 'village',
    schedules: ['ny_muni_village'],
    statutorySpringDate2027: '2027-03-16',
    windowStart2027: '2027-03-16',
    windowEnd2027: '2027-06-15',
    citation: 'N.Y. Election Law § 15-104(1)(a)',
    sourceUrl: 'https://legislation.nysenate.gov/pdf/laws/ELN15-104',
  },
  {
    state: 'MA',
    bodyKind: 'town',
    schedules: ['ma_muni_town_annual'],
    statutorySpringDate2027: null,
    windowStart2027: '2027-02-01',
    windowEnd2027: '2027-06-30',
    citation: 'M.G.L. c. 39, § 9',
    sourceUrl: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVII/Chapter39/Section9',
  },
  {
    state: 'ME',
    bodyKind: 'town',
    schedules: ['me_muni_local_date'],
    statutorySpringDate2027: null,
    windowStart2027: '2027-03-01',
    windowEnd2027: '2027-06-30',
    citation: '30-A M.R.S. §§ 2525, 2528',
    sourceUrl: 'https://legislature.maine.gov/statutes/30-A/title30-Asec2525.html',
  },
  {
    state: 'SD',
    bodyKind: 'township',
    schedules: ['sd_muni_township_meeting'],
    statutorySpringDate2027: '2027-03-02',
    windowStart2027: '2027-03-02',
    windowEnd2027: '2027-03-09',
    citation: 'SDCL § 8-3-1',
    sourceUrl: 'https://sdlegislature.gov/api/Statutes/8-3-1.html',
  },
  {
    state: 'MD',
    bodyKind: 'municipality',
    schedules: ['md_muni_charter_date'],
    statutorySpringDate2027: null,
    windowStart2027: '2027-03-01',
    windowEnd2027: '2027-06-30',
    citation: "Md. Code, Local Gov't § 4-304(a)(1)",
    sourceUrl:
      'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=glg&section=4-304&enactments=false',
  },
  {
    state: 'WV',
    bodyKind: 'municipality',
    schedules: ['wv_muni_local_date'],
    statutorySpringDate2027: null,
    windowStart2027: '2027-05-01',
    windowEnd2027: '2027-06-30',
    citation: 'W. Va. Code § 8-5-7(a)',
    sourceUrl: 'https://code.wvlegislature.gov/8-5-7/',
  },
  {
    state: 'SC',
    bodyKind: 'municipality',
    schedules: ['sc_muni_local_date'],
    statutorySpringDate2027: null,
    windowStart2027: '2027-03-01',
    windowEnd2027: '2027-06-30',
    citation: 'S.C. Code § 5-15-20',
    sourceUrl: 'https://www.scstatehouse.gov/code/t05c015.php',
  },
]);

export type UndatedSpringBodyInput = {
  readonly state: string;
  readonly jurisdictionKey: string;
  readonly next_election_date: string | null;
  readonly bodyKind?: string | null;
  readonly schedule?: string | null;
  readonly seats?: number;
};

export type UndatedSpringBodyStateSummary = {
  readonly state: SpringCalendarState;
  readonly bodies: number;
  readonly seats: number;
  readonly jurisdictions: readonly string[];
};

export type UndatedSpringBodiesCounter = {
  readonly total: number;
  readonly totalSeats: number;
  readonly byState: readonly UndatedSpringBodyStateSummary[];
  readonly countsByState: Readonly<Record<string, number>>;
};

function isSpringCalendarState(state: string): state is SpringCalendarState {
  return SPRING_CALENDAR_STATES.has(state as SpringCalendarState);
}

/**
 * Counts yearly/spring local bodies across NY, MA, ME, SD, MD, WV, and SC whose
 * `next_election_date` is null so filing monitors surface undated spring bodies alongside
 * uncovered open filing windows.
 */
export function countUndatedSpringBodies(
  bodies: readonly UndatedSpringBodyInput[],
): UndatedSpringBodiesCounter {
  const byState = new Map<SpringCalendarState, { jurisdictions: Set<string>; seats: number }>();
  for (const body of bodies) {
    if (body.next_election_date !== null) continue;
    if (!isSpringCalendarState(body.state)) continue;
    let bucket = byState.get(body.state);
    if (bucket === undefined) {
      bucket = { jurisdictions: new Set<string>(), seats: 0 };
      byState.set(body.state, bucket);
    }
    if (!bucket.jurisdictions.has(body.jurisdictionKey)) {
      bucket.jurisdictions.add(body.jurisdictionKey);
      bucket.seats += body.seats ?? 0;
    }
  }
  const ordered = [...byState.entries()]
    .map(([state, data]): UndatedSpringBodyStateSummary => ({
      state,
      bodies: data.jurisdictions.size,
      seats: data.seats,
      jurisdictions: [...data.jurisdictions].sort(byteOrder),
    }))
    .sort((a, b) => b.bodies - a.bodies || byteOrder(a.state, b.state));

  const countsByState: Record<string, number> = {};
  let total = 0;
  let totalSeats = 0;
  for (const row of ordered) {
    countsByState[row.state] = row.bodies;
    total += row.bodies;
    totalSeats += row.seats;
  }
  return { total, totalSeats, byState: ordered, countsByState };
}

/** Structured `filings.uncovered_open_issuers` telemetry payload including undated spring bodies. */
export type UncoveredOpenIssuersTelemetry = {
  readonly event: 'filings.uncovered_open_issuers';
  readonly uncovered_windows: number;
  readonly uncovered_states: readonly UncoveredIssuerStateSummary[];
  readonly undated_spring_bodies: {
    readonly total: number;
    readonly total_seats: number;
    readonly by_state: Readonly<Record<string, number>>;
  };
};

/** Builds the structured `filings.uncovered_open_issuers` payload with `undated_spring_bodies`. */
export function buildUncoveredOpenIssuersTelemetry(input: {
  readonly summary: readonly UncoveredIssuerStateSummary[];
  readonly undatedSpringBodies: UndatedSpringBodiesCounter;
}): UncoveredOpenIssuersTelemetry {
  const uncoveredWindows = input.summary.reduce((sum, row) => sum + row.count, 0);
  return {
    event: 'filings.uncovered_open_issuers',
    uncovered_windows: uncoveredWindows,
    uncovered_states: input.summary,
    undated_spring_bodies: {
      total: input.undatedSpringBodies.total,
      total_seats: input.undatedSpringBodies.totalSeats,
      by_state: input.undatedSpringBodies.countsByState,
    },
  };
}

/** Aggregates bodies lacking a known upcoming vote day by state (deduplicated by jurisdiction key). */
export function countMissingVoteDayBodiesByState(
  bodies: readonly MissingVoteDayBody[],
): MissingVoteDayStateSummary[] {
  const byState = new Map<string, { jurisdictions: Set<string>; seats: number }>();
  for (const body of bodies) {
    if (body.state === NATIONAL_STATE) continue;
    let entry = byState.get(body.state);
    if (entry === undefined) {
      entry = { jurisdictions: new Set<string>(), seats: 0 };
      byState.set(body.state, entry);
    }
    entry.jurisdictions.add(body.jurisdictionKey);
    entry.seats += body.seats ?? 0;
  }
  return [...byState.entries()]
    .map(([state, data]) => ({
      state,
      bodiesWithoutVoteDay: data.jurisdictions.size,
      seatsWithoutVoteDay: data.seats,
      jurisdictions: [...data.jurisdictions].sort(byteOrder),
    }))
    .sort((a, b) => b.bodiesWithoutVoteDay - a.bodiesWithoutVoteDay || byteOrder(a.state, b.state));
}

/**
 * Finds local bodies in `state` whose recurring/spring offices have no known upcoming election
 * date on or after `today`. Because filing windows only open when a vote day is known, counting
 * missing-vote-day bodies alongside uncovered open windows prevents silent under-reporting.
 */
export function findMissingVoteDayBodies(input: {
  readonly state: string;
  readonly offices: readonly {
    readonly slug: string;
    readonly jurisdictionKey: string;
    readonly schedule?: string | null;
    readonly seats?: number;
  }[];
  readonly elections: readonly { readonly officeSlug: string; readonly date: string }[];
  readonly today: string;
  readonly recurringSchedules?: ReadonlySet<string>;
}): MissingVoteDayBody[] {
  const officesWithUpcoming = new Set<string>();
  for (const election of input.elections) {
    if (election.date >= input.today) {
      officesWithUpcoming.add(election.officeSlug);
    }
  }
  const stateKey = stateJurisdictionKey(input.state);
  const byJurisdiction = new Map<string, { seats: number; schedule: string | null }>();
  for (const office of input.offices) {
    if (office.jurisdictionKey === stateKey) continue;
    if (officesWithUpcoming.has(office.slug)) continue;
    const schedule = office.schedule ?? null;
    if (input.recurringSchedules !== undefined) {
      if (schedule === null || !input.recurringSchedules.has(schedule)) continue;
    }
    const existing = byJurisdiction.get(office.jurisdictionKey);
    if (existing === undefined) {
      byJurisdiction.set(office.jurisdictionKey, {
        seats: office.seats ?? 1,
        schedule,
      });
    } else {
      existing.seats += office.seats ?? 1;
    }
  }
  return [...byJurisdiction.entries()]
    .map(([jurisdictionKey, data]) => ({
      state: input.state,
      jurisdictionKey,
      schedule: data.schedule,
      seats: data.seats,
    }))
    .sort((a, b) => byteOrder(a.jurisdictionKey, b.jurisdictionKey));
}

const MissingDayOfficeFields = z.object({
  slug: z.string(),
  jurisdiction_key: z.string(),
  seats: z.int().min(0).optional(),
});

/**
 * Collects bodies without a known upcoming vote day across states with stage 2/4 offices (plus
 * Florida municipalities currently held runoff-only without a primary/general vote day in
 * `data/fl-city-vote-days.yaml`).
 */
export async function collectMissingVoteDayBodies(
  ctx: RunContext,
  today: string,
  opts: { readonly includeFlCalendar?: boolean } = {},
): Promise<MissingVoteDayBody[]> {
  const out: MissingVoteDayBody[] = [];
  const seen = new Set<string>();
  const states = new Set<string>();
  for (const stage of OFFICE_STAGES) {
    for (const state of await listStageStates(ctx, stage)) {
      if (state !== NATIONAL_STATE) states.add(state);
    }
  }
  for (const state of [...states].sort(byteOrder)) {
    const offices: { slug: string; jurisdictionKey: string; seats: number }[] = [];
    const elections: { officeSlug: string; date: string }[] = [];
    for (const stage of OFFICE_STAGES) {
      for (const row of await rowsOrNone(ctx, stage, state, 'offices', MissingDayOfficeFields)) {
        offices.push({
          slug: row.slug,
          jurisdictionKey: row.jurisdiction_key,
          seats: row.seats ?? 1,
        });
      }
      for (const row of await rowsOrNone(ctx, stage, state, 'elections', ElectionFields)) {
        elections.push({ officeSlug: row.office_key, date: row.election_date });
      }
    }
    if (offices.length === 0) continue;
    for (const body of findMissingVoteDayBodies({ state, offices, elections, today })) {
      const key = `${body.state}|${body.jurisdictionKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(body);
    }
  }
  if (opts.includeFlCalendar !== false) {
    try {
      const flDays = await loadFlCityVoteDays();
      for (const city of flDays.cities) {
        if (city.next_vote_date !== null) continue;
        if (!city.held_runoff_only) continue;
        const key = `FL|${city.unit_key}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          state: 'FL',
          jurisdictionKey: city.unit_key,
          bodyKind: 'city',
          seats: 0,
        });
      }
    } catch {
      // Optional calendar file absent in synthetic test environments.
    }
  }
  return out;
}

export type UncoveredIssuerStateSummary = {
  readonly state: string;
  readonly count: number;
  readonly earliestClose: string;
  readonly latestClose: string;
  readonly issuers: readonly string[];
  readonly missingVoteDayBodies?: number;
  readonly missingVoteDaySeats?: number;
};

/**
 * Aggregates uncovered open-filing-window issuers by state, ordered by earliest closing date then
 * state code, so hourly filing plans can emit a concise per-state visibility alarm. When
 * `missingByState` is provided, also merges per-state counts of bodies lacking a known vote day.
 */
export function summarizeUncoveredOpenFilingIssuers(
  tasks: readonly FilingDiscoveryTask[],
  missingByState?: readonly MissingVoteDayStateSummary[],
): UncoveredIssuerStateSummary[] {
  const byState = new Map<
    string,
    {
      earliestClose: string;
      latestClose: string;
      issuers: Set<string>;
      count: number;
      missingVoteDayBodies?: number;
      missingVoteDaySeats?: number;
    }
  >();
  for (const task of tasks) {
    const existing = byState.get(task.state);
    if (existing === undefined) {
      byState.set(task.state, {
        earliestClose: task.closesOn,
        latestClose: task.closesOn,
        issuers: new Set([task.issuer]),
        count: 1,
      });
      continue;
    }
    if (task.closesOn < existing.earliestClose) {
      existing.earliestClose = task.closesOn;
    }
    if (task.closesOn > existing.latestClose) {
      existing.latestClose = task.closesOn;
    }
    existing.issuers.add(task.issuer);
    existing.count += 1;
  }
  if (missingByState !== undefined) {
    const missingMap = new Map(missingByState.map((m) => [m.state, m]));
    for (const [state, data] of byState) {
      const missing = missingMap.get(state);
      data.missingVoteDayBodies = missing?.bodiesWithoutVoteDay ?? 0;
      data.missingVoteDaySeats = missing?.seatsWithoutVoteDay ?? 0;
    }
    for (const missing of missingByState) {
      if (missing.bodiesWithoutVoteDay === 0 || byState.has(missing.state)) continue;
      byState.set(missing.state, {
        earliestClose: 'none',
        latestClose: 'none',
        issuers: new Set<string>(),
        count: 0,
        missingVoteDayBodies: missing.bodiesWithoutVoteDay,
        missingVoteDaySeats: missing.seatsWithoutVoteDay,
      });
    }
  }
  return [...byState.entries()]
    .map(([state, data]) => ({
      state,
      count: data.count,
      earliestClose: data.earliestClose,
      latestClose: data.latestClose,
      issuers: [...data.issuers].sort(byteOrder),
      ...(data.missingVoteDayBodies !== undefined
        ? { missingVoteDayBodies: data.missingVoteDayBodies }
        : {}),
      ...(data.missingVoteDaySeats !== undefined
        ? { missingVoteDaySeats: data.missingVoteDaySeats }
        : {}),
    }))
    .sort((a, b) => byteOrder(a.earliestClose, b.earliestClose) || byteOrder(a.state, b.state));
}

/** Formats uncovered open-filing issuer state summaries as concise one-line operator logs. */
export function formatUncoveredOpenFilingSummary(
  summaries: readonly UncoveredIssuerStateSummary[],
): string[] {
  return summaries.map((row) => {
    const base = `uncovered_open_issuers state=${row.state} windows=${String(row.count)} issuers=${String(row.issuers.length)} earliest_close=${row.earliestClose} latest_close=${row.latestClose}`;
    return row.missingVoteDayBodies === undefined
      ? base
      : `${base} missing_vote_day_bodies=${String(row.missingVoteDayBodies)}`;
  });
}

/**
 * Whether a source is due on the run at `now`: a national source only on the 09:29 UTC run; a
 * county or city source every run while its jurisdiction's window is open; a statewide source
 * every run while its state has an open statewide window; any other only on the 09:29 UTC run.
 * When `overdue` is true (an eligible due source whose daily check failed or had no receipt),
 * it carries forward into subsequent hourly runs even after 09 UTC.
 */
export function dueThisRun(
  subject: DueSubject,
  open: OpenWindows,
  now: Date,
  overdue = false,
): boolean {
  if (overdue) {
    return true;
  }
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

// ---------------------------------------------------------------------------------------------
// Filing-office watch registry & alarms

/** Known dead or unrelated filing-office entries that must stay excluded from the watch registry. */
export const EXCLUDED_FILING_OFFICES: readonly {
  readonly state: string;
  readonly keyword: string;
}[] = [
  { state: 'TX', keyword: 'hale' },
  { state: 'MT', keyword: 'carter' },
  { state: 'AK', keyword: 'homer' },
  { state: 'AK', keyword: 'soldotna' },
  { state: 'AK', keyword: 'unalaska' },
  { state: 'GA', keyword: 'donalsonville' },
  { state: 'GA', keyword: 'young harris' },
  { state: 'GA', keyword: 'ocilla' },
];

function isExcludedFilingOffice(
  state: string,
  name: string,
  urls: readonly (string | null)[],
): boolean {
  const lowerName = name.toLowerCase();
  const lowerUrls = urls.filter((u): u is string => u !== null).map((u) => u.toLowerCase());
  return EXCLUDED_FILING_OFFICES.some(
    (entry) =>
      entry.state === state &&
      (lowerName.includes(entry.keyword) ||
        lowerUrls.some((u) => u.includes(entry.keyword.replaceAll(' ', '')))),
  );
}

export const FilingOfficeLinkWatchModeSchema = z.enum([
  'fixed_url',
  'parent_page_dated',
  'parent_page_opaque',
  'parent_page_links',
  'unknown',
]);
export type FilingOfficeLinkWatchMode = z.infer<typeof FilingOfficeLinkWatchModeSchema>;

export const FilingOfficeEntrySchema = z
  .strictObject({
    id: SlugSchema,
    state: StateCodeSchema,
    name: z.string().min(1).max(200),
    jurisdiction_key: SourceKeySchema.nullable(),
    level: z.enum([
      'state',
      'county',
      'city',
      'town',
      'school_district',
      'special_district',
      'other',
    ]),
    contests_covered: z.array(z.string().min(1).max(60)).min(1).max(20),
    watch_url: SafeUrlSchema.nullable(),
    first_signal_route: SafeUrlSchema.nullable(),
    proof_route: SafeUrlSchema.nullable(),
    backup_route: SafeUrlSchema.nullable(),
    link_watch_mode: FilingOfficeLinkWatchModeSchema,
    last_checked_on: IsoDateSchema.nullable(),
    last_new_candidate_on: IsoDateSchema.nullable(),
    seats_estimated: z.int().min(0).default(0),
    proven: z.boolean().default(false),
  })
  .superRefine((entry, ctx) => {
    if (
      isExcludedFilingOffice(entry.state, entry.name, [
        entry.watch_url,
        entry.first_signal_route,
        entry.proof_route,
        entry.backup_route,
      ])
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['watch_url'],
        message: 'excluded dead or unrelated filing-office URL is not permitted in the registry',
      });
    }
  });
export type FilingOfficeEntry = z.infer<typeof FilingOfficeEntrySchema>;

export const FilingOfficesFileSchema = z
  .array(FilingOfficeEntrySchema)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, index) => {
      if (seen.has(entry.id)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'id'],
          message: `duplicate filing office id ${entry.id}`,
        });
      }
      seen.add(entry.id);
    });
  });

/** Loads and validates `data/filings/filing-offices.yaml`. Returns `[]` if the file does not exist. */
export async function loadFilingOffices(
  dir: string = defaultDataDir(),
): Promise<readonly FilingOfficeEntry[]> {
  const path = join(dir, 'filings', 'filing-offices.yaml');
  try {
    return await readYamlFile(path, FilingOfficesFileSchema);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

/** Days after filing close before an empty candidate list raises an unverified-zero alarm. */
export const ZERO_NAMES_AFTER_CLOSE_DAYS = 2;
/** Days an active filing window may go without a new candidate before raising a stalled-list alarm. */
export const STALLED_LIST_DAYS = 4;

export type FilingOfficeAlarmKind =
  'open_window_no_address' | 'zero_names_after_close' | 'list_stalled_during_window';

export interface FilingOfficeAlarm {
  readonly officeId: string;
  readonly state: string;
  readonly officeName: string;
  readonly kind: FilingOfficeAlarmKind;
  readonly electionDate: string;
  readonly opensOn: string;
  readonly closesOn: string;
  readonly seatsEstimated: number;
  /** Always false on `zero_names_after_close`: an empty list never implies uncontested unless explicitly stated. */
  readonly claimNoCandidates: boolean;
  readonly detail: string;
}

export interface FilingOfficeWatchCheck {
  readonly office: FilingOfficeEntry;
  readonly window: FilingWindow;
  readonly candidateCount: number;
  /** True only when the filing office itself explicitly writes "no candidates filed" / "no petitions filed". */
  readonly explicitNoCandidates?: boolean;
  /** Override for last date a new candidate appeared on the watched list (defaults to `office.last_new_candidate_on`). */
  readonly lastNewCandidateOn?: string | null;
}

function diffIsoDays(earlier: string, later: string): number {
  const a = Date.parse(`${earlier}T00:00:00.000Z`);
  const b = Date.parse(`${later}T00:00:00.000Z`);
  return Math.round((b - a) / 86_400_000);
}

/**
 * Evaluates the three filing-office watch alarms on `today` (ISO `YYYY-MM-DD`):
 * 1. `open_window_no_address`: window is open and the office has neither a watch URL nor proof route.
 * 2. `zero_names_after_close`: two or more days past close with zero names and no explicit office
 *    statement that nobody filed (never asserts uncontested/no candidates on its own).
 * 3. `list_stalled_during_window`: list unchanged for four or more days while the window is open.
 */
export function evaluateFilingOfficeAlarms(
  checks: readonly FilingOfficeWatchCheck[],
  today: string,
): {
  readonly alarms: readonly FilingOfficeAlarm[];
  readonly confirmedNoCandidateOfficeIds: readonly string[];
} {
  const alarms: FilingOfficeAlarm[] = [];
  const confirmedNoCandidateOfficeIds: string[] = [];

  for (const check of checks) {
    const { office, window: win } = check;
    const hasAddress = office.watch_url !== null || office.proof_route !== null;
    const openNow = isOpen(win, today);

    // Alarm 1: open filing window with no watch/proof address.
    if (openNow && !hasAddress) {
      alarms.push({
        officeId: office.id,
        state: office.state,
        officeName: office.name,
        kind: 'open_window_no_address',
        electionDate: win.electionDate,
        opensOn: win.opensOn,
        closesOn: win.closesOn,
        seatsEstimated: office.seats_estimated,
        claimNoCandidates: false,
        detail: 'filing window is open and no watch or proof address is on file',
      });
    }

    // Alarm 2: zero names 2+ days after close (never assert uncontested unless office explicitly states so).
    const twoDaysAfterClose = addDays(win.closesOn, ZERO_NAMES_AFTER_CLOSE_DAYS);
    if (today >= twoDaysAfterClose && check.candidateCount === 0) {
      if (check.explicitNoCandidates === true) {
        confirmedNoCandidateOfficeIds.push(office.id);
      } else {
        alarms.push({
          officeId: office.id,
          state: office.state,
          officeName: office.name,
          kind: 'zero_names_after_close',
          electionDate: win.electionDate,
          opensOn: win.opensOn,
          closesOn: win.closesOn,
          seatsEstimated: office.seats_estimated,
          claimNoCandidates: false,
          detail:
            'zero candidates seen at least two days after close without an explicit no-candidate statement from the office',
        });
      }
    }

    // Alarm 3: list unchanged for 4+ days while the filing window is open.
    const activelyOpen = win.opensOn <= today && today <= win.closesOn;
    if (activelyOpen && hasAddress) {
      const lastNew =
        check.lastNewCandidateOn !== undefined
          ? check.lastNewCandidateOn
          : office.last_new_candidate_on;
      const anchor = lastNew !== null && lastNew >= win.opensOn ? lastNew : win.opensOn;
      if (diffIsoDays(anchor, today) >= STALLED_LIST_DAYS) {
        alarms.push({
          officeId: office.id,
          state: office.state,
          officeName: office.name,
          kind: 'list_stalled_during_window',
          electionDate: win.electionDate,
          opensOn: win.opensOn,
          closesOn: win.closesOn,
          seatsEstimated: office.seats_estimated,
          claimNoCandidates: false,
          detail: `candidate list unchanged for ${String(diffIsoDays(anchor, today))} days while filing window is open`,
        });
      }
    }
  }

  alarms.sort(
    (a, b) =>
      b.seatsEstimated - a.seatsEstimated ||
      byteOrder(a.closesOn, b.closesOn) ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.officeId, b.officeId) ||
      byteOrder(a.kind, b.kind),
  );
  confirmedNoCandidateOfficeIds.sort(byteOrder);

  return { alarms, confirmedNoCandidateOfficeIds };
}

export interface UnaddressedOfficeReportRow {
  readonly officeId: string;
  readonly state: string;
  readonly officeName: string;
  readonly seatsEstimated: number;
  readonly closesOn: string | null;
  readonly electionDate: string | null;
  readonly status: 'nobody_looks';
}

/**
 * Daily report of filing offices without a watch/proof address, ordered by seats descending and
 * earliest closing date ascending.
 */
export function officesWithoutAddressReport(
  offices: readonly FilingOfficeEntry[],
  windowsByOfficeId: ReadonlyMap<string, FilingWindow>,
): UnaddressedOfficeReportRow[] {
  const rows: UnaddressedOfficeReportRow[] = [];
  for (const office of offices) {
    if (office.watch_url !== null || office.proof_route !== null) continue;
    const win = windowsByOfficeId.get(office.id);
    rows.push({
      officeId: office.id,
      state: office.state,
      officeName: office.name,
      seatsEstimated: office.seats_estimated,
      closesOn: win?.closesOn ?? null,
      electionDate: win?.electionDate ?? null,
      status: 'nobody_looks',
    });
  }
  return rows.sort(
    (a, b) =>
      b.seatsEstimated - a.seatsEstimated ||
      byteOrder(a.closesOn ?? '9999-12-31', b.closesOn ?? '9999-12-31') ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.officeId, b.officeId),
  );
}
