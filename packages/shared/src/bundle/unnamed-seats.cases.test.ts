import { describe, expect, it } from 'vitest';
import type { UnnamedSeatReason } from '../constants/unnamed-seats.ts';
import { compareSeats } from '../office/seat-key.ts';
import { judgeUnnamedSeats } from '../office/standing-seats.ts';
import type { SeatFacts } from '../office/standing-seats.ts';
import type { ElectionKind } from '../scoring/turnout-class.ts';
import { namedWords, saysNoName } from './known-words.ts';
import { namelessSource } from './source-links.ts';

// The cases the rules for seats without a name were made from, one line each. Every name is invented.

const TODAY = '2026-12-20';

type Holder = [label: string | null, since: string | null, name?: string, until?: string];
type Result = [
  day: string,
  winners: string[],
  more?: { seat?: string; starts?: string; kind?: ElectionKind },
];
type Case = {
  says: [reason: UnnamedSeatReason, asOf: string | null, label?: string];
  seats?: number | null;
  term?: number | null;
  holders?: Holder[];
  results?: Result[];
  votes?: [day: string, kind: ElectionKind][];
};

function shown({ says, seats = 1, term = 4, ...on }: Case): string | false {
  const [reason, as_of, seat_label = null] = says;
  const facts: SeatFacts = {
    seats,
    termYears: term,
    today: TODAY,
    holders: (on.holders ?? []).map(([seatLabel, since, name = null, until = null], at) => ({
      personKey: String(at),
      name,
      seatLabel,
      since,
      listedOn: null,
      until,
      open: until === null,
    })),
    results: (on.results ?? []).map(([electionDate, winners, more = {}]) => ({
      electionDate,
      winners,
      seat: more.seat ?? null,
      takesOfficeOn: more.starts ?? null,
      kind: more.kind ?? 'general',
      isWon: winners.length > 0,
    })),
    votes: (on.votes ?? []).map(([electionDate, kind]) => ({ electionDate, kind })),
    nicknames: new Set(['daniel|dan']),
  };
  const asked = { reason, as_of, seat_label, seats: 1, checked_at: '2026-12-10T09:00:00.000Z' };
  const verdict = judgeUnnamedSeats([asked], facts)[0];
  return verdict?.is === 'stands' ? (verdict.seatLabel ?? 'a seat') : false;
}

const [ADA, BEA, CY, DEE, EVE] = ['Ada One', 'Bea Two', 'Cy Three', 'Dee Four', 'Eve Five'];
const FIVE = [ADA, BEA, CY, DEE, EVE];
const TWO_SIT: Holder[] = [[null, '2023-01-02', DEE], [null, '2023-01-02', EVE]]; // prettier-ignore
const NOV = '2026-11-03';
const PROOF = '2026-11-17';
const DEC = { starts: '2026-12-01' };
/** Each with the row of the term that ended and the row of the new one. */
const AGAIN: Holder[] = FIVE.flatMap((name): Holder[] => [[null, '2022-12-01', name, '2026-12-01'], [null, '2026-12-01', name]]); // prettier-ignore
/** The same with the old rows alone. */
const ENDED = AGAIN.filter(([, , , until]) => until !== undefined);
const JAN = { starts: '2027-01-04' };

