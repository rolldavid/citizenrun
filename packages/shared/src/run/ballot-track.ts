// The shared part of L-ballot-select rule 3 as amended by D-959, read by the API's ballot-select,
// the worker's reminder track and the loader's change comparison so the three cannot drift.

const PARTY_PREFIX = 'party:';

/**
 * True when an election's filing tracks, the incumbent track aside, are the nonpartisan track alone:
 * a top-two or other single-ballot primary (D-959).
 */
export function onlyNonpartisanTrack(trackKinds: readonly string[]): boolean {
  const kinds = trackKinds.filter((kind) => kind !== 'incumbent');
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
