import { describe, expect, it } from 'vitest';
import type { ScoringElection } from './target-election.ts';
import type { ElectionKind, TurnoutClass } from './turnout-class.ts';
import {
  stageResults,
  votesToWin,
  type MeasuredTurnout,
  type ScoringResult,
  type VotesInput,
} from './votes.ts';
import { compileVotesModels } from './votes-model-compile.ts';
import {
  VOTES_MODEL_CODES,
  type CompiledVotesModels,
  type VotesModelContext,
} from './votes-model.ts';
import { leafVotesModels, votesModelFile } from './votes-model.fixtures.ts';

function election(
  turnoutClass: TurnoutClass,
  kind: ElectionKind = 'general',
  party: string | null = null,
): ScoringElection {
  return {
    id: 'fixture-election',
    electionDate: '2028-11-07',
    kind,
    party,
    filingOpens: null,
    filingDeadline: null,
    filingDeadlineTime: null,
    turnoutClass,
  };
}

function result(
  overrides: Partial<ScoringResult> & Pick<ScoringResult, 'id' | 'turnoutClass'>,
): ScoringResult {
  return {
    electionDate: '2024-11-05',
    kind: 'general',
    party: null,
    totalVotes: null,
    winnerVotes: null,
    marginVotes: null,
    contested: null,
    hadOpponent: overrides.contested ?? null,
    certified: true,
    sourceUrl: null,
    checkedAt: null,
    ...overrides,
  };
}

function input(overrides: Partial<VotesInput>): VotesInput {
  return {
    target: null,
    results: [],
    electorateKind: 'public',
    electorateCount: null,
    population18: null,
    geometryQuality: 'exact',
    votesModel: null,
    ...overrides,
  };
}

const NOT_KNOWN = {
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  source: null,
  lastResult: null,
  turnout: null,
};

describe('votesToWin from results', () => {
  it.each([
    ['V1', 'presidential_general', 1850, 'odd_year_general', 4523],
    ['V2', 'midterm_general', 2000, 'midterm_general', 2200],
    ['V5', 'odd_year_general', 3214, 'presidential_general', 1591],
    ['V12', 'spring_local', 931, 'odd_year_general', 569],
    ['from results, turnout rises', 'presidential_general', 2000, 'midterm_general', 2934],
    ['from results, turnout falls', 'odd_year_general', 1500, 'presidential_general', 743],
    ['exact decimal, results', 'presidential_general', 100, 'presidential_general', 110],
  ] as const)('%s', (_name, next, winnerVotes, lastClass, expected) => {
    const last = result({ id: 'r1', turnoutClass: lastClass, winnerVotes });
    expect(votesToWin(input({ target: election(next), results: [last] }))).toEqual({
      votesToWin: expected,
      votesLow: null,
      votesHigh: null,
      votesEstimated: false,
      source: 'results',
      lastResult: last,
      turnout: null,
    });
  });

  it('V9: a runoff from a result at primary turnout', () => {
    const last = result({ id: 'r1', turnoutClass: 'primary', winnerVotes: 5400 });
    const out = votesToWin(
      input({ target: election('runoff', 'general_runoff'), results: [last] }),
    );
    expect(out.votesToWin).toBe(4243);
    expect(out.votesEstimated).toBe(false);
    expect(out.lastResult).toBe(last);
  });

  it('V11: a newer result with 0 winner votes is skipped', () => {
    const uncounted = result({
      id: 'r2024',
      electionDate: '2024-11-05',
      turnoutClass: 'presidential_general',
      winnerVotes: 0,
    });
    const counted = result({
      id: 'r2020',
      electionDate: '2020-11-03',
      turnoutClass: 'presidential_general',
      winnerVotes: 2000,
    });
    const out = votesToWin(
      input({ target: election('midterm_general'), results: [uncounted, counted] }),
    );
    expect(out).toEqual({
      votesToWin: 1650,
      votesLow: null,
      votesHigh: null,
      votesEstimated: false,
      source: 'results',
      lastResult: counted,
      turnout: null,
    });
  });

  it('a result with null winner votes is skipped', () => {
    const out = votesToWin(
      input({
        target: election('midterm_general'),
        results: [result({ id: 'r1', turnoutClass: 'midterm_general', winnerVotes: null })],
        population18: 10_000,
      }),
    );
    expect(out.source).toBe('estimate');
    expect(out.votesToWin).toBe(2200);
  });

  it('multi-seat uses the lowest winner', () => {
    const last = result({
      id: 'r1',
      kind: 'primary',
      party: 'democratic',
      turnoutClass: 'primary',
      winnerVotes: 812,
    });
    const out = votesToWin(
      input({ target: election('primary', 'primary', 'democratic'), results: [last] }),
    );
    expect(out.votesToWin).toBe(894);
    expect(out.source).toBe('results');
  });

  it('results take precedence over an electorate base', () => {
    const last = result({ id: 'r1', turnoutClass: 'midterm_general', winnerVotes: 2000 });
    const out = votesToWin(
      input({
        target: election('midterm_general'),
        results: [last],
        electorateCount: 99_000,
        population18: 50_000,
      }),
    );
    expect(out.votesToWin).toBe(2200);
    expect(out.source).toBe('results');
  });
});

