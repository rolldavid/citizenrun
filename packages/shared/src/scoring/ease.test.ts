import { describe, expect, it } from 'vitest';
import { eachZone } from '../testing/zones.ts';
import type { FilingWindowState } from '../time/filing-window.ts';
import { ease, easeConfidence, type EaseInputs, type EaseProofs } from './ease.ts';
import type { EaseInputKey, EaseInputRow, HolderUpNextProofs } from './ease-inputs.ts';
import { EASE_WEIGHTS } from './ease-weights.ts';
import type { HolderUpNext } from './holders.ts';
import { fixtureNowE4, fixtureOfficeE4 } from './score-office.fixtures.ts';
import { scoreOffice } from './score-office.ts';
import type { ScoringResult, VotesOutput } from './votes.ts';

function expectNear(actual: number | null | undefined, expected: number): void {
  expect(actual).not.toBeNull();
  expect(Math.abs((actual ?? Number.NaN) - expected)).toBeLessThan(1e-9);
}

const CHECKED_AT = '2027-01-04T00:00:00.000Z';
const VACANCY = { sourceUrl: 'https://example.test/fixture-vacancy', checkedAt: CHECKED_AT };
const NO_PROOFS: EaseProofs = {
  signatures: null,
  fee: null,
  deadline: null,
  lean: null,
  population18: null,
  vacancy: null,
};

function result(overrides: Partial<ScoringResult> = {}): ScoringResult {
  return {
    id: 'fixture-result',
    electionDate: '2024-11-05',
    kind: 'general',
    party: null,
    turnoutClass: 'presidential_general',
    totalVotes: null,
    winnerVotes: null,
    marginVotes: null,
    contested: null,
    certified: true,
    sourceUrl: 'https://example.test/fixture-result',
    checkedAt: CHECKED_AT,
    ...overrides,
  };
}

const TERM_LIMIT = { sourceUrl: 'https://example.test/fixture-term-limit', checkedAt: CHECKED_AT };
const NOT_RUNNING = {
  sourceUrl: 'https://example.test/fixture-candidate-list',
  checkedAt: CHECKED_AT,
};

function holder(
  overrides: Partial<HolderUpNext & HolderUpNextProofs> = {},
): HolderUpNext & HolderUpNextProofs {
  return {
    personId: 'fixture-holder',
    since: null,
    until: null,
    seatUpNext: null,
    termLimited: null,
    notRunning: null,
    cashOnHandCents: null,
    cashAsOf: null,
    cashSourceUrl: null,
    ...overrides,
  };
}

function fromResults(votesToWin: number): VotesOutput {
  return {
    votesToWin,
    votesLow: null,
    votesHigh: null,
    votesEstimated: false,
    source: 'results',
    lastResult: result({ winnerVotes: votesToWin }),
  };
}

const NO_VOTES: VotesOutput = {
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  source: null,
  lastResult: null,
};

function open(daysLeft: number): FilingWindowState {
  return { state: 'open', daysLeft, closesTime: null };
}

function inputs(overrides: Partial<EaseInputs> = {}): EaseInputs {
  return {
    votes: NO_VOTES,
    stageResults: [],
    holdersUpNext: [],
    vacantSeatsUpNext: null,
    signaturesRequired: null,
    filingFeeCents: null,
    window: { state: 'unknown' },
    proofs: NO_PROOFS,
    lean: { points: null, basis: null },
    ...overrides,
  };
}

/** Two stage results, newest first, with `contested` as given. */
function cycles(first: boolean | null, second: boolean | null): ScoringResult[] {
  return [
    result({ id: 'newest', electionDate: '2024-11-05', contested: first }),
    result({ id: 'older', electionDate: '2020-11-03', contested: second }),
  ];
}

function row(rows: readonly EaseInputRow[], key: EaseInputKey): EaseInputRow {
  const found = rows.find((r) => r.key === key);
  if (found === undefined) {
    throw new Error(`no ${key} row`);
  }
  return found;
}

function scored(overrides: Partial<EaseInputs>): ReturnType<typeof ease> {
  return ease(inputs(overrides), EASE_WEIGHTS);
}

