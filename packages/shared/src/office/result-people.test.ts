import { describe, expect, it } from 'vitest';
import {
  OFFICE_RESULTS_MAX,
  UNLISTED_VOTES_IN_DOUBT_BP,
  isCountLine,
  lastRacesBearOut,
  nobodyElseRan,
  resultPeople,
  scoredContested,
  soleRunOf,
} from './result-people.ts';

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
    noVote: null,
    ...more,
  });

  const LAW = { seats: 1, law: 'Fixture Election Code 10.515', lawUrl: null };

  it('where the votes of the listed names are all there are', () => {
    expect(nobodyElseRan(alone(900))).toBe(true);
    // Two seats and two names.
    const two = [line('ALMA REYES', 500, true), line('WREN TATE', 400, true)];
    expect(nobodyElseRan(alone(900, { winnerVotes: 400, candidates: two }))).toBe(true);
    // Without the names, by the votes of the winner.
    expect(nobodyElseRan(alone(900, { candidates: null }))).toBe(true);
  });

  it('not where no total is on file, whatever the names carry', () => {
    expect(nobodyElseRan(alone(0))).toBe(false);
    expect(nobodyElseRan(alone(0, { totalVotes: null, winnerVotes: null }))).toBe(false);
    expect(nobodyElseRan(alone(0, { candidates: null }))).toBe(false);
    expect(nobodyElseRan(alone(0, { candidates: [] }))).toBe(false);
    // A file that is not complete keeps its names and loses its totals.
    const incomplete = { totalVotes: null, winnerVotes: null };
    expect(nobodyElseRan(alone(900, incomplete))).toBe(false);
  });

  it('where the law declared the winner without a vote', () => {
    expect(nobodyElseRan(alone(0, { totalVotes: null, winnerVotes: null, noVote: LAW }))).toBe(
      true,
    );
    expect(nobodyElseRan(alone(0, { noVote: LAW, contested: null }))).toBe(false);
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

/** One listed winner of `listed` votes, in a race on file as uncontested in which `total` were cast. */
const listedOf = (listed: number, total: number | null, more: object = {}) => ({
  contested: false,
  totalVotes: total,
  winnerVotes: listed,
  candidates: [line('ALMA REYES', listed, true)],
  noVote: null,
  ...more,
});

describe('soleRunOf', () => {
  it('says that nobody else ran only where the votes bear it out', () => {
    expect(soleRunOf(listedOf(900, 900))).toBe('nobody_else');
    expect(soleRunOf(listedOf(900, 901))).toBe('none_listed');
    expect(soleRunOf(listedOf(900, 900, { contested: true }))).toBeNull();
    expect(soleRunOf(listedOf(900, 900, { contested: null }))).toBeNull();
  });

  it('says nothing of a race with no votes, no winner and no law on file', () => {
    const unmarked = { candidates: [line('ALMA REYES', 0)], winnerVotes: null };
    expect(soleRunOf(listedOf(0, 0, unmarked))).toBeNull();
    expect(soleRunOf(listedOf(0, null, unmarked))).toBeNull();
    expect(soleRunOf(listedOf(0, null, { candidates: null, winnerVotes: null }))).toBeNull();
    // Whoever is marked as the winner is the one who is listed.
    expect(soleRunOf(listedOf(0, null, { winnerVotes: null }))).toBe('none_listed');
    expect(soleRunOf(listedOf(900, null, { winnerVotes: null }))).toBe('none_listed');
    const law = { noVote: { seats: 1, law: 'Fixture Election Code 10.515', lawUrl: null } };
    expect(soleRunOf(listedOf(0, null, law))).toBe('nobody_else');
  });

  it('says nothing of an empty list, nor of one that names nobody', () => {
    expect(soleRunOf(listedOf(900, 900, { candidates: [] }))).toBeNull();
    expect(soleRunOf(listedOf(0, null, { candidates: [] }))).toBeNull();
    expect(soleRunOf(listedOf(0, 40, { candidates: [line('Write-ins', 40)] }))).toBeNull();
    expect(soleRunOf(listedOf(0, 0, { candidates: [line('0', 0, true)] }))).toBeNull();
  });

  it('takes the verdict of an answer without names, and none from an older answer', () => {
    expect(soleRunOf({ contested: false, nobodyElseRan: true })).toBe('nobody_else');
    expect(soleRunOf({ contested: false, nobodyElseRan: false })).toBe('none_listed');
    expect(soleRunOf({ contested: true, nobodyElseRan: false })).toBeNull();
    const older = { contested: false } as Parameters<typeof soleRunOf>[0];
    expect(soleRunOf(older)).toBe('none_listed');
  });
});

describe('scoredContested', () => {
  it('counts a race as one without an opponent while fewer than a tenth of the votes went elsewhere', () => {
    expect(UNLISTED_VOTES_IN_DOUBT_BP).toBe(1_000);
    expect(scoredContested(listedOf(1_000, 1_000))).toBe(false);
    expect(scoredContested(listedOf(901, 1_000))).toBe(false);
    expect(scoredContested(listedOf(900, 1_000))).toBeNull();
    expect(scoredContested(listedOf(300, 1_000))).toBeNull();
    // A line of write-ins names nobody.
    const writeIns = [line('ALMA REYES', 880, true), line('Write-ins', 120)];
    expect(scoredContested(listedOf(880, 1_000, { candidates: writeIns }))).toBeNull();
    // Two seats and two names, and a list that is over the total.
    const two = [line('ALMA REYES', 500, true), line('WREN TATE', 450, true)];
    expect(scoredContested(listedOf(450, 1_000, { candidates: two }))).toBe(false);
    expect(scoredContested(listedOf(1_200, 1_000))).toBe(false);
  });

  it('takes ballots without a vote for nobody in the race for no votes for somebody else', () => {
    const lines = (...more: ReturnType<typeof line>[]) => ({
      candidates: [line('ALMA REYES', 800, true), ...more],
    });
    const blanks = [line('Blanks', 150), line('Undervotes', 30), line('OVER VOTES', 20)];
    expect(scoredContested(listedOf(800, 1_000, lines(...blanks)))).toBe(false);
    expect(
      scoredContested(listedOf(800, 1_000, lines(line('Blanks', 100), line('Write-ins', 100)))),
    ).toBeNull();
    // A total that leaves them out is not made smaller by them.
    expect(scoredContested(listedOf(800, 900, lines(line('Blanks', 200))))).toBeNull();
  });

  it('goes by the winner without the names, and is as on file with no votes counted', () => {
    expect(scoredContested(listedOf(950, 1_000, { candidates: null }))).toBe(false);
    expect(scoredContested(listedOf(800, 1_000, { candidates: null }))).toBeNull();
    // Votes of nobody in particular.
    expect(scoredContested(listedOf(0, 1_000, { candidates: null, winnerVotes: null }))).toBeNull();
    expect(scoredContested(listedOf(0, 0))).toBe(false);
    expect(scoredContested(listedOf(900, null))).toBe(false);
  });

  it('is not known where the row names nobody who stood', () => {
    const unmarked = { winnerVotes: null, candidates: [line('ALMA REYES', 0)] };
    expect(scoredContested(listedOf(0, 0, unmarked))).toBeNull();
    expect(scoredContested(listedOf(0, null, unmarked))).toBeNull();
    expect(scoredContested(listedOf(0, null, { candidates: null, winnerVotes: null }))).toBeNull();
    expect(scoredContested(listedOf(0, 0, { candidates: [line('0', 0)] }))).toBeNull();
    expect(scoredContested(listedOf(950, 1_000, { candidates: [] }))).toBeNull();
    // Marked as the winner, with no votes on file.
    expect(scoredContested(listedOf(0, null, { winnerVotes: null }))).toBe(false);
  });

  it('leaves a contested race and one not known as they are', () => {
    expect(scoredContested(listedOf(300, 1_000, { contested: true }))).toBe(true);
    expect(scoredContested(listedOf(1_000, 1_000, { contested: null }))).toBeNull();
  });
});

describe('lastRacesBearOut', () => {
  const race = (electionDate: string, total: number, more: object = {}) => ({
    ...listedOf(900, total),
    electionDate,
    kind: 'general' as const,
    party: null,
    ...more,
  });

  it('asks the two newest days of each kind of vote, and needs one race that speaks', () => {
    expect(lastRacesBearOut([race('2024-11-05', 900), race('2020-11-03', 900)])).toBe(true);
    expect(lastRacesBearOut([race('2024-11-05', 900), race('2020-11-03', 940)])).toBe(false);
    // An older one says nothing of the last two, nor does one that was contested.
    const old = race('2016-11-08', 940);
    expect(lastRacesBearOut([old, race('2024-11-05', 900), race('2020-11-03', 900)])).toBe(true);
    const fought = race('2020-11-03', 2_000, { contested: true });
    expect(lastRacesBearOut([race('2024-11-05', 900), fought])).toBe(true);
    // The primaries are days of their own.
    const primary = race('2016-03-01', 940, { kind: 'primary', party: 'democratic' });
    expect(lastRacesBearOut([race('2024-11-05', 900), primary])).toBe(false);
    expect(lastRacesBearOut([fought])).toBe(false);
    // On file as uncontested, with no votes and nobody marked as the winner: nothing is borne out.
    const unknown = race('2020-11-03', 0, {
      winnerVotes: null,
      candidates: [line('ALMA REYES', 0)],
    });
    expect(lastRacesBearOut([race('2024-11-05', 900), unknown])).toBe(false);
    expect(lastRacesBearOut([unknown])).toBe(false);
    // The day a full list ends on may have more races, and an older day may be missing.
    const seats = (day: string, count: number) =>
      Array.from({ length: count }, () => race(day, 900));
    const full = [...seats('2024-11-05', OFFICE_RESULTS_MAX - 1), race('2020-11-03', 900)];
    expect(lastRacesBearOut(full)).toBe(false);
    expect(lastRacesBearOut(full.slice(1))).toBe(true);
    const older = [...seats('2024-11-05', 5), ...seats('2020-11-03', 4), race('2016-11-08', 900)];
    expect(lastRacesBearOut(older)).toBe(true);
    expect(lastRacesBearOut([])).toBe(false);
  });
});

describe('isCountLine', () => {
  it('is a line of a count and never a surname', () => {
    for (const name of [
      'WRITE-IN',
      'Over Votes',
      'SCATTER',
      'Contest Totals',
      'Yes',
      'Others',
      '0',
    ]) {
      expect(isCountLine(name), name).toBe(true);
    }
    for (const name of ['GARY OVERGAARD', 'ERIC BLANKENBURG', 'CHUCK OVERBY', 'JO NO']) {
      expect(isCountLine(name), name).toBe(false);
    }
  });
});