describe('votesToWin from an estimate', () => {
  it.each([
    [
      'V3',
      input({ target: election('odd_year_general'), population18: 12_000 }),
      1320,
      660,
      1980,
      2000,
    ],
    [
      'V4',
      input({ target: election('primary', 'primary', 'democratic'), population18: 50_000 }),
      4125,
      2063,
      6188,
      1500,
    ],
    [
      'V8',
      input({
        target: election('standalone_local'),
        electorateKind: 'members',
        electorateCount: 24_000,
      }),
      1320,
      660,
      1980,
      1000,
    ],
    ['V13', input({ target: election('standalone_local'), population18: 7 }), 1, 1, 2, 1000],
    [
      'V14',
      input({ target: election('presidential_general'), population18: 1_960_000 }),
      592_900,
      296_450,
      889_350,
      5500,
    ],
    [
      'estimate',
      input({ target: election('midterm_general'), population18: 10_000 }),
      2200,
      1100,
      3300,
      4000,
    ],
    [
      'exact decimal, estimate',
      input({ target: election('presidential_general'), population18: 10_000 }),
      3025,
      1513,
      4538,
      5500,
    ],
  ] as const)('%s', (_name, votesInput, votes, low, high, rateBp) => {
    expect(votesToWin(votesInput)).toEqual({
      votesToWin: votes,
      votesLow: low,
      votesHigh: high,
      votesEstimated: true,
      source: 'estimate',
      lastResult: null,
      turnout: { rateBp, baseKind: 'adults', measured: false },
    });
  });

  it('an electorate count is the base for any electorate kind', () => {
    const out = votesToWin(
      input({
        target: election('standalone_local'),
        electorateKind: 'public',
        electorateCount: 24_000,
        population18: 1_000_000,
        geometryQuality: 'county_approx',
      }),
    );
    expect(out.votesToWin).toBe(1320);
  });

  it('an estimate uses the primary share when the dominant party primary is the target', () => {
    const otherParty = result({
      id: 'r1',
      kind: 'primary',
      party: 'republican',
      turnoutClass: 'primary',
      winnerVotes: 3000,
    });
    const out = votesToWin(
      input({
        target: election('primary', 'primary', 'democratic'),
        results: [otherParty],
        population18: 50_000,
      }),
    );
    expect(out).toEqual({
      votesToWin: 4125,
      votesLow: 2063,
      votesHigh: 6188,
      votesEstimated: true,
      source: 'estimate',
      lastResult: null,
      turnout: { rateBp: 1500, baseKind: 'adults', measured: false },
    });
  });
});

describe('votesToWin with nothing to go on', () => {
  it.each([
    ['V6', input({ target: election('standalone_local') })],
    [
      'V7',
      input({
        target: election('standalone_local'),
        population18: 40_000,
        geometryQuality: 'county_approx',
      }),
    ],
    [
      'V10',
      input({
        results: [result({ id: 'r1', turnoutClass: 'midterm_general', winnerVotes: 2000 })],
        population18: 10_000,
      }),
    ],
    [
      'V15',
      input({ target: election('midterm_general'), electorateKind: 'party', population18: 30_000 }),
    ],
    ['nothing to go on', input({ target: election('midterm_general') })],
    ['a population of 0', input({ target: election('midterm_general'), population18: 0 })],
    [
      'an electorate count of 0',
      input({ target: election('midterm_general'), electorateKind: 'members', electorateCount: 0 }),
    ],
    [
      'approximate geometry',
      input({
        target: election('midterm_general'),
        population18: 10_000,
        geometryQuality: 'county_approx',
      }),
    ],
    [
      'a parent-fallback district',
      input({
        target: election('midterm_general'),
        population18: 10_000,
        geometryQuality: 'parent_fallback',
      }),
    ],
    [
      'a members electorate with no count',
      input({
        target: election('midterm_general'),
        electorateKind: 'members',
        population18: 10_000,
      }),
    ],
  ] as const)('%s', (_name, votesInput) => {
    expect(votesToWin(votesInput)).toEqual(NOT_KNOWN);
  });
});

