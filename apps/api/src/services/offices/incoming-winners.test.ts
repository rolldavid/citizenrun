import { describe, expect, it } from 'vitest';
import { incomingWinnersOf } from './incoming-winners.ts';
import type { IncomingResult } from './incoming-winners.ts';
import { mayBePerson, namesNoPerson } from './winner-names.ts';
import type { PersonNames } from './winner-names.ts';

// L-incoming-winners (D-1134). Every person is invented.

const ZONE = 'America/New_York';
const NICKNAMES = new Set(['robert|bob', 'robert|rob', 'william|bill']);

const RESULT: IncomingResult = {
  electionDate: '2026-12-28',
  takesOfficeOn: null,
  takesOfficeBasis: 'unknown_start',
  totalVotes: 1010,
  winnerVotes: 600,
  candidates: [
    { name: 'FERN OKAFOR', votes: 600, winner: true },
    { name: 'DALE PIKE', votes: 400, winner: false },
  ],
  sourceUrl: 'https://results.example.test/fixture',
  checkedAt: '2026-12-30T12:00:00.000Z',
  runoffCounted: false,
  runoffDue: false,
  specialOn: null,
};

function holder(name: string, more: Partial<PersonNames> = {}): PersonNames {
  return { name, first: null, middle: null, last: null, aliases: [], ...more };
}

function announced(
  at: string,
  result: Partial<IncomingResult> | null = {},
  more: { seats?: number; seatsKnown?: boolean; holders?: readonly PersonNames[] } = {},
) {
  return incomingWinnersOf({
    result: result === null ? null : { ...RESULT, ...result },
    seats: more.seats ?? 1,
    seatsKnown: more.seatsKnown ?? true,
    others: more.holders ?? [holder('Dale Pike')],
    nicknames: NICKNAMES,
    timezone: ZONE,
    now: new Date(at),
  });
}

describe('the winners who do not hold the office yet', () => {
  it('still stand on 5 January when the election of 28 December gives no first day', () => {
    expect(announced('2027-01-05T15:00:00Z')).toEqual({
      names: ['Fern Okafor'],
      takesOfficeOn: null,
      electionDate: '2026-12-28',
      sourceUrl: 'https://results.example.test/fixture',
      checkedAt: '2026-12-30T12:00:00.000Z',
    });
  });

  it('stand before, on and after a first day that is known', () => {
    const cited = { takesOfficeOn: '2027-01-05', takesOfficeBasis: 'cited_term_start' } as const;
    for (const at of ['2027-01-01T15:00:00Z', '2027-01-05T15:00:00Z', '2027-01-06T15:00:00Z']) {
      expect(announced(at, cited)).toMatchObject({ takesOfficeOn: '2027-01-05' });
    }
  });

  it('go after day 100, by the calendar of the office', () => {
    // 100 days after 5 January 2027 is 15 April; midnight in New York is 04:00 in UTC.
    const cited = { takesOfficeOn: '2027-01-05', takesOfficeBasis: 'cited_term_start' } as const;
    expect(announced('2027-04-16T03:59:00Z', cited)).not.toBeNull();
    expect(announced('2027-04-16T04:01:00Z', cited)).toBeNull();
    // 100 days after the election of 28 December 2026 is 7 April.
    expect(announced('2027-04-08T03:59:00Z')).not.toBeNull();
    expect(announced('2027-04-08T04:01:00Z')).toBeNull();
    expect(announced('2027-04-07T15:00:00Z', { takesOfficeBasis: 'window_start' })).not.toBeNull();
    expect(announced('2027-04-08T15:00:00Z', { takesOfficeBasis: 'window_start' })).toBeNull();
  });

  it('are nobody without a result, without a basis or once a special election followed', () => {
    const at = '2027-01-05T15:00:00Z';
    expect(announced(at, null)).toBeNull();
    expect(announced(at, { takesOfficeBasis: null })).toBeNull();
    expect(announced(at, { specialOn: '2027-01-02' })).toBeNull();
    expect(announced(at, { candidates: null })).toBeNull();
    expect(
      announced(at, { candidates: [{ name: 'Fern Okafor', votes: 1, winner: false }] }),
    ).toBeNull();
  });

  it('stand beside a runoff that is only on the calendar when one winner has more than half', () => {
    const at = '2027-01-05T15:00:00Z';
    const due = { runoffDue: true };
    const pair = (one: number | null, other: number | null) => [
      { name: 'Fern Okafor', votes: one, winner: true },
      { name: 'Dale Pike', votes: other, winner: false },
    ];
    expect(announced(at, due)?.names).toEqual(['Fern Okafor']);
    const barely = { ...due, totalVotes: 1001, winnerVotes: 501, candidates: pair(501, 500) };
    expect(announced(at, barely)).not.toBeNull();
    // Exactly half, a number that is not known, or no votes at all.
    expect(announced(at, { ...due, totalVotes: 1200 })).toBeNull();
    expect(announced(at, { ...due, totalVotes: null })).toBeNull();
    expect(announced(at, { ...due, winnerVotes: null })).toBeNull();
    expect(announced(at, { ...due, candidates: pair(600, null) })).toBeNull();
    const none = { ...due, totalVotes: 0, winnerVotes: 0, candidates: pair(0, 0) };
    expect(announced(at, none)).toBeNull();
    // A total below the votes of the named candidates is not the total.
    expect(announced(at, { ...due, totalVotes: 999 })).toBeNull();
    // The winner's own votes and the number stated for the winner do not agree.
    const stated = { ...due, totalVotes: 1100, candidates: pair(501, 400) };
    expect(announced(at, { ...stated, winnerVotes: 900 })).toBeNull();
    expect(announced(at, { ...stated, totalVotes: 1000, winnerVotes: 1500 })).toBeNull();
    const second = { ...due, totalVotes: 901, winnerVotes: 501, candidates: pair(400, 501) };
    expect(announced(at, second)).toBeNull();
    // Several seats, a number of seats that is not known, or a runoff that was counted.
    expect(announced(at, due, { seats: 2 })).toBeNull();
    expect(announced(at, due, { seatsKnown: false })).toBeNull();
    expect(announced(at, { ...due, runoffCounted: true })).toBeNull();
    expect(announced(at, { runoffCounted: true })).toBeNull();
  });

  it('are nobody where the winners outnumber the seats', () => {
    const at = '2027-01-05T15:00:00Z';
    const candidates = ['Fern Okafor', 'Teo Reyes'].map((name) => ({
      name,
      votes: 300,
      winner: true,
    }));
    expect(announced(at, { candidates }, { seats: 1 })).toBeNull();
    expect(announced(at, { candidates }, { seats: 2 })?.names).toEqual([
      'Fern Okafor',
      'Teo Reyes',
    ]);
  });

  it('leave out whoever holds the office already, and keep the others', () => {
    const at = '2027-01-05T15:00:00Z';
    expect(announced(at, {}, { holders: [holder('Fern Okafor')] })).toBeNull();
    const candidates = ['Fern Okafor', 'Teo Reyes'].map((name) => ({
      name,
      votes: 300,
      winner: true,
    }));
    const holders = [holder('Teo M. Reyes'), holder('Dale Pike')];
    expect(announced(at, { candidates }, { seats: 5, holders })?.names).toEqual(['Fern Okafor']);
  });

  it('carry no link that is not a safe one', () => {
    expect(announced('2027-01-05T15:00:00Z', { sourceUrl: null })?.sourceUrl).toBeNull();
    expect(
      announced('2027-01-05T15:00:00Z', { sourceUrl: 'http://results.example.test' })?.sourceUrl,
    ).toBeNull();
  });
});

