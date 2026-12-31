import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BResultSchema } from '@citizenrun/shared';
import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  arkansasWinnerThreshold,
  choiceRole,
  isCityMajorityRunoffOffice,
  meetsRunoffThreshold,
  meetsWinnerThreshold,
  namesSingleSeatInTitle,
  parseContestTermFromTitle,
  requiresCityRunoffMajority,
  requiresMajorityWinner,
  resolveContestMagnitude,
  resultSourceKey,
  runoffThresholdRule,
  tallyToResult,
} from './aggregate.ts';
import { ncEnrs } from './nc.ts';
import type { ContestTally } from './types.ts';

const FIXTURES = join(import.meta.dirname, '../../__fixtures__/state-results');
const SOURCE_URL = 'https://s3.amazonaws.com/dl.ncsbe.gov/ENRS/2025_11_04/results_pct_20251104.zip';
const CHECKED_AT = '2026-12-04T12:00:00.000Z';

/** A made-up tally for the aggregation rules: names and counts are fixture values. */
function tally(
  candidates: readonly [name: string, votes: number, writeIn?: boolean][],
  writeInTotal = 0,
): ContestTally {
  return {
    contestName: 'FIXTURE CONTEST',
    jurisdictionText: null,
    districtText: null,
    partyText: null,
    electionLabel: null,
    magnitude: null,
    candidates: candidates.map(([name, votes, writeIn]) => ({
      name,
      partyText: null,
      votes,
      writeIn: writeIn ?? false,
    })),
    writeInTotal,
  };
}

function build(
  contest: ContestTally,
  magnitude: number | null = 1,
  overrides: Partial<Parameters<typeof tallyToResult>[0]> = {},
): ReturnType<typeof tallyToResult> {
  return tallyToResult({
    tally: contest,
    officeSlug: 'nc-fixture-office',
    electionDate: '2025-11-04',
    kind: 'general',
    party: null,
    magnitude,
    electionKey: null,
    turnoutClass: 'odd_year_general',
    certified: false,
    sourceUrl: SOURCE_URL,
    checkedAt: CHECKED_AT,
    ...overrides,
  });
}

function row(result: ReturnType<typeof tallyToResult>): BResult {
  if ('skipped' in result) {
    throw new Error(`expected a row, got ${result.skipped}`);
  }
  return result;
}

