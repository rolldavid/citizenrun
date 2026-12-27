import { describe, expect, it } from 'vitest';
import type { UnnamedSeatReason } from '../constants/unnamed-seats.ts';
import { judgeUnnamedSeats } from './standing-seats.ts';
import type { SeatFacts, SeatHolderFact, SeatResultFact } from './standing-seats.ts';

// Whether a reason why a seat has no name outlived a newer fact. Every name is invented.

const BOARD: SeatFacts = {
  seats: 5,
  termYears: 4,
  today: '2026-12-20',
  holders: [],
  results: [],
  votes: [],
};
const ONE: SeatFacts = { ...BOARD, seats: 1 };

const answer = (
  reason: UnnamedSeatReason = 'vacant',
  as_of: string | null = '2026-06-01',
  seat_label: string | null = null,
) => ({ seats: 1, reason, as_of, seat_label, checked_at: '2026-12-10T09:00:00.000Z' });

let persons = 0;
const holder = (change: Partial<SeatHolderFact> = {}) => ({
  personKey: `person-${String((persons += 1))}`,
  name: null,
  seatLabel: null,
  since: null,
  listedOn: null,
  until: null,
  open: true,
  ...change,
});

const result = (electionDate: string, change: Partial<SeatResultFact> = {}): SeatResultFact => ({
  electionDate,
  takesOfficeOn: null,
  kind: 'general',
  seat: null,
  winners: ['Fern Okafor'],
  isWon: true,
  ...change,
});

const reasonStands = (asked: ReturnType<typeof answer>, facts: SeatFacts): boolean =>
  judgeUnnamedSeats([asked], facts)[0]?.is === 'stands';

