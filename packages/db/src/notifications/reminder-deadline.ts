// The deadline a stored reminder names when it is sent or listed, read from current rows.
import {
  dayDispute,
  filingWindowState,
  headlineDispute,
  isTrackKind,
  speakingTracks,
  sureWindow,
  trackDispute,
  trackSelected,
} from '@citizenrun/shared';
import type { WindowConflicts, WindowDispute } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

export type Confidence = 'high' | 'medium' | 'low';

/** One filing track of a reminder's election. */
export type ReminderTrack = {
  track: string;
  closesOn: string | null;
  /** `HH:MM`; null unless a source states the hour. */
  closesTime: string | null;
  confidence: string;
  sourceUrl: string | null;
  /** The first and the last closing day its sources give; null while they agree. */
  unsettled: UnsettledDays;
};

type UnsettledDays = WindowDispute['closes'];

/** A reminder's election as it stands now, with every one of its tracks, by kind. */
export type ReminderElection = {
  id: string;
  electionDate: string;
  retired: boolean;
  partisan: boolean | null;
  filingDeadline: string | null;
  filingDeadlineTime: string | null;
  /** The same of the headline deadline. */
  unsettled: UnsettledDays;
  tracks: ReminderTrack[];
};

/** What a stored reminder counted to. */
export type StoredDeadline = { closesOn: string; closesTime: string | null };

/** The deadline to name, and the confidence and source of the track that holds it. */
export type CurrentDeadline = StoredDeadline & {
  track: { confidence: Confidence; sourceUrl: string | null } | null;
};

function isConfidence(value: string): value is Confidence {
  return value === 'high' || value === 'medium' || value === 'low';
}

/**
 * The elections of the reminders, by id, in one statement. A closing day or hour the election's
 * sources differ on is left out of the track it is of, and of the election where it is its main day
 * (`headlineDispute`), so no reminder names that day.
 */