describe('tallyToResult', () => {
  it('sums precincts and modes', async () => {
    const tallies = await ncEnrs.parse(
      new Uint8Array(readFileSync(join(FIXTURES, 'nc/results_pct_20251104.zip'))),
      '2025-11-04',
    );
    const mayor = tallies.find((t) => t.contestName === 'CITY OF CHARLOTTE MAYOR');
    expect(mayor).toBeDefined();
    const result = row(build(mayor as ContestTally));
    // Hand-computed from the file: the Total Votes cells of the contest's 1,204 precinct rows.
    expect(result.total_votes).toBe(131342);
    expect(result.candidates).toEqual([
      { name: 'Vi Lyles', party: 'democratic', votes: 92537, winner: true },
      { name: 'Terrie D. Donovan', party: 'republican', votes: 33533, winner: false },
      { name: 'Rob Yates', party: 'libertarian', votes: 4717, winner: false },
    ]);
    expect(result.winner_votes).toBe(92537);
    expect(result.margin_votes).toBe(92537 - 33533);
  });

  it('two seats', () => {
    const result = row(
      build(
        tally([
          ['A', 50],
          ['B', 40],
          ['C', 30],
        ]),
        2,
      ),
    );
    expect(result.winner_votes).toBe(40);
    expect(result.margin_votes).toBe(10);
    expect(result.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['A', true],
      ['B', true],
      ['C', false],
    ]);
  });

  it('margin and contested', () => {
    const result = row(
      build(
        tally([
          ['A', 50],
          ['B', 40],
          ['C', 30],
        ]),
      ),
    );
    expect(result.margin_votes).toBe(10);
    expect(result.contested).toBe(true);
  });

  it('nobody lost', () => {
    const result = row(build(tally([['A', 50]])));
    expect(result.margin_votes).toBeNull();
    expect(result.contested).toBe(false);
    expect(result.winner_votes).toBe(50);
  });

  it('write-ins count in the total and occupy a winning rank when they outpoll named candidates', () => {
    const trailing = row(
      build(
        tally(
          [
            ['A', 50],
            ['B', 40],
          ],
          5,
        ),
      ),
    );
    expect(trailing.total_votes).toBe(95);
    expect(trailing.candidates?.map((c) => c.name)).toEqual(['A', 'B']);
    expect(trailing.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual(['A']);
    expect(trailing.winner_votes).toBe(50);
    expect(trailing.margin_votes).toBe(10);

    // Aggregate write-in leads a 1-seat race: no named candidate is marked winner, votes preserved.
    const writeInLed = row(
      build(
        tally(
          [
            ['A', 50],
            ['B', 40],
          ],
          505,
        ),
      ),
    );
    expect(writeInLed.total_votes).toBe(595);
    expect(writeInLed.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['A', false],
      ['B', false],
    ]);
    expect(writeInLed.winner_votes).toBeNull();
    expect(writeInLed.margin_votes).toBeNull();

    // Multi-seat race where aggregate write-in ranks second: first-place named candidate wins,
    // trailing named candidate is not falsely promoted into the write-in seat.
    const multiSeat = row(
      build(
        tally(
          [
            ['A', 500],
            ['B', 40],
          ],
          300,
        ),
        2,
      ),
    );
    expect(multiSeat.total_votes).toBe(840);
    expect(multiSeat.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['A', true],
      ['B', false],
    ]);
    expect(multiSeat.winner_votes).toBe(500);
    expect(multiSeat.margin_votes).toBeNull();

    // Underfilled multi-seat race (fewer named candidates than seats) with smaller write-in line:
    // named candidate still ranks inside the seats and wins cleanly.
    const underfilled = row(build(tally([['A', 50]], 10), 2));
    expect(underfilled.candidates).toEqual([{ name: 'A', party: null, votes: 50, winner: true }]);
    expect(underfilled.winner_votes).toBe(50);
    expect(underfilled.margin_votes).toBeNull();

    // Exact tie between candidate and aggregate write-in at the seat cutoff skips the contest.
    expect(build(tally([['A', 50]], 50), 1)).toEqual({ skipped: 'tie' });

    // Zero-vote contest marks no winner.
    const zeroVotes = row(build(tally([['A', 0]], 0), 1));
    expect(zeroVotes.candidates).toEqual([{ name: 'A', party: null, votes: 0, winner: false }]);
    expect(zeroVotes.winner_votes).toBeNull();
  });

  it('a named write-in who wins is listed and one who loses is not', () => {
    const wins = row(
      build(
        tally([
          ['W', 70, true],
          ['A', 50],
          ['B', 40],
        ]),
      ),
    );
    expect(wins.candidates).toContainEqual({ name: 'W', party: null, votes: 70, winner: true });
    expect(wins.total_votes).toBe(160);
    const loses = row(
      build(
        tally([
          ['A', 50],
          ['W', 45, true],
          ['B', 40],
        ]),
      ),
    );
    expect(loses.candidates?.map((c) => c.name)).toEqual(['A', 'B']);
    // Only A and B are not write-ins: two candidates for one seat.
    expect(loses.contested).toBe(true);
    const alone = row(
      build(
        tally([
          ['A', 50],
          ['W', 45, true],
        ]),
      ),
    );
    expect(alone.contested).toBe(false);
    expect(alone.margin_votes).toBe(5);
  });

  it('a tie at the last place skips when nobody is strictly above the tie, and seats only leaders strictly above it in multi-seat ties', () => {
    expect(
      build(
        tally([
          ['A', 40],
          ['B', 40],
        ]),
      ),
    ).toEqual({ skipped: 'tie' });
    expect(
      build(
        tally([
          ['A', 40],
          ['B', 40],
          ['C', 40],
        ]),
        2,
      ),
    ).toEqual({ skipped: 'tie' });
    const partialTie = row(
      build(
        tally([
          ['A', 60],
          ['B', 40],
          ['C', 40],
        ]),
        2,
      ),
    );
    expect(partialTie.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['A', true],
      ['B', false],
      ['C', false],
    ]);
    expect(partialTie.winner_votes).toBe(60);
    expect(partialTie.margin_votes).toBeNull();
  });

  it('trusts explicit file winner marks when their count equals seats to fill, including tiebreakers', () => {
    const markedTie: ContestTally = {
      ...tally([]),
      candidates: [
        { name: 'Alice', partyText: null, votes: 40, writeIn: false, isWinner: false },
        { name: 'Bob', partyText: null, votes: 40, writeIn: false, isWinner: true },
      ],
    };
    const resolved = row(build(markedTie, 1));
    expect(resolved.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['Alice', false],
      ['Bob', true],
    ]);
    expect(resolved.winner_votes).toBe(40);
    expect(resolved.margin_votes).toBe(0);

    // Partial explicit winner marks (1 marked in a 2-seat race) take ONLY the marked winner and
    // never promote unmarked candidates by raw vote totals.
    const partialMarks: ContestTally = {
      ...tally([]),
      candidates: [
        { name: 'Alice', partyText: null, votes: 80, writeIn: false, isWinner: true },
        { name: 'Bob', partyText: null, votes: 70, writeIn: false, isWinner: false },
        { name: 'Cara', partyText: null, votes: 50, writeIn: false, isWinner: false },
      ],
    };
    const markedOnly = row(build(partialMarks, 2));
    expect(markedOnly.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['Alice', true],
      ['Bob', false],
      ['Cara', false],
    ]);
    expect(markedOnly.winner_votes).toBe(80);
    expect(markedOnly.margin_votes).toBe(10);
  });

  it('holds every multi-seat slot that an aggregate write-in pool could mathematically displace', () => {
    // 250 write-in votes could split 126/124 and beat both 100 and 80 in a 2-seat contest.
    const bothHeld = row(
      build(
        tally(
          [
            ['Alice', 100],
            ['Bob', 80],
          ],
          250,
        ),
        2,
      ),
    );
    expect(bothHeld.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['Alice', false],
      ['Bob', false],
    ]);
    expect(bothHeld.winner_votes).toBeNull();
    expect(bothHeld.margin_votes).toBeNull();

    // 150 write-in votes can beat at most one candidate above 100: Alice wins, seat 2 waits.
    const secondHeld = row(
      build(
        tally(
          [
            ['Alice', 100],
            ['Bob', 80],
          ],
          150,
        ),
        2,
      ),
    );
    expect(secondHeld.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['Alice', true],
      ['Bob', false],
    ]);
    expect(secondHeld.winner_votes).toBe(100);
    expect(secondHeld.margin_votes).toBeNull();
  });

  it('holds single-seat city winners under 50% with 3+ candidates in runoff states and listed cities, while seating majority and runoff winners', () => {
    const plurality = tally([
      ['Leader', 420],
      ['RunnerUp', 350],
      ['Third', 230],
    ]);

    // TX, GA, LA, MS cities, Collierville TN, and Idaho runoff-ordinance cities (Idaho Falls, Pocatello) hold the leader when under 50%.
    for (const [slug, officeTypeId] of [
      ['tx-el-paso-city-representative-district-6', 'city-council'],
      ['ga-atlanta-city-mayor', 'mayor'],
      ['la-baton-rouge-city-council-district-1', 'city-council'],
      ['ms-jackson-city-mayor', 'mayor'],
      ['tn-collierville-town-alderman-position-1', 'city-council'],
      ['id-idaho-falls-city-mayor', 'mayor'],
      ['id-pocatello-city-mayor', 'mayor'],
    ] as const) {
      expect(isCityMajorityRunoffOffice(slug, officeTypeId), slug).toBe(true);
      const held = row(
        build(plurality, 1, {
          officeSlug: slug,
          officeTypeId,
          electionDate: '2026-11-03',
          kind: 'general',
          certified: true,
        }),
      );
      expect(
        held.candidates?.map((c) => [c.name, c.winner]),
        slug,
      ).toEqual([
        ['Leader', false],
        ['RunnerUp', false],
        ['Third', false],
      ]);
      expect(held.winner_votes).toBeNull();
      expect(held.margin_votes).toBeNull();
      expect(held.contested).toBe(true);
      expect(held.certified).toBe(true);
    }

    // Strict majority (>50%) wins outright even with 3 candidates.
    const majority = row(
      build(
        tally([
          ['Leader', 501],
          ['RunnerUp', 300],
          ['Third', 199],
        ]),
        1,
        {
          officeSlug: 'tx-el-paso-city-representative-district-6',
          officeTypeId: 'city-council',
          electionDate: '2026-11-03',
          kind: 'general',
        },
      ),
    );
    expect(majority.candidates?.find((c) => c.winner)?.name).toBe('Leader');

    // Runoff contest seats the runoff winner.
    const runoff = row(
      build(
        tally([
          ['RunnerUp', 540],
          ['Leader', 460],
        ]),
        1,
        {
          officeSlug: 'tx-el-paso-city-representative-district-6',
          officeTypeId: 'city-council',
          electionDate: '2026-12-12',
          kind: 'general_runoff',
        },
      ),
    );
    expect(runoff.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['RunnerUp', true],
      ['Leader', false],
    ]);

    // Non-city TX offices, unlisted TN cities, and Arkansas (handled separately) are not held here.
    for (const [slug, officeTypeId] of [
      ['tx-el-paso-county-sheriff', 'sheriff'],
      ['tn-knoxville-city-mayor', 'mayor'],
      ['ar-little-rock-city-mayor', 'mayor'],
    ] as const) {
      expect(
        requiresCityRunoffMajority({
          officeSlug: slug,
          officeTypeId,
          kind: 'general',
          winnerLimit: 1,
          namedCandidateCount: 3,
          leaderVotes: 420,
          totalVotes: 1000,
        }),
        slug,
      ).toBe(false);
    }
  });

  it('ties are broken by name only below the last place', () => {
    const result = row(
      build(
        tally([
          ['Zed', 30],
          ['A', 50],
          ['Bea', 30],
        ]),
      ),
    );
    expect(result.candidates?.map((c) => c.name)).toEqual(['A', 'Bea', 'Zed']);
    expect(result.margin_votes).toBe(20);
  });

  it('party only in a primary', () => {
    const contest = tally([
      ['A', 50],
      ['B', 40],
    ]);
    const general = row(build(contest, 1, { party: 'democratic' }));
    const primary = row(build(contest, 1, { kind: 'primary', party: 'democratic' }));
    expect(general.party).toBeNull();
    expect(primary.party).toBe('democratic');
    expect(general.source_key).toBe('nc-fixture-office|2025-11-04|general|');
    expect(primary.source_key).toBe('nc-fixture-office|2025-11-04|primary|democratic');
  });

  it('Minnesota nonpartisan primaries advance up to 2 * seats while partisan primaries keep 1 * seats', () => {
    const duluthMayorPrimary = row(
      build(
        tally([
          ['Roger Reinert', 8223],
          ['Emily Larson', 4560],
          ['Third Candidate', 310],
        ]),
        1,
        {
          officeSlug: 'mn-duluth-city-mayor',
          electionDate: '2023-08-08',
          kind: 'primary',
          party: null,
        },
      ),
    );
    expect(duluthMayorPrimary.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['Roger Reinert', true],
      ['Emily Larson', true],
      ['Third Candidate', false],
    ]);
    expect(duluthMayorPrimary.winner_votes).toBe(4560);
    expect(duluthMayorPrimary.margin_votes).toBe(4250);
    expect(duluthMayorPrimary.contested).toBe(true);

    // Multi-seat Minnesota nonpartisan primary (2 seats -> top 4 advance).
    const multiSeatPrimary = row(
      build(
        tally([
          ['A', 500],
          ['B', 450],
          ['C', 400],
          ['D', 350],
          ['E', 200],
        ]),
        2,
        {
          officeSlug: 'mn-duluth-city-council-at-large',
          electionDate: '2023-08-08',
          kind: 'primary',
          party: null,
        },
      ),
    );
    expect(multiSeatPrimary.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['A', true],
      ['B', true],
      ['C', true],
      ['D', true],
      ['E', false],
    ]);

    // Minnesota partisan primary still advances 1 candidate per seat for that party.
    const partisanPrimary = row(
      build(
        tally([
          ['Alice', 900],
          ['Bob', 600],
        ]),
        1,
        {
          officeSlug: 'mn-state-senate-district-6',
          electionDate: '2026-08-11',
          kind: 'primary',
          party: 'democratic',
        },
      ),
    );
    expect(partisanPrimary.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['Alice', true],
      ['Bob', false],
    ]);

    // Two candidates for one seat in a Minnesota nonpartisan primary both advance (2 <= 2 * 1 -> uncontested).
    const twoForOne = row(
      build(
        tally([
          ['Alex Rivera', 4200],
          ['Jordan Kim', 3900],
        ]),
        1,
        {
          officeSlug: 'mn-duluth-city-mayor',
          electionDate: '2023-08-08',
          kind: 'primary',
          party: null,
        },
      ),
    );
    expect(twoForOne.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['Alex Rivera', true],
      ['Jordan Kim', true],
    ]);
    expect(twoForOne.contested).toBe(false);
    expect(twoForOne.margin_votes).toBeNull();

    // One candidate for one seat in a Minnesota nonpartisan primary is not contested.
    const oneForOne = row(
      build(tally([['Alex Rivera', 4200]]), 1, {
        officeSlug: 'mn-duluth-city-mayor',
        electionDate: '2023-08-08',
        kind: 'primary',
        party: null,
      }),
    );
    expect(oneForOne.candidates?.map((c) => [c.name, c.winner])).toEqual([['Alex Rivera', true]]);
    expect(oneForOne.contested).toBe(false);
    expect(oneForOne.margin_votes).toBeNull();

    // Three candidates for two seats in a Minnesota nonpartisan primary all advance (3 <= 2 * 2 -> uncontested).
    const threeForTwo = row(
      build(
        tally([
          ['Alex Rivera', 500],
          ['Jordan Kim', 450],
          ['Casey Patel', 400],
        ]),
        2,
        {
          officeSlug: 'mn-duluth-city-council-at-large',
          electionDate: '2023-08-08',
          kind: 'primary',
          party: null,
        },
      ),
    );
    expect(threeForTwo.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['Alex Rivera', true],
      ['Jordan Kim', true],
      ['Casey Patel', true],
    ]);
    expect(threeForTwo.contested).toBe(false);
    expect(threeForTwo.margin_votes).toBeNull();
  });

  it('more than 200 listed candidates are skipped', () => {
    const many = Array.from({ length: 201 }, (_, i): [string, number] => [
      `Candidate ${String(i).padStart(3, '0')}`,
      1000 - i,
    ]);
    expect(build(tally(many))).toEqual({ skipped: 'too_many_candidates' });
  });

  it('a candidate party is a party key', () => {
    const contest: ContestTally = {
      ...tally([]),
      candidates: [
        { name: 'A', partyText: 'DEM', votes: 50, writeIn: false },
        { name: 'B', partyText: 'Prefers Republican Party', votes: 40, writeIn: false },
      ],
    };
    expect(row(build(contest)).candidates?.map((c) => c.party)).toEqual([
      'democratic',
      'republican',
    ]);
  });

  it('withholds all winners when seat count is unknown instead of guessing', () => {
    const result = row(
      build(
        tally(
          [
            ['Alice', 500],
            ['Bob', 400],
            ['Cara', 300],
            ['WriteInPerson', 50, true],
          ],
          25,
        ),
        null,
      ),
    );
    expect(BResultSchema.parse(result)).toEqual(result);
    expect(result.total_votes).toBe(1275);
    expect(result.winner_votes).toBeNull();
    expect(result.margin_votes).toBeNull();
    expect(result.contested).toBeNull();
    expect(result.candidates).toEqual([
      { name: 'Alice', party: null, votes: 500, winner: false },
      { name: 'Bob', party: null, votes: 400, winner: false },
      { name: 'Cara', party: null, votes: 300, winner: false },
    ]);
  });

  it('the row parses', () => {
    const result = row(
      build(
        tally(
          [
            ['A', 50],
            ['B', 40],
          ],
          3,
        ),
        1,
        { certified: true },
      ),
    );
    expect(BResultSchema.parse(result)).toEqual(result);
    expect(result.certified).toBe(true);
    expect(result.source_url).toBe(SOURCE_URL);
    expect(result.checked_at).toBe(CHECKED_AT);
  });

  it('honors certifiedWinners over round-1 vote leader and holds winners when holdWinner or SD city <50% runoff guard applies', () => {
    const rcvOverride = row(
      build(
        {
          ...tally([
            ['Round One Leader', 250],
            ['Round Three Winner', 220],
            ['Third Place', 180],
          ]),
          certifiedWinners: ['Round Three Winner'],
        },
        1,
        { officeSlug: 'dc-anc-5e02', electionDate: '2026-11-03' },
      ),
    );
    expect(rcvOverride.candidates).toEqual([
      { name: 'Round One Leader', party: null, votes: 250, winner: false },
      { name: 'Round Three Winner', party: null, votes: 220, winner: true },
      { name: 'Third Place', party: null, votes: 180, winner: false },
    ]);
    expect(rcvOverride.winner_votes).toBe(220);
    expect(rcvOverride.margin_votes).toBeNull();

    // Direct SD city guard in aggregate.ts even without holdWinner flag on the tally.
    const sdCityHeld = row(
      build(
        tally([
          ['Candidate A', 410],
          ['Candidate B', 320],
          ['Candidate C', 270],
        ]),
        1,
        { officeSlug: 'sd-vermillion-city-council-southeast-ward', electionDate: '2026-06-02' },
      ),
    );
    expect(sdCityHeld.candidates?.every((c) => !c.winner)).toBe(true);
    expect(sdCityHeld.winner_votes).toBeNull();

    // SD school board with <50% leader is NOT held.
    const sdSchool = row(
      build(
        tally([
          ['School A', 410],
          ['School B', 320],
          ['School C', 270],
        ]),
        1,
        { officeSlug: 'sd-sioux-falls-school-district-school-board', electionDate: '2026-06-02' },
      ),
    );
    expect(sdSchool.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual(['School A']);

    // SD general_runoff is NOT held.
    const sdRunoff = row(
      build(
        tally([
          ['Runoff A', 490],
          ['Runoff B', 480],
          ['Runoff C', 30],
        ]),
        1,
        {
          officeSlug: 'sd-sioux-falls-city-mayor',
          electionDate: '2026-06-23',
          kind: 'general_runoff',
        },
      ),
    );
    expect(sdRunoff.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual(['Runoff A']);
  });

  it('applies the unified winner-mark rule for partial seats, tied unmarked losers, empty/unmatched certifiedWinners, and candidate isWinner marks', () => {
    // Fewer marked winners (3) than seats (6) with tied unmarked write-ins at rank 6:
    // ONLY the 3 marked winners win; never skips as a tie and never crowns low-vote write-ins.
    const vtPartial = row(
      build(
        {
          ...tally([
            ['Winner One', 460],
            ['Winner Two', 440],
            ['Winner Three', 410],
            ['Low Vote Writein', 15, true],
            ['Tied Loser A', 3, true],
            ['Tied Loser B', 3, true],
            ['Tied Loser C', 3, true],
          ]),
          certifiedWinners: ['Winner One', 'Winner Two', 'Winner Three'],
        },
        6,
        { officeSlug: 'vt-shoreham-town-justice-of-the-peace', electionDate: '2026-11-03' },
      ),
    );
    expect(vtPartial.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Winner One',
      'Winner Two',
      'Winner Three',
    ]);
    expect(vtPartial.winner_votes).toBe(410);

    // Explicit empty certifiedWinners array withholds ALL winners (never falls through to vote ranking).
    const emptyCertified = row(
      build(
        {
          ...tally([
            ['Low Candidate A', 25],
            ['Low Candidate B', 12],
          ]),
          certifiedWinners: [],
        },
        5,
      ),
    );
    expect(emptyCertified.candidates?.every((c) => !c.winner)).toBe(true);
    expect(emptyCertified.winner_votes).toBeNull();

    // Unmatched certifiedWinners also withholds ALL winners instead of falling through.
    const unmatchedCertified = row(
      build(
        {
          ...tally([
            ['Candidate A', 200],
            ['Candidate B', 150],
          ]),
          certifiedWinners: ['Missing Person'],
        },
        1,
      ),
    );
    expect(unmatchedCertified.candidates?.every((c) => !c.winner)).toBe(true);

    // More marked winners than seats withholds ALL winners.
    const overMarked = row(
      build(
        {
          ...tally([
            ['Candidate A', 200],
            ['Candidate B', 150],
            ['Candidate C', 100],
          ]),
          certifiedWinners: ['Candidate A', 'Candidate B', 'Candidate C'],
        },
        2,
      ),
    );
    expect(overMarked.candidates?.every((c) => !c.winner)).toBe(true);

    // Candidate-level `isWinner` flags (without `certifiedWinners`) follow the same rule.
    const byCandidateFlag = row(
      build(
        {
          ...tally([]),
          candidates: [
            { name: 'Marked A', partyText: null, votes: 400, writeIn: false, isWinner: true },
            { name: 'Marked B', partyText: null, votes: 350, writeIn: false, isWinner: true },
            { name: 'Unmarked Tie 1', partyText: null, votes: 5, writeIn: false, isWinner: false },
            { name: 'Unmarked Tie 2', partyText: null, votes: 5, writeIn: false, isWinner: false },
          ],
        },
        3,
      ),
    );
    expect(byCandidateFlag.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['Marked A', true],
      ['Marked B', true],
      ['Unmarked Tie 1', false],
      ['Unmarked Tie 2', false],
    ]);
  });
});

