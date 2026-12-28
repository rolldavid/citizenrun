import { describe, expect, it } from 'vitest';
import { isCountLine, nobodyElseRan, resultPeople } from './result-people.ts';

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
  });

  it('says no 0 votes where nobody has any', () => {
    const winner = [line('ALMA REYES', 0, true)];
    for (const [totalVotes, candidates] of [
      [null, winner],
      [0, winner],
      [812, winner],
      [null, [line('ALMA REYES', 0), line('WREN TATE', 0)]],
      // A count just begun: no winner, and a total of 0.
      [0, [line('ALMA REYES', 0), line('WREN TATE', 0)]],
      [0, [line('ALMA REYES', 0)]],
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

describe('nobodyElseRan', () => {
  const alone = (votes: number, more: object = {}) => ({
    contested: false,
    totalVotes: votes,
    winnerVotes: votes,
    candidates: [line('ALMA REYES', votes, true)],
    ...more,
  });

  it('where the votes of the listed names are all there are, or no votes are on file', () => {
    expect(nobodyElseRan(alone(900))).toBe(true);
    expect(nobodyElseRan(alone(0))).toBe(true);
    expect(nobodyElseRan(alone(0, { totalVotes: null, winnerVotes: null }))).toBe(true);
    expect(nobodyElseRan(alone(900, { totalVotes: null }))).toBe(true);
    // Two seats and two names.
    const two = [line('ALMA REYES', 500, true), line('WREN TATE', 400, true)];
    expect(nobodyElseRan(alone(900, { winnerVotes: 400, candidates: two }))).toBe(true);
    // Without the names, by the votes of the winner.
    expect(nobodyElseRan(alone(900, { candidates: null }))).toBe(true);
  });

  it('not where votes went to somebody the list does not name', () => {
    expect(nobodyElseRan(alone(900, { totalVotes: 940 }))).toBe(false);
    expect(nobodyElseRan(alone(900, { totalVotes: 940, candidates: null }))).toBe(false);
    const writeIns = [line('ALMA REYES', 900, true), line('Write-ins', 40)];
    expect(nobodyElseRan(alone(900, { totalVotes: 940, candidates: writeIns }))).toBe(false);
    expect(nobodyElseRan(alone(900, { totalVotes: null, candidates: writeIns }))).toBe(false);
    // A total with no votes of anybody named.
    expect(nobodyElseRan(alone(0, { totalVotes: 812 }))).toBe(false);
  });

  it('not where the race was contested, or it is not known', () => {
    expect(nobodyElseRan(alone(900, { contested: true }))).toBe(false);
    expect(nobodyElseRan(alone(900, { contested: null }))).toBe(false);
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
