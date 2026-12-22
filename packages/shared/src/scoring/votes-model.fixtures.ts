import type { GbdtModelFile, GbdtNode } from '../model-file.ts';
import { compileVotesModels } from './votes-model-compile.ts';
import {
  VOTES_MODEL_ALPHAS,
  VOTES_MODEL_CODES,
  VOTES_MODEL_FEATURES,
  VOTES_MODEL_NAMES,
  type CompiledVotesModels,
  type VotesModelSlot,
} from './votes-model.ts';

// Test fixtures only: hand-built votes models, never imported by production code.

/** A valid GbdtModelFile for a slot: VOTES_MODEL_FEATURES, the VOTES_MODEL_CODES lists, the slot's name, objective and alpha. */
export function votesModelFile(
  slot: VotesModelSlot,
  trees: readonly GbdtNode[],
  version = '20270301-0000000',
): GbdtModelFile {
  const alpha = VOTES_MODEL_ALPHAS[slot];
  return {
    format: 'gbdt-v1',
    name: VOTES_MODEL_NAMES[slot],
    version,
    lightgbm_version: '4.7.0',
    objective: alpha === null ? 'regression' : 'quantile',
    sigmoid: null,
    quantile_alpha: alpha,
    num_tree_per_iteration: 1,
    average_output: false,
    feature_names: [...VOTES_MODEL_FEATURES],
    categories: {
      office_type: [...VOTES_MODEL_CODES.office_type],
      state: [...VOTES_MODEL_CODES.state],
      turnout_class: [...VOTES_MODEL_CODES.turnout_class],
    },
    trees: [...trees],
  };
}

/** Three compiled single-leaf models: each prediction is its leaf value for every input. */
export function leafVotesModels(point: number, q10: number, q90: number): CompiledVotesModels {
  return compileVotesModels({
    point: votesModelFile('point', [{ leaf_value: point }]),
    q10: votesModelFile('q10', [{ leaf_value: q10 }]),
    q90: votesModelFile('q90', [{ leaf_value: q90 }]),
  });
}