describe('resolveContestMagnitude', () => {
  it('follows the fallback tiers and only uses office size when office size is 1', () => {
    // Tier 1: explicit tally.magnitude wins over everything else
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Council (Vote for 4)', magnitude: 2 },
        seatsUpNext: 3,
        officeSeats: 5,
      }),
    ).toBe(2);
    // Tier 2: contest title when tally.magnitude is null or < 1
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'City Council (Vote for Two)', magnitude: null },
        seatsUpNext: 4,
        officeSeats: 7,
      }),
    ).toBe(2);
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Village Trustee (3)', magnitude: -1 },
        seatsUpNext: 5,
        officeSeats: 6,
      }),
    ).toBe(3);
    // Tier 3: seatsUpNext when tally and title state no count
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Board of Trustees', magnitude: null },
        seatsUpNext: 2,
        officeSeats: 5,
      }),
    ).toBe(2);
    // Tier 4: office size ONLY when office size is 1
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'County Sheriff', magnitude: null },
        seatsUpNext: null,
        officeSeats: 1,
      }),
    ).toBe(1);
    // Single-seat term note never falls back to a multi-seat board's seatsUpNext
    expect(
      resolveContestMagnitude({
        tally: {
          contestName: 'County Commissioner - Franklin County Term Commencing 01/02/2027',
          magnitude: null,
        },
        seatsUpNext: 2,
        officeSeats: 3,
      }),
    ).toBe(1);
    // Multi-seat office with unknown count returns null (never falls back to full board size)
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'City Council At-Large', magnitude: null },
        seatsUpNext: null,
        officeSeats: 7,
      }),
    ).toBeNull();
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'City Council At-Large', magnitude: null },
        seatsUpNext: null,
        officeSeats: null,
      }),
    ).toBeNull();
  });

  it('recognizes single-seat slot and term titles and applies the 1.1x unit vote-ratio rule', () => {
    for (const title of [
      'Council Member Ward 1',
      'Alderman 3rd Ward',
      'Town Supervisor Seat A',
      'City Council Place 6',
      'Trustee Pl 4',
      'Board Member Position 2',
      'County Commissioner FTC 1-1-2027',
      'New Lebanon Council UTE 12-31-2029',
      'Council Member (TFV) for Cornwall',
      'Clerk Partial Term Ending 12/31/2028',
    ]) {
      expect(namesSingleSeatInTitle(title), title).toBe(true);
      expect(
        resolveContestMagnitude({
          tally: { contestName: title, magnitude: null },
          seatsUpNext: null,
          officeSeats: 5,
        }),
        title,
      ).toBe(1);
    }

    // Place name "Ute" never triggers the uppercase UTE abbreviation rule.
    expect(namesSingleSeatInTitle('Ute City Council At-Large')).toBe(false);

    // Vote ratio <= 1.1x against the busiest single-seat contest of the same unit resolves to 1.
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'City Council Member', magnitude: null },
        seatsUpNext: null,
        officeSeats: 5,
        contestTotalVotes: 1000,
        unitSingleSeatMaxVotes: 1000,
      }),
    ).toBe(1);
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'City Council Member', magnitude: null },
        seatsUpNext: null,
        officeSeats: 5,
        contestTotalVotes: 1100,
        unitSingleSeatMaxVotes: 1000,
      }),
    ).toBe(1);

    // Above 1.1x (including contests over 1.15x mayor votes) stays unknown.
    for (const votes of [1101, 1150, 1180, 1710, 2590]) {
      expect(
        resolveContestMagnitude({
          tally: { contestName: 'City Council Member', magnitude: null },
          seatsUpNext: null,
          officeSeats: 5,
          contestTotalVotes: votes,
          unitSingleSeatMaxVotes: 1000,
        }),
        String(votes),
      ).toBeNull();
    }
  });

  it('uses the matching stagger group for the contest date, keeps equal groups, and rejects stand-in 1-seat counts', () => {
    const unequal = [
      { seats: 3, every: 4, first: 2023 },
      { seats: 2, every: 4, first: 2025 },
    ];
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'City Council', magnitude: null },
        seatsUpNext: 2,
        officeSeats: 5,
        electionDate: '2023-11-07',
        stagger: unequal,
      }),
    ).toBe(3);
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'City Council', magnitude: null },
        seatsUpNext: 2,
        officeSeats: 5,
        electionDate: '2025-11-04',
        stagger: unequal,
      }),
    ).toBe(2);
    // No group fits 2026 on an unequal board -> leaves unknown instead of using seatsUpNext.
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'City Council', magnitude: null },
        seatsUpNext: 2,
        officeSeats: 5,
        electionDate: '2026-11-03',
        stagger: unequal,
      }),
    ).toBeNull();

    // Equal stagger groups keep the present value even on a shifted year.
    const equal = [
      { seats: 2, every: 4, first: 2023 },
      { seats: 2, every: 4, first: 2025 },
    ];
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'City Council', magnitude: null },
        seatsUpNext: 2,
        officeSeats: 4,
        electionDate: '2026-11-03',
        stagger: equal,
      }),
    ).toBe(2);

    // Stand-in 1-seat count (`seatCountKnown: false` or placeholder) is not treated as a known 1,
    // and never clamps an explicit multi-seat vote-for magnitude from an official results export.
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'City Council', magnitude: null },
        seatsUpNext: null,
        officeSeats: 1,
        seatCountKnown: false,
      }),
    ).toBeNull();
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Park Board Member', magnitude: 3 },
        seatsUpNext: null,
        officeSeats: 1,
        seatCountKnown: false,
      }),
    ).toBe(3);
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'City Council', magnitude: null },
        seatsUpNext: null,
        officeSeats: 1,
        officePlaceholder: true,
      }),
    ).toBeNull();
  });

  it('uses office-size fallback when enabled and never exceeds officeSeats in magnitude or winner selection', () => {
    // When a file prints no vote-for count (e.g., 0 or null) and office-size fallback is enabled,
    // take the count from officeSeats.
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Ball Township Trustees', magnitude: null },
        seatsUpNext: null,
        officeSeats: 4,
        allowOfficeSizeFallback: true,
      }),
    ).toBe(4);
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Ball Township Trustees', magnitude: 0 },
        seatsUpNext: null,
        officeSeats: 4,
        allowOfficeSizeFallback: true,
      }),
    ).toBe(4);

    // Unexpired / vacancy short-term contest without vote-for resolves to 1 seat even on a 7-seat board.
    expect(
      resolveContestMagnitude({
        tally: {
          contestName: 'Athens CUSD 213 Board Member - 2Yr Unexpired Term',
          magnitude: null,
        },
        seatsUpNext: null,
        officeSeats: 7,
        allowOfficeSizeFallback: true,
      }),
    ).toBe(1);
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Village Trustee (Unexpired 2-Year Term)', magnitude: null },
        seatsUpNext: 3,
        officeSeats: 6,
      }),
    ).toBe(1);
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Board of Trustees - To Fill a Vacancy', magnitude: null },
        seatsUpNext: null,
        officeSeats: 5,
      }),
    ).toBe(1);

    // Hard cap: NEVER return more seats than the office has, even if file/title/schedule says more!
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Township Trustees', magnitude: 6 },
        seatsUpNext: null,
        officeSeats: 4,
      }),
    ).toBe(4);
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Village Trustees (Vote For 5)', magnitude: null },
        seatsUpNext: null,
        officeSeats: 3,
      }),
    ).toBe(3);
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Park Commissioners', magnitude: null },
        seatsUpNext: 7,
        officeSeats: 5,
      }),
    ).toBe(5);

    // Direct tallyToResult guard: even when magnitude > officeSeats, never mark more winners than officeSeats.
    const capped = row(
      build(
        tally([
          ['Alice', 500],
          ['Bob', 450],
          ['Carol', 400],
          ['Dan', 350],
          ['Eve', 300],
        ]),
        6,
        { officeSeats: 3 },
      ),
    );
    expect(capped.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Alice',
      'Bob',
      'Carol',
    ]);
    expect(capped.winner_votes).toBe(400);
    expect(capped.margin_votes).toBe(50);

    // Office-size fallback for a 4-seat office with 6 candidates seats exactly 4, never more.
    const fallbackMag = resolveContestMagnitude({
      tally: { contestName: 'Township Trustees', magnitude: null },
      seatsUpNext: null,
      officeSeats: 4,
      allowOfficeSizeFallback: true,
    });
    const fallbackResult = row(
      build(
        tally([
          ['C1', 600],
          ['C2', 550],
          ['C3', 500],
          ['C4', 450],
          ['C5', 400],
          ['C6', 350],
        ]),
        fallbackMag,
        { officeSeats: 4 },
      ),
    );
    expect(fallbackResult.candidates?.filter((c) => c.winner)).toHaveLength(4);
  });
});