describe('stageResults', () => {
  const demPrimary = result({
    id: 'd',
    kind: 'primary',
    party: 'democratic',
    turnoutClass: 'primary',
  });
  const repPrimary = result({
    id: 'r',
    kind: 'primary',
    party: 'republican',
    turnoutClass: 'primary',
  });
  const openPrimary = result({ id: 'o', kind: 'primary', party: null, turnoutClass: 'primary' });
  const general = result({ id: 'g', turnoutClass: 'midterm_general' });
  const special = result({ id: 's', kind: 'special', turnoutClass: 'standalone_local' });
  const runoff = result({ id: 'x', kind: 'general_runoff', turnoutClass: 'runoff' });
  const all = [demPrimary, repPrimary, openPrimary, general, special, runoff];

  it("a primary target keeps only that party's primary results", () => {
    expect(stageResults(all, election('primary', 'primary', 'democratic'))).toEqual([demPrimary]);
  });

  it('a null-party primary target keeps only null-party primaries', () => {
    expect(stageResults(all, election('primary', 'primary', null))).toEqual([openPrimary]);
  });

  it('a general target keeps only general results', () => {
    expect(stageResults(all, election('midterm_general'))).toEqual([general]);
  });

  it('orders by date descending, then certified first, then id', () => {
    const older = result({
      id: 'a',
      electionDate: '2020-11-03',
      turnoutClass: 'presidential_general',
    });
    const uncertified = result({
      id: 'b',
      electionDate: '2024-11-05',
      certified: false,
      turnoutClass: 'presidential_general',
    });
    const certifiedC = result({
      id: 'c',
      electionDate: '2024-11-05',
      turnoutClass: 'presidential_general',
    });
    const certifiedA2 = result({
      id: 'a2',
      electionDate: '2024-11-05',
      turnoutClass: 'presidential_general',
    });
    const given = [older, uncertified, certifiedC, certifiedA2];
    const ordered = stageResults(given, election('midterm_general'));
    expect(ordered.map((r) => r.id)).toEqual(['a2', 'c', 'b', 'a']);
    expect(ordered).not.toBe(given);
    expect(given.map((r) => r.id)).toEqual(['a', 'b', 'c', 'a2']);
  });

  it('the closest contest of the seats of one day comes first, one that nobody contested last', () => {
    const seat = (id: string, contested: boolean | null, marginVotes: number | null) =>
      result({
        id,
        turnoutClass: 'midterm_general',
        electionDate: '2025-11-04',
        contested,
        marginVotes,
      });
    const given = [
      seat('a', false, 500),
      seat('b', true, null),
      seat('c', true, 40),
      seat('d', null, 90),
    ];
    const ordered = stageResults(given, election('midterm_general'));
    expect(ordered.map(({ id }) => id)).toEqual(['c', 'd', 'b', 'a']);
  });

  it('the last result is the newest certified one of a date', () => {
    const uncertified = result({
      id: 'a',
      certified: false,
      turnoutClass: 'midterm_general',
      winnerVotes: 1000,
    });
    const certified = result({ id: 'b', turnoutClass: 'midterm_general', winnerVotes: 2000 });
    const out = votesToWin(
      input({ target: election('midterm_general'), results: [uncertified, certified] }),
    );
    expect(out.lastResult).toBe(certified);
    expect(out.votesToWin).toBe(2200);
  });
});

function measured(
  turnoutClass: TurnoutClass,
  rateBp: number,
  baseKind: 'registered' | 'adults',
): MeasuredTurnout {
  return {
    turnoutClass,
    rateBp,
    baseKind,
    electionDate: '2025-04-01',
    sourceUrl: 'https://example.test/fixture-turnout',
    checkedAt: '2027-01-04T00:00:00.000Z',
  };
}

