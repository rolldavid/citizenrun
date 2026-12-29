import { STATE_CODES } from '../constants/geo.ts';
import { featureVector, predict } from '../gbdt.ts';
import type { CompiledGbdt, FeatureValue } from '../gbdt.ts';
import { VOTES_ESTIMATE_HALF_PCT, VOTES_MARGIN_PCT } from './turnout.ts';
import type { TurnoutClass } from './turnout-class.ts';
// Type-only: votes.ts imports this file's values, so no runtime cycle exists.
import type { ScoringResult } from './votes.ts';

// This file never imports model-file.ts: model-file.ts reads the two constants below while it
// loads, so compileVotesModels, which parses with its schema, lives in votes-model-compile.ts.

/** L-votes-model: the five inputs, in order. */
export const VOTES_MODEL_FEATURES = [
  'office_type',
  'state',
  'turnout_class',
  'log10_electorate',
  'contested_last',
] as const;
export type VotesModelFeature = (typeof VOTES_MODEL_FEATURES)[number];

/**
 * L-votes-model: the office type ids of the office types data file, in byte order. A value's index
 * is its code, so a new office type shifts the codes and needs a retrain.
 */
const OFFICE_TYPE_CODES: readonly string[] = Object.freeze([
  'attorney-general',
  'board-of-review',
  'city-council',
  'city-officer',
  'community-college-board',
  'coop-board',
  'county-assessor',
  'county-clerk',
  'county-commission',
  'county-executive',
  'county-row-other',
  'county-treasurer',
  'district-attorney',
  'fire-district-board',
  'governor',
  'hospital-district-board',
  'insurance-commissioner',
  'justice-of-the-peace',
  'labor-commissioner',
  'mayor',
  'oil-gas-land-commission',
  'party-committee',
  'party-precinct-committee',
  'pension-board',
  'public-power-board',
  'school-board',
  'school-superintendent',
  'secretary-of-state',
  'sheriff',
  'soil-water-conservation-board',
  'special-district-other',
  'state-appellate-judge',
  'state-education-board',
  'state-house',
  'state-senate',
  'state-treasurer',
  'statewide-executive-other',
  'township-board',
  'township-officer',
  'transit-board',
  'trial-judge',
  'university-regent',
  'us-house',
  'us-president',
  'us-senate',
  'us-vice-president',
  'utility-commission',
  'water-district-board',
]);

/** L-votes-model: the nine turnout classes, in the order of the TurnoutClass union. */
const TURNOUT_CLASS_CODES = Object.freeze([
  'presidential_general',
  'midterm_general',
  'odd_year_general',
  'primary',
  'standalone_local',
  'odd_year_statewide',
  'spring_local',
  'spring_with_presidential_primary',
  'runoff',
] as const satisfies readonly TurnoutClass[]);

/** L-votes-model: the categories of the three categorical inputs; a value's index is its code. */
export const VOTES_MODEL_CODES: {
  readonly office_type: readonly string[];
  readonly state: readonly string[];
  readonly turnout_class: readonly TurnoutClass[];
} = Object.freeze({
  office_type: OFFICE_TYPE_CODES,
  // A sorted copy: STATE_CODES keeps the migration's order.
  state: Object.freeze([...STATE_CODES].sort()),
  turnout_class: TURNOUT_CLASS_CODES,
});

/** L-votes-model: the model name of each slot. */
export const VOTES_MODEL_NAMES = {
  point: 'votes_share',
  q10: 'votes_share_q10',
  q90: 'votes_share_q90',
} as const;

/** L-votes-model, D-289: the quantile of each slot; the point model is a regression. */
export const VOTES_MODEL_ALPHAS = { point: null, q10: 0.1, q90: 0.9 } as const;

export type VotesModelSlot = keyof typeof VOTES_MODEL_NAMES;

/** The three votes models compiled for L-gbdt-eval. */
export type CompiledVotesModels = { point: CompiledGbdt; q10: CompiledGbdt; q90: CompiledGbdt };

/** What L-votes-to-win rule 8 needs: the models with the office's type and state. */
export type VotesModelContext = {
  models: CompiledVotesModels;
  officeTypeId: string;
  state: string;
};

export type VotesModelErrorReason = 'parse' | 'name' | 'objective' | 'features';

/** A stored model that cannot serve its slot; the message holds no part of the model file. */
export class VotesModelError extends RangeError {
  readonly reason: VotesModelErrorReason;
  readonly slot: VotesModelSlot;

  constructor(reason: VotesModelErrorReason, slot: VotesModelSlot) {
    super(`votes model ${slot}: ${reason}`);
    this.name = 'VotesModelError';
    this.reason = reason;
    this.slot = slot;
  }
}

/** The two percent factors of `scaled` (L-votes-model). */
const PCT_OF_PCT = 100 * 100;

export type VotesModelFeatureInput = {
  officeTypeId: string;
  state: string;
  turnoutClass: TurnoutClass;
  base: number;
  contestedLast: boolean | null;
};

/** The five inputs of L-votes-model, keyed by feature name in VOTES_MODEL_FEATURES order. */
export function votesModelFeatures(
  input: VotesModelFeatureInput,
): Readonly<Record<string, FeatureValue>> {
  return {
    office_type: input.officeTypeId,
    state: input.state,
    turnout_class: input.turnoutClass,
    log10_electorate: Math.log10(input.base),
    contested_last: input.contestedLast,
  };
}

export type VotesModelEstimate = {
  votesToWin: number;
  votesLow: number;
  votesHigh: number;
  votesEstimated: true;
};

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(Math.max(x, lo), hi);
}

/** L-votes-model's figures for an estimate base above 0 (D-289). */
export function votesModelEstimate(
  models: CompiledVotesModels,
  base: number,
  features: Readonly<Record<string, FeatureValue>>,
): VotesModelEstimate {
  if (!Number.isFinite(base) || base <= 0) {
    throw new RangeError('votes model base');
  }
  const share = (model: CompiledGbdt): number =>
    clamp(predict(model, featureVector(model, features)), 0, 1);
  // The half and the margin as integer percents, evaluated in this order (L-votes-model).
  const scaled = (s: number): number =>
    Math.ceil((base * s * VOTES_ESTIMATE_HALF_PCT * VOTES_MARGIN_PCT) / PCT_OF_PCT);
  const votesToWin = scaled(share(models.point));
  return {
    votesToWin,
    // The quantile models may cross (D-289): the range always holds the point.
    votesLow: Math.min(scaled(share(models.q10)), votesToWin),
    votesHigh: Math.max(scaled(share(models.q90)), votesToWin),
    votesEstimated: true,
  };
}

/**
 * `hadOpponent` of the office's newest results (every kind) dated before `beforeDate`, keeping only
 * the certified ones when any is: true or false when they all agree, null when they differ, one is
 * null, or there is no earlier result. The trainer applies the same rule to its export lines.
 */
export function contestedLast(
  results: readonly ScoringResult[],
  beforeDate: string,
): boolean | null {
  const earlier = results.filter((r) => r.electionDate < beforeDate);
  let newest: string | null = null;
  for (const r of earlier) {
    if (newest === null || r.electionDate > newest) {
      newest = r.electionDate;
    }
  }
  if (newest === null) {
    return null;
  }
  const latest = earlier.filter((r) => r.electionDate === newest);
  const kept = latest.some((r) => r.certified) ? latest.filter((r) => r.certified) : latest;
  if (kept.every((r) => r.hadOpponent === true)) {
    return true;
  }
  if (kept.every((r) => r.hadOpponent === false)) {
    return false;
  }
  return null;
}
