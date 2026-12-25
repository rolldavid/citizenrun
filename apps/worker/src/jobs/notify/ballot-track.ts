// Which election and filing track a declaration's reminders follow (L-ballot-line). Pure functions.
import { nonpartisanTrackServesLine } from '@citizenrun/shared';

/** The kinds of `filing_tracks.track`. */
export type TrackKind = 'party_primary' | 'independent' | 'nonpartisan' | 'write_in' | 'incumbent';

/** The facts of one election that choosing a declaration's election needs. */
export type ElectionFacts = {
  id: string;
  kind: string;
  party: string | null;
  filingDeadline: string | null;
};

const PARTY_PREFIX = 'party:';

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Elections still open to filing on `today`, earliest deadline first, then by id. Calendar dates
// compare as YYYY-MM-DD strings.
function fileable(elections: readonly ElectionFacts[], today: string): ElectionFacts[] {
  return elections
    .filter(
      (election): election is ElectionFacts & { filingDeadline: string } =>
        election.filingDeadline !== null && election.filingDeadline >= today,
    )
    .sort((a, b) => compareText(a.filingDeadline, b.filingDeadline) || compareText(a.id, b.id));
}

/**
 * The election a declaration's reminders follow: its stored election, else the one its ballot line
 * selects among the office's elections whose filing deadline is today or later. Null when none.
 */
export function reminderElectionId(
  declaration: { electionId: string | null; ballotLine: string | null },
  office: { nextElectionId: string | null },
  elections: readonly ElectionFacts[],
  today: string,
): string | null {
  if (declaration.electionId !== null) {
    return declaration.electionId;
  }
  const line = declaration.ballotLine;
  if (line === null) {
    return office.nextElectionId;
  }
  const open = fileable(elections, today);
  if (line.startsWith(PARTY_PREFIX)) {
    const party = line.slice(PARTY_PREFIX.length);
    return (
      open.find((election) => election.kind === 'primary' && election.party === party)?.id ?? null
    );
  }
  if (line === 'independent' || line === 'write_in') {
    return open.find((election) => election.kind === 'general')?.id ?? null;
  }
  return null;
}

/** An election of an office that is still to come and will be held. */
export type UpcomingElection = {
  id: string;
  kind: string;
  party: string | null;
  electionDate: string;
};

/**
 * The election a ballot line selects among the office's upcoming ones, whatever is known of its
 * filing (L-ballot-line): `party:<k>` that party's earliest primary, `independent` and `write_in`
 * the earliest general, no line the office's next election, else the earliest. Null when none.
 */
export function lineElectionId(
  line: string | null,
  nextElectionId: string | null,
  elections: readonly UpcomingElection[],
): string | null {
  const upcoming = [...elections].sort(
    (a, b) => compareText(a.electionDate, b.electionDate) || compareText(a.id, b.id),
  );
  if (line === null) {
    return (upcoming.find((election) => election.id === nextElectionId) ?? upcoming[0])?.id ?? null;
  }
  if (line.startsWith(PARTY_PREFIX)) {
    const party = line.slice(PARTY_PREFIX.length);
    return (
      upcoming.find((election) => election.kind === 'primary' && election.party === party)?.id ??
      null
    );
  }
  if (line === 'independent' || line === 'write_in') {
    return upcoming.find((election) => election.kind === 'general')?.id ?? null;
  }
  return null;
}

/**
 * Whether the ballot line selects a track kind of that election; the incumbent track is always kept
 * beside it. On an election whose only filing track is nonpartisan, a null line, `party:<k>` and
 * `independent` select that track (D-959). Otherwise a null line on a partisan office selects every
 * track (the runner has not chosen); on any other office it selects the nonpartisan track.
 * `electionTrackKinds` are the kinds of every filing track of the election.
 */
export function trackSelected(
  ballotLine: string | null,
  officePartisan: boolean | null,
  track: TrackKind,
  electionTrackKinds: readonly string[],
): boolean {
  if (track === 'incumbent') {
    return true;
  }
  if (nonpartisanTrackServesLine(ballotLine, electionTrackKinds)) {
    return track === 'nonpartisan';
  }
  if (ballotLine === null) {
    return officePartisan === true || track === 'nonpartisan';
  }
  if (ballotLine.startsWith(PARTY_PREFIX)) {
    return track === 'party_primary';
  }
  if (ballotLine === 'independent') {
    return track === 'independent';
  }
  if (ballotLine === 'write_in') {
    return track === 'write_in';
  }
  return false;
}

const TRACK_KINDS: readonly string[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
] satisfies readonly TrackKind[];

/** Whether the stored `track` text is one of the track kinds. */
export function isTrackKind(value: string): value is TrackKind {
  return TRACK_KINDS.includes(value);
}
