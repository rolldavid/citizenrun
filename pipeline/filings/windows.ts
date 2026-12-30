// Filing windows (D-945, the due table of PIPE-filings): which states and which counties or cities
// have an open filing window at an instant, from stage 5's filing tracks of each state, and whether
// a filings source is due on a run. A window is open from the day before a track opens to 7 days
// after it closes, the day read in the state's default zone (PIPE-timezones). No line logs a key.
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
import { loadTimezoneRegister, zoneForState } from '../lib/timezones.ts';
import { StageFileInvalid, listStageStates, loadStageRows } from '../stages/shared/stage-io.ts';

export type FilingWindow = {
  readonly state: string;
  readonly jurisdictionKey: string | null;
  readonly opensOn: string;
  readonly closesOn: string;
  readonly electionDate: string;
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
};

/** The open windows at an instant: states with an open statewide window, and open county or city jurisdictions. */
export type OpenWindows = { states: Set<string>; jurisdictions: Set<string> };

/** A source whose due run is decided: a filing adapter, a finance registration source or a snapshot-only list. */
export type DueSubject = {
  readonly state: string;
  /** Set for a county or city source (its data/sources.yaml `jurisdiction_key`); absent or null for a statewide one. */
  readonly jurisdictionKey?: string | null;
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

/** The key of a statewide office's jurisdiction. */
function stateJurisdictionKey(state: string): string {
  return `state:${state}`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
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
  const jurisdictionOf = new Map(offices.map((office) => [office.slug, office.jurisdictionKey]));
  const statewide = stateJurisdictionKey(state);
  const windows = new Map<string, FilingWindow>();
  for (const track of parallelTrackWindows(tracks)) {
    const jurisdiction = jurisdictionOf.get(track.officeSlug);
    if (jurisdiction === undefined) {
      continue;
    }
    const jurisdictionKey = jurisdiction === statewide ? null : jurisdiction;
    const id = JSON.stringify([jurisdictionKey, track.opensOn, track.closesOn]);
    const found = windows.get(id);
    if (found === undefined || track.electionDate < found.electionDate) {
      windows.set(id, {
        state,
        jurisdictionKey,
        opensOn: track.opensOn,
        closesOn: track.closesOn,
        electionDate: track.electionDate,
      });
    }
  }
  return [...windows.values()].sort(
    (a, b) =>
      byteOrder(a.jurisdictionKey ?? '', b.jurisdictionKey ?? '') ||
      byteOrder(a.opensOn, b.opensOn) ||
      byteOrder(a.closesOn, b.closesOn),
  );
}

/** Open when `opens_on - 1 day <= today <= closes_on + 7 days`; `today` is the local date in the state's zone. */
export function isOpen(window: FilingWindow, today: string): boolean {
  return (
    addDays(window.opensOn, -WINDOW_LEAD_DAYS) <= today &&
    today <= addDays(window.closesOn, WINDOW_GRACE_DAYS)
  );
}

/** The local date at `now` in `zone`; the fallback zone (America/New_York) when the zone is null. */
export function localDate(now: Date, zone: string | null): string {
  return localDateTimeIn(zone, now).date;
}

/** The open windows among `windows` at `now`, each state's day read in its zone. Pure. */
export function openAmong(
  windows: readonly FilingWindow[],
  now: Date,
  zoneOf: (state: string) => string | null,
): OpenWindows {
  const states = new Set<string>();
  const jurisdictions = new Set<string>();
  const today = new Map<string, string>();
  for (const window of windows) {
    let day = today.get(window.state);
    if (day === undefined) {
      day = localDate(now, zoneOf(window.state));
      today.set(window.state, day);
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

/** The windows of one state from its latest complete stage 5 tracks and the elections and offices they are for. */
export async function stateWindows(ctx: RunContext, state: string): Promise<FilingWindow[]> {
  const { tracks, offices } = await stateTrackInputs(ctx, state);
  return tracks.length === 0 ? [] : windowsFromTracks(state, tracks, offices);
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
    electionDate: entry.election_date,
  }));
}

/**
 * True when `now` falls inside a season entry's intensive hourly watch window or on one of its
 * scheduled post-close follow-up dates, evaluated in `zone` (the state's default time zone).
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
 * Compares every vote day in the season table against known calendar contests `(state, electionDate)`.
 * Any season vote day without a matching contest in `calendar` is reported as a gap.
 */
export function findSeasonCalendarGaps(
  entries: readonly SeasonFilingEntry[],
  calendar: readonly { readonly state: string; readonly electionDate: string }[],
): SeasonCalendarGap[] {
  const covered = new Set(calendar.map((item) => `${item.state}:${item.electionDate}`));
  const gaps: SeasonCalendarGap[] = [];
  for (const entry of entries) {
    if (!covered.has(`${entry.state}:${entry.election_date}`)) {
      gaps.push({
        id: entry.id,
        state: entry.state,
        place: entry.place,
        electionDate: entry.election_date,
        role: 'election_date',
      });
    }
    if (entry.general_date !== null && !covered.has(`${entry.state}:${entry.general_date}`)) {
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
  /** The state's default zone, null when it has none; data/timezones.yaml when not given. */
  readonly zoneOf?: (state: string) => string | null;
  /** Extra windows merged with stage 5 tracks; data/filings/season-2027.yaml when not given. */
  readonly extraWindows?: readonly FilingWindow[];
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
    zoneOf = (state) => zoneForState(register, state);
  }
  const extraWindows = deps.extraWindows ?? windowsFromSeasonFilings(await loadSeasonFilings());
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
    const day = localDate(now, zoneOf(state));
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
    const day = localDate(now, zoneOf(state));
    for (const win of stateList) {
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
 * The open windows at `now` from every state's latest stage 5 output plus the committed season
 * table (`data/filings/season-2027.yaml`). A state with no stage 5 output, or an incomplete one,
 * still inherits any open season-table window.
 */
export async function openWindows(
  ctx: RunContext,
  now: Date,
  deps: OpenWindowsDeps = {},
): Promise<OpenWindows> {
  const { open } = await openParallelTracksByState(ctx, now, deps);
  return open;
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
  readonly zoneOf: (state: string) => string | null;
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
    const day = localDate(input.now, input.zoneOf(win.state));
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
