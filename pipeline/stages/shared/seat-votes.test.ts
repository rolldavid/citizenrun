import { describe, expect, it } from 'vitest';
import type { MedslRow } from '../../sources/medsl.ts';
import { SeatVotes } from './seat-votes.ts';

const URL = 'https://example.test/returns';
const CHECKED = '2026-12-01T00:00:00.000Z';

const vote = (candidate: string, votes: number, extra: Partial<MedslRow> = {}): MedslRow => ({
  year: 2018,
  stage: 'GEN',
  special: false,
  statePo: 'ZZ',
  office: 'STATE HOUSE',
  district: '026',
  candidate,
  partyDetailed: null,
  partySimplified: 'OTHER',
  writein: false,
  votes,
  magnitude: 1,
  date: '2018-11-06',
  dataverse: 'STATE',
  mode: 'TOTAL',
  precinctKey: 'P1',
  ...extra,
});

function won(rows: readonly MedslRow[], type: string | undefined = 'state-house') {
  const votes = new SeatVotes();
  for (const row of rows) votes.add(row, type, 'general', URL);
  return votes.rows(CHECKED);
}

describe('the winners of legislative seats', () => {
  it('adds up the precincts of a district and keeps its number of that year', () => {
    const rows = [
      vote('LEE MARSH', 60),
      vote('SAM ORTIZ', 70),
      vote('LEE MARSH', 40, { precinctKey: 'P2' }),
      vote('SAM ORTIZ', 5, { precinctKey: 'P2' }),
      vote('PAT HALE', 9, { district: '7' }),
    ];
    expect(won(rows)).toEqual([
      {
        office_type_id: 'state-house',
        district: '26',
        election_date: '2018-11-06',
        kind: 'general',
        winners: ['LEE MARSH'],
        source_url: URL,
      },
      {
        office_type_id: 'state-house',
        district: '7',
        election_date: '2018-11-06',
        kind: 'general',
        winners: ['PAT HALE'],
        source_url: URL,
      },
    ]);
  });

  it('names every winner of a district with several seats, and one row per numbered position', () => {
    const two = { magnitude: 2 };
    const three = [vote('A MARSH', 9, two), vote('B ORTIZ', 8, two), vote('C HALE', 7, two)];
    expect(won(three).map((row) => row.winners)).toEqual([['A MARSH', 'B ORTIZ']]);
    const positions = [
      vote('A MARSH', 9, { district: '5, POSITION 1' }),
      vote('B ORTIZ', 8, { district: '5, POSITION 2' }),
    ];
    expect(won(positions).map((row) => [row.district, row.winners])).toEqual([
      ['5', ['A MARSH']],
      ['5', ['B ORTIZ']],
    ]);
  });

  it('leaves out a tie, a district with no number, and votes that fill no seat of a chamber', () => {
    expect(won([vote('A MARSH', 9), vote('B ORTIZ', 9)])).toEqual([]);
    expect(won([vote('A MARSH', 9, { district: 'BERKSHIRE' })])).toEqual([]);
    expect(won([vote('A MARSH', 9)], 'governor')).toEqual([]);
    const primary = new SeatVotes();
    primary.add(vote('A MARSH', 9), 'state-house', 'primary', URL);
    primary.add(vote('A MARSH', 9), undefined, 'general', URL);
    expect(primary.rows(CHECKED)).toEqual([]);
  });
});
