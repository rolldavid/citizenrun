import type { EaseWeights } from '../scoring/ease-weights.ts';

/**
 * The launch Ease weights (launch-2), frozen: the weights the hand-worked Ease fixtures use
 * (L-ease-calibration). Written out, never imported from the weights file, so it does not move
 * when a calibration is published.
 */
export const LAUNCH_EASE_WEIGHTS: EaseWeights = Object.freeze({
  version: 'launch-2',
  intercept: 1.2,
  weights: Object.freeze({
    votes_to_win: -1.1,
    uncontested: 0.8,
    open_seat: 0.7,
    margin: 0.5,
    incumbent_cash: -0.4,
    cash_advantage: -0.3,
    ballot_cost: -0.5,
    deadline_pressure: -0.6,
  }),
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
});