describe('votesToWin from a measured turnout (rule 6a)', () => {
  it('V16 a measured rate over registered voters', () => {
    expect(
      votesToWin(
        input({
          target: election('standalone_local'),
          registeredVoters: 30_000,
          measuredTurnout: measured('standalone_local', 1_840, 'registered'),
        }),
      ),
    ).toEqual({
      votesToWin: 3036,
      votesLow: 1518,
      votesHigh: 4554,
      votesEstimated: true,
      source: 'estimate',
      lastResult: null,
      turnout: { rateBp: 1_840, baseKind: 'registered', measured: true },
    });
  });

  it('V17 a registered rate with no registered count uses the table share', () => {
    expect(
      votesToWin(
        input({
          target: election('standalone_local'),
          registeredVoters: null,
          population18: 40_000,
          measuredTurnout: measured('standalone_local', 1_840, 'registered'),
        }),
      ),
    ).toEqual({
      votesToWin: 2200,
      votesLow: 1100,
      votesHigh: 3300,
      votesEstimated: true,
      source: 'estimate',
      lastResult: null,
      turnout: { rateBp: 1_000, baseKind: 'adults', measured: false },
    });
  });

  it('V18 a measured rate over adults', () => {
    expect(
      votesToWin(
        input({
          target: election('odd_year_general'),
          population18: 12_000,
          measuredTurnout: measured('odd_year_general', 2_600, 'adults'),
        }),
      ),
    ).toEqual({
      votesToWin: 1716,
      votesLow: 858,
      votesHigh: 2574,
      votesEstimated: true,
      source: 'estimate',
      lastResult: null,
      turnout: { rateBp: 2_600, baseKind: 'adults', measured: true },
    });
  });

  it('V19 a measured rate of another class is not used', () => {
    expect(
      votesToWin(
        input({
          target: election('odd_year_general'),
          population18: 12_000,
          measuredTurnout: measured('midterm_general', 4_100, 'adults'),
        }),
      ),
    ).toEqual({
      votesToWin: 1320,
      votesLow: 660,
      votesHigh: 1980,
      votesEstimated: true,
      source: 'estimate',
      lastResult: null,
      turnout: { rateBp: 2_000, baseKind: 'adults', measured: false },
    });
  });

  it('V20 a past result wins over a measured rate', () => {
    const last = result({ id: 'r1', turnoutClass: 'odd_year_general', winnerVotes: 1850 });
    expect(
      votesToWin(
        input({
          target: election('presidential_general'),
          results: [last],
          registeredVoters: 30_000,
          population18: 40_000,
          measuredTurnout: measured('presidential_general', 6_100, 'registered'),
        }),
      ),
    ).toEqual({
      votesToWin: 4523,
      votesLow: null,
      votesHigh: null,
      votesEstimated: false,
      source: 'results',
      lastResult: last,
      turnout: null,
    });
  });

  it('V21 registered voters are an official count on approximate geometry', () => {
    expect(
      votesToWin(
        input({
          target: election('standalone_local'),
          registeredVoters: 8_000,
          population18: 40_000,
          geometryQuality: 'county_approx',
          measuredTurnout: measured('standalone_local', 2_000, 'registered'),
        }),
      ),
    ).toEqual({
      votesToWin: 880,
      votesLow: 440,
      votesHigh: 1320,
      votesEstimated: true,
      source: 'estimate',
      lastResult: null,
      turnout: { rateBp: 2_000, baseKind: 'registered', measured: true },
    });
  });

  it('an adult rate on approximate geometry has no base, as rule 5', () => {
    expect(
      votesToWin(
        input({
          target: election('standalone_local'),
          population18: 40_000,
          geometryQuality: 'county_approx',
          measuredTurnout: measured('standalone_local', 2_000, 'adults'),
        }),
      ),
    ).toEqual(NOT_KNOWN);
  });

  it('an adult rate uses an electorate count as rule 5 does', () => {
    const out = votesToWin(
      input({
        target: election('standalone_local'),
        electorateKind: 'members',
        electorateCount: 24_000,
        measuredTurnout: measured('standalone_local', 2_000, 'adults'),
      }),
    );
    // 24000 × 2000 × 5500 / 10^8 = 2640
    expect(out.votesToWin).toBe(2640);
    expect(out.turnout).toEqual({ rateBp: 2_000, baseKind: 'adults', measured: true });
  });

  it("registered voters are never a co-op's or a party's electorate", () => {
    const party = votesToWin(
      input({
        target: election('midterm_general'),
        electorateKind: 'party',
        registeredVoters: 30_000,
        measuredTurnout: measured('midterm_general', 3_000, 'registered'),
      }),
    );
    expect(party).toEqual(NOT_KNOWN);
    const coop = votesToWin(
      input({
        target: election('standalone_local'),
        electorateKind: 'members',
        electorateCount: 24_000,
        registeredVoters: 30_000,
        measuredTurnout: measured('standalone_local', 2_000, 'registered'),
      }),
    );
    expect(coop.votesToWin).toBe(1320);
    expect(coop.turnout).toEqual({ rateBp: 1_000, baseKind: 'adults', measured: false });
  });

  it('a registered count of 0 falls to the table share', () => {
    const out = votesToWin(
      input({
        target: election('standalone_local'),
        registeredVoters: 0,
        population18: 40_000,
        measuredTurnout: measured('standalone_local', 1_840, 'registered'),
      }),
    );
    expect(out.votesToWin).toBe(2200);
    expect(out.turnout?.measured).toBe(false);
  });

  it('a large district stays in exact integers', () => {
    const out = votesToWin(
      input({
        target: election('presidential_general'),
        registeredVoters: 22_000_000,
        measuredTurnout: measured('presidential_general', 7_123, 'registered'),
      }),
    );
    // 22,000,000 × 7,123 × 5,500 = 861,883,000,000,000; ÷ 10^8 = 8,618,830 exactly.
    expect(out.votesToWin).toBe(8_618_830);
  });
});

