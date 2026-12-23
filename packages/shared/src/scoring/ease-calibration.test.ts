import { describe, expect, it } from 'vitest';
import type { LinearModelFile } from '../model-file.ts';
import { LAUNCH_EASE_WEIGHTS } from '../testing/launch-ease-weights.ts';
import {
  clampedWeightKeys,
  EASE_WEIGHT_KEYS,
  EASE_WEIGHT_SIGNS,
  EaseCalibrationError,
  easeFeatureValues,
  easeWeightsFromModel,
  recomputeEase,
} from './ease-calibration.ts';
import type { EaseInputKey, EaseInputRow } from './ease-inputs.ts';
import { EASE_WEIGHTS, EaseWeightsSchema, type EaseWeights } from './ease-weights.ts';
import * as fixtures from './score-office.fixtures.ts';
import { scoreOffice } from './score-office.ts';

/** The calibrated weights a model of version 20281212-abc1234 gives, with open_seat clamped at 0. */
const CAL: EaseWeights = {
  version: 'calibrated-20281212-abc1234',
  intercept: 0.9,
  weights: {
    votes_to_win: -1.3,
    uncontested: 0.6,
    open_seat: 0,
    margin: 0.4,
    incumbent_cash: -0.2,
    cash_advantage: -0.25,
    ballot_cost: -0.35,
    deadline_pressure: -0.5,
  },
  votes_neutral_log10: 3,
  margin_cap_pct: 30,
  cash_log10_cap: 6,
  cash_advantage_cap: 2,
  signatures_scale: 1000,
  fee_dollars_scale: 1000,
  pressure_high_under_days: 14,
  pressure_mid_under_days: 30,
  pressure_high: 1,
  pressure_mid: 0.5,
  entrenched_min_years: 8,
};

const COEFS = [-1.3, 0.6, 0.25, 0.4, -0.2, -0.25, -0.35, -0.5];

/** A sign-fixed ease_calibration model with the given coefficients in EASE_WEIGHT_KEYS order. */
function model(
  coefs: readonly number[],
  overrides: Partial<LinearModelFile> = {},
): LinearModelFile {
  return {
    format: 'linear-v1',
    name: 'ease_calibration',
    version: '20281212-abc1234',
    link: 'logit',
    intercept: 0.9,
    features: EASE_WEIGHT_KEYS.map((name, index) => ({
      name,
      coef: coefs[index] ?? 0,
      mean: 0,
      scale: 1,
      sign: EASE_WEIGHT_SIGNS[name],
    })),
    metrics: {},
    ...overrides,
  };
}

/** COEFS with one coefficient replaced. */
function withCoef(key: (typeof EASE_WEIGHT_KEYS)[number], coef: number): number[] {
  return COEFS.map((c, index) => (EASE_WEIGHT_KEYS[index] === key ? coef : c));
}

/** The model with one feature changed. */
function withFeature(
  key: (typeof EASE_WEIGHT_KEYS)[number],
  change: Partial<LinearModelFile['features'][number]>,
): LinearModelFile {
  const base = model(COEFS);
  return {
    ...base,
    features: base.features.map((f) => (f.name === key ? { ...f, ...change } : f)),
  };
}

/** Every value of the weights but the version, the intercept and the weights themselves. */
function constantsOf(w: EaseWeights): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(w).filter(([key]) => !['version', 'intercept', 'weights'].includes(key)),
  );
}

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('nothing was thrown');
}

function refusal(run: () => unknown): { reason: string; feature: string | null } {
  const error = caught(run);
  expect(error).toBeInstanceOf(EaseCalibrationError);
  const { reason, feature } = error as EaseCalibrationError;
  return { reason, feature };
}

/** Stored ease_inputs rows: the given values known, every other key absent. */
function rows(values: Partial<Record<EaseInputKey, number>>): EaseInputRow[] {
  return Object.entries(values).map(([key, value]) => ({
    key: key as EaseInputKey,
    value,
    known: true,
    source_url: null,
    checked_at: null,
    contribution: 0,
  }));
}

function unknownRow(key: EaseInputKey): EaseInputRow {
  return { key, value: null, known: false, source_url: null, checked_at: null, contribution: 0 };
}

