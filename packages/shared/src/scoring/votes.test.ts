import { describe, expect, it } from 'vitest';
import type { ScoringElection } from './target-election.ts';
import type { ElectionKind, TurnoutClass } from './turnout-class.ts';
import { stageResults, votesToWin, type ScoringResult, type VotesInput } from './votes.ts';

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
    ['V3', input({ target: election('odd_year_general'), population18: 12_000 }), 1320, 660, 1980],
    [
      'V4',
      input({ target: election('primary', 'primary', 'democratic'), population18: 50_000 }),
      4125,
      2063,
      6188,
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
    ],
    ['V13', input({ target: election('standalone_local'), population18: 7 }), 1, 1, 2],
    [
      'V14',
      input({ target: election('presidential_general'), population18: 1_960_000 }),
      592_900,
      296_450,
      889_350,
    ],
    [
      'estimate',
      input({ target: election('midterm_general'), population18: 10_000 }),
      2200,
      1100,
      3300,
    ],
    [
      'exact decimal, estimate',
      input({ target: election('presidential_general'), population18: 10_000 }),
      3025,
      1513,
      4538,
    ],
  ] as const)('%s', (_name, votesInput, votes, low, high) => {
    expect(votesToWin(votesInput)).toEqual({
      votesToWin: votes,
      votesLow: low,
      votesHigh: high,
      votesEstimated: true,
      source: 'estimate',
      lastResult: null,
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