const TYPE_A = VOTES_MODEL_CODES.office_type[5] ?? '';
const STATE_A = VOTES_MODEL_CODES.state[3] ?? '';

function context(models: CompiledVotesModels): VotesModelContext {
  return { models, officeTypeId: TYPE_A, state: STATE_A };
}

const LEAVES = context(leafVotesModels(0.23, 0.11, 0.41));

describe('votesToWin with the votes models (rule 8)', () => {
  const v3 = input({ target: election('odd_year_general'), population18: 12_000 });

  it('rule 8: the model replaces the share', () => {
    const out = votesToWin({ ...v3, votesModel: LEAVES });
    expect(out).toEqual({
      votesToWin: 1518,
      votesLow: 726,
      votesHigh: 2706,
      votesEstimated: true,
      source: 'estimate',
      lastResult: null,
      turnout: null,
    });
    expect(out.lastResult).toBe(votesToWin(v3).lastResult);
  });

  it.each([
    ['V1', 'presidential_general', 1850, 'odd_year_general', 4523],
    ['V2', 'midterm_general', 2000, 'midterm_general', 2200],
    ['V5', 'odd_year_general', 3214, 'presidential_general', 1591],
    ['V12', 'spring_local', 931, 'odd_year_general', 569],
  ] as const)(
    'rule 8: results are never replaced, %s',
    (_name, next, winnerVotes, lastClass, expected) => {
      const last = result({ id: 'r1', turnoutClass: lastClass, winnerVotes });
      expect(
        votesToWin(
          input({
            target: election(next),
            results: [last],
            population18: 12_000,
            votesModel: LEAVES,
          }),
        ),
      ).toEqual({
        votesToWin: expected,
        votesLow: null,
        votesHigh: null,
        votesEstimated: false,
        source: 'results',
        lastResult: last,
        turnout: null,
      });
    },
  );

  it('rule 8: results are never replaced, V9 and V11', () => {
    const v9 = votesToWin(
      input({
        target: election('runoff', 'general_runoff'),
        results: [result({ id: 'r1', turnoutClass: 'primary', winnerVotes: 5400 })],
        population18: 12_000,
        votesModel: LEAVES,
      }),
    );
    expect([v9.votesToWin, v9.votesLow, v9.votesHigh, v9.votesEstimated]).toEqual([
      4243,
      null,
      null,
      false,
    ]);
    const v11 = votesToWin(
      input({
        target: election('midterm_general'),
        results: [
          result({
            id: 'r2024',
            electionDate: '2024-11-05',
            turnoutClass: 'presidential_general',
            winnerVotes: 0,
          }),
          result({
            id: 'r2020',
            electionDate: '2020-11-03',
            turnoutClass: 'presidential_general',
            winnerVotes: 2000,
          }),
        ],
        population18: 12_000,
        votesModel: LEAVES,
      }),
    );
    expect([v11.votesToWin, v11.votesLow, v11.votesHigh, v11.votesEstimated]).toEqual([
      1650,
      null,
      null,
      false,
    ]);
  });

  it.each([
    ['V6', input({ target: election('standalone_local') })],
    [
      'V7',
      input({
        target: election('standalone_local'),
        population18: 40_000,
        geometryQuality: 'county_approx',
      }),
    ],
    [
      'V10',
      input({
        results: [result({ id: 'r1', turnoutClass: 'midterm_general', winnerVotes: 2000 })],
        population18: 10_000,
      }),
    ],
    [
      'V15',
      input({ target: election('midterm_general'), electorateKind: 'party', population18: 30_000 }),
    ],
  ] as const)('rule 8: no base is still not known, %s', (_name, votesInput) => {
    expect(votesToWin({ ...votesInput, votesModel: LEAVES })).toEqual(NOT_KNOWN);
  });

  it('rule 8: a members electorate uses its count', () => {
    const out = votesToWin(
      input({
        target: election('standalone_local'),
        electorateKind: 'members',
        electorateCount: 24_000,
        votesModel: LEAVES,
      }),
    );
    expect([out.votesToWin, out.votesLow, out.votesHigh, out.votesEstimated]).toEqual([
      3036,
      1452,
      5412,
      true,
    ]);
  });

  it("rule 8: the primary's class reaches the model", () => {
    const primaryCode = VOTES_MODEL_CODES.turnout_class.indexOf('primary');
    expect(primaryCode).toBe(3);
    const models = compileVotesModels({
      point: votesModelFile('point', [
        {
          split_feature: 2,
          decision_type: '==',
          threshold: [primaryCode],
          default_left: false,
          missing_type: 'None',
          left_child: { leaf_value: 0.1 },
          right_child: { leaf_value: 0.3 },
        },
      ]),
      q10: votesModelFile('q10', [{ leaf_value: 0.05 }]),
      q90: votesModelFile('q90', [{ leaf_value: 0.2 }]),
    });
    const out = votesToWin(
      input({
        target: election('primary', 'primary', 'democratic'),
        population18: 50_000,
        votesModel: context(models),
      }),
    );
    // The right leaf, any other class, would give 8250, 1375, 8250.
    expect([out.votesToWin, out.votesLow, out.votesHigh]).toEqual([2750, 1375, 5500]);
  });

  it('rule 8: contested_last reaches the model', () => {
    const models = compileVotesModels({
      point: votesModelFile('point', [
        {
          split_feature: 4,
          decision_type: '<=',
          threshold: 0.5,
          default_left: false,
          missing_type: 'NaN',
          left_child: { leaf_value: 0.35 },
          right_child: { leaf_value: 0.2 },
        },
      ]),
      q10: votesModelFile('q10', [{ leaf_value: 0.11 }]),
      q90: votesModelFile('q90', [{ leaf_value: 0.41 }]),
    });
    const base = input({
      target: election('standalone_local'),
      population18: 12_000,
      votesModel: context(models),
    });
    // A general with no winner votes is no usable stage result (rule 3), but its contested counts.
    const uncontested = result({
      id: 'r1',
      turnoutClass: 'standalone_local',
      winnerVotes: 0,
      contested: false,
    });
    const withResult = votesToWin({ ...base, results: [uncontested] });
    expect([withResult.votesToWin, withResult.votesLow, withResult.votesHigh]).toEqual([
      2310, 726, 2706,
    ]);
    const noResults = votesToWin(base);
    expect([noResults.votesToWin, noResults.votesLow, noResults.votesHigh]).toEqual([
      1320, 726, 2706,
    ]);
  });

  it('rule 8: a base of 0 keeps the table', () => {
    const zero = input({
      target: election('midterm_general'),
      electorateKind: 'members',
      electorateCount: 0,
    });
    expect(votesToWin({ ...zero, votesModel: LEAVES })).toEqual(votesToWin(zero));
    expect(votesToWin({ ...zero, votesModel: LEAVES })).toEqual(NOT_KNOWN);
  });

  it('rule 8: a measured turnout keeps its rule 6a figure', () => {
    const measuredInput = input({
      target: election('odd_year_general'),
      population18: 12_000,
      measuredTurnout: measured('odd_year_general', 2_600, 'adults'),
    });
    expect(votesToWin({ ...measuredInput, votesModel: LEAVES })).toEqual(votesToWin(measuredInput));
  });
});