// prettier-ignore
const CASES: [string, Case, string | false][] = [
  // The first round.
  ['a vacancy of June, a winner of November who began', { says: ['vacant', '2026-06-01'], results: [[NOV, [ADA], { starts: '2026-12-01' }]] }, false],
  ['not elected by voters, a certified winner', { says: ['not_elected', null], results: [[NOV, [ADA]]] }, false],
  ['not elected by voters, a vote ahead', { says: ['not_elected', null], votes: [['2027-03-02', 'special']] }, false],
  ['no one filed in 2022, a winner of 2024', { says: ['too_few_filed', '2022-11-08'], term: 2, results: [['2024-11-05', [ADA]]] }, false],
  ['no one filed in 2022, a regular vote of 2024', { says: ['too_few_filed', '2022-11-08'], term: 2, votes: [['2024-11-05', 'general']] }, false],
  ['a vacancy, a holder who came later and left', { says: ['vacant', '2026-06-01'], holders: [[null, '2026-07-01', ADA, '2026-09-01']] }, false],
  ['a vacancy nobody has filled', { says: ['vacant', '2026-06-01'] }, 'a seat'],
  ['Ward Two is held, WARD 2 is said empty', { says: ['vacant', '2026-06-01', 'WARD 2'], seats: 5, holders: [['Ward Two', '2024-01-02', ADA]] }, false],
  ['WARD 4 is said empty, a later holder has no label', { says: ['vacant', '2026-06-01', 'WARD 4'], seats: 5, holders: [[null, '2026-07-01', ADA]] }, false],
  // The second round.
  ['a tie, the winner of its vote starts in January', { says: ['tie', PROOF], results: [[NOV, [ADA], JAN]] }, false],
  ['no name in the result, its winner starts in January', { says: ['elected_not_named', PROOF], results: [[NOV, [ADA], JAN]] }, false],
  ['too few filed, its winner starts in January', { says: ['too_few_filed', PROOF], results: [[NOV, [ADA], JAN]] }, false],
  ['a tie for Ward 2, a named winner of ward-2', { says: ['tie', PROOF, 'Ward 2'], seats: 5, results: [[NOV, [ADA], { ...JAN, seat: 'ward-2' }]] }, false],
  ['a tie for Ward 2, a named winner of ward-3', { says: ['tie', PROOF, 'Ward 2'], seats: 5, results: [[NOV, [ADA], { ...JAN, seat: 'ward-3' }]] }, 'Ward 2'],
  ['Ward 5 is said empty, Ward V is held', { says: ['vacant', '2026-06-01', 'Ward 5'], seats: 5, holders: [['Ward V', '2024-01-02', ADA]] }, false],
  ['Seat 1 is said empty, Seat I is held beside a Seat H', { says: ['vacant', '2026-06-01', 'Seat 1'], seats: 5, holders: [['Seat I', '2024-01-02', ADA], ['Seat H', '2024-01-02', BEA]] }, 'Seat 1'],
  ['a vacancy of 2019, a regular vote of 2024', { says: ['vacant', '2019-01-01'], votes: [['2024-11-05', 'general']] }, false],
  ['too few filed in 2022, a staggered vote of 2024', { says: ['too_few_filed', '2022-11-08'], seats: 5, votes: [['2024-11-05', 'general']], results: [['2024-11-05', [ADA]]] }, false],
  ['too few filed in 2024, a staggered vote of 2026', { says: ['too_few_filed', '2024-11-05'], seats: 5, votes: [[NOV, 'general']], results: [[NOV, [ADA]]] }, 'a seat'],
  // The third round: the room.
  ['a tie, five named winners of five seats', { says: ['tie', PROOF], seats: 5, results: [[NOV, FIVE, JAN]] }, false],
  ['a tie, two sit and three others are named', { says: ['tie', PROOF], seats: 5, holders: TWO_SIT, results: [[NOV, [ADA, BEA, CY], JAN]] }, false],
  ['a tie, two sit and two others are named', { says: ['tie', PROOF], seats: 5, holders: TWO_SIT, results: [[NOV, [ADA, BEA], JAN]] }, 'a seat'],
  ['a tie, two sit and were elected again', { says: ['tie', PROOF], seats: 5, holders: TWO_SIT, results: [[NOV, ['FOUR, DEE', 'Eve M. Five', ADA, BEA], JAN]] }, 'a seat'],
  ['a tie, the winners of a term that ended', { says: ['tie', PROOF], seats: 5, results: [['2020-11-03', FIVE, { starts: '2021-01-04' }]] }, 'a seat'],
  ['a vacancy, its winner is known to have left', { says: ['vacant', '2026-06-01'], holders: [[null, '2025-01-06', ADA, '2026-05-31']], results: [['2024-11-05', [ADA]]] }, 'a seat'],
  ['a vacancy, a named winner in term with no first day who never sat on file (52 offices of a local load)', { says: ['vacant', '2026-06-01'], results: [['2024-11-05', [ADA]]] }, false],
  // The seat is certain and the proof is newer than the winner's first day: they took the seat and left it.
  ['a vacancy of one seat, its winner began before', { says: ['vacant', '2026-06-01'], results: [['2024-11-05', [ADA], { starts: '2025-01-06' }]] }, 'a seat'],
  ['moved to another office, the winner began before', { says: ['moved_to_other_office', '2026-06-01'], results: [['2024-11-05', [ADA], { starts: '2025-01-06' }]] }, 'a seat'],
  ['a list without a name, a winner who began before', { says: ['list_names_nobody', '2026-06-01'], results: [['2024-11-05', [ADA], { starts: '2025-01-06' }]] }, false],
  ['a vacancy proved on the first day of the winner', { says: ['vacant', '2025-01-06'], results: [['2024-11-05', [ADA], { starts: '2025-01-06' }]] }, false],
  ['a vacancy proved in the month the winner began', { says: ['vacant', '2025-01'], results: [['2024-11-05', [ADA], { starts: '2025-01-06' }]] }, false],
  ['a vacancy proved in the year the winner began', { says: ['vacant', '2025'], results: [['2024-11-05', [ADA], { starts: '2025-01-06' }]] }, false],
  ['a vacancy proved in the month after', { says: ['vacant', '2025-02'], results: [['2024-11-05', [ADA], { starts: '2025-01-06' }]] }, 'a seat'],
  ['a vacancy of one seat, somebody sits there', { says: ['vacant', '2026-06-01'], holders: [[null, '2025-01-06', ADA]], results: [['2024-11-05', [ADA], { starts: '2025-01-06' }]] }, false],
  ['a vacancy of Ward 2 on a full board, the winner of ward-2 began before', { says: ['vacant', '2026-06-01', 'Ward 2'], seats: 2, holders: [['Ward 1', '2025-01-06', BEA]], results: [['2024-11-05', [ADA], { starts: '2025-01-06', seat: 'ward-2' }]] }, 'Ward 2'],
  ['the same with a winner of ward-3', { says: ['vacant', '2026-06-01', 'Ward 2'], seats: 2, holders: [['Ward 1', '2025-01-06', BEA]], results: [['2024-11-05', [ADA], { starts: '2025-01-06', seat: 'ward-3' }]] }, false],
  ['the same with a label that cannot be compared', { says: ['vacant', '2026-06-01', 'Ward 2'], seats: 2, holders: [['Ward 2 - North', '2025-01-06', BEA]], results: [['2024-11-05', [ADA], { starts: '2025-01-06', seat: 'ward-2' }]] }, false],
  ['a vacancy of a full board without labels', { says: ['vacant', '2026-06-01'], seats: 2, holders: [[null, '2025-01-06', BEA]], results: [['2024-11-05', [ADA], { starts: '2025-01-06' }]] }, false],
  ['a vacancy of a board of unknown size, a named winner in term', { says: ['vacant', '2026-06-01'], seats: null, results: [['2024-11-05', [ADA]]] }, false],
  // The last look: who was elected again, whose names are one, and what comes after a vote.
  ['a tie, five elected again whose old rows ended on their first day', { says: ['tie', PROOF], seats: 5, holders: ENDED, results: [[NOV, FIVE, DEC]] }, false],
  ['the same with the new rows on file', { says: ['tie', PROOF], seats: 5, holders: AGAIN, results: [[NOV, FIVE, DEC]] }, false],
  ['the same with no first day known', { says: ['tie', PROOF], seats: 5, holders: ENDED, results: [[NOV, FIVE]] }, false],
  ['a vacancy, its winner left a month after the first day', { says: ['vacant', '2025-03-01'], seats: 5, holders: [[null, '2025-01-06', ADA, '2025-02-06']], results: [['2024-11-05', FIVE, { starts: '2025-01-06' }]] }, 'a seat'],
  ['the same with no first day known', { says: ['vacant', '2025-03-01'], seats: 5, holders: [[null, '2025-01-06', ADA, '2025-02-06']], results: [['2024-11-05', FIVE]] }, false],
  ['the same, and the winner left in the summer', { says: ['vacant', '2025-07-01'], seats: 5, holders: [[null, '2025-01-06', ADA, '2025-06-30']], results: [['2024-11-05', FIVE]] }, 'a seat'],
  ['a tie on two seats, who sits was elected again: an equal name in capitals', { says: ['tie', PROOF], seats: 2, holders: [[null, '2023-01-02', 'Dan Smith']], results: [[NOV, ['SMITH, DAN'], JAN]] }, 'a seat'],
  ['a tie on two seats, who sits was elected again: a middle initial', { says: ['tie', PROOF], seats: 2, holders: [[null, '2023-01-02', 'Dan Smith']], results: [[NOV, ['Dan J. Smith'], JAN]] }, 'a seat'],
  ['a tie on two seats, who sits was elected again: a suffix', { says: ['tie', PROOF], seats: 2, holders: [[null, '2023-01-02', 'Dan Smith']], results: [[NOV, ['Dan Smith Jr.'], JAN]] }, 'a seat'],
  ['a tie on two seats, who sits was elected again: a known short form', { says: ['tie', PROOF], seats: 2, holders: [[null, '2023-01-02', 'Dan Smith']], results: [[NOV, ['Daniel Smith'], JAN]] }, 'a seat'],
  ['a tie on two seats, who sits was elected again: Jo and John', { says: ['tie', PROOF], seats: 2, holders: [[null, '2023-01-02', 'Jo Smith']], results: [[NOV, ['John Smith'], JAN]] }, false],
  ['a tie on two seats, who sits was elected again: an initial alone', { says: ['tie', PROOF], seats: 2, holders: [[null, '2023-01-02', 'J. Smith']], results: [[NOV, ['John Smith'], JAN]] }, false],
  ['a tie on two seats, who sits was elected again: another middle name', { says: ['tie', PROOF], seats: 2, holders: [[null, '2023-01-02', 'Dan Lee Smith']], results: [[NOV, ['Dan Roy Smith'], JAN]] }, false],
  ['a tie on two seats, who sits was elected again: Jr. and Sr.', { says: ['tie', PROOF], seats: 2, holders: [[null, '2023-01-02', 'Dan Smith Sr.']], results: [[NOV, ['Dan Smith Jr.'], JAN]] }, false],
  ['a tie of 2025, a special vote of February 2026 without a result', { says: ['tie', '2025-11-18'], votes: [['2025-11-04', 'general'], ['2026-02-10', 'special']] }, false],
  ['a tie of 2025 for Ward 2, the same special vote', { says: ['tie', '2025-11-18', 'Ward 2'], seats: 5, votes: [['2026-02-10', 'special']] }, false],
  ['a tie of 2025 for Ward 2, a special vote for ward-3', { says: ['tie', '2025-11-18', 'Ward 2'], seats: 5, results: [['2026-02-10', [ADA], { seat: 'ward-3', kind: 'special' }]] }, 'Ward 2'],
  ['a tie of 2025, a special vote ahead', { says: ['tie', '2025-11-18'], votes: [['2027-02-09', 'special']] }, 'a seat'],
  ['a tie of 2025, a primary since', { says: ['tie', '2025-11-18'], votes: [['2026-08-04', 'primary']] }, 'a seat'],
  // The labels.
  ['District 3 is said empty, Dist. 3 is held', { says: ['vacant', '2026-06-01', 'District 3'], seats: 5, holders: [['Dist. 3', null, ADA]] }, false],
  ['District 3 is said empty, Council District 3 is held', { says: ['vacant', '2026-06-01', 'District 3'], seats: 5, holders: [['Council District 3', '2024-01-02', ADA]] }, false],
  ['Ward 3 is said empty, Ward 3 - North is held', { says: ['vacant', '2026-06-01', 'Ward 3'], seats: 5, holders: [['Ward 3 - North', '2024-01-02', ADA]] }, 'a seat'],
  ['the same on a board that is full', { says: ['vacant', '2026-06-01', 'Ward 3'], seats: 1, holders: [['Ward 3 - North', '2024-01-02', ADA]] }, false],
  ['Ward 3 is said empty, a holder has no label', { says: ['vacant', '2026-06-01', 'Ward 3'], seats: 5, holders: [[null, '2024-01-02', ADA]] }, 'a seat'],
  // The days.
  ['a vacancy, a special vote since without a result', { says: ['vacant', '2026-06-01'], votes: [['2026-08-04', 'special']] }, false],
  ['moved to another office, a special vote since', { says: ['moved_to_other_office', '2026-06-01'], votes: [['2026-08-04', 'special']] }, false],
  ['a list without a name, a special vote since', { says: ['list_names_nobody', '2026-06-01'], votes: [['2026-08-04', 'special']] }, false],
  ['a vacancy, a special vote ahead', { says: ['vacant', '2026-06-01'], votes: [['2027-03-02', 'special']] }, 'a seat'],
  ['a vacancy of 2026, a vote in April', { says: ['vacant', '2026'], votes: [['2026-04-07', 'special']] }, false],
  ['a vacancy of April 2026, a vote on its seventh day', { says: ['vacant', '2026-04'], votes: [['2026-04-07', 'special']] }, false],
  ['a tie of November, a winner of June', { says: ['tie', PROOF, 'Ward 2'], seats: 5, votes: [[NOV, 'general']], results: [['2026-06-02', [ADA], { seat: 'ward-2', kind: 'special' }]] }, 'Ward 2'],
  ['the same with no vote of November on file', { says: ['tie', PROOF, 'Ward 2'], seats: 5, results: [['2026-06-02', [ADA], { seat: 'ward-2', kind: 'special' }]] }, 'Ward 2'],
  ['a tie of November, a named winner of December', { says: ['tie', PROOF, 'Ward 2'], seats: 5, results: [['2026-12-08', [ADA], { seat: 'ward-2', kind: 'special' }]] }, false],
  ['too few filed by August for November, a winner of June', { says: ['too_few_filed', '2026-08-18', 'Ward 2'], seats: 5, votes: [[NOV, 'general']], results: [['2026-06-02', [ADA], { seat: 'ward-2', kind: 'special' }]] }, 'Ward 2'],
];