export async function loadReminderElections(
  db: Db | Tx,
  electionIds: readonly string[],
): Promise<Map<string, ReminderElection>> {
  if (electionIds.length === 0) {
    return new Map();
  }
  // index: elections_pkey, offices_pkey, filing_tracks_track_key
  const rows = await db.execute<ReminderElection & { conflict: WindowConflicts }>(
    sql`select e.id, e.election_date::text as "electionDate",
               e.retired_at is not null as retired, o.partisan,
               e.filing_deadline::text as "filingDeadline",
               to_char(e.filing_deadline_time, 'HH24:MI') as "filingDeadlineTime",
               e.deadline_conflict as conflict,
               coalesce((select json_agg(json_build_object(
                           'track', t.track,
                           'closesOn', t.closes_on::text,
                           'closesTime', to_char(t.closes_time, 'HH24:MI'),
                           'confidence', t.confidence,
                           'sourceUrl', t.source_url) order by t.track)
                         from filing_tracks t where t.election_id = e.id), '[]'::json) as tracks
        from elections e join offices o on o.id = e.office_id
        where e.id = any(${sql.param(electionIds)}::uuid[])`,
    'objects',
  );
  return new Map(
    rows.map(({ conflict, ...row }) => {
      const tracks = row.tracks.map((track) => ({ ...track, opensOn: null }));
      const main = {
        opensOn: null,
        closesOn: row.filingDeadline,
        closesTime: row.filingDeadlineTime,
      };
      const dispute = headlineDispute(main, tracks, conflict);
      const headline = sureWindow(main, dispute);
      return [
        row.id,
        {
          ...row,
          filingDeadline: headline.closesOn,
          filingDeadlineTime: headline.closesTime,
          unsettled: dispute.closes,
          tracks: tracks.map(({ opensOn, ...track }) => {
            const of = trackDispute({ ...track, opensOn }, conflict);
            const { closesOn, closesTime } = sureWindow({ ...track, opensOn }, of);
            return { ...track, closesOn, closesTime, unsettled: of.closes };
          }),
        },
      ];
    }),
  );
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type DatedTrack = ReminderTrack & { closesOn: string };

function isDated(track: ReminderTrack): track is DatedTrack {
  return track.closesOn !== null;
}

function deadlineOf(date: StoredDeadline, track: ReminderTrack | undefined): CurrentDeadline {
  return {
    closesOn: date.closesOn,
    closesTime: date.closesTime,
    track:
      track !== undefined && isConfidence(track.confidence)
        ? { confidence: track.confidence, sourceUrl: track.sourceUrl }
        : null,
  };
}

/**
 * Whether filing has closed at `now` by the rule every page shows (L-filing-window-state): at the closing
 * minute in the office's zone, and with no closing hour on file after the end of the day (D-081).
 */
export function reminderClosed(deadline: StoredDeadline, zone: string | null, now: Date): boolean {
  const { closesOn, closesTime } = deadline;
  return filingWindowState({ opensOn: null, closesOn, closesTime, zone }, now).state === 'closed';
}

/**
 * The whole seconds from `now` until `reminderClosed`, rounded up, and `atMost` when it stays open
 * that long. Found by asking the rule itself, so a night on which clocks change is no special case.
 */
export function secondsUntilClosed(
  deadline: StoredDeadline,
  zone: string | null,
  now: Date,
  atMost: number,
): number {
  const closedAfter = (seconds: number): boolean =>
    reminderClosed(deadline, zone, new Date(now.getTime() + seconds * 1000));
  let low = 0;
  let high = atMost;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (closedAfter(middle)) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

const DAY_MS = 86_400_000;

// Whole days between two `YYYY-MM-DD` dates, whichever is first.
function daysApart(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS;
}

type Declared = { ballotLine: string | null } | null;

// The tracks a declaration's ballot line selects; none without a declaration.
function selectedTracks(election: ReminderElection, declaration: Declared): ReminderTrack[] {
  if (declaration === null) {
    return [];
  }
  const { tracks } = election;
  const kinds = tracks.map((row) => row.track);
  return tracks.filter(
    (row) =>
      isTrackKind(row.track) &&
      trackSelected(declaration.ballotLine, election.partisan, row.track, kinds),
  );
}

/**
 * The days the sources give in place of the one a reminder counted to, by the tracks the declaration
 * selects, or with none by the election's own (`dayDispute`). Null while they do not differ on it.
 */
function daysInDispute(
  election: ReminderElection | undefined,
  storedDay: string,
  declaration: Declared,
): UnsettledDays {
  if (election === undefined || election.retired) {
    return null;
  }
  const selected = selectedTracks(election, declaration);
  if (selected.length > 0) {
    return dayDispute(storedDay, selected);
  }
  // The main day speaks for everybody too: it may be disputed with no track on file that gives it.
  const main = { track: 'main', closesOn: null, unsettled: election.unsettled };
  return dayDispute(
    storedDay,
    election.unsettled === null ? election.tracks : [main, ...election.tracks],
  );
}

/**
 * Whether a reminder can say today that the day it counted to is not settled. That ends with the
 * election, or with the last of the days the sources give.
 */
export function reminderUnsettled(
  election: ReminderElection | undefined,
  storedDay: string,
  declaration: Declared,
  today: string,
): boolean {
  const days = daysInDispute(election, storedDay, declaration);
  return (
    days !== null && election !== undefined && today <= days.last && today <= election.electionDate
  );
}

/**
 * The deadline a reminder names now (D-1115); `today` is the calendar date in the office's zone.
 * For an open declaration, the track its ballot line selects: the one still closing on the stored
 * date, the declarer's own before the incumbent track. When no selected track closes that day any
 * more, the date moved: of the tracks still open, the own ones first, the one closing nearest to
 * the stored date. A closed track is taken only when every one has closed, and the caller then
 * skips the reminder. A track of a few never stands in for a disputed one. With no declaration, or no
 * such track, the election's headline deadline; for a follower a track that speaks for everybody and
 * still closes on the stored date goes before a headline that moved off it.
 * Null when the election is retired, states no date any more or its sources differ on the stored day:
 * a date no row holds is not sent.
 * An election that is not held keeps the stored values.
 */
export function currentDeadline(
  election: ReminderElection | undefined,
  stored: StoredDeadline,
  declaration: Declared,
  today: string,
): CurrentDeadline | null {
  if (election === undefined) {
    return deadlineOf(stored, undefined);
  }
  if (election.retired || daysInDispute(election, stored.closesOn, declaration) !== null) {
    return null;
  }
  const { tracks } = election;
  if (declaration !== null) {
    const selected = selectedTracks(election, declaration);
    if (selected.length > 0) {
      const byKind = (a: DatedTrack, b: DatedTrack): number =>
        Number(a.track === 'incumbent') - Number(b.track === 'incumbent');
      const dated = selected.filter(isDated);
      const [unmoved] = dated.filter((row) => row.closesOn === stored.closesOn).sort(byKind);
      const speaking = speakingTracks(selected);
      const unsure = speaking.some((row) => row.unsettled !== null);
      const movable = dated.filter(
        (row) => !unsure || (speaking.includes(row) && dayDispute(row.closesOn, selected) === null),
      );
      const open = movable.filter((row) => row.closesOn >= today);
      const [moved] = (open.length > 0 ? open : movable).sort(
        (a, b) =>
          byKind(a, b) ||
          daysApart(a.closesOn, stored.closesOn) - daysApart(b.closesOn, stored.closesOn) ||
          compareText(a.closesOn, b.closesOn) ||
          compareText(a.track, b.track),
      );
      const chosen = unmoved ?? moved;
      return chosen === undefined ? null : deadlineOf(chosen, chosen);
    }
  }
  const { filingDeadline } = election;
  if (declaration === null && filingDeadline !== stored.closesOn) {
    const kept = speakingTracks(tracks)
      .filter(isDated)
      .find((row) => row.closesOn === stored.closesOn);
    if (kept !== undefined) {
      return deadlineOf(kept, kept);
    }
  }
  if (filingDeadline === null) {
    return null;
  }
  return deadlineOf(
    { closesOn: filingDeadline, closesTime: election.filingDeadlineTime },
    tracks.find((row) => row.closesOn === filingDeadline),
  );
}

/** What Activity draws of a stored reminder now. */
export type ReminderRow =
  /** Its day: the current deadline, null when the row stands as it was written. */
  | { kind: 'day'; deadline: CurrentDeadline | null }
  /** That the day is not settled. */
  | { kind: 'unsettled' }
  /** Nothing: no day is left to name. */
  | { kind: 'gone' };

/**
 * What a stored reminder says at `today`, the calendar date in the office's zone. The row of an
 * unsettled day names the day once it is settled. A day that never was settled is not named after the
 * dispute has ended either.
 */
export function reminderRowOf(
  election: ReminderElection | undefined,
  stored: StoredDeadline & { unsettled: boolean },
  declaration: Declared,
  today: string,
): ReminderRow {
  if (daysInDispute(election, stored.closesOn, declaration) !== null) {
    return reminderUnsettled(election, stored.closesOn, declaration, today)
      ? { kind: 'unsettled' }
      : { kind: 'gone' };
  }
  const deadline = currentDeadline(election, stored, declaration, today);
  return stored.unsettled && deadline === null ? { kind: 'gone' } : { kind: 'day', deadline };
}