describe('ease, the hand-worked table', () => {
  it.each([
    ['neutral at 1,000 votes', inputs({ votes: fromResults(1_000) }), 1.2, 77],
    ['more votes', inputs({ votes: fromResults(10_000) }), 0.1, 52],
    [
      'every input',
      inputs({
        votes: fromResults(2_000),
        stageResults: [
          result({ id: 'newest', contested: false, marginVotes: 100, totalVotes: 1_000 }),
          result({ id: 'older', electionDate: '2020-11-03', contested: false }),
        ],
        holdersUpNext: [
          holder({ termLimited: false, notRunning: false, cashOnHandCents: 5_000_000 }),
        ],
        vacantSeatsUpNext: 0,
        signaturesRequired: 500,
        filingFeeCents: 30_000,
        window: open(20),
      }),
      1.188935092,
      77,
    ],
    ['under 14 days', inputs({ votes: fromResults(1_000), window: open(13) }), 0.6, 65],
    ['exactly 14 days', inputs({ votes: fromResults(1_000), window: open(14) }), 0.9, 71],
    ['29 days', inputs({ votes: fromResults(1_000), window: open(29) }), 0.9, 71],
    ['30 days', inputs({ votes: fromResults(1_000), window: open(30) }), 1.2, 77],
    [
      'easy',
      inputs({
        votes: fromResults(500),
        stageResults: [
          result({ id: 'newest', contested: false, marginVotes: 450, totalVotes: 1_000 }),
          result({ id: 'older', electionDate: '2020-11-03', contested: true }),
        ],
        holdersUpNext: [holder({ termLimited: true, notRunning: false, cashOnHandCents: 0 })],
      }),
      2.631132995,
      93,
    ],
    [
      'hard',
      inputs({
        votes: fromResults(100_000),
        stageResults: [
          result({ id: 'newest', contested: true, marginVotes: 0, totalVotes: 50_000 }),
          result({ id: 'older', electionDate: '2020-11-03', contested: true }),
        ],
        holdersUpNext: [
          holder({ termLimited: false, notRunning: false, cashOnHandCents: 500_000_000 }),
        ],
        vacantSeatsUpNext: 0,
        signaturesRequired: 2_000,
        filingFeeCents: 150_000,
        window: open(5),
      }),
      -2.0,
      12,
    ],
  ] as const)('%s', async (_name, input, z, expected) => {
    await eachZone(() => {
      const out = ease(input, EASE_WEIGHTS);
      expect(Math.abs(out.z - z)).toBeLessThan(1e-9);
      expect(out.ease).toBe(expected);
      expect(out.inputs.map((r) => r.key)).toEqual([
        'votes_to_win',
        'uncontested',
        'open_seat',
        'margin_pct',
        'incumbent_cash',
        'ballot_cost',
        'deadline_pressure',
        'lean',
      ]);
    });
  });
});