describe('choiceRole', () => {
  it('knows the exports’ write-in lines, non-vote lines, and count lines without touching real names', () => {
    // Aggregate write-in lines (excluded from candidates, counted in writeInTotal / total_votes)
    for (const label of [
      'Write-In (Miscellaneous)',
      'Miscellaneous (Write-In)',
      'Unassigned write-ins',
      'Unassigned Write-In',
      'Unresolved Write-In',
      'Unresolved Write-Ins',
      'WRITE-IN',
      'Write-in',
      'Write-Ins',
      'Write-in Votes',
      'Write-In Vote',
      'Total Write-Ins',
      'Write-In Totals',
      'Other Write-Ins',
      'All Write-Ins',
      'Qualified Write-Ins',
      'Certified Write-Ins',
      'Official Write-In',
      'Write-In Candidates',
      'Write-In Names',
      'Write-In Lines',
      'Write-In Scattered',
      'Write-In Not Assigned',
      'Write-In Nonpartisan',
      'Write-In 1',
      'Write-In W',
      '*Write-In*',
      'Scatter',
      'Scattered',
      'Scattering',
      'Scatterings',
      'Misc.',
      'Miscellaneous',
      'Other',
      'Others',
      'All Others',
    ]) {
      expect(choiceRole(label), label).toBe('aggregate_writein');
    }

    // Non-vote lines (excluded from winner selection AND excluded from vote totals)
    for (const label of [
      'Rejected write-ins',
      'Rejected Write-In',
      'Invalid write-ins',
      'Invalid Write-In',
      'Write-In Invalid',
      'Write-in Invalid/Fictitious',
      'Write-In Invalid/Ficticious',
      'Write-In Nonsense',
      'Write-In Blank',
      'Write-In (Invalid)',
      'Write-In (Rejected)',
      'Unqualified Write-In',
      'Unqualified Write-Ins',
      'Uncertified Write-In',
      'Uncertified Write-Ins',
      'No Write-In',
      'No Write-Ins',
      'Overvote',
      'Overvotes',
      'Over-Votes',
      'Undervote',
      'Undervotes',
      'Under Votes',
      'Blank',
      'Blanks',
      'Blank Votes',
      'Blank Ballots',
      'Spoiled',
      'Void',
      'None of the Above',
      'None of These Candidates',
      'No Vote',
      'No Votes',
      'No Preference',
      'No Nomination',
      'No Candidate',
      'No Candidates Filed',
      'No Valid Petitions Filed',
      'No Other Valid Candidates Filed',
      'Invalid',
      'Invalid 1',
      'Not Valid',
      'Not Qualified',
      'Not Qualified 2',
      'Not Assigned',
      'Uncommitted',
      'Withdrawn',
      'Disqualified',
      'Candidate',
      'Unknown Candidate',
      'Unresolved',
      'Polling Place Total',
      'Machine/Polling Place Total',
      'Total',
      'Totals',
      'Total Votes',
      'Total Votes Cast',
      'Total Ballots Cast',
      'Same Day Registration',
      'Same Day Registration (SDR)',
      'Contest Total',
      'Affidavit',
      'Public Counter',
    ]) {
      expect(choiceRole(label), label).toBe('non_vote');
    }

    // Real person names (including surname traps and named write-ins) stay candidates
    for (const name of [
      'Vi Lyles',
      'Jane Doe (Write-in)',
      'Write-In: Jane Doe',
      'John Blank',
      'Rebecca Blanks',
      'Sarah Early',
      'David Levy',
      'James Bond',
      'Una Smith',
      'Totalia Perez',
      'Mary Other',
      'Robert Void',
    ]) {
      expect(choiceRole(name), name).toBe('candidate');
    }
  });
});