describe('a vacancy', () => {
  it('stands while nothing newer is known', () => {
    expect(reasonStands(answer(), ONE)).toBe(true);
    const left = holder({ name: 'Okafor, Fern', open: false, since: '2025-01-02' });
    const gone = { ...left, until: '2026-05-31' };
    expect(reasonStands(answer(), { ...ONE, holders: [gone] })).toBe(true);
    // A winner in term fills the seat, unless they are known to have left it.
    const results = [result('2024-11-05')];
    expect(reasonStands(answer(), { ...ONE, results })).toBe(false);
    expect(reasonStands(answer(), { ...ONE, results, holders: [left] })).toBe(false);
    expect(reasonStands(answer(), { ...ONE, results, holders: [gone] })).toBe(true);
    expect(reasonStands(answer(), { ...ONE, results: [result('2018-11-06')] })).toBe(true);
  });

  it('ends with a winner of a later vote, seated or not', () => {
    const later = result('2026-11-03', { takesOfficeOn: '2026-12-01' });
    expect(reasonStands(answer(), { ...ONE, results: [later] })).toBe(false);
    const coming = result('2026-11-03', { takesOfficeOn: '2027-01-04' });
    expect(reasonStands(answer(), { ...ONE, results: [coming] })).toBe(false);
    const nobody = result('2026-06-02', { kind: 'special', winners: [], isWon: false });
    expect(reasonStands(answer(), { ...ONE, results: [nobody] })).toBe(false);
    expect(reasonStands(answer('vacant', '2026-06-02'), { ...ONE, results: [nobody] })).toBe(true);
  });

  it('ends after the next vote for its seat, with or without a result', () => {
    const old = answer('vacant', '2019-01-01');
    const votes = [{ electionDate: '2024-11-05', kind: 'general' as const }];
    const primary = [{ electionDate: '2024-11-05', kind: 'primary' as const }];
    expect(reasonStands(old, ONE)).toBe(true);
    expect(reasonStands(old, { ...ONE, votes })).toBe(false);
    expect(reasonStands(old, { ...BOARD, votes })).toBe(false);
    expect(reasonStands(old, { ...ONE, votes, today: '2024-11-05' })).toBe(true);
    expect(reasonStands(old, { ...ONE, votes: primary })).toBe(true);
    const nobody = result('2024-11-05', { winners: [], isWon: false });
    expect(reasonStands(old, { ...ONE, results: [nobody] })).toBe(false);
    // Its results say that the vote was for the other seats.
    const ward2 = answer('vacant', '2019-01-01', 'Ward 2');
    const others = [result('2024-11-05', { seat: 'ward-1' })];
    expect(reasonStands(ward2, { ...BOARD, votes, results: others })).toBe(true);
    expect(reasonStands(ward2, { ...BOARD, votes })).toBe(false);
    // What a law says is true of no day.
    expect(reasonStands(answer('state_runs_it', '2019-01-01'), { ...ONE, votes })).toBe(true);
  });

  it('ends with a winner elected before its proof, whatever their first day', () => {
    const proof = answer('vacant', '2026-11-20');
    const won = (takesOfficeOn: string | null) => [result('2026-11-03', { takesOfficeOn })];
    expect(reasonStands(proof, { ...ONE, results: won('2027-01-04') })).toBe(false);
    expect(reasonStands(proof, { ...ONE, results: won('2026-12-15') })).toBe(false);
    expect(reasonStands(proof, { ...ONE, results: won(null) })).toBe(false);
  });

  it('ends with a holder who came later, also one who left again, and with a later list', () => {
    const came = holder({ since: '2026-07-01' });
    expect(reasonStands(answer(), { ...ONE, holders: [{ ...came, open: false }] })).toBe(false);
    expect(reasonStands(answer(), { ...BOARD, holders: [came] })).toBe(false);
    const listed = holder({ listedOn: '2026-09' });
    expect(reasonStands(answer(), { ...BOARD, holders: [listed] })).toBe(false);
    // On a newer list, but there before the vacancy: another seat of the board.
    const sat = holder({ since: '2023-01-02', listedOn: '2026-09' });
    expect(reasonStands(answer(), { ...BOARD, holders: [sat] })).toBe(true);
  });

  it('yields where two days cannot be ordered', () => {
    const came = holder({ since: '2026-07-01', open: false });
    expect(reasonStands(answer('vacant', '2026'), { ...ONE, holders: [came] })).toBe(false);
    // A proof without a day counts from its first one.
    const voted = [{ electionDate: '2025-04-01', kind: 'special' as const }];
    expect(reasonStands(answer('vacant', '2025'), { ...ONE, votes: voted })).toBe(false);
    expect(reasonStands(answer('vacant', '2025-05'), { ...ONE, votes: voted })).toBe(true);
  });
});

describe('a named seat of a board', () => {
  const ward2 = answer('vacant', '2026-06-01', 'WARD 2');

  it('is told from the others by one key', () => {
    const at = (seat: string) => ({ ...BOARD, results: [result('2026-11-03', { seat })] });
    expect(reasonStands(ward2, at('ward-3'))).toBe(true);
    expect(reasonStands(ward2, at('ward-2'))).toBe(false);
    const held = (seatLabel: string) => ({ ...BOARD, holders: [holder({ seatLabel })] });
    expect(reasonStands(ward2, held('Ward Two'))).toBe(false);
    expect(reasonStands(ward2, held('Ward 1'))).toBe(true);
  });

  it('is told from the others however the numbers are written', () => {
    const vacant = (label: string) => answer('vacant', '2026-06-01', label);
    const held = (...seats: string[]) => ({
      ...BOARD,
      holders: seats.map((seatLabel) => holder({ seatLabel, since: '2024-01-02' })),
    });
    expect(reasonStands(vacant('Ward 5'), held('Ward V'))).toBe(false);
    expect(reasonStands(vacant('Ward 1'), held('First Ward'))).toBe(false);
    expect(reasonStands(vacant('District 3'), held('District 3 (North)'))).toBe(false);
    expect(reasonStands(vacant('Seat 1'), held('Seat H', 'Seat I'))).toBe(true);
    // A label nobody can read, of somebody who came later.
    const north = [holder({ seatLabel: 'North side', since: '2026-07-01' })];
    expect(reasonStands(vacant('Ward 5'), { ...BOARD, holders: north })).toBe(false);
  });

  it('loses its label beside somebody without one, and is not said empty once they came later', () => {
    const with1 = (change: Partial<SeatHolderFact>) => ({ ...BOARD, holders: [holder(change)] });
    expect(reasonStands(ward2, with1({ since: '2026-07-01' }))).toBe(false);
    expect(reasonStands(ward2, with1({}))).toBe(true);
    expect(judgeUnnamedSeats([ward2], with1({}))[0]?.seatLabel).toBeNull();
    expect(reasonStands(ward2, { ...with1({}), seats: 1 })).toBe(false);
    expect(reasonStands(ward2, with1({ since: '2024-01-02' }))).toBe(true);
    // Without a label it says how many are empty, which an undated name beside it does not deny.
    expect(reasonStands(answer(), with1({}))).toBe(true);
  });
});