describe('ease, each row', () => {
  it('an unknown row adds nothing and has no proof', () => {
    const out = scored({});
    for (const r of out.inputs) {
      expect(r).toEqual({
        key: r.key,
        value: null,
        known: false,
        source_url: null,
        checked_at: null,
        contribution: 0,
      });
    }
    expect(out.z).toBe(1.2);
  });

  it('votes from results carry the last result as proof', () => {
    const r = row(scored({ votes: fromResults(1_000) }).inputs, 'votes_to_win');
    expect(r).toEqual({
      key: 'votes_to_win',
      value: 1_000,
      known: true,
      source_url: 'https://example.test/fixture-result',
      checked_at: CHECKED_AT,
      contribution: 0,
    });
  });

  it('uncontested needs two known cycles', () => {
    expect(
      row(scored({ stageResults: [result({ contested: false })] }).inputs, 'uncontested').known,
    ).toBe(false);
    expect(row(scored({ stageResults: cycles(false, null) }).inputs, 'uncontested').known).toBe(
      false,
    );
  });

  it('one of two uncontested gives 0.5', () => {
    const r = row(scored({ stageResults: cycles(true, false) }).inputs, 'uncontested');
    expect(r.value).toBe(0.5);
    expectNear(r.contribution, 0.4);
    expect(r.source_url).toBe('https://example.test/fixture-result');
  });

  it('both contested gives 0', () => {
    const r = row(scored({ stageResults: cycles(true, true) }).inputs, 'uncontested');
    expect(r.known).toBe(true);
    expect(r.value).toBe(0);
    expect(Object.is(r.contribution, 0)).toBe(true);
  });

  it('a vacancy opens the seat', () => {
    const r = row(
      scored({ vacantSeatsUpNext: 1, proofs: { ...NO_PROOFS, vacancy: VACANCY } }).inputs,
      'open_seat',
    );
    expect(r).toEqual({
      key: 'open_seat',
      value: 1,
      known: true,
      source_url: 'https://example.test/fixture-vacancy',
      checked_at: CHECKED_AT,
      contribution: 0.7,
    });
  });

  it('a term limit opens the seat without a proof', () => {
    const r = row(
      scored({
        vacantSeatsUpNext: 0,
        holdersUpNext: [holder({ termLimited: true, notRunning: false })],
        proofs: { ...NO_PROOFS, vacancy: VACANCY },
      }).inputs,
      'open_seat',
    );
    expect(r.value).toBe(1);
    expect(r.known).toBe(true);
    expect(r.source_url).toBeNull();
    expect(r.checked_at).toBeNull();
  });

  it('a holder not running opens the seat', () => {
    const r = row(
      scored({ holdersUpNext: [holder({ termLimited: null, notRunning: true })] }).inputs,
      'open_seat',
    );
    expect(r.value).toBe(1);
  });

  it("open seat by a term-limited holder carries that holder's proof", () => {
    const r = row(
      scored({
        vacantSeatsUpNext: 0,
        holdersUpNext: [
          holder({ personId: 'staying', termLimited: false, notRunning: false }),
          holder({
            personId: 'limited',
            termLimited: true,
            notRunning: null,
            termLimitedProof: TERM_LIMIT,
            notRunningProof: NOT_RUNNING,
          }),
          holder({ personId: 'leaving', notRunning: true, notRunningProof: VACANCY }),
        ],
      }).inputs,
      'open_seat',
    );
    expect(r).toEqual({
      key: 'open_seat',
      value: 1,
      known: true,
      source_url: 'https://example.test/fixture-term-limit',
      checked_at: CHECKED_AT,
      contribution: 0.7,
    });
  });

  it("open seat by a holder not running carries that holder's proof", () => {
    const r = row(
      scored({
        holdersUpNext: [
          holder({
            termLimited: null,
            notRunning: true,
            termLimitedProof: TERM_LIMIT,
            notRunningProof: NOT_RUNNING,
          }),
        ],
      }).inputs,
      'open_seat',
    );
    expect(r.value).toBe(1);
    expect(r.source_url).toBe('https://example.test/fixture-candidate-list');
    expect(r.checked_at).toBe(CHECKED_AT);
  });

  it('open seat by a vacancy keeps the vacancy proof', () => {
    const r = row(
      scored({
        vacantSeatsUpNext: 1,
        holdersUpNext: [holder({ termLimited: true, termLimitedProof: TERM_LIMIT })],
        proofs: { ...NO_PROOFS, vacancy: VACANCY },
      }).inputs,
      'open_seat',
    );
    expect(r.value).toBe(1);
    expect(r.source_url).toBe('https://example.test/fixture-vacancy');
    expect(r.checked_at).toBe(CHECKED_AT);
  });

  it('open seat 0 has no proof', () => {
    const r = row(
      scored({
        vacantSeatsUpNext: 0,
        holdersUpNext: [
          holder({
            termLimited: false,
            notRunning: false,
            termLimitedProof: TERM_LIMIT,
            notRunningProof: NOT_RUNNING,
          }),
        ],
        proofs: { ...NO_PROOFS, vacancy: VACANCY },
      }).inputs,
      'open_seat',
    );
    expect(r.known).toBe(true);
    expect(r.value).toBe(0);
    expect(r.source_url).toBeNull();
    expect(r.checked_at).toBeNull();
  });

  it('a missing holder is not a vacancy', () => {
    const r = row(scored({ holdersUpNext: [], vacantSeatsUpNext: null }).inputs, 'open_seat');
    expect(r.known).toBe(false);
  });

  it('holders with unknown flags leave open seat unknown', () => {
    const r = row(
      scored({
        holdersUpNext: [holder({ termLimited: false, notRunning: null })],
        vacantSeatsUpNext: 0,
      }).inputs,
      'open_seat',
    );
    expect(r.known).toBe(false);
  });

  it('every holder staying gives 0', () => {
    const r = row(
      scored({
        holdersUpNext: [holder({ termLimited: false, notRunning: false })],
        vacantSeatsUpNext: 0,
      }).inputs,
      'open_seat',
    );
    expect(r.value).toBe(0);
    expect(r.source_url).toBeNull();
  });

  it('cash is the largest among holders up next', () => {
    const r = row(
      scored({
        holdersUpNext: [
          holder({ personId: 'a', cashOnHandCents: 100_000 }),
          holder({
            personId: 'b',
            cashOnHandCents: 9_999_900,
            cashAsOf: '2027-09-30',
            cashSourceUrl: 'https://example.test/fixture-cash',
          }),
          holder({ personId: 'c', cashOnHandCents: null }),
        ],
      }).inputs,
      'incumbent_cash',
    );
    expect(r.value).toBe(9_999_900);
    // log10(1 + 99,999) / 6 = 5 / 6
    expectNear(r.contribution, (-0.4 * 5) / 6);
    expect(r.source_url).toBe('https://example.test/fixture-cash');
    expect(r.checked_at).toBe('2027-09-30T00:00:00.000Z');
  });

  it('margin above 30 adds nothing', () => {
    const r = row(
      scored({ stageResults: [result({ marginVotes: 400, totalVotes: 1_000 })] }).inputs,
      'margin_pct',
    );
    expect(r.value).toBe(40);
    expect(r.known).toBe(true);
    expect(Object.is(r.contribution, 0)).toBe(true);
  });

  it('margin reads the first stage result with a margin and votes cast', () => {
    const r = row(
      scored({
        stageResults: [
          result({ id: 'newest', marginVotes: null, totalVotes: 500 }),
          result({ id: 'zero-total', marginVotes: 10, totalVotes: 0 }),
          result({
            id: 'used',
            marginVotes: 15,
            totalVotes: 100,
            sourceUrl: 'https://example.test/fixture-used',
          }),
        ],
      }).inputs,
      'margin_pct',
    );
    expect(r.value).toBe(15);
    expectNear(r.contribution, 0.25);
    expect(r.source_url).toBe('https://example.test/fixture-used');
  });

  it('a known half of the ballot cost counts with a note', () => {
    const proofs = {
      ...NO_PROOFS,
      signatures: { sourceUrl: 'https://example.test/fixture-signatures', checkedAt: CHECKED_AT },
      fee: { sourceUrl: 'https://example.test/fixture-fee', checkedAt: CHECKED_AT },
    };
    const feeOnly = row(scored({ filingFeeCents: 50_000, proofs }).inputs, 'ballot_cost');
    expect(feeOnly.value).toBe(0.25);
    expectNear(feeOnly.contribution, -0.125);
    expect(feeOnly.note).toBe('signatures_unknown');
    expect(feeOnly.source_url).toBe('https://example.test/fixture-fee');
    const signaturesOnly = row(scored({ signaturesRequired: 2_000, proofs }).inputs, 'ballot_cost');
    expect(signaturesOnly.value).toBe(0.5);
    expect(signaturesOnly.note).toBe('fee_unknown');
    expect(signaturesOnly.source_url).toBe('https://example.test/fixture-signatures');
    const both = row(
      scored({ signaturesRequired: 2_000, filingFeeCents: 0, proofs }).inputs,
      'ballot_cost',
    );
    expect(both.value).toBe(0.5);
    expect(both.note).toBeUndefined();
    expect(both.source_url).toBe('https://example.test/fixture-signatures');
  });

  it('not open yet reads days to close', () => {
    const r = row(
      scored({ window: { state: 'not_open', opensInDays: 3, closesInDays: 10 } }).inputs,
      'deadline_pressure',
    );
    expect(r.value).toBe(1);
    expectNear(r.contribution, -0.6);
  });

  it('a closed window gives pressure 0 with the filing_closed note', () => {
    const deadline = { sourceUrl: 'https://example.test/fixture-deadline', checkedAt: CHECKED_AT };
    const r = row(
      scored({
        window: { state: 'closed', closedDaysAgo: 4 },
        proofs: { ...NO_PROOFS, deadline },
      }).inputs,
      'deadline_pressure',
    );
    expect(r).toEqual({
      key: 'deadline_pressure',
      value: 0,
      known: true,
      source_url: 'https://example.test/fixture-deadline',
      checked_at: CHECKED_AT,
      contribution: 0,
      note: 'filing_closed',
    });
    expect(Object.is(r.contribution, 0)).toBe(true);
  });

  it('lean adds nothing to z', () => {
    const without = scored({ votes: fromResults(2_000) });
    const withLean = scored({ votes: fromResults(2_000), lean: { points: 30, basis: 'precinct' } });
    expect(withLean.z).toBe(without.z);
    const r = row(withLean.inputs, 'lean');
    expect(r.known).toBe(true);
    expect(r.value).toBe(30);
    expect(r.contribution).toBe(0);
    expect(r.note).toBeUndefined();
  });

  it('lean from a county is approximate', () => {
    const r = row(scored({ lean: { points: -12.75, basis: 'county' } }).inputs, 'lean');
    expect(r.note).toBe('lean_approximate');
  });

  it('an estimate carries the votes_estimated note and the population date', () => {
    const r = row(
      scored({
        votes: {
          votesToWin: 1_320,
          votesLow: 660,
          votesHigh: 1_980,
          votesEstimated: true,
          source: 'estimate',
          lastResult: null,
        },
        proofs: { ...NO_PROOFS, population18: { checkedAt: CHECKED_AT } },
      }).inputs,
      'votes_to_win',
    );
    expect(r.note).toBe('votes_estimated');
    expect(r.source_url).toBeNull();
    expect(r.checked_at).toBe(CHECKED_AT);
  });

  it('votes to win below one vote leave the row unknown', () => {
    const out = scored({ votes: { ...fromResults(0), source: 'estimate', lastResult: null } });
    expect(row(out.inputs, 'votes_to_win')).toMatchObject({ known: false, contribution: 0 });
    expect(Number.isFinite(out.z)).toBe(true);
  });

  it('contributions are never negative zero', async () => {
    await eachZone(() => {
      const rows = scoreOffice(fixtureOfficeE4, EASE_WEIGHTS, fixtureNowE4).easeInputs ?? [];
      const cash = row(rows, 'incumbent_cash');
      expect(cash.known).toBe(true);
      expect(Object.is(cash.contribution, -0)).toBe(false);
      for (const r of rows) {
        expect(Object.is(r.contribution, -0)).toBe(false);
      }
    });
  });

  it('ease reads the weights it is given', () => {
    const doubled = {
      ...EASE_WEIGHTS,
      intercept: 0,
      weights: { ...EASE_WEIGHTS.weights, deadline_pressure: -1.2 },
    };
    const out = ease(inputs({ window: open(5) }), doubled);
    expectNear(out.z, -1.2);
    expect(out.ease).toBe(23);
  });
});

