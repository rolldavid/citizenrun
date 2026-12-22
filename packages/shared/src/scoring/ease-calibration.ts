import type { LinearModelFile } from '../model-file.ts';
import { EASE_MAX } from './ease.ts';
import type { EaseInputKey, EaseInputRow } from './ease-inputs.ts';
import { EASE_WEIGHTS, EaseWeightsSchema, type EaseWeights } from './ease-weights.ts';

/** The model whose coefficients become the published Ease weights (L-ease-calibration). */
export const EASE_CALIBRATION_MODEL = 'ease_calibration'; // L-ease-calibration

/** The keys of the weights, in file order (L-ease-calibration, D-949). */
export const EASE_WEIGHT_KEYS = [
  'votes_to_win',
  'uncontested',
  'open_seat',
  'margin',
  'incumbent_cash',
  'cash_advantage',
  'ballot_cost',
  'deadline_pressure',
] as const;
export type EaseWeightKey = (typeof EASE_WEIGHT_KEYS)[number];

/** The fixed signs of the launch weights; never read from the weights file, whose calibrated weights may hold a 0 (L-ease-calibration, D-290). */
export const EASE_WEIGHT_SIGNS: Readonly<Record<EaseWeightKey, 1 | -1>> = Object.freeze({
  votes_to_win: -1,
  uncontested: 1,
  open_seat: 1,
  margin: 1,
  incumbent_cash: -1,
  cash_advantage: -1,
  ballot_cost: -1,
  deadline_pressure: -1,
});

export type EaseCalibrationErrorReason =
  'name' | 'features' | 'standardisation' | 'sign_mismatch' | 'coefficient_sign';

/** A model that is not a sign-fixed Ease calibration (L-ease-calibration). The message names the reason and the feature only. */
export class EaseCalibrationError extends RangeError {
  readonly reason: EaseCalibrationErrorReason;
  readonly feature: EaseWeightKey | null;

  constructor(reason: EaseCalibrationErrorReason, feature: EaseWeightKey | null = null) {
    super(`ease calibration: ${reason}${feature === null ? '' : ` ${feature}`}`);
    this.name = 'EaseCalibrationError';
    this.reason = reason;
    this.feature = feature;
  }
}

/** The stored row each feature reads (L-ease-inputs); lean and turnout are never read. */
const ROW_KEY: Readonly<Record<EaseWeightKey, EaseInputKey>> = Object.freeze({
  votes_to_win: 'votes_to_win',
  uncontested: 'uncontested',
  open_seat: 'open_seat',
  margin: 'margin_pct',
  incumbent_cash: 'incumbent_cash',
  cash_advantage: 'cash_advantage',
  ballot_cost: 'ballot_cost',
  deadline_pressure: 'deadline_pressure',
});

const CENTS_PER_DOLLAR = 100;
/** The cash_advantage value is a ratio in basis points (L-ease, D-949). */
const BASIS_POINTS = 10_000;
/** Ease is rounded half up, as ease() rounds it (L-ease). */
const ROUND_HALF = 0.5;

type ModelFeature = LinearModelFile['features'][number];