describe('a reason why a seat has no name', () => {
  it.each(CASES)('%s', (_, on, expected) => {
    expect(shown(on)).toBe(expected);
  });

  it('gives the last room to the seats with a label', () => {
    const asked = [null, 'Ward 2'].map((seat_label) => ({
      reason: 'vacant' as const,
      as_of: '2026-06-01',
      seat_label,
      seats: 1,
      checked_at: '2026-12-10T09:00:00.000Z',
    }));
    const facts = { termYears: 4, today: TODAY, holders: [], results: [], votes: [] };
    const verdicts = (seats: number) =>
      judgeUnnamedSeats(asked, { ...facts, seats }).map((verdict) => verdict.is);
    expect(verdicts(2)).toEqual(['stands', 'stands']);
    const sits = { personKey: 'ada', name: ADA, seatLabel: 'Ward 1', since: null };
    const holders = [{ ...sits, listedOn: null, until: null, open: true }];
    expect(judgeUnnamedSeats(asked, { ...facts, seats: 2, holders }).map(({ is }) => is)).toEqual([
      'no_room',
      'stands',
    ]);
  });
});

// prettier-ignore
describe('the label of a seat', () => {
  it.each([
    ['WARD 2', 'Ward Two', 'same'],
    ['Ward 5', 'Ward V', 'same'],
    ['Ward 1', '1st Ward', 'same'],
    ['Ward 1', 'First Ward', 'same'],
    ['District 3', 'Third District', 'same'],
    ['District 3', 'District 3 (North)', 'same'],
    ['District 3', 'Dist. 3', 'same'],
    ['District 3', 'Dist 3', 'same'],
    ['District 3', 'Council District 3', 'same'],
    ['District 3', 'City Council Dist. III', 'same'],
    ['Seat I', 'Seat H', 'other'],
    ['North District 3', 'South District 3', 'unknown'],
    ['Ward 3', 'Ward 3 - North', 'unknown'],
    ['Ward 3', null, 'unknown'],
  ] as const)('%s and %s: %s', (a, b, expected) => {
    expect(compareSeats(a, b)).toBe(expected);
    expect(compareSeats(b, a)).toBe(expected);
  });
});