describe('parseContestTermFromTitle', () => {
  it('parses full and unexpired term lengths and explicit dates without guessing', () => {
    expect(parseContestTermFromTitle('U.S. Senator Unexpired Term Ending 01/03/2029')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2029-01-03',
    });
    expect(
      parseContestTermFromTitle(
        'Justice of Supreme Court - Partial Term Ending 1/1/2027 (1) Position',
      ),
    ).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2027-01-01',
    });
    expect(parseContestTermFromTitle('STATE SENATOR 4 YEAR TERM (1) POSITION')).toEqual({
      kind: 'full',
      years: 4,
      start: null,
      end: null,
    });
    expect(parseContestTermFromTitle('Member of Council Full Term Commencing 1/1/2026')).toEqual({
      kind: 'full',
      years: null,
      start: '2026-01-01',
      end: null,
    });
    expect(parseContestTermFromTitle('ATHENS CUSD BOARD MEMBER-2YR UNEXPIRED TERM')).toEqual({
      kind: 'short',
      years: 2,
      start: null,
      end: null,
    });
    expect(parseContestTermFromTitle('FOR LIBRARY TRUSTEE TO SERVE A FULL 6-YEAR TERM')).toEqual({
      kind: 'full',
      years: 6,
      start: null,
      end: null,
    });
    expect(parseContestTermFromTitle('City Tax Levy for a 5 year term')).toBeNull();
    expect(parseContestTermFromTitle('MAYOR')).toBeNull();
  });

  it('recovers all 3 seats for mis-coded Indiana non-staggered at-large township board general contests while respecting staggered and districted boards', () => {
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Ohio Township Board, Crawford County', magnitude: 1 },
        seatsUpNext: 3,
        officeSeats: 3,
        state: 'IN',
        officeTypeId: 'township-board',
        kind: 'general',
      }),
    ).toBe(3);
    // Staggered township board (e.g. Hendricks County with 1 seat up) keeps magnitude 1.
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Guilford Township Board, Hendricks County', magnitude: 1 },
        seatsUpNext: 1,
        officeSeats: 3,
        state: 'IN',
        officeTypeId: 'township-board',
        kind: 'general',
      }),
    ).toBe(1);
    // Single-member districted seat (Marion County) keeps magnitude 1.
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Center Township Board, District 2', magnitude: 1 },
        seatsUpNext: 1,
        officeSeats: 1,
        state: 'IN',
        officeTypeId: 'township-board',
        kind: 'general',
      }),
    ).toBe(1);
    // Unexpired term keeps magnitude 1.
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Ohio Township Board Unexpired Term', magnitude: 1 },
        seatsUpNext: 3,
        officeSeats: 3,
        state: 'IN',
        officeTypeId: 'township-board',
        kind: 'general',
      }),
    ).toBe(1);
  });
});