/** New published weights from a sign-fixed ease_calibration model (L-ease-calibration); throws EaseCalibrationError, a RangeError. */
export function easeWeightsFromModel(
  model: LinearModelFile,
  current: EaseWeights = EASE_WEIGHTS,
): EaseWeights {
  if (model.name !== EASE_CALIBRATION_MODEL) {
    throw new EaseCalibrationError('name');
  }
  if (
    model.features.length !== EASE_WEIGHT_KEYS.length ||
    EASE_WEIGHT_KEYS.some((key, index) => model.features[index]?.name !== key)
  ) {
    throw new EaseCalibrationError('features');
  }
  // The feature names equal EASE_WEIGHT_KEYS in order, so each index names its key.
  const keyed: { key: EaseWeightKey; feature: ModelFeature }[] = [];
  model.features.forEach((feature, index) => {
    const key = EASE_WEIGHT_KEYS[index];
    if (key !== undefined) {
      keyed.push({ key, feature });
    }
  });
  for (const { key, feature } of keyed) {
    if (feature.mean !== 0 || feature.scale !== 1) {
      throw new EaseCalibrationError('standardisation', key);
    }
  }
  for (const { key, feature } of keyed) {
    if (feature.sign !== EASE_WEIGHT_SIGNS[key]) {
      throw new EaseCalibrationError('sign_mismatch', key);
    }
  }
  for (const { key, feature } of keyed) {
    const sign = EASE_WEIGHT_SIGNS[key];
    if ((sign === 1 && feature.coef < 0) || (sign === -1 && feature.coef > 0)) {
      throw new EaseCalibrationError('coefficient_sign', key);
    }
  }
  const weights: Record<string, number> = {};
  for (const { key, feature } of keyed) {
    // Adding 0 turns a clamped -0 into 0.
    weights[key] = feature.coef + 0;
  }
  // Spreading current and assigning its own keys keeps the file's key order.
  const result = {
    ...current,
    version: `calibrated-${model.version}`,
    intercept: model.intercept,
    weights,
  };
  return EaseWeightsSchema.parse(result);
}

/** The weights that are exactly 0, in EASE_WEIGHT_KEYS order. */
export function clampedWeightKeys(weights: EaseWeights): EaseWeightKey[] {
  return EASE_WEIGHT_KEYS.filter((key) => weights.weights[key] === 0);
}

/** The eight calibration features of a stored ease_inputs array (ML-train-ease); an unknown input is 0; null rows give eight 0s. */
export function easeFeatureValues(
  rows: readonly EaseInputRow[] | null,
  weights: EaseWeights,
): Record<EaseWeightKey, number> {
  const byKey = new Map<EaseInputKey, EaseInputRow>();
  for (const row of rows ?? []) {
    byKey.set(row.key, row);
  }
  const known = (key: EaseWeightKey): number | null => {
    const row = byKey.get(ROW_KEY[key]);
    if (row?.known !== true || typeof row.value !== 'number' || !Number.isFinite(row.value)) {
      return null;
    }
    return row.value;
  };
  const votes = known('votes_to_win');
  const margin = known('margin');
  const cash = known('incumbent_cash');
  const advantage = known('cash_advantage');
  return {
    votes_to_win: votes !== null && votes > 0 ? Math.log10(votes) - weights.votes_neutral_log10 : 0,
    uncontested: known('uncontested') ?? 0,
    open_seat: known('open_seat') ?? 0,
    margin:
      margin === null ? 0 : 1 - Math.min(margin, weights.margin_cap_pct) / weights.margin_cap_pct,
    incumbent_cash:
      cash === null
        ? 0
        : Math.min(Math.log10(1 + cash / CENTS_PER_DOLLAR) / weights.cash_log10_cap, 1),
    cash_advantage:
      advantage === null
        ? 0
        : Math.min(advantage / BASIS_POINTS, weights.cash_advantage_cap) /
          weights.cash_advantage_cap,
    ballot_cost: known('ballot_cost') ?? 0,
    deadline_pressure: known('deadline_pressure') ?? 0,
  };
}

/** Ease from stored inputs and the given weights: z = intercept + Σ weight × feature; Ease is rounded as ease() rounds it. Each row's stored contribution is not read. */
export function recomputeEase(
  rows: readonly EaseInputRow[] | null,
  weights: EaseWeights,
): { z: number; ease: number } {
  const x = easeFeatureValues(rows, weights);
  let z = weights.intercept;
  for (const key of EASE_WEIGHT_KEYS) {
    z += weights.weights[key] * x[key];
  }
  return { z, ease: Math.floor(EASE_MAX / (1 + Math.exp(-z)) + ROUND_HALF) };
}