describe('a winner who may be the holder', () => {
  it.each([
    ['ROBERT A PIKE', holder('Robert Pike')],
    ['PIKE, ROBERT', holder('Robert Pike')],
    ['Bob Pike', holder('Robert Pike')],
    ['Rob Pike', holder('Bob Pike')],
    ['R. Pike', holder('Robert Pike')],
    ['PIKE', holder('Robert Pike')],
    ['Allen Pike', holder('Robert Allen Pike')],
    ['Robert Pike III', holder('Robert Pike')],
    ['Robert Pike / Jane Roe', holder('Robert Pike')],
    ['Robert Pike and Jane Roe', holder('Robert Pike')],
    ['Jane Doe-Smith', holder('Jane Doe Smith')],
    ['Skip Pike', holder('Robert Pike', { aliases: ['Skip Pike'] })],
    ['Robert Pike', holder('Bobby Joe', { first: 'Robert', last: 'Pike' })],
    ['Jane Doe-Smith', holder('Jane Doe')],
    ['Jane Doe', holder('Jane Doe-Smith')],
    ['Maria Garcia Lopez', holder('Maria Garcia')],
    ['MARIA GARCIA', holder('Maria Garcia Lopez')],
    ['Bill Pike', holder('John William Pike')],
    ['John William Pike', holder('Bill Pike')],
    ['VAN DYKE ANN', holder('Ann Vandyke')],
    ['PIKE ROBERT A', holder('Robert Pike')],
    ['Ann Mc Donald', holder('Ann McDonald')],
    ["Ann O'Brien", holder('Ann O Brien')],
    ['Mary Ann Pike', holder('Maryann Pike')],
    ['Robert Pike II', holder('Robert Pike Jr.')],
  ])('%s is taken for the holder', (winner, held) => {
    expect(mayBePerson(winner, held, NICKNAMES)).toBe(true);
  });

  it.each([
    ['Jane Pike', holder('Robert Pike')],
    ['Robert Pyle', holder('Robert Pike')],
    ['Robert Pike Jr.', holder('Robert Pike Sr.')],
    ['Sandy Anderson', holder('Robert Pike')],
    ['Jane Smith', holder('John Smith')],
    ['Ann de la Cruz', holder('Ann de la Rosa')],
    ['Ann St. John', holder('Ann St. Clair')],
    ['Ann Van Dyke', holder('Ann Van Horn')],
    ['Robert Pike III', holder('Robert Pike Jr.')],
    ['Jane Marie Smith', holder('Jane Marie Jones')],
    ['Robert Pike', holder('Robert A Lund')],
  ])('%s is somebody else', (winner, held) => {
    expect(mayBePerson(winner, held, NICKNAMES)).toBe(false);
  });
});

describe('a name of no person', () => {
  it.each([
    ...['Write-In', 'WRITE IN VOTES', 'Writein', 'Scattering', 'SCATTER', 'No Candidate', 'Yes'],
    ...['NO', 'Under Votes', 'OVERVOTES', 'Blank', 'None of these candidates', 'All Others'],
    ...['Unopposed', 'Vacant', 'N/A', '', '12', 'Fern Okafor 555-201-3344'],
  ])('%s', (name) => {
    expect(namesNoPerson(name)).toBe(true);
  });

  it.each(['Fern Okafor', 'Ann Blank', 'No Kim', 'Mark Other', 'Writtenhouse, Ann', 'Ann Voter'])(
    '%s is a person',
    (name) => {
      expect(namesNoPerson(name)).toBe(false);
    },
  );
});
