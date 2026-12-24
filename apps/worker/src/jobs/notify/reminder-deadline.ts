// The deadline a stored reminder names when its push or email is sent, read from current rows.
import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { isTrackKind, trackSelected } from './ballot-track.ts';

export type Confidence = 'high' | 'medium' | 'low';

/** One filing track of a reminder's election. */
export type ReminderTrack = {
  track: string;
  closesOn: string | null;
  /** `HH:MM`; null unless a source states the hour. */
  closesTime: string | null;
  confidence: string;
  sourceUrl: string | null;
};

/** A reminder's election as it stands now, with every one of its tracks, by kind. */
export type ReminderElection = {
  id: string;
  retired: boolean;
  partisan: boolean | null;
  filingDeadline: string | null;
  filingDeadlineTime: string | null;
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

/** The elections of the reminders, by id, in one statement. */
export async function loadReminderElections(
  db: Db,
  electionIds: readonly string[],
): Promise<Map<string, ReminderElection>> {
  if (electionIds.length === 0) {
    return new Map();
  }
  // index: elections_pkey, offices_pkey, filing_tracks_track_key
  const rows = await db.execute<ReminderElection>(
    sql`select e.id, e.retired_at is not null as retired, o.partisan,
               e.filing_deadline::text as "filingDeadline",
               to_char(e.filing_deadline_time, 'HH24:MI') as "filingDeadlineTime",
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
  return new Map(rows.map((row) => [row.id, row]));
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
 * The deadline a reminder names now. For an open declaration, the track its ballot line selects:
 * the one still closing on the stored date, the declarer's own before the incumbent track, else,
 * when that date moved, the own track that closes first. With no declaration, or no such track,
 * the election's headline deadline. Null when the election is retired or states no date any more:
 * a date no row holds is not sent. An election that is not held keeps the stored values.
 */
export function currentDeadline(
  election: ReminderElection | undefined,
  stored: StoredDeadline,
  declaration: { ballotLine: string | null } | null,
): CurrentDeadline | null {
  if (election === undefined) {
    return deadlineOf(stored, undefined);
  }
  if (election.retired) {
    return null;
  }
  const { tracks } = election;
  if (declaration !== null) {
    const kinds = tracks.map((row) => row.track);
    const selected = tracks.filter(
      (row) =>
        isTrackKind(row.track) &&
        trackSelected(declaration.ballotLine, election.partisan, row.track, kinds),
    );
    if (selected.length > 0) {
      const byKind = (a: DatedTrack, b: DatedTrack): number =>
        Number(a.track === 'incumbent') - Number(b.track === 'incumbent');
      const dated = selected.filter(isDated);
      const [unmoved] = dated.filter((row) => row.closesOn === stored.closesOn).sort(byKind);
      const [first] = [...dated].sort(
        (a, b) =>
          byKind(a, b) || compareText(a.closesOn, b.closesOn) || compareText(a.track, b.track),
      );
      const chosen = unmoved ?? first;
      return chosen === undefined ? null : deadlineOf(chosen, chosen);
    }
  }
  const { filingDeadline } = election;
  if (filingDeadline === null) {
    return null;
  }
  return deadlineOf(
    { closesOn: filingDeadline, closesTime: election.filingDeadlineTime },
    tracks.find((row) => row.closesOn === filingDeadline),
  );
}
