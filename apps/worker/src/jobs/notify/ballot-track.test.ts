import { isTrackKind, trackSelected } from '@citizenrun/shared';
import type { TrackKind } from '@citizenrun/shared';
import { BALLOT_TRACK_CASES } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { reminderElectionId } from './ballot-track.ts';
import type { ElectionFacts } from './ballot-track.ts';

const TODAY = '2027-03-18';
const STORED = '0195d2c4-7a10-7c3e-9a51-000000000001';
const NEXT = '0195d2c4-7a10-7c3e-9a51-000000000002';
const DEM_PRIMARY = '0195d2c4-7a10-7c3e-9a51-000000000003';
const GOP_PRIMARY = '0195d2c4-7a10-7c3e-9a51-000000000004';
const GENERAL = '0195d2c4-7a10-7c3e-9a51-000000000005';
const PAST_PRIMARY = '0195d2c4-7a10-7c3e-9a51-000000000006';
const LATER_GENERAL = '0195d2c4-7a10-7c3e-9a51-000000000007';

const ELECTIONS: readonly ElectionFacts[] = [
  { id: GENERAL, kind: 'general', party: null, filingDeadline: '2027-06-01' },
  { id: LATER_GENERAL, kind: 'general', party: null, filingDeadline: '2028-06-01' },
  { id: GOP_PRIMARY, kind: 'primary', party: 'republican', filingDeadline: '2027-04-01' },
  { id: DEM_PRIMARY, kind: 'primary', party: 'democratic', filingDeadline: '2027-04-01' },
  { id: PAST_PRIMARY, kind: 'primary', party: 'democratic', filingDeadline: '2027-03-17' },
];
const OFFICE = { nextElectionId: NEXT };

describe('reminderElectionId', () => {
  it('the stored election wins', () => {
    for (const ballotLine of ['party:democratic', 'independent', 'write_in', null]) {
      expect(reminderElectionId({ electionId: STORED, ballotLine }, OFFICE, ELECTIONS, TODAY)).toBe(
        STORED,
      );
    }
  });

  it("a party line takes that party's primary", () => {
    const line = (ballotLine: string): string | null =>
      reminderElectionId({ electionId: null, ballotLine }, OFFICE, ELECTIONS, TODAY);
    expect(line('party:democratic')).toBe(DEM_PRIMARY);
    expect(line('party:republican')).toBe(GOP_PRIMARY);
    expect(line('party:fixtureparty')).toBeNull();
  });

  it('independent and write-in take the general election', () => {
    for (const ballotLine of ['independent', 'write_in']) {
      expect(reminderElectionId({ electionId: null, ballotLine }, OFFICE, ELECTIONS, TODAY)).toBe(
        GENERAL,
      );
    }
    // With no general election to file for there is none.
    const primaries = ELECTIONS.filter((election) => election.kind === 'primary');
    expect(
      reminderElectionId({ electionId: null, ballotLine: 'independent' }, OFFICE, primaries, TODAY),
    ).toBeNull();
  });

  it('no line takes the next fileable election', () => {
    expect(
      reminderElectionId({ electionId: null, ballotLine: null }, OFFICE, ELECTIONS, TODAY),
    ).toBe(NEXT);
    expect(
      reminderElectionId(
        { electionId: null, ballotLine: null },
        { nextElectionId: null },
        ELECTIONS,
        TODAY,
      ),
    ).toBeNull();
  });

  it('elections whose deadline passed are not chosen', () => {
    // The past primary closed yesterday; the open one is chosen.
    expect(
      reminderElectionId(
        { electionId: null, ballotLine: 'party:democratic' },
        OFFICE,
        ELECTIONS,
        TODAY,
      ),
    ).toBe(DEM_PRIMARY);
    const onlyPast = ELECTIONS.filter((election) => election.id === PAST_PRIMARY);
    expect(
      reminderElectionId(
        { electionId: null, ballotLine: 'party:democratic' },
        OFFICE,
        onlyPast,
        TODAY,
      ),
    ).toBeNull();
    // A deadline today is still open; an unknown deadline is never chosen.
    const today: ElectionFacts[] = [
      { id: GENERAL, kind: 'general', party: null, filingDeadline: TODAY },
      { id: LATER_GENERAL, kind: 'general', party: null, filingDeadline: null },
    ];
    expect(
      reminderElectionId({ electionId: null, ballotLine: 'write_in' }, OFFICE, today, TODAY),
    ).toBe(GENERAL);
    const unknown = today.filter((election) => election.filingDeadline === null);
    expect(
      reminderElectionId({ electionId: null, ballotLine: 'write_in' }, OFFICE, unknown, TODAY),
    ).toBeNull();
  });

  it('ties on the deadline go to the smaller id', () => {
    const tied: ElectionFacts[] = [
      { id: LATER_GENERAL, kind: 'general', party: null, filingDeadline: '2027-06-01' },
      { id: GENERAL, kind: 'general', party: null, filingDeadline: '2027-06-01' },
    ];
    expect(
      reminderElectionId({ electionId: null, ballotLine: 'independent' }, OFFICE, tied, TODAY),
    ).toBe(GENERAL);
  });
});

