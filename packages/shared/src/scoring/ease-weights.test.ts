import { describe, expect, it } from 'vitest';
import { LAUNCH_EASE_WEIGHTS } from '../testing/launch-ease-weights.ts';
import { EASE_WEIGHT_KEYS, EASE_WEIGHT_SIGNS } from './ease-calibration.ts';
import easeWeightsFile from './ease-weights.json' with { type: 'json' };
import { EASE_WEIGHTS, EaseWeightsSchema, type EaseWeights } from './ease-weights.ts';

/** Every value of the weights but the version, the intercept and the weights themselves. */
function constantsOf(w: EaseWeights): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(w).filter(([key]) => !['version', 'intercept', 'weights'].includes(key)),
  );
}

describe('EASE_WEIGHTS', () => {
  it('the weights file parses', () => {
    expect(EaseWeightsSchema.parse(easeWeightsFile)).toEqual(EASE_WEIGHTS);
  });

  it("the launch values are the contract's", () => {
    expect(LAUNCH_EASE_WEIGHTS.version).toBe('launch-2');
    expect(LAUNCH_EASE_WEIGHTS.intercept).toBe(1.2);
    expect(LAUNCH_EASE_WEIGHTS.weights.votes_to_win).toBe(-1.1);
    expect(LAUNCH_EASE_WEIGHTS.weights.uncontested).toBe(0.8);
    expect(LAUNCH_EASE_WEIGHTS.weights.open_seat).toBe(0.7);
    expect(LAUNCH_EASE_WEIGHTS.weights.margin).toBe(0.5);
    expect(LAUNCH_EASE_WEIGHTS.weights.incumbent_cash).toBe(-0.4);
    expect(LAUNCH_EASE_WEIGHTS.weights.cash_advantage).toBe(-0.3);
    expect(LAUNCH_EASE_WEIGHTS.weights.ballot_cost).toBe(-0.5);
    expect(LAUNCH_EASE_WEIGHTS.weights.deadline_pressure).toBe(-0.6);
    expect(LAUNCH_EASE_WEIGHTS.votes_neutral_log10).toBe(3);
    expect(LAUNCH_EASE_WEIGHTS.margin_cap_pct).toBe(30);
    expect(LAUNCH_EASE_WEIGHTS.cash_log10_cap).toBe(6);
    expect(LAUNCH_EASE_WEIGHTS.cash_advantage_cap).toBe(2);
    expect(LAUNCH_EASE_WEIGHTS.signatures_scale).toBe(1000);
    expect(LAUNCH_EASE_WEIGHTS.fee_dollars_scale).toBe(1000);
    expect(LAUNCH_EASE_WEIGHTS.pressure_high_under_days).toBe(14);
    expect(LAUNCH_EASE_WEIGHTS.pressure_mid_under_days).toBe(30);
    expect(LAUNCH_EASE_WEIGHTS.pressure_high).toBe(1);
    expect(LAUNCH_EASE_WEIGHTS.pressure_mid).toBe(0.5);
    expect(LAUNCH_EASE_WEIGHTS.entrenched_min_years).toBe(8);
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

  it('the version may be launch or calibrated', () => {
    const accepts = (version: string): boolean =>
      EaseWeightsSchema.safeParse({ ...LAUNCH_EASE_WEIGHTS, version }).success;
    for (const version of ['launch-1', 'launch-2', 'calibrated-20281212-abc1234']) {
      expect(accepts(version), version).toBe(true);
    }
    for (const version of [
      'calibrated-20281212-ABC1234',
      'calibrated-2028-abc1234',
      'calibrated-20281212-abc123',
      'v2',
      '',
    ]) {
      expect(accepts(version), version).toBe(false);
    }
  });

  it('the published file is the launch weights or a calibration of them', () => {
    const parsed = EaseWeightsSchema.parse(EASE_WEIGHTS);
    expect(Object.keys(parsed)).toEqual(Object.keys(LAUNCH_EASE_WEIGHTS));
    expect(Object.keys(EASE_WEIGHTS)).toEqual(Object.keys(LAUNCH_EASE_WEIGHTS));
    expect(Object.keys(EASE_WEIGHTS.weights)).toEqual(Object.keys(LAUNCH_EASE_WEIGHTS.weights));
    const constants = constantsOf(EASE_WEIGHTS);
    const launchConstants = constantsOf(LAUNCH_EASE_WEIGHTS);
    expect(Object.keys(constants)).toHaveLength(11);
    expect(constants).toEqual(launchConstants);
    if (EASE_WEIGHTS.version === LAUNCH_EASE_WEIGHTS.version) {
      expect(EASE_WEIGHTS).toEqual(LAUNCH_EASE_WEIGHTS);
    } else {
      expect(EASE_WEIGHTS.version.startsWith('calibrated-')).toBe(true);
      for (const key of EASE_WEIGHT_KEYS) {
        const weight = EASE_WEIGHTS.weights[key];
        if (weight !== 0) {
          expect(Math.sign(weight), key).toBe(EASE_WEIGHT_SIGNS[key]);
        }
      }
    }
  });

  it('the launch weights are frozen', () => {
    expect(Object.isFrozen(LAUNCH_EASE_WEIGHTS)).toBe(true);
    expect(Object.isFrozen(LAUNCH_EASE_WEIGHTS.weights)).toBe(true);
  });
});
