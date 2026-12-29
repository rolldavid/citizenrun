import type { TrackKind } from '../schemas/civic.ts';

// The shared part of L-ballot-select rule 3 as amended by D-959, read by the API's ballot-select,
// the worker's reminder track and the loader's change comparison so the three cannot drift.

const PARTY_PREFIX = 'party:';

// Tracks that no ballot line but their own selects, so they never make a second ballot route: the
// incumbent track sits beside the selected one, and the write-in track serves only `write_in`.
const ASIDE: ReadonlySet<string> = new Set(['incumbent', 'write_in']);

/**
 * True when an election's filing tracks, the incumbent and write-in tracks aside, are the
 * nonpartisan track alone: a top-two or other single-ballot primary (D-959), such as Washington's
 * filing week or California's voter-nominated primary with its write-in track.
 */
export function onlyNonpartisanTrack(trackKinds: readonly string[]): boolean {
  const kinds = trackKinds.filter((kind) => !ASIDE.has(kind));
  return kinds.length > 0 && kinds.every((kind) => kind === 'nonpartisan');
}

/**
 * True when the ballot line selects the nonpartisan track of an election with these track kinds
 * because that is the election's only filing track (D-959): a null line, `party:<key>` and
 * `independent` alike. `write_in` keeps its own track.
 */
export function nonpartisanTrackServesLine(
  ballotLine: string | null,
  trackKinds: readonly string[],
): boolean {
  const served =
    ballotLine === null || ballotLine === 'independent' || ballotLine.startsWith(PARTY_PREFIX);
  return served && onlyNonpartisanTrack(trackKinds);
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
