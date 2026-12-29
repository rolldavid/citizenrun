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
};

/** One track's independently evaluated filing window on an office. */
export type ParallelTrackWindow = {
  readonly officeSlug: string;
  readonly electionDate: string;
  readonly contestKind: string | null;
  readonly track: string | null;
  readonly opensOn: string;
  readonly closesOn: string;
};

/** Parallel-track overlap diagnostics for a single office within a cycle. */
export type ParallelTrackOverlap = {
  readonly officeSlug: string;
  readonly generalBeforePrimary: boolean;
  readonly writeInAfterRegularClose: boolean;
  readonly petitionBeforeOpen: boolean;
};

/** The office of a track: its slug and the jurisdiction it belongs to. */
export type WindowOffice = { readonly slug: string; readonly jurisdictionKey: string };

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
  const jurisdictionOf = new Map(offices.map((office) => [office.slug, office.jurisdictionKey]));
  const statewide = stateJurisdictionKey(state);
  const windows = new Map<string, FilingWindow>();
  for (const track of tracks) {
    if (track.closesOn === null) {
      continue;
    }
    const opensOn =
      effectiveOpeningDate({
        opens_on: track.opensOn,
        closes_on: track.closesOn,
        petition_opens: track.petitionOpens ?? null,
        opening_basis: track.openingBasis ?? null,
      }) ?? addDays(track.closesOn, -UNKNOWN_OPEN_LOOKBACK_DAYS);
    const jurisdiction = jurisdictionOf.get(track.officeSlug);
    if (jurisdiction === undefined) {
      continue;
    }
    const jurisdictionKey = jurisdiction === statewide ? null : jurisdiction;
    const id = JSON.stringify([jurisdictionKey, opensOn, track.closesOn]);
    const found = windows.get(id);
    if (found === undefined || track.electionDate < found.electionDate) {
      windows.set(id, {
        state,
        jurisdictionKey,
        opensOn,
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

/**
 * Resolves each track's own independent `(opensOn, closesOn)` window without collapsing sibling
 * tracks on the same office or cycle. A track whose regular close has passed never closes an
 * independent general track, a linked primary track, a special-election track, or a later
 * same-cycle write-in track.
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
 * Closing one track on an office never closes parallel general, primary, special, or write-in tracks.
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

/** The windows of one state from its latest complete stage 5 tracks and the elections and offices they are for. */
export async function stateWindows(ctx: RunContext, state: string): Promise<FilingWindow[]> {
  const tracks = await rowsOrNone(ctx, 's05-deadlines', state, 'filing_tracks', TrackFields);
  if (tracks.length === 0) {
    return [];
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
  return windowsFromTracks(state, joined, offices);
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
 * The open windows at `now` from every state's latest stage 5 output plus the committed season
 * table (`data/filings/season-2027.yaml`). A state with no stage 5 output, or an incomplete one,
 * still inherits any open season-table window.
 */
export async function openWindows(
  ctx: RunContext,
  now: Date,
  deps: OpenWindowsDeps = {},
): Promise<OpenWindows> {
  let zoneOf = deps.zoneOf;
  if (zoneOf === undefined) {
    const register = await loadTimezoneRegister();
    zoneOf = (state) => zoneForState(register, state);
  }
  const extraWindows = deps.extraWindows ?? windowsFromSeasonFilings(await loadSeasonFilings());
  const windows: FilingWindow[] = [...extraWindows];
  for (const state of await listStageStates(ctx, 's05-deadlines')) {
    if (state !== NATIONAL_STATE) {
      windows.push(...(await stateWindows(ctx, state)));
    }
  }
  return openAmong(windows, now, zoneOf);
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