describe('easeConfidence', () => {
  function rowsKnown(count: number): EaseInputRow[] {
    const keys: EaseInputKey[] = [
      'uncontested',
      'open_seat',
      'margin_pct',
      'incumbent_cash',
      'ballot_cost',
      'deadline_pressure',
    ];
    return keys.map((key, i) => ({
      key,
      value: i < count ? 0 : null,
      known: i < count,
      source_url: null,
      checked_at: null,
      contribution: 0,
    }));
  }
  const leanKnown: EaseInputRow = {
    key: 'lean',
    value: 20,
    known: true,
    source_url: null,
    checked_at: null,
    contribution: 0,
  };

  it('results with 4 others known: high', () => {
    expect(easeConfidence('results', rowsKnown(4))).toBe('high');
  });

  it('results with 3: medium', () => {
    expect(easeConfidence('results', rowsKnown(3))).toBe('medium');
  });

  it('lean is not one of the others', () => {
    expect(easeConfidence('results', [...rowsKnown(3), leanKnown])).toBe('medium');
  });

  it('estimate: low', () => {
    expect(easeConfidence('estimate', rowsKnown(6))).toBe('low');
  });

  it('votes unknown: low', () => {
    expect(easeConfidence(null, rowsKnown(6))).toBe('low');
  });
});
