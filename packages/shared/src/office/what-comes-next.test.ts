import { describe, expect, it } from 'vitest';
import type { ElectionView } from '../schemas/civic.ts';
import type { FieldMeta } from '../schemas/common.ts';
import { seatVoteOf, whatComesNext } from './what-comes-next.ts';

const vote = (electionDate: string, kind: ElectionView['kind'] = 'general') => ({
  election: { electionDate, kind },
});
const APRIL = vote('2027-04-06');
const NOVEMBER = vote('2027-11-02');
const LATER = vote('2029-04-03');
const PRIMARY = vote('2027-05-04', 'primary');

type Input = Parameters<typeof whatComesNext<ReturnType<typeof vote>>>[0];
/** What comes next in one line: the thing, the day of its vote, and whose filing or seat it is. */
function said(input: Input): string {
  const next = whatComesNext(input);
  switch (next.next) {
    case 'nothing':
      return 'nothing';
    case 'filing':
      return `filing for ${next.vote?.election.electionDate ?? 'a day not known'}`;
    case 'vote':
      return [
        `vote ${next.vote.election.electionDate}`,
        next.isFiled ? 'its own filing' : 'filing for a later one',
      ].join(', ');
  }
}

describe('whatComesNext', () => {
  const only = [NOVEMBER];
  const both = [APRIL, NOVEMBER];
  const far = [APRIL, LATER];
  it.each<[string, Input, string]>([
    // One race: the day to file, and after it the vote.
    [
      'opens or closes later',
      { votes: only, filed: NOVEMBER.election, filingDay: '2027-07-01' },
      'filing for 2027-11-02',
    ],
    [
      'is over',
      { votes: only, filed: NOVEMBER.election, filingDay: null },
      'vote 2027-11-02, its own filing',
    ],
    [
      'is over for all',
      { votes: only, filed: null, filingDay: null },
      'vote 2027-11-02, its own filing',
    ],
    // A vote of another race before the one that is filed for.
    [
      'falls after that vote',
      { votes: far, filed: LATER.election, filingDay: '2028-11-13' },
      'vote 2027-04-06, filing for a later one',
    ],
    [
      'falls on the day of that vote',
      { votes: both, filed: NOVEMBER.election, filingDay: '2027-04-06' },
      'vote 2027-04-06, filing for a later one',
    ],
    [
      'falls before that vote',
      { votes: both, filed: NOVEMBER.election, filingDay: '2027-01-08' },
      'filing for 2027-11-02',
    ],
    [
      'has no day',
      { votes: far, filed: LATER.election, filingDay: null },
      'vote 2027-04-06, filing for a later one',
    ],
    // The primary of the race is its first vote; one of another year is not.
    [
      'is for the general election',
      { votes: [PRIMARY, NOVEMBER], filed: NOVEMBER.election, filingDay: '2027-01-08' },
      'filing for 2027-05-04',
    ],
    [
      'is for the primary',
      { votes: [PRIMARY, NOVEMBER], filed: PRIMARY.election, filingDay: '2027-01-08' },
      'filing for 2027-05-04',
    ],
    [
      'is over, a primary comes first',
      { votes: [PRIMARY, NOVEMBER], filed: NOVEMBER.election, filingDay: null },
      'vote 2027-05-04, its own filing',
    ],
    [
      'comes after a primary of another race',
      { votes: [PRIMARY, LATER], filed: LATER.election, filingDay: '2028-11-13' },
      'vote 2027-05-04, filing for a later one',
    ],
    [
      'comes after a whole other race',
      { votes: [PRIMARY, NOVEMBER, LATER], filed: LATER.election, filingDay: '2028-11-13' },
      'vote 2027-05-04, filing for a later one',
    ],
    [
      'comes after a runoff',
      {
        votes: [vote('2027-04-06', 'general_runoff'), NOVEMBER],
        filed: NOVEMBER.election,
        filingDay: '2027-07-01',
      },
      'vote 2027-04-06, filing for a later one',
    ],
    // The day of the vote that is filed for is not known.
    [
      'is for a vote with no day',
      { votes: [], filed: NOVEMBER.election, filingDay: '2027-01-08' },
      'filing for a day not known',
    ],
    [
      'is for a vote with no day, after another',
      { votes: [APRIL], filed: NOVEMBER.election, filingDay: '2027-07-01' },
      'vote 2027-04-06, filing for a later one',
    ],
    ['is not known, and neither is a vote', { votes: [], filed: null, filingDay: null }, 'nothing'],
  ])('where the filing %s', (_name, input, expected) => {
    expect(said(input)).toBe(expected);
  });

  it('says whose seat is in the vote only where the data does', () => {
    const of = (isSeatUp: boolean | null) =>
      whatComesNext({ votes: far, filed: null, filingDay: null, isSeatUp });
    expect(of(true)).toMatchObject({ next: 'vote', vote: APRIL, isTheirs: true });
    expect(of(null)).toMatchObject({ next: 'vote', vote: APRIL, isTheirs: null });
    expect(of(false)).toEqual({ next: 'nothing' });
  });
});

describe('seatVoteOf', () => {
  const PROOF = { sourceUrl: null } as unknown as FieldMeta;
  const election = (electionDate: string, kind: ElectionView['kind'] = 'general') =>
    ({ electionDate, kind, electionDateMeta: PROOF, candidatesCount: 0 }) as ElectionView;
  const board: Parameters<typeof seatVoteOf>[0] = {
    seats: 5,
    seatsKnown: true,
    bodySize: null,
    upcomingElections: [election('2027-04-06'), election('2029-04-03')],
    endedOn: null,
    jurisdiction: { timezone: 'America/Chicago' } as never,
  };
  const NOW = new Date('2026-12-30T18:00:00.000Z');
  const said = (seats: (boolean | null)[], over: Partial<typeof board> = {}) => {
    const next = seatVoteOf({ ...board, ...over }, seats, NOW);
    return next === null ? null : [next.electionDate, next.isTheirs];
  };

  it('never says that somebody is up for election where the data does not', () => {
    expect(said([true])).toEqual(['2027-04-06', true]);
    expect(said([null])).toEqual(['2027-04-06', null]);
    expect(said([])).toEqual(['2027-04-06', null]);
    expect(said([false])).toBeNull();
    // Two seats of one person: either is enough, and one that is not known leaves it open.
    expect(said([false, true])).toEqual(['2027-04-06', true]);
    expect(said([false, null])).toEqual(['2027-04-06', null]);
  });

  it('knows the only seat of an office, and no other', () => {
    expect(said([null], { seats: 1 })).toEqual(['2027-04-06', true]);
    expect(said([false], { seats: 1 })).toBeNull();
    expect(said([null], { seats: 1, seatsKnown: false })).toEqual(['2027-04-06', null]);
    expect(said([null], { seats: 1, bodySize: 7 })).toEqual(['2027-04-06', null]);
  });

  it('takes a special election of a board for one of any member', () => {
    const upcomingElections = [election('2027-02-02', 'special'), election('2027-04-06')];
    expect(said([true], { upcomingElections })).toEqual(['2027-02-02', null]);
    expect(said([null], { upcomingElections, seats: 1 })).toEqual(['2027-02-02', true]);
  });

  it('says nothing without a vote to come', () => {
    expect(said([true], { upcomingElections: [election('2026-11-03')] })).toBeNull();
    expect(said([true], { endedOn: '2027-01-31' })).toBeNull();
  });
});