describe('majority winner requirement (runoff hold)', () => {
  it('marks a winner only above 50% and holds contests needing a runoff without marking a winner', () => {
    const runoffRow = row(
      build(
        tally([
          ['Alpha Candidate', 481],
          ['Beta Candidate', 251],
          ['Gamma Candidate', 237],
        ]),
        1,
        { requireMajority: true },
      ),
    );
    expect(runoffRow.total_votes).toBe(969);
    expect(runoffRow.winner_votes).toBeNull();
    expect(runoffRow.margin_votes).toBeNull();
    expect(runoffRow.contested).toBe(true);
    expect(runoffRow.candidates?.every((c) => !c.winner)).toBe(true);

    // Exact 50% (500 of 1000) is NOT a strict majority (>50%): hold with no winner.
    const exactHalf = row(
      build(
        tally([
          ['Alpha Candidate', 500],
          ['Beta Candidate', 400],
          ['Gamma Candidate', 100],
        ]),
        1,
        { requireMajority: true },
      ),
    );
    expect(exactHalf.winner_votes).toBeNull();
    expect(exactHalf.candidates?.every((c) => !c.winner)).toBe(true);

    // Strict majority (501 of 1000): winner is marked.
    const majority = row(
      build(
        tally([
          ['Alpha Candidate', 501],
          ['Beta Candidate', 400],
          ['Gamma Candidate', 99],
        ]),
        1,
        { requireMajority: true },
      ),
    );
    expect(majority.winner_votes).toBe(501);
    expect(majority.margin_votes).toBe(101);
    expect(majority.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['Alpha Candidate', true],
      ['Beta Candidate', false],
      ['Gamma Candidate', false],
    ]);

    // Unopposed single candidate with votes > 0 has 100% (>50%): winner is marked.
    const unopposed = row(build(tally([['Solo Candidate', 3108]]), 1, { requireMajority: true }));
    expect(unopposed.winner_votes).toBe(3108);
    expect(unopposed.candidates).toEqual([
      { name: 'Solo Candidate', party: null, votes: 3108, winner: true },
    ]);

    // Write-in votes included in total_votes prevent a <50% leader from being marked winner.
    const writeInHold = row(
      build(
        tally(
          [
            ['Alpha Candidate', 49],
            ['Beta Candidate', 45],
          ],
          6,
        ),
        1,
        { requireMajority: true },
      ),
    );
    expect(writeInHold.total_votes).toBe(100);
    expect(writeInHold.winner_votes).toBeNull();
    expect(writeInHold.candidates?.every((c) => !c.winner)).toBe(true);

    // Exact two-way tie still skips as a tie.
    expect(
      build(
        tally([
          ['Alpha Candidate', 106],
          ['Beta Candidate', 106],
        ]),
        1,
        { requireMajority: true },
      ),
    ).toEqual({ skipped: 'tie' });
  });

  it('applies the Arkansas 40% + 20-point municipal runoff rule while keeping county >50% and non-AR majority states unchanged', () => {
    expect(arkansasWinnerThreshold('AR', '2026-11-03', 'general', 'mayor')).toBe('ar_municipal');
    expect(arkansasWinnerThreshold('AR', '2026-11-03', 'general', 'city-council')).toBe(
      'ar_municipal',
    );
    expect(arkansasWinnerThreshold('AR', '2026-11-03', 'general', 'city-officer')).toBe(
      'ar_municipal',
    );
    expect(arkansasWinnerThreshold('AR', '2026-11-03', 'general', 'county-commission')).toBe(
      'majority',
    );
    expect(arkansasWinnerThreshold('AR', '2026-11-03', 'general', 'county-executive')).toBe(
      'majority',
    );
    expect(arkansasWinnerThreshold('AR', '2026-11-03', 'general', 'sheriff')).toBe('majority');
    expect(arkansasWinnerThreshold('AR', '2026-11-03', 'general', 'township-officer')).toBe(
      'majority',
    );
    expect(arkansasWinnerThreshold('AR', '2026-11-03', 'general', 'state-house')).toBeNull();
    expect(arkansasWinnerThreshold('AR', '2026-11-03', 'general', 'us-senate')).toBeNull();
    expect(
      arkansasWinnerThreshold('AR', '2026-12-01', 'general_runoff', 'city-council'),
    ).toBeNull();
    expect(arkansasWinnerThreshold('ND', '2026-11-03', 'general', 'city-council')).toBeNull();

    // Strict majority requirement applies only to county/township AR offices (not municipal).
    expect(requiresMajorityWinner('AR', '2026-11-03', 'general', 'city-council')).toBe(false);
    expect(requiresMajorityWinner('AR', '2026-11-03', 'general', 'mayor')).toBe(false);
    expect(requiresMajorityWinner('AR', '2026-11-03', 'general', 'city-officer')).toBe(false);
    expect(requiresMajorityWinner('AR', '2026-11-03', 'general', 'county-commission')).toBe(true);
    expect(requiresMajorityWinner('AR', '2026-11-03', 'general', 'county-executive')).toBe(true);
    expect(requiresMajorityWinner('AR', '2026-11-03', 'general', 'sheriff')).toBe(true);
    expect(requiresMajorityWinner('AR', '2026-11-03', 'general', 'state-house')).toBe(false);
    expect(requiresMajorityWinner('AR', '2026-11-03', 'general', 'us-senate')).toBe(false);
    expect(requiresMajorityWinner('AR', '2026-12-01', 'general_runoff', 'city-council')).toBe(
      false,
    );
    expect(requiresMajorityWinner('ND', '2026-11-03', 'general', 'city-council')).toBe(false);
    expect(runoffThresholdRule('AR', '2026-11-03', 'general', 'mayor')).toBe('ar_municipal_40_20');
    expect(runoffThresholdRule('AR', '2026-11-03', 'general', 'city-council')).toBe(
      'ar_municipal_40_20',
    );
    expect(runoffThresholdRule('AR', '2026-11-03', 'general', 'city-officer')).toBe(
      'ar_municipal_40_20',
    );
    expect(runoffThresholdRule('AR', '2026-11-03', 'general', 'county-executive')).toBe(
      'strict_majority',
    );
    expect(runoffThresholdRule('AR', '2026-11-03', 'general', 'sheriff')).toBe('strict_majority');
    expect(runoffThresholdRule('AR', '2026-11-03', 'general', 'township-officer')).toBe(
      'strict_majority',
    );
    expect(runoffThresholdRule('AR', '2026-11-03', 'general', 'state-house')).toBeNull();
  });

  it('applies the Arkansas municipal 40%-with-20-point-lead rule in aggregate while keeping strict >50% for county offices', () => {
    // 49.6% vs 25.9% (+23.7 pts) wins outright in an Arkansas municipal race.
    const muniWin = row(
      build(
        tally([
          ['Alpha Candidate', 481],
          ['Beta Candidate', 251],
          ['Gamma Candidate', 237],
        ]),
        1,
        { requireMajority: 'ar_municipal_40_20' },
      ),
    );
    expect(muniWin.winner_votes).toBe(481);
    expect(muniWin.margin_votes).toBe(230);
    expect(muniWin.candidates?.find((c) => c.winner)?.name).toBe('Alpha Candidate');

    // Exact boundary: 40.0% (400/1000) with exactly 20.0 pt lead over 20.0% (200/1000) wins outright.
    const exactBoundary = row(
      build(
        tally([
          ['Alpha Candidate', 400],
          ['Beta Candidate', 200],
          ['Gamma Candidate', 200],
          ['Delta Candidate', 200],
        ]),
        1,
        { requireMajority: 'ar_municipal_40_20' },
      ),
    );
    expect(exactBoundary.winner_votes).toBe(400);
    expect(exactBoundary.candidates?.find((c) => c.winner)?.name).toBe('Alpha Candidate');

    // 39.9% (<40%) even with >=20 pt lead: held for runoff.
    const belowForty = row(
      build(
        tally([
          ['Alpha Candidate', 399],
          ['Beta Candidate', 199],
          ['Gamma Candidate', 198],
          ['Delta Candidate', 197],
          ['Epsilon Candidate', 7],
        ]),
        1,
        { requireMajority: 'ar_municipal_40_20' },
      ),
    );
    expect(belowForty.winner_votes).toBeNull();
    expect(belowForty.candidates?.every((c) => !c.winner)).toBe(true);

    // 45.0% (>=40%) but only 19.9 pt lead over second place (25.1%): held for runoff.
    const leadUnderTwenty = row(
      build(
        tally([
          ['Alpha Candidate', 450],
          ['Beta Candidate', 251],
          ['Gamma Candidate', 150],
          ['Delta Candidate', 149],
        ]),
        1,
        { requireMajority: 'ar_municipal_40_20' },
      ),
    );
    expect(leadUnderTwenty.winner_votes).toBeNull();
    expect(leadUnderTwenty.candidates?.every((c) => !c.winner)).toBe(true);

    // County office with 48% vs 22% (+26 pts) still requires strict >50% and stays held.
    expect(meetsRunoffThreshold('strict_majority', 480, 220, 1000)).toBe(false);
    expect(meetsRunoffThreshold('ar_municipal_40_20', 480, 220, 1000)).toBe(true);

    // Direct helper checks for boundary arithmetic.
    expect(
      meetsWinnerThreshold({
        rule: 'ar_municipal',
        leaderVotes: 400,
        runnerUpVotes: 200,
        totalVotes: 1000,
      }),
    ).toBe(true);
    expect(
      meetsWinnerThreshold({
        rule: 'ar_municipal',
        leaderVotes: 400,
        runnerUpVotes: 201,
        totalVotes: 1000,
      }),
    ).toBe(false);

    const arMayor = (candidates: readonly [string, number][]) =>
      row(
        build(tally(candidates), 1, {
          officeSlug: 'ar-little-rock-city-mayor',
          officeTypeId: 'mayor',
          electionDate: '2026-11-03',
          kind: 'general',
          winnerThreshold: arkansasWinnerThreshold('AR', '2026-11-03', 'general', 'mayor'),
        }),
      );

    // 42% vs 20% (lead = 22pt >= 20pt, share >= 40%) -> WINNER!
    const fortyTwoVsTwenty = arMayor([
      ['Alpha Candidate', 420],
      ['Beta Candidate', 200],
      ['Gamma Candidate', 190],
      ['Delta Candidate', 190],
    ]);
    expect(fortyTwoVsTwenty.winner_votes).toBe(420);
    expect(fortyTwoVsTwenty.margin_votes).toBe(220);
    expect(fortyTwoVsTwenty.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Alpha Candidate',
    ]);

    // 480 / 260 / 260 (48% vs 26%, lead = 22pt >= 20pt) -> WINNER!
    const fortyEightVsTwentySix = arMayor([
      ['Alpha Candidate', 480],
      ['Beta Candidate', 260],
      ['Gamma Candidate', 260],
    ]);
    expect(fortyEightVsTwentySix.winner_votes).toBe(480);
    expect(fortyEightVsTwentySix.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Alpha Candidate',
    ]);

    // 45% vs 30% (lead = 15pt < 20pt, share < 50%) -> NO WINNER (runoff needed)!
    const fortyFiveVsThirty = arMayor([
      ['Alpha Candidate', 450],
      ['Beta Candidate', 300],
      ['Gamma Candidate', 250],
    ]);
    expect(fortyFiveVsThirty.winner_votes).toBeNull();
    expect(fortyFiveVsThirty.margin_votes).toBeNull();
    expect(fortyFiveVsThirty.candidates?.every((c) => !c.winner)).toBe(true);

    // 39% vs 15% (share < 40%, even with 24pt lead) -> NO WINNER!
    const thirtyNineVsFifteen = arMayor([
      ['Alpha Candidate', 390],
      ['Beta Candidate', 150],
      ['Gamma Candidate', 150],
      ['Delta Candidate', 150],
      ['Epsilon Candidate', 160],
    ]);
    expect(thirtyNineVsFifteen.winner_votes).toBeNull();
    expect(thirtyNineVsFifteen.candidates?.every((c) => !c.winner)).toBe(true);

    // Strict >50% still wins even with a small lead (51% vs 49%).
    const fiftyOneVsFortyNine = arMayor([
      ['Alpha Candidate', 510],
      ['Beta Candidate', 490],
    ]);
    expect(fiftyOneVsFortyNine.winner_votes).toBe(510);
    expect(fiftyOneVsFortyNine.margin_votes).toBe(20);
    expect(fiftyOneVsFortyNine.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Alpha Candidate',
    ]);

    // Arkansas county office with 42% vs 20% STILL requires >50% -> NO WINNER!
    const arCountyHeld = row(
      build(
        tally([
          ['Alpha Candidate', 420],
          ['Beta Candidate', 200],
          ['Gamma Candidate', 190],
          ['Delta Candidate', 190],
        ]),
        1,
        {
          officeSlug: 'ar-pulaski-county-sheriff',
          officeTypeId: 'sheriff',
          electionDate: '2026-11-03',
          kind: 'general',
          winnerThreshold: arkansasWinnerThreshold('AR', '2026-11-03', 'general', 'sheriff'),
        },
      ),
    );
    expect(arCountyHeld.winner_votes).toBeNull();
    expect(arCountyHeld.candidates?.every((c) => !c.winner)).toBe(true);

    // Non-AR majority states (GA/LA/MS/TX) are NOT changed: 42% vs 20% STILL waits for a runoff!
    for (const [slug, officeTypeId] of [
      ['ga-atlanta-city-mayor', 'mayor'],
      ['la-baton-rouge-city-council-district-1', 'city-council'],
      ['ms-jackson-city-mayor', 'mayor'],
      ['tx-el-paso-city-representative-district-6', 'city-council'],
    ] as const) {
      const heldNonAr = row(
        build(
          tally([
            ['Alpha Candidate', 420],
            ['Beta Candidate', 200],
            ['Gamma Candidate', 190],
            ['Delta Candidate', 190],
          ]),
          1,
          {
            officeSlug: slug,
            officeTypeId,
            electionDate: '2026-11-03',
            kind: 'general',
          },
        ),
      );
      expect(heldNonAr.winner_votes, slug).toBeNull();
      expect(
        heldNonAr.candidates?.every((c) => !c.winner),
        slug,
      ).toBe(true);
    }
  });

  it('honors official winner marks exclusively when fewer marks than seats exist and ignores ties among unmarked losers', () => {
    // 7-seat contest with only 3 officially marked winners and low-vote tied unmarked write-ins:
    // take ONLY the 3 marked winners, never promote unmarked losers, and never drop as a tie.
    const partialMarked: ContestTally = {
      contestName: 'Justice of the Peace',
      districtText: 'Shoreham town',
      jurisdictionText: 'Shoreham town',
      partyText: null,
      electionLabel: 'General Election',
      magnitude: 7,
      writeInTotal: 15,
      certifiedWinners: ['Alice Marked', 'Bob Marked', 'Carol Marked'],
      candidates: [
        {
          name: 'Alice Marked',
          partyText: 'Democratic',
          votes: 320,
          writeIn: false,
          isWinner: true,
        },
        { name: 'Bob Marked', partyText: 'Republican', votes: 290, writeIn: false, isWinner: true },
        {
          name: 'Carol Marked',
          partyText: 'Democratic',
          votes: 275,
          writeIn: false,
          isWinner: true,
        },
        { name: 'Dan Writein', partyText: null, votes: 14, writeIn: true, isWinner: false },
        { name: 'Eve Writein', partyText: null, votes: 8, writeIn: true, isWinner: false },
        { name: 'Frank Writein', partyText: null, votes: 5, writeIn: true, isWinner: false },
        { name: 'Grace Writein', partyText: null, votes: 5, writeIn: true, isWinner: false },
        { name: 'Henry Writein', partyText: null, votes: 5, writeIn: true, isWinner: false },
      ],
    };
    const res = row(
      build(partialMarked, 7, { officeSlug: 'vt-justice-of-the-peace-shoreham-town' }),
    );
    expect(res.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Alice Marked',
      'Bob Marked',
      'Carol Marked',
    ]);
    expect(res.candidates?.some((c) => c.name === 'Dan Writein')).toBe(false);
    expect(res.winner_votes).toBe(275);

    // Same rule when winner marks are supplied via candidate `isWinner` flags alone (no certifiedWinners array).
    const flagOnlyMarked: ContestTally = {
      contestName: 'Justice of the Peace',
      districtText: 'Wallingford town',
      jurisdictionText: 'Wallingford town',
      partyText: null,
      electionLabel: 'General Election',
      magnitude: 10,
      writeInTotal: 0,
      candidates: [
        { name: 'Winner One', partyText: 'Democratic', votes: 410, writeIn: false, isWinner: true },
        { name: 'Winner Two', partyText: 'Republican', votes: 390, writeIn: false, isWinner: true },
        { name: 'Loser Tied A', partyText: null, votes: 12, writeIn: false, isWinner: false },
        { name: 'Loser Tied B', partyText: null, votes: 12, writeIn: false, isWinner: false },
      ],
    };
    const flagRes = row(
      build(flagOnlyMarked, 10, { officeSlug: 'vt-justice-of-the-peace-wallingford-town' }),
    );
    expect(flagRes.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Winner One',
      'Winner Two',
    ]);
    expect(flagRes.candidates?.filter((c) => !c.winner).map((c) => c.name)).toEqual([
      'Loser Tied A',
      'Loser Tied B',
    ]);
    expect(flagRes.margin_votes).toBe(378);
  });
});