/** The hand-worked Ease fixtures' inputs as stored: cash in cents, ballot cost and pressure as 0 to 1. */
const FIXTURE_ROWS: Readonly<Record<string, Partial<Record<EaseInputKey, number>>>> = {
  E1: {},
  E2: { votes_to_win: 2_101, uncontested: 1 },
  E3: {
    votes_to_win: 4_523,
    uncontested: 0,
    open_seat: 0,
    margin_pct: 8,
    incumbent_cash: 12_500_000,
    ballot_cost: 0.75,
    deadline_pressure: 0.5,
  },
  E4: {
    votes_to_win: 212,
    uncontested: 0.5,
    open_seat: 1,
    margin_pct: 40,
    incumbent_cash: 0,
    ballot_cost: 0.0125,
    deadline_pressure: 1,
  },
  E5: {
    votes_to_win: 1_320,
    uncontested: 1,
    open_seat: 0,
    ballot_cost: 0.025,
    deadline_pressure: 0,
  },
  E6: {
    votes_to_win: 1_185_800,
    uncontested: 0,
    open_seat: 0,
    margin_pct: 2.5,
    incumbent_cash: 800_000_000,
    ballot_cost: 1,
    deadline_pressure: 0,
  },
  E7: { votes_to_win: 1_000, deadline_pressure: 0.5 },
  E8: { votes_to_win: 1_000, deadline_pressure: 0.5 },
  E9: { votes_to_win: 1_000, deadline_pressure: 0 },
  E10: { votes_to_win: 4_125, ballot_cost: 0.125 },
  E11: { votes_to_win: 660, uncontested: 1, open_seat: 1, deadline_pressure: 1 },
};

function fixtureRows(id: string): EaseInputRow[] {
  const values = FIXTURE_ROWS[id];
  if (values === undefined) {
    throw new Error(`no fixture ${id}`);
  }
  return rows(values);
}

describe('the calibration keys and signs', () => {
  it("the eight keys are the weights file's", () => {
    expect(EASE_WEIGHT_KEYS).toEqual(Object.keys(EASE_WEIGHTS.weights));
    expect(EASE_WEIGHT_KEYS).toEqual(Object.keys(LAUNCH_EASE_WEIGHTS.weights));
  });

  it('the fixed signs are the launch signs', () => {
    for (const key of EASE_WEIGHT_KEYS) {
      expect(EASE_WEIGHT_SIGNS[key], key).toBe(Math.sign(LAUNCH_EASE_WEIGHTS.weights[key]));
      if (EASE_WEIGHTS.weights[key] !== 0) {
        expect(Math.sign(EASE_WEIGHTS.weights[key]), key).toBe(EASE_WEIGHT_SIGNS[key]);
      }
    }
  });
});

