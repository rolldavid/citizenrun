import { z } from 'zod';
import easeWeightsFile from './ease-weights.json' with { type: 'json' };

/** A launch version, or a published calibration named after its model version (L-ease-calibration). */
export const EASE_WEIGHTS_VERSION_PATTERN = /^(launch-[0-9]+|calibrated-[0-9]{8}-[0-9a-f]{7})$/;

/** The shape of the Ease weights file (L-scoring-constants); run in tests, never at module load. */
export const EaseWeightsSchema = z
  .object({
    version: z.string().regex(EASE_WEIGHTS_VERSION_PATTERN),
    intercept: z.number(),
    weights: z
      .object({
        votes_to_win: z.number(),
        uncontested: z.number(),
        open_seat: z.number(),
        margin: z.number(),
        incumbent_cash: z.number(),
        cash_advantage: z.number(),
        ballot_cost: z.number(),
        deadline_pressure: z.number(),
      })
      .strict(),
    votes_neutral_log10: z.number(),
    margin_cap_pct: z.number(),
    cash_log10_cap: z.number(),
    cash_advantage_cap: z.number(),
    signatures_scale: z.number(),
    fee_dollars_scale: z.number(),
    pressure_high_under_days: z.number(),
    pressure_mid_under_days: z.number(),
    pressure_high: z.number(),
    pressure_mid: z.number(),
    entrenched_min_years: z.number(),
  })
  .strict();

export type EaseWeights = z.infer<typeof EaseWeightsSchema>;

/** The published Ease weights (L-scoring-constants). */
export const EASE_WEIGHTS: EaseWeights = easeWeightsFile;
