import { FEATURE_CODES, FEED_RANKER_INPUTS } from '@citizenrun/shared';
import type { GbdtModelFile } from '@citizenrun/shared';

// Fixture models for tests (L-gbdt-format, L-model-parity): a hand-built gbdt-v1 feed model with
// its parity rows and metrics, named as fixtures. The values were worked by hand in float64.

/** A JSON value, as model_versions.metrics stores it. */
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** The index of `feature` in FEED_RANKER_INPUTS; throws when the ranker has no such input. */
function rankerInputIndex(feature: string): number {
  const index = FEED_RANKER_INPUTS.findIndex((input) => input === feature);
  if (index === -1) {
    throw new Error(`The feed ranker has no input ${feature}.`);
  }
  return index;
}

/** A valid gbdt-v1 feed model: tree 0 splits term_r <= 0.5 (missing NaN, default left) into 0.1 and -0.2; tree 1 splits card_type == [3] (default_left false, missing_type NaN) into 0.05 and 0. */
export function feedModelFixture(
  name: 'feed_engage' | 'feed_deep' | 'feed_hide',
  version: string,
): GbdtModelFile {
  return {
    format: 'gbdt-v1',
    name,
    version,
    lightgbm_version: '4.7.0',
    objective: 'binary sigmoid:1',
    sigmoid: 1,
    quantile_alpha: null,
    num_tree_per_iteration: 1,
    average_output: false,
    feature_names: [...FEED_RANKER_INPUTS],
    categories: {
      card_type: [...FEATURE_CODES.card_type],
      office_level: [...FEATURE_CODES.office_level],
      item_issue: [...FEATURE_CODES.item_issue],
      platform: [...FEATURE_CODES.platform],
    },
    trees: [
      {
        split_feature: rankerInputIndex('term_r'),
        decision_type: '<=',
        threshold: 0.5,
        default_left: true,
        missing_type: 'NaN',
        left_child: { leaf_value: 0.1 },
        right_child: { leaf_value: -0.2 },
      },
      {
        split_feature: rankerInputIndex('card_type'),
        decision_type: '==',
        threshold: [3],
        default_left: false,
        missing_type: 'NaN',
        left_child: { leaf_value: 0.05 },
        right_child: { leaf_value: 0 },
      },
    ],
  };
}

/** The parity file of L-model-parity, as a local test type. */
export type ParityFixture = {
  format: 'parity-v1';
  model: { name: string; version: string };
  rows: { features: Record<string, number>; raw: number; prediction: number }[];
};

/** The four hand-worked rows of feedModelFixture, in tree order. */
const PARITY_ROWS_FIXTURE: readonly {
  features: Readonly<Record<string, number>>;
  raw: number;
  prediction: number;
}[] = [
  {
    features: { term_r: 0.25, card_type: 3 },
    raw: 0.15000000000000002,
    prediction: 0.5374298453437496,
  },
  {
    features: { term_r: 0.75, card_type: 3 },
    raw: -0.15000000000000002,
    prediction: 0.46257015465625045,
  },
  { features: { term_r: 0.25, card_type: 0 }, raw: 0.1, prediction: 0.52497918747894 },
  // Both missing: NaN goes left at tree 0 and right at tree 1.
  { features: {}, raw: 0.1, prediction: 0.52497918747894 },
];

/** How many times each of the four rows repeats: 50 of each, 200 rows. */
const PARITY_REPEATS = 50;

/** Its 200 parity rows: 50 each of four rows with hand-worked values. */
export function feedParityFixture(name: string, version: string): ParityFixture {
  return {
    format: 'parity-v1',
    model: { name, version },
    rows: PARITY_ROWS_FIXTURE.flatMap((row) =>
      Array.from({ length: PARITY_REPEATS }, () => ({
        features: { ...row.features },
        raw: row.raw,
        prediction: row.prediction,
      })),
    ),
  };
}

/** The metrics file a trained model ships with, as the training package writes it. */
export function metricsFixture(name: string, version: string): Record<string, JsonValue> {
  return {
    format: 'metrics-v1',
    name,
    version,
    lightgbm_version: '4.7.0',
    eval: { valid_auc: 0.61 },
    gate: { data_gate: false },
  };
}