describe('easeWeightsFromModel', () => {
  it('a calibrated model gives new weights', () => {
    const before = structuredClone(LAUNCH_EASE_WEIGHTS);
    const result = easeWeightsFromModel(model(COEFS), LAUNCH_EASE_WEIGHTS);
    expect(result.version).toBe('calibrated-20281212-abc1234');
    expect(result.intercept).toBe(0.9);
    expect(result.weights).toEqual({
      votes_to_win: -1.3,
      uncontested: 0.6,
      open_seat: 0.25,
      margin: 0.4,
      incumbent_cash: -0.2,
      cash_advantage: -0.25,
      ballot_cost: -0.35,
      deadline_pressure: -0.5,
    });
    const constants = constantsOf(result);
    const launchConstants = constantsOf(LAUNCH_EASE_WEIGHTS);
    expect(constants).toEqual(launchConstants);
    expect(Object.keys(constants)).toHaveLength(11);
    expect(Object.keys(result)).toEqual(Object.keys(LAUNCH_EASE_WEIGHTS));
    expect(Object.keys(result.weights)).toEqual(EASE_WEIGHT_KEYS);
    expect(() => EaseWeightsSchema.parse(result)).not.toThrow();
    expect(LAUNCH_EASE_WEIGHTS).toEqual(before);
  });

  it('a clamped coefficient is kept at 0', () => {
    const result = easeWeightsFromModel(model(withCoef('open_seat', -0)), LAUNCH_EASE_WEIGHTS);
    expect(Object.is(result.weights.open_seat, 0)).toBe(true);
    expect(clampedWeightKeys(result)).toEqual(['open_seat']);
    expect(clampedWeightKeys(LAUNCH_EASE_WEIGHTS)).toEqual([]);
  });

  it('refuses a wrong-signed coefficient', () => {
    expect(refusal(() => easeWeightsFromModel(model(withCoef('open_seat', -0.2))))).toEqual({
      reason: 'coefficient_sign',
      feature: 'open_seat',
    });
    expect(refusal(() => easeWeightsFromModel(model(withCoef('votes_to_win', 0.1))))).toEqual({
      reason: 'coefficient_sign',
      feature: 'votes_to_win',
    });
    expect(refusal(() => easeWeightsFromModel(model(withCoef('cash_advantage', 0.1))))).toEqual({
      reason: 'coefficient_sign',
      feature: 'cash_advantage',
    });
  });

  describe('refuses what is not a sign-fixed Ease fit', () => {
    it('another model', () => {
      expect(refusal(() => easeWeightsFromModel(model(COEFS, { name: 'filing_matcher' })))).toEqual(
        { reason: 'name', feature: null },
      );
    });

    it('features out of order', () => {
      const base = model(COEFS);
      const swapped = [...base.features];
      const margin = swapped[3];
      const open = swapped[2];
      if (margin === undefined || open === undefined) {
        throw new Error('the model has eight features');
      }
      swapped[2] = margin;
      swapped[3] = open;
      expect(refusal(() => easeWeightsFromModel({ ...base, features: swapped }))).toEqual({
        reason: 'features',
        feature: null,
      });
    });

    it('a feature missing', () => {
      const base = model(COEFS);
      expect(
        refusal(() => easeWeightsFromModel({ ...base, features: base.features.slice(0, 7) })),
      ).toEqual({ reason: 'features', feature: null });
    });

    it('a mean other than 0', () => {
      expect(refusal(() => easeWeightsFromModel(withFeature('margin', { mean: 0.5 })))).toEqual({
        reason: 'standardisation',
        feature: 'margin',
      });
    });

    it('a scale other than 1', () => {
      expect(
        refusal(() => easeWeightsFromModel(withFeature('incumbent_cash', { scale: 2 }))),
      ).toEqual({ reason: 'standardisation', feature: 'incumbent_cash' });
    });

    it('a sign other than the launch sign', () => {
      expect(refusal(() => easeWeightsFromModel(withFeature('margin', { sign: 0 })))).toEqual({
        reason: 'sign_mismatch',
        feature: 'margin',
      });
    });
  });

  it('a refusal is a RangeError', () => {
    const run = (): EaseWeights => easeWeightsFromModel(model(COEFS, { name: 'filing_matcher' }));
    expect(run).toThrow(RangeError);
    const error = caught(run);
    expect(error).toBeInstanceOf(RangeError);
    expect(error).toBeInstanceOf(EaseCalibrationError);
    expect(error).toMatchObject({
      reason: 'name',
      feature: null,
      message: 'ease calibration: name',
    });
    const signError = caught(() => easeWeightsFromModel(model(withCoef('open_seat', -0.2))));
    expect(signError).toBeInstanceOf(RangeError);
    expect((signError as Error).message).toBe('ease calibration: coefficient_sign open_seat');
  });

  it('the current weights are copied', () => {
    const current = { ...LAUNCH_EASE_WEIGHTS, margin_cap_pct: 25 };
    expect(easeWeightsFromModel(model(COEFS), current).margin_cap_pct).toBe(25);
  });
});

describe('easeFeatureValues', () => {
  it('features from stored inputs', () => {
    expect(
      easeFeatureValues(
        rows({
          votes_to_win: 10_000,
          uncontested: 0.5,
          open_seat: 1,
          margin_pct: 15,
          incumbent_cash: 999_900,
          cash_advantage: 15_000,
          ballot_cost: 0.25,
          deadline_pressure: 0.5,
          lean: 12,
        }),
        LAUNCH_EASE_WEIGHTS,
      ),
    ).toEqual({
      votes_to_win: 1,
      uncontested: 0.5,
      open_seat: 1,
      margin: 0.5,
      incumbent_cash: 0.6666666666666666,
      cash_advantage: 0.75,
      ballot_cost: 0.25,
      deadline_pressure: 0.5,
    });
  });

  it('a cash advantage above the cap counts as the cap', () => {
    expect(
      easeFeatureValues(rows({ cash_advantage: 30_000 }), LAUNCH_EASE_WEIGHTS).cash_advantage,
    ).toBe(1);
  });

  it('an unknown input is 0', () => {
    const zeros = Object.fromEntries(EASE_WEIGHT_KEYS.map((key) => [key, 0]));
    expect(easeFeatureValues(null, LAUNCH_EASE_WEIGHTS)).toEqual(zeros);
    expect(easeFeatureValues([], LAUNCH_EASE_WEIGHTS)).toEqual(zeros);
    expect(easeFeatureValues(rows({ votes_to_win: 0 }), LAUNCH_EASE_WEIGHTS).votes_to_win).toBe(0);
    const notKnown: EaseInputRow = { ...unknownRow('margin_pct'), value: 15 };
    expect(easeFeatureValues([notKnown], LAUNCH_EASE_WEIGHTS).margin).toBe(0);
    expect(easeFeatureValues([unknownRow('open_seat')], LAUNCH_EASE_WEIGHTS).open_seat).toBe(0);
    const nullValue: EaseInputRow = { ...unknownRow('incumbent_cash'), known: true };
    expect(easeFeatureValues([nullValue], LAUNCH_EASE_WEIGHTS).incumbent_cash).toBe(0);
  });

  it('a lean row changes nothing', () => {
    const base = rows({ votes_to_win: 2_000, open_seat: 1 });
    expect(easeFeatureValues([...base, ...rows({ lean: -30 })], LAUNCH_EASE_WEIGHTS)).toEqual(
      easeFeatureValues(base, LAUNCH_EASE_WEIGHTS),
    );
  });
});