const UNIT = {
  name: 'Wren County',
  kind: 'county',
  state: 'PA',
  website: 'https://www.wrensco.example/',
  countyWebsite: null,
  stateWebsite: 'https://www.pennstate.example/',
};
const REGISTRY = new Set(['clerk.house.gov', 'house.gov', 'legistar.com', 'ncsbe.gov']);

// prettier-ignore
describe('the host of a source', () => {
  it.each([
    ['https://www.wrensco.example/minutes', true],
    ['https://elections.wrensco.example/minutes', true],
    ['https://www.pennstate.example/minutes', true],
    ['https://www.ncsbe.gov/results', true],
    ['https://clerk.house.gov/minutes', true],
    ['https://wrencounty.legistar.com/Calendar.aspx', true],
    ['https://whitcomb.house.gov/minutes', false],
    ['https://whitcomb.legistar.com/Calendar.aspx', false],
    ['https://whitcomb.wrensco.example/minutes', false],
    ['https://whitcomb.elections.wrensco.example/minutes', false],
    ['https://www.dalewhitcomb.example/news', false],
    ['https://dalewhitcomb.blogspot.com/2026/03/news.html', false],
    ['https://www.facebook.com/dale.whitcomb/posts/12345', false],
    ['https://www.wrensco.example/staff/dale-whitcomb', false],
    ['https://www.wrensco.example/minutes/list-of-members-in-pa.pdf', true],
    ['https://www.wrensco.example/title-iv/members-ii.pdf', true],
    ['https://www.wrensco.example/Ng-resignation.pdf', false],
    ['https://www.wrensco.example/Resignation-Li-Wu.pdf', false],
    ['https://www.wrensco.example/Li-resignation.pdf', false],
    ['https://www.wrensco.example/Resignation-Ma.pdf', false],
    ['https://www.wrensco.example/minutes?member=Do', false],
  ])('%s is shown: %s', (address, expected) => {
    const words = namedWords(['County Commissioner', 'Wren County', 'Pennsylvania']);
    expect(namelessSource(address, words, UNIT, REGISTRY).url !== null).toBe(expected);
  });
});

// prettier-ignore
describe('the words of a quote', () => {
  it.each([
    ['The seat remains vacant.', true],
    ['Councilman Whitcomb resigned.', false],
    ['J. D. Whitcomb resigned.', false],
    ['Rev. Whitcomb resigned.', false],
    ['WHITCOMB RESIGNED.', false],
    ['The seat held by whitcomb is vacant.', false],
    ['The seat of whitcomb is vacant.', false],
    ['The Clerk said that mr. whitcomb resigned.', false],
  ])('%s is shown: %s', (quote, expected) => {
    expect(saysNoName(quote, namedWords(['County Commissioner', 'Wren County']))).toBe(expected);
  });
});