describe('a reason about one election', () => {
  const nobody = result('2022-11-08', { winners: ['WRITE-IN'] });
  const filed = answer('too_few_filed', '2022-11-08');

  it('outlasts the write-ins of its own vote, and ends with the next regular one', () => {
    expect(reasonStands(filed, { ...ONE, today: '2024-10-01', results: [nobody] })).toBe(true);
    const votes = [{ electionDate: '2024-11-05', kind: 'general' as const }];
    expect(reasonStands(filed, { ...ONE, today: '2024-10-01', votes })).toBe(true);
    expect(reasonStands(filed, { ...ONE, today: '2024-11-05', votes })).toBe(false);
    expect(reasonStands(filed, { ...ONE, results: [nobody, result('2024-11-05')] })).toBe(false);
  });

  it('ends after a term where no later vote is on file', () => {
    expect(reasonStands(filed, { ...ONE, today: '2026-11-07' })).toBe(true);
    expect(reasonStands(filed, { ...ONE, today: '2026-11-08' })).toBe(false);
    expect(reasonStands(filed, { ...ONE, termYears: null, today: '2024-11-08' })).toBe(false);
  });

  it('is of the vote ahead where the proof is of the days to file', () => {
    const deadline = answer('too_few_filed', '2026-08-18');
    const votes = [
      { electionDate: '2026-11-03', kind: 'general' as const },
      { electionDate: '2028-11-07', kind: 'general' as const },
    ];
    const results = [result('2026-11-03', { winners: ['Write-in votes'] })];
    expect(reasonStands(deadline, { ...ONE, votes, results })).toBe(true);
    expect(reasonStands(deadline, { ...ONE, votes, results: [result('2026-11-03')] })).toBe(false);
    expect(reasonStands(deadline, { ...ONE, votes, results, today: '2028-11-07' })).toBe(false);
  });

  it('stands while the sitting and the elected leave a seat of its board', () => {
    const few = answer('too_few_filed', '2024-11-05');
    const sits = (count: number) =>
      Array.from({ length: count }, () => holder({ since: '2025-01-06' }));
    const results = [result('2024-11-05', { takesOfficeOn: '2025-01-06' })];
    expect(reasonStands(few, { ...BOARD, results, holders: sits(1) })).toBe(true);
    expect(reasonStands(few, { ...BOARD, results, holders: sits(3) })).toBe(true);
    expect(reasonStands(few, { ...BOARD, results, holders: sits(4) })).toBe(false);
    expect(reasonStands(few, { ...BOARD, holders: sits(4) })).toBe(true);
    const tie = answer('tie', '2024-11-12');
    expect(reasonStands(tie, { ...BOARD, results, holders: sits(1) })).toBe(true);
    expect(reasonStands(tie, { ...ONE, results })).toBe(false);
  });

  it('ends with the named winner of its own vote, whose first day is still ahead', () => {
    const named = [result('2026-11-03', { takesOfficeOn: '2027-01-04' })];
    const today = '2026-11-20';
    const reasons = ['tie', 'elected_not_named', 'too_few_filed'] as const;
    for (const reason of reasons) {
      const own = answer(reason, '2026-11-17');
      expect(reasonStands(own, { ...ONE, today, results: named })).toBe(false);
      const ward2 = answer(reason, '2026-11-17', 'Ward 2');
      const at = (seat: string | null) => ({
        ...BOARD,
        today,
        results: named.map((each) => ({ ...each, seat })),
      });
      expect(reasonStands(ward2, at('ward-2'))).toBe(false);
      expect(reasonStands(ward2, at('ward-3'))).toBe(true);
      // The named winner may be of this very seat.
      expect(reasonStands(ward2, at(null))).toBe(false);
      // Of a board it says how many have no name, beside the winners who have one.
      expect(reasonStands(own, at(null))).toBe(true);
      const writeIns = [result('2026-11-03', { winners: ['WRITE-IN'] })];
      expect(reasonStands(own, { ...ONE, today, results: writeIns })).toBe(true);
      expect(reasonStands(own, { ...ONE, today, results: [result('2020-11-03')] })).toBe(true);
    }
  });

  it('is not ended by the votes for the other seats of a staggered board', () => {
    const few = answer('too_few_filed', '2022-11-08');
    const votes = [{ electionDate: '2024-11-05', kind: 'general' as const }];
    const board = { ...BOARD, today: '2025-03-01', votes };
    expect(reasonStands(few, board)).toBe(true);
    const results = [result('2024-11-05', { takesOfficeOn: '2025-01-06' })];
    const sits = [holder({ since: '2025-01-06' })];
    expect(reasonStands(few, { ...board, results, holders: sits })).toBe(true);
    expect(reasonStands(few, { ...board, seats: 1, holders: sits })).toBe(false);
    // The winner of a special vote takes one seat of the five; in the last year of the term it is this
    // seat's turn.
    const special = [result('2024-11-05', { kind: 'special' })];
    expect(reasonStands(few, { ...board, results: special })).toBe(true);
    expect(reasonStands(few, { ...board, seats: 1, results: special })).toBe(false);
    const turn = [{ electionDate: '2026-11-03', kind: 'general' as const }];
    expect(reasonStands(few, { ...board, votes: turn, today: '2026-11-04' })).toBe(false);
    expect(reasonStands(few, { ...board, termYears: 2 })).toBe(false);
    expect(reasonStands(few, { ...board, seats: 1 })).toBe(false);
  });

  it('is not ended by a vote for the other seats alone', () => {
    const tie = answer('tie', '2022-11-08', 'Ward 2');
    const others = [
      result('2024-11-05', { seat: 'ward-1' }),
      result('2024-11-05', { seat: 'ward-3' }),
    ];
    expect(reasonStands(tie, { ...BOARD, results: others })).toBe(false);
    expect(reasonStands(tie, { ...BOARD, results: others, today: '2026-11-01' })).toBe(true);
    const own = [...others, result('2024-11-05', { seat: 'ward-2', winners: [], isWon: false })];
    expect(reasonStands(tie, { ...BOARD, results: own, today: '2026-11-01' })).toBe(false);
  });
});

describe('a seat that is not elected', () => {
  const law = answer('not_elected', null);

  it('yields to any vote or result of the office, and to no holder of old', () => {
    expect(reasonStands(law, ONE)).toBe(true);
    const votes = [{ electionDate: '2027-03-02', kind: 'special' as const }];
    expect(reasonStands(law, { ...ONE, votes })).toBe(false);
    expect(reasonStands(law, { ...ONE, results: [result('2010-11-02')] })).toBe(false);
  });
});
