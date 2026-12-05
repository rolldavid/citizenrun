// The cases of D-959 that the API's ballot-select and the worker's track selection share: a partisan
// office's ballot line and the tracks of the election it selects, and the track kind the line selects
// there (the incumbent track aside). The cases avoid a null line on an election with several tracks,
// where the two sides differ by contract (no track against every track), unless D-959 gives that
// line the nonpartisan track (the write-in track aside).

export type BallotTrackCase = {
  name: string;
  line: string | null;
  /** The filing track kinds of the selected election. */
  trackKinds: readonly (
    'party_primary' | 'independent' | 'nonpartisan' | 'write_in' | 'incumbent'
  )[];
  /** The kind the line selects on that election; null for none. */
  selects: 'party_primary' | 'independent' | 'nonpartisan' | 'write_in' | null;
};

export const BALLOT_TRACK_CASES: readonly BallotTrackCase[] = [
  { name: 'top-two, null line', line: null, trackKinds: ['nonpartisan'], selects: 'nonpartisan' },
  {
    name: 'top-two with an incumbent track, null line',
    line: null,
    trackKinds: ['incumbent', 'nonpartisan'],
    selects: 'nonpartisan',
  },
  {
    name: 'top-two, party line',
    line: 'party:democratic',
    trackKinds: ['nonpartisan'],
    selects: 'nonpartisan',
  },
  {
    name: 'top-two, independent line',
    line: 'independent',
    trackKinds: ['nonpartisan'],
    selects: 'nonpartisan',
  },
  {
    name: 'top-two with an incumbent track, independent line',
    line: 'independent',
    trackKinds: ['incumbent', 'nonpartisan'],
    selects: 'nonpartisan',
  },
  {
    name: 'top-two with a write-in track, null line',
    line: null,
    trackKinds: ['nonpartisan', 'write_in'],
    selects: 'nonpartisan',
  },
  {
    name: 'top-two with a write-in track, party line',
    line: 'party:democratic',
    trackKinds: ['nonpartisan', 'write_in'],
    selects: 'nonpartisan',
  },
  {
    name: 'top-two with a write-in track, independent line',
    line: 'independent',
    trackKinds: ['nonpartisan', 'write_in'],
    selects: 'nonpartisan',
  },
  {
    name: 'write-in beside a nonpartisan track',
    line: 'write_in',
    trackKinds: ['nonpartisan', 'write_in'],
    selects: 'write_in',
  },
  {
    name: 'independent beside a nonpartisan track',
    line: 'independent',
    trackKinds: ['independent', 'nonpartisan'],
    selects: 'independent',
  },
  {
    name: 'party primary beside a nonpartisan track',
    line: 'party:democratic',
    trackKinds: ['nonpartisan', 'party_primary'],
    selects: 'party_primary',
  },
  {
    name: 'independent with no matching track',
    line: 'independent',
    trackKinds: ['party_primary'],
    selects: null,
  },
  {
    name: 'an incumbent track alone serves no line',
    line: 'independent',
    trackKinds: ['incumbent'],
    selects: null,
  },
];
