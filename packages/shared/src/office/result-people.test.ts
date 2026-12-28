import { describe, expect, it } from 'vitest';
import { isCountLine, resultPeople } from './result-people.ts';

const line = (name: string, votes: number, winner = false, party: string | null = null) => ({
  name,
  votes,
  winner,
  party,
});

describe('resultPeople', () => {
  it('lists everyone who ran by votes, with the share of all votes where every vote is on the list', () => {
    const { people, otherVotes, gap } = resultPeople({
      totalVotes: 1000,
      candidates: [
        line('BEA QUILL', 66),
        line('WREN TATE', 334, false, 'green'),
        line('ALMA REYES', 600, true, 'democratic'),
      ],
    });
    expect(people).toEqual([
      { name: 'ALMA REYES', party: 'democratic', votes: 600, winner: true, shareBp: 6000 },
      { name: 'WREN TATE', party: 'green', votes: 334, winner: false, shareBp: 3340 },
      { name: 'BEA QUILL', party: null, votes: 66, winner: false, shareBp: 660 },
    ]);
    expect(otherVotes).toBeNull();
    expect(gap).toBe('none');
  });

  it('gives no share where the list and the total differ, or the total is not known', () => {
    const candidates = [line('ALMA REYES', 600, true), line('WREN TATE', 300)];
    const short = resultPeople({ totalVotes: 1000, candidates });
    expect(short.people.map(({ shareBp }) => shareBp)).toEqual([null, null]);
    expect(short).toMatchObject({ gap: 'short', missingVotes: 100 });
    expect(resultPeople({ totalVotes: 800, candidates })).toMatchObject({
      gap: 'over',
      missingVotes: null,
    });
    const noTotal = resultPeople({ totalVotes: null, candidates });
    expect(noTotal.gap).toBe('no_total');
    expect(noTotal.people.every(({ shareBp }) => shareBp === null)).toBe(true);
    // A count of nothing has no share.
    expect(resultPeople({ totalVotes: 0, candidates: [line('ALMA REYES', 0)] })).toMatchObject({
      gap: 'none',
      people: [{ votes: 0, shareBp: null }],
    });
  });

  it('says no 0 votes of a winner, nor where no total is on file', () => {
    const winner = [line('ALMA REYES', 0, true)];
    for (const [totalVotes, candidates] of [
      [null, winner],
      [0, winner],
      [812, winner],
      [null, [line('ALMA REYES', 0), line('WREN TATE', 0)]],
    ] as const) {
      const result = resultPeople({ totalVotes, candidates: [...candidates] });
      expect(result).toMatchObject({ gap: 'no_votes', missingVotes: null, otherVotes: null });
      expect(result.people.every(({ votes, shareBp }) => votes === null && shareBp === null)).toBe(
        true,
      );
    }
    // Whoever won stands first.
    const several = [line('WREN TATE', 0), line('ALMA REYES', 0, true)];
    expect(resultPeople({ totalVotes: null, candidates: several }).people[0]?.name).toBe(
      'ALMA REYES',
    );
    // Nobody voted for a person on a list with votes: that is a count.
    expect(
      resultPeople({
        totalVotes: 10,
        candidates: [line('ALMA REYES', 10, true), line('WREN TATE', 0)],
      }).people.map(({ votes }) => votes),
    ).toEqual([10, 0]);
  });

  it('counts the lines that name nobody, and lists none of them as a person', () => {
    const result = resultPeople({
      totalVotes: 1000,
      candidates: [line('ALMA REYES', 900, true), line('Write-ins', 60), line('SCATTER', 40)],
    });
    expect(result.people.map(({ name }) => name)).toEqual(['ALMA REYES']);
    expect(result.people[0]?.shareBp).toBe(9000);
    expect(result.otherVotes).toEqual({ votes: 100, shareBp: 1000 });
    // A line that repeats the total is no votes for anybody.
    const total = resultPeople({
      totalVotes: 900,
      candidates: [line('ALMA REYES', 900, true), line('CONTEST TOTALS', 900)],
    });
    expect(total).toMatchObject({ otherVotes: null, gap: 'none', people: [{ shareBp: 10_000 }] });
  });

  it('has nobody where the result names nobody', () => {
    expect(resultPeople({ totalVotes: 1000, candidates: null }).people).toEqual([]);
  });
});

describe('isCountLine', () => {
  it('is a line of a count and never a surname', () => {
    for (const name of ['WRITE-IN', 'Over Votes', 'SCATTER', 'Contest Totals', 'Yes', 'Others']) {
      expect(isCountLine(name), name).toBe(true);
    }
    for (const name of ['GARY OVERGAARD', 'ERIC BLANKENBURG', 'CHUCK OVERBY', 'JO NO']) {
      expect(isCountLine(name), name).toBe(false);
    }
  });
});
