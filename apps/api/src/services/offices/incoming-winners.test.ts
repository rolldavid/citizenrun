import { describe, expect, it } from 'vitest';
import { incomingWinnersOf, mayBeHolder } from './incoming-winners.ts';
import type { HolderNames, IncomingResult } from './incoming-winners.ts';

// L-incoming-winners (D-1134). Every person is invented.

const ZONE = 'America/New_York';
const NICKNAMES = new Set(['robert|bob', 'robert|rob']);

const RESULT: IncomingResult = {
  electionDate: '2026-12-28',
  takesOfficeOn: null,
  takesOfficeBasis: 'unknown_start',
  candidates: [
    { name: 'FERN OKAFOR', winner: true },
    { name: 'DALE PIKE', winner: false },
  ],
  sourceUrl: 'https://results.example.test/fixture',
  checkedAt: '2026-12-30T12:00:00.000Z',
  supersededBySpecial: false,
};

function holder(name: string, more: Partial<HolderNames> = {}): HolderNames {
  return { name, first: null, middle: null, last: null, aliases: [], ...more };
}

function announced(
  at: string,
  result: Partial<IncomingResult> | null = {},
  more: { seats?: number; holders?: readonly HolderNames[] } = {},
) {
  return incomingWinnersOf({
    result: result === null ? null : { ...RESULT, ...result },
    seats: more.seats ?? 1,
    holders: more.holders ?? [holder('Dale Pike')],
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
    expect(announced(at, { supersededBySpecial: true })).toBeNull();
    expect(announced(at, { candidates: null })).toBeNull();
    expect(announced(at, { candidates: [{ name: 'Fern Okafor', winner: false }] })).toBeNull();
  });

  it('are nobody where the winners outnumber the seats', () => {
    const at = '2027-01-05T15:00:00Z';
    const candidates = ['Fern Okafor', 'Teo Reyes'].map((name) => ({ name, winner: true }));
    expect(announced(at, { candidates }, { seats: 1 })).toBeNull();
    expect(announced(at, { candidates }, { seats: 2 })?.names).toEqual([
      'Fern Okafor',
      'Teo Reyes',
    ]);
  });

  it('leave out whoever holds the office already, and keep the others', () => {
    const at = '2027-01-05T15:00:00Z';
    expect(announced(at, {}, { holders: [holder('Fern Okafor')] })).toBeNull();
    const candidates = ['Fern Okafor', 'Teo Reyes'].map((name) => ({ name, winner: true }));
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
  ])('%s is taken for the holder', (winner, held) => {
    expect(mayBeHolder(winner, held, NICKNAMES)).toBe(true);
  });

  it.each([
    ['Jane Pike', holder('Robert Pike')],
    ['Robert Pyle', holder('Robert Pike')],
    ['Robert Pike Jr.', holder('Robert Pike Sr.')],
    ['Sandy Anderson', holder('Robert Pike')],
  ])('%s is somebody else', (winner, held) => {
    expect(mayBeHolder(winner, held, NICKNAMES)).toBe(false);
  });
});
