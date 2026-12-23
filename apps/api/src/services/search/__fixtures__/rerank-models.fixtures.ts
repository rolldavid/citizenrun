import { FEATURE_CODES, SEARCH_RERANK_FEATURES, SEARCH_RERANK_MODEL } from '@citizenrun/shared';
import type { GbdtModelFile } from '@citizenrun/shared';

// TEST-search: search re-rank models of the tests, written by hand. Fixture data, not trained
// models.

type GbdtNode = GbdtModelFile['trees'][number];

export const RERANK_FIXTURE_VERSION = '20270301-000000a';

// The last leaf's rank: ranks 0 to 49 each have a leaf of their own, inside the tree depth cap.
const LAST_RANK = 49;

function rankNode(rank: number): GbdtNode {
  if (rank === LAST_RANK) {
    return { leaf_value: LAST_RANK / 100 };
  }
  return {
    split_feature: 0,
    decision_type: '<=',
    threshold: rank + 0.5,
    default_left: true,
    missing_type: 'NaN',
    left_child: { leaf_value: rank / 100 },
    right_child: rankNode(rank + 1),
  };
}

/** A search_rerank model whose score rises with rules_rank, so it reverses each group's rules order. */
export function reverseRankModel(version: string = RERANK_FIXTURE_VERSION): GbdtModelFile {
  return {
    format: 'gbdt-v1',
    name: SEARCH_RERANK_MODEL,
    version,
    lightgbm_version: '4.7.0',
    objective: 'binary sigmoid:1',
    sigmoid: 1,
    quantile_alpha: null,
    num_tree_per_iteration: 1,
    average_output: false,
    feature_names: [...SEARCH_RERANK_FEATURES],
    categories: { office_level: [...FEATURE_CODES.office_level] },
    trees: [rankNode(0)],
  };
}

/** The same model with feature 7 named "asked", which the cache must refuse. */
export function wrongFeaturesModel(version: string = RERANK_FIXTURE_VERSION): unknown {
  const model = reverseRankModel(version);
  return {
    ...model,
    feature_names: model.feature_names.map((name, index) => (index === 7 ? 'asked' : name)),
  };
}
