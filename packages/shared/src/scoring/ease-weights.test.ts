import { describe, expect, it } from 'vitest';
import easeWeightsFile from './ease-weights.json' with { type: 'json' };
import { EASE_WEIGHTS, EaseWeightsSchema } from './ease-weights.ts';

describe('EASE_WEIGHTS', () => {
  it('the weights file parses', () => {
    expect(EaseWeightsSchema.parse(easeWeightsFile)).toEqual(EASE_WEIGHTS);
  });

  it("the launch values are the contract's", () => {
    expect(EASE_WEIGHTS.version).toBe('launch-2');
    expect(EASE_WEIGHTS.intercept).toBe(1.2);
    expect(EASE_WEIGHTS.weights.votes_to_win).toBe(-1.1);
    expect(EASE_WEIGHTS.weights.uncontested).toBe(0.8);
    expect(EASE_WEIGHTS.weights.open_seat).toBe(0.7);
    expect(EASE_WEIGHTS.weights.margin).toBe(0.5);
    expect(EASE_WEIGHTS.weights.incumbent_cash).toBe(-0.4);
    expect(EASE_WEIGHTS.weights.cash_advantage).toBe(-0.3);
    expect(EASE_WEIGHTS.weights.ballot_cost).toBe(-0.5);
    expect(EASE_WEIGHTS.weights.deadline_pressure).toBe(-0.6);
    expect(EASE_WEIGHTS.votes_neutral_log10).toBe(3);
    expect(EASE_WEIGHTS.margin_cap_pct).toBe(30);
    expect(EASE_WEIGHTS.cash_log10_cap).toBe(6);
    expect(EASE_WEIGHTS.cash_advantage_cap).toBe(2);
    expect(EASE_WEIGHTS.signatures_scale).toBe(1000);
    expect(EASE_WEIGHTS.fee_dollars_scale).toBe(1000);
    expect(EASE_WEIGHTS.pressure_high_under_days).toBe(14);
    expect(EASE_WEIGHTS.pressure_mid_under_days).toBe(30);
    expect(EASE_WEIGHTS.pressure_high).toBe(1);
    expect(EASE_WEIGHTS.pressure_mid).toBe(0.5);
    expect(EASE_WEIGHTS.entrenched_min_years).toBe(8);
  });

  it('the keys are in the contract order', () => {
    expect(Object.keys(easeWeightsFile)).toEqual([
      'version',
      'intercept',
      'weights',
      'votes_neutral_log10',
      'margin_cap_pct',
      'cash_log10_cap',
      'cash_advantage_cap',
      'signatures_scale',
      'fee_dollars_scale',
      'pressure_high_under_days',
      'pressure_mid_under_days',
      'pressure_high',
      'pressure_mid',
      'entrenched_min_years',
    ]);
    expect(Object.keys(easeWeightsFile.weights)).toEqual([
      'votes_to_win',
      'uncontested',
      'open_seat',
      'margin',
      'incumbent_cash',
      'cash_advantage',
      'ballot_cost',
      'deadline_pressure',
    ]);
  });

  it('a malformed file is refused', () => {
    expect(EaseWeightsSchema.safeParse({ ...easeWeightsFile, intercept: '1.2' }).success).toBe(
      false,
    );
    expect(EaseWeightsSchema.safeParse({ ...easeWeightsFile, extra: 1 }).success).toBe(false);
    expect(
      EaseWeightsSchema.safeParse({
        ...easeWeightsFile,
        weights: { ...easeWeightsFile.weights, extra: 1 },
      }).success,
    ).toBe(false);
    expect(EaseWeightsSchema.safeParse({ ...easeWeightsFile, version: 'launch' }).success).toBe(
      false,
    );
  });
});
