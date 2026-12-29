import { describe, expect, it } from 'vitest';
import { STATE_CODES } from '../constants/geo.ts';
import { featureVector, predict, type CompiledGbdt } from '../gbdt.ts';
import { seededRandom } from '../testing/random.ts';
import { TURNOUT_TABLE } from './turnout.ts';
import type { ScoringResult } from './votes.ts';
import { compileVotesModels } from './votes-model-compile.ts';
import {
  contestedLast,
  VOTES_MODEL_CODES,
  VOTES_MODEL_FEATURES,
  VotesModelError,
  votesModelEstimate,
  votesModelFeatures,
  type VotesModelEstimate,
  type VotesModelSlot,
} from './votes-model.ts';
import { leafVotesModels, votesModelFile } from './votes-model.fixtures.ts';

describe('votes model constants', () => {
  it('the five inputs in order', () => {
    expect(VOTES_MODEL_FEATURES).toEqual([
      'office_type',
      'state',
      'turnout_class',
      'log10_electorate',
      'contested_last',
    ]);
  });

  it('office type codes are the office type ids in byte order', () => {
    const codes = VOTES_MODEL_CODES.office_type;
    expect(codes).toHaveLength(48);
    expect(codes).toEqual([...codes].sort());
    expect(new Set(codes).size).toBe(codes.length);
    for (const id of codes) {
      expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it('state codes are the 56 codes in byte order', () => {
    const codes = VOTES_MODEL_CODES.state;
    expect(codes).toEqual([...STATE_CODES].sort());
    expect(codes).toHaveLength(56);
    expect(codes.indexOf('AK')).toBeLessThan(codes.indexOf('AL'));
    for (const code of ['DC', 'PR', 'GU', 'VI', 'AS', 'MP']) {
      expect(codes).toContain(code);
    }
    // The constant itself keeps its own order.
    expect(STATE_CODES.indexOf('AL')).toBeLessThan(STATE_CODES.indexOf('AK'));
  });

  it('turnout classes in union order', () => {
    expect(VOTES_MODEL_CODES.turnout_class).toEqual(Object.keys(TURNOUT_TABLE));
    expect(VOTES_MODEL_CODES.turnout_class).toHaveLength(9);
  });
});

const TYPE_A = VOTES_MODEL_CODES.office_type[5] ?? '';
const STATE_A = VOTES_MODEL_CODES.state[3] ?? '';

function features(contested: boolean | null = true) {
  return votesModelFeatures({
    officeTypeId: TYPE_A,
    state: STATE_A,
    turnoutClass: 'odd_year_general',
    base: 12_000,
    contestedLast: contested,
  });
}

function estimateOf(point: number, q10: number, q90: number, base: number): VotesModelEstimate {
  return votesModelEstimate(leafVotesModels(point, q10, q90), base, features());
}

function figures(e: VotesModelEstimate): [number, number, number] {
  return [e.votesToWin, e.votesLow, e.votesHigh];
}

describe('votesModelFeatures', () => {
  it('the five features in model order', () => {
    expect(Object.keys(features())).toEqual([...VOTES_MODEL_FEATURES]);
  });

  it("features become the model's codes", () => {
    const m = leafVotesModels(0.2, 0.1, 0.3).point;
    expect([...featureVector(m, features(true))]).toEqual([5, 3, 2, 4.079181246047625, 1]);
    expect(featureVector(m, features(false))[4]).toBe(0);
    expect(featureVector(m, features(null))[4]).toBeNaN();
  });

  it('unknown codes are missing', () => {
    const m = leafVotesModels(0.2, 0.1, 0.3).point;
    const x = featureVector(
      m,
      votesModelFeatures({
        officeTypeId: 'not-an-office-type',
        state: 'ZZ',
        turnoutClass: 'odd_year_general',
        base: 12_000,
        contestedLast: true,
      }),
    );
    expect(x[0]).toBeNaN();
    expect(x[1]).toBeNaN();
    expect(x[2]).toBe(2);
  });
});

describe('votesModelEstimate', () => {
  it('model share', () => {
    expect(estimateOf(0.23, 0.11, 0.41, 12_000)).toEqual({
      votesToWin: 1518,
      votesLow: 726,
      votesHigh: 2706,
      votesEstimated: true,
    });
  });

  it('crossing quantiles', () => {
    // q10 alone would give 2,046, above the point, and q90 1,123, below it (D-289).
    expect(figures(estimateOf(0.23, 0.31, 0.17, 12_000))).toEqual([1518, 1518, 1518]);
  });

  it('share above 1 is clamped', () => {
    expect(figures(estimateOf(1.37, 0.9, 1.6, 12_000))).toEqual([6600, 5940, 6600]);
  });

  it('share below 0 is clamped', () => {
    expect(figures(estimateOf(-0.2, -0.3, 0.05, 12_000))).toEqual([0, 0, 330]);
  });

  it('exact decimal, model', () => {
    // The bare base × s × 0.5 × 1.1 gives 6,601 here and a low of 826 below.
    const whole = estimateOf(1, 1, 1, 12_000);
    expect(whole.votesToWin).toBe(6600);
    expect(whole.votesLow).toBe(6600);
    expect(whole.votesHigh).toBe(6600);
    const quarter = estimateOf(0.25, 0.15, 0.4, 10_000);
    expect(quarter.votesToWin).toBe(1375);
    expect(quarter.votesLow).toBe(825);
    expect(quarter.votesHigh).toBe(2200);
  });

  it('tiny base', () => {
    expect(figures(estimateOf(0.23, 0.11, 0.41, 7))).toEqual([1, 1, 2]);
  });

  it('low never above, high never below (seeded 20270301)', () => {
    const random = seededRandom(20270301);
    const draw = (): number => -0.2 + 1.4 * random();
    for (let i = 0; i < 1000; i += 1) {
      const point = draw();
      const q10 = draw();
      const q90 = draw();
      const base = 1 + Math.floor(random() * 2_000_000);
      const e = estimateOf(point, q10, q90, base);
      expect(Number.isInteger(e.votesToWin)).toBe(true);
      expect(Number.isInteger(e.votesLow)).toBe(true);
      expect(Number.isInteger(e.votesHigh)).toBe(true);
      expect(e.votesLow).toBeGreaterThanOrEqual(0);
      expect(e.votesLow).toBeLessThanOrEqual(e.votesToWin);
      expect(e.votesToWin).toBeLessThanOrEqual(e.votesHigh);
    }
  });

  it('a base of 0 is refused', () => {
    const models = leafVotesModels(0.2, 0.1, 0.3);
    expect(() => votesModelEstimate(models, 0, features())).toThrow(RangeError);
    expect(() => votesModelEstimate(models, -5, features())).toThrow(RangeError);
    expect(() => votesModelEstimate(models, Number.NaN, features())).toThrow(RangeError);
  });
});

describe('compileVotesModels', () => {
  const point = votesModelFile('point', [{ leaf_value: 0.2 }]);
  const q10 = votesModelFile('q10', [{ leaf_value: 0.1 }]);
  const q90 = votesModelFile('q90', [{ leaf_value: 0.3 }]);

  it('compiles the three models', () => {
    const models = compileVotesModels({ point, q10, q90 });
    const leafOf = (m: CompiledGbdt): number => predict(m, featureVector(m, features()));
    expect(leafOf(models.point)).toBe(0.2);
    expect(leafOf(models.q10)).toBe(0.1);
    expect(leafOf(models.q90)).toBe(0.3);
  });

  function refusal(files: Record<VotesModelSlot, unknown>): VotesModelError {
    try {
      compileVotesModels(files);
    } catch (error) {
      if (error instanceof VotesModelError) {
        return error;
      }
      throw error;
    }
    throw new Error('compileVotesModels accepted the files');
  }

  describe('refuses a model in the wrong slot', () => {
    it('a point file renamed for q10', () => {
      const err = refusal({ point, q10: { ...point, name: 'votes_share_q10' }, q90 });
      expect([err.reason, err.slot]).toEqual(['objective', 'q10']);
    });

    it('a q90 file with alpha 0.8', () => {
      const err = refusal({ point, q10, q90: { ...q90, quantile_alpha: 0.8 } });
      expect([err.reason, err.slot]).toEqual(['objective', 'q90']);
    });

    it('the q10 file in the point slot', () => {
      const err = refusal({ point: q10, q10, q90 });
      expect([err.reason, err.slot]).toEqual(['name', 'point']);
    });

    it('a point file with its features in another order', () => {
      const reordered = [...VOTES_MODEL_FEATURES].reverse();
      const err = refusal({ point: { ...point, feature_names: reordered }, q10, q90 });
      expect([err.reason, err.slot]).toEqual(['features', 'point']);
    });

    it('a q90 file whose state list misses one code', () => {
      const categories = { ...q90.categories, state: VOTES_MODEL_CODES.state.slice(1) };
      const err = refusal({ point, q10, q90: { ...q90, categories } });
      expect([err.reason, err.slot]).toEqual(['features', 'q90']);
    });

    it('an empty object in q10', () => {
      const err = refusal({ point, q10: {}, q90 });
      expect([err.reason, err.slot]).toEqual(['parse', 'q10']);
    });

    it('null in point', () => {
      const err = refusal({ point: null, q10, q90 });
      expect([err.reason, err.slot]).toEqual(['parse', 'point']);
      expect(err).toBeInstanceOf(RangeError);
      expect(err.name).toBe('VotesModelError');
      expect(err.message).toBe('votes model point: parse');
    });
  });
});

function pastResult(
  electionDate: string,
  contested: boolean | null,
  certified = true,
): ScoringResult {
  return {
    id: `fixture-result-${electionDate}-${String(contested)}-${String(certified)}`,
    electionDate,
    kind: 'general',
    party: null,
    turnoutClass: 'midterm_general',
    totalVotes: null,
    winnerVotes: null,
    marginVotes: null,
    contested,
    hadOpponent: contested,
    certified,
    sourceUrl: null,
    checkedAt: null,
  };
}

describe('contestedLast', () => {
  it('contested of the newest earlier result', () => {
    const r = [
      pastResult('2020-11-03', false),
      pastResult('2022-11-08', true),
      pastResult('2024-11-05', null),
    ];
    expect(contestedLast(r, '2020-11-03')).toBeNull();
    expect(contestedLast(r, '2022-11-08')).toBe(false);
    expect(contestedLast(r, '2024-11-05')).toBe(true);
    expect(contestedLast(r, '2026-11-03')).toBeNull();
  });

  it('a certified result wins over an uncertified one of the same date', () => {
    const r = [pastResult('2022-11-08', true), pastResult('2022-11-08', false, false)];
    expect(contestedLast(r, '2024-11-05')).toBe(true);
  });

  it('two certified results of the same date that differ are missing', () => {
    const r = [pastResult('2022-11-08', true), pastResult('2022-11-08', false)];
    expect(contestedLast(r, '2024-11-05')).toBeNull();
  });

  it('a result dated on the reference date is ignored', () => {
    const r = [pastResult('2022-11-08', false), pastResult('2024-11-05', true)];
    expect(contestedLast(r, '2024-11-05')).toBe(false);
  });

  it('every kind of result counts', () => {
    const primary: ScoringResult = { ...pastResult('2024-03-05', true), kind: 'primary' };
    expect(contestedLast([pastResult('2022-11-08', false), primary], '2024-11-05')).toBe(true);
  });
});