describe('trackSelected', () => {
  const TRACKS: readonly TrackKind[] = [
    'party_primary',
    'independent',
    'nonpartisan',
    'write_in',
    'incumbent',
  ];
  // Each ballot-line case and the tracks it selects; the incumbent track is always kept.
  const CASES: readonly {
    name: string;
    line: string | null;
    partisan: boolean | null;
    selects: readonly TrackKind[];
  }[] = [
    {
      name: 'party:democratic',
      line: 'party:democratic',
      partisan: true,
      selects: ['party_primary', 'incumbent'],
    },
    {
      name: 'independent',
      line: 'independent',
      partisan: true,
      selects: ['independent', 'incumbent'],
    },
    { name: 'write_in', line: 'write_in', partisan: true, selects: ['write_in', 'incumbent'] },
    { name: 'null partisan', line: null, partisan: true, selects: TRACKS },
    {
      name: 'null nonpartisan',
      line: null,
      partisan: false,
      selects: ['nonpartisan', 'incumbent'],
    },
  ];

  it('selects exactly the tracks of each ballot line', () => {
    for (const { name, line, partisan, selects } of CASES) {
      for (const track of TRACKS) {
        expect(trackSelected(line, partisan, track, TRACKS), `${name} ${track}`).toBe(
          selects.includes(track),
        );
      }
    }
  });

  it('a null line on an office not known to be partisan selects the nonpartisan track', () => {
    for (const track of TRACKS) {
      expect(trackSelected(null, null, track, TRACKS), track).toBe(
        track === 'nonpartisan' || track === 'incumbent',
      );
    }
  });

  it('agrees with the shared ballot-track cases on a partisan office (D-959)', () => {
    for (const { name, line, trackKinds, selects } of BALLOT_TRACK_CASES) {
      for (const track of trackKinds) {
        expect(trackSelected(line, true, track, trackKinds), `${name} ${track}`).toBe(
          track === 'incumbent' || track === selects,
        );
      }
    }
  });

  it('every line but write-in selects the only nonpartisan track of a top-two election', () => {
    const topTwo: readonly TrackKind[] = ['nonpartisan'];
    for (const line of [null, 'party:democratic', 'independent']) {
      expect(trackSelected(line, true, 'nonpartisan', topTwo), String(line)).toBe(true);
    }
    expect(trackSelected('write_in', true, 'nonpartisan', topTwo)).toBe(false);
  });

  it('knows the stored track kinds', () => {
    for (const track of TRACKS) {
      expect(isTrackKind(track)).toBe(true);
    }
    expect(isTrackKind('primary')).toBe(false);
  });
});