describe('recomputeEase', () => {
  describe('recomputed Ease matches the hand-worked fixtures', () => {
    it.each([
      ['E1', 1.2, 77],
      ['E2', 1.6453313423534521, 84],
      ['E3', -0.16909681234384455, 46],
      ['E4', 2.4347805529783737, 92],
      ['E5', 1.8548686756735648, 86],
      ['E6', -2.6230792572765065, 7],
      ['E7', 0.9, 71],
      ['E8', 0.9, 71],
      ['E9', 1.2, 77],
      ['E10', 0.4605336518254618, 61],
      ['E11', 2.2985016709039443, 91],
    ] as const)('%s', (id, z, ease) => {
      const out = recomputeEase(fixtureRows(id), LAUNCH_EASE_WEIGHTS);
      expect(Math.abs(out.z - z)).toBeLessThan(1e-9);
      expect(out.ease).toBe(ease);
    });
  });

  it('recomputed Ease with calibrated weights', () => {
    const cases = [
      ['E4', 1.5713883807926234, 83],
      ['E3', -0.34111834698136106, 42],
      ['E6', -3.2795482131449623, 4],
      ['E1', 0.9, 71],
    ] as const;
    for (const [id, z, ease] of cases) {
      const out = recomputeEase(fixtureRows(id), CAL);
      expect(Math.abs(out.z - z), id).toBeLessThan(1e-9);
      expect(out.ease, id).toBe(ease);
    }
  });

  it('recompute agrees with scoreOffice', () => {
    const cases = [
      [fixtures.fixtureOfficeE1, fixtures.fixtureNowE1],
      [fixtures.fixtureOfficeE2, fixtures.fixtureNowE2],
      [fixtures.fixtureOfficeE3, fixtures.fixtureNowE3],
      [fixtures.fixtureOfficeE4, fixtures.fixtureNowE4],
      [fixtures.fixtureOfficeE5, fixtures.fixtureNowE5],
      [fixtures.fixtureOfficeE6, fixtures.fixtureNowE6],
      [fixtures.fixtureOfficeE7, fixtures.fixtureNowE7],
      [fixtures.fixtureOfficeE8, fixtures.fixtureNowE8],
      [fixtures.fixtureOfficeE9, fixtures.fixtureNowE9],
      [fixtures.fixtureOfficeE10, fixtures.fixtureNowE10],
      [fixtures.fixtureOfficeE11, fixtures.fixtureNowE11],
    ] as const;
    for (const w of [LAUNCH_EASE_WEIGHTS, CAL]) {
      for (const [office, now] of cases) {
        const scores = scoreOffice(office, w, now);
        expect(scores.easeInputs).not.toBeNull();
        expect(recomputeEase(scores.easeInputs, w).ease).toBe(scores.ease);
      }
    }
  });

  it('recompute reads a stored cash advantage', () => {
    const stored = rows({ votes_to_win: 1_000, cash_advantage: 20_000 });
    // 1.2 + (-0.3) x min(2, 2) / 2
    expect(Math.abs(recomputeEase(stored, LAUNCH_EASE_WEIGHTS).z - 0.9)).toBeLessThan(1e-9);
    // 0.9 + (-0.25) x 1
    expect(Math.abs(recomputeEase(stored, CAL).z - 0.65)).toBeLessThan(1e-9);
  });
});