describe('resultSourceKey and seat-level magnitude handling', () => {
  it('keeps the 4-part key format when no seat discriminator applies and appends the 5th part when present', () => {
    expect(resultSourceKey('zz-mayor', '2025-11-04', 'general', null)).toBe(
      'zz-mayor|2025-11-04|general|',
    );
    expect(resultSourceKey('zz-mayor', '2025-11-04', 'general', null, null)).toBe(
      'zz-mayor|2025-11-04|general|',
    );
    expect(resultSourceKey('zz-mayor', '2025-11-04', 'primary', 'democratic')).toBe(
      'zz-mayor|2025-11-04|primary|democratic',
    );
    expect(resultSourceKey('zz-board', '2025-11-04', 'general', null, 'seat-3')).toBe(
      'zz-board|2025-11-04|general||seat-3',
    );
    expect(resultSourceKey('zz-board', '2025-11-04', 'general', null, 'district-2')).toBe(
      'zz-board|2025-11-04|general||district-2',
    );
    expect(resultSourceKey('zz-board', '2025-11-04', 'general', null, 'ward-4')).toBe(
      'zz-board|2025-11-04|general||ward-4',
    );
    expect(resultSourceKey('zz-board', '2025-11-04', 'general', null, 'at-large')).toBe(
      'zz-board|2025-11-04|general||at-large',
    );
    expect(resultSourceKey('zz-board', '2025-11-04', 'general', null, 'short-term')).toBe(
      'zz-board|2025-11-04|general||short-term',
    );
    const built = row(build(tally([['Alice Sample', 50]]), 1, { seatKey: 'district-2' }));
    expect(built.source_key).toBe('nc-fixture-office|2025-11-04|general||district-2');
  });

  it('does not apply whole-board seatsUpNext across a single seat-labelled sub-contest', () => {
    const bare = { contestName: 'Board of Supervisors', magnitude: null };
    expect(
      resolveContestMagnitude({
        tally: bare,
        seatsUpNext: 4,
        officeSeats: 7,
        seatKey: 'seat-3',
      }),
    ).toBe(1);
    expect(
      resolveContestMagnitude({
        tally: bare,
        seatsUpNext: 4,
        officeSeats: 7,
        seatKey: 'chancellor',
      }),
    ).toBeNull();
    expect(
      resolveContestMagnitude({
        tally: bare,
        seatsUpNext: 4,
        officeSeats: 7,
        seatKey: null,
      }),
    ).toBe(4);
    expect(
      resolveContestMagnitude({
        tally: { contestName: 'Board of Supervisors', magnitude: 1 },
        seatsUpNext: 4,
        officeSeats: 7,
        seatKey: 'chancellor',
      }),
    ).toBe(1);
  });

  it('passes state context to filingParty so NY CON maps to conservative, SC CON to constitution, CT/OR/NY Independent Party to named party, and unmapped COM keeps its raw slug without mapping to communist', () => {
    const ny = row(
      build(
        {
          ...tally([]),
          candidates: [
            { name: 'Alex Mercer', partyText: 'CON', votes: 1200, writeIn: false },
            { name: 'Jordan Hale', partyText: 'IND', votes: 400, writeIn: false },
            { name: 'Casey Quinn', partyText: 'COM', votes: 100, writeIn: false },
          ],
        },
        1,
        { officeSlug: 'ny-albany-county-clerk' },
      ),
    );
    expect(ny.candidates?.map((c) => [c.name, c.party])).toEqual([
      ['Alex Mercer', 'conservative'],
      ['Jordan Hale', 'independence'],
      ['Casey Quinn', 'com'],
    ]);

    const sc = row(
      build(
        {
          ...tally([]),
          candidates: [{ name: 'Morgan Ellis', partyText: 'CON', votes: 900, writeIn: false }],
        },
        1,
        { officeSlug: 'sc-richland-county-auditor' },
      ),
    );
    expect(sc.candidates?.[0]?.party).toBe('constitution');

    const ct = row(
      build(
        {
          ...tally([]),
          candidates: [
            { name: 'Taylor Brooks', partyText: 'Independent Party', votes: 850, writeIn: false },
          ],
        },
        1,
        { officeSlug: 'ct-hartford-mayor' },
      ),
    );
    expect(ct.candidates?.[0]?.party).toBe('independent_party_of_connecticut');
  });
});
