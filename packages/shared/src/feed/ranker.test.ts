import { describe, expect, it } from 'vitest';
import { compileGbdt, type CompiledGbdt } from '../gbdt.ts';
import type { GbdtModelFile, GbdtNode } from '../model-file.ts';
import { FEED_FEATURE_NAMES } from './features.ts';
import { FEED_RANKER_INPUTS, rankerScore } from './ranker.ts';

const PLACEMENT_ONLY = ['term_d', 'greedy_rank', 'position', 'explore', 'reason'];

/** A regression model over the ranker's inputs with the one tree `tree`. */
function model(name: string, tree: GbdtNode): CompiledGbdt {
  const file: GbdtModelFile = {
    format: 'gbdt-v1',
    name,
    version: '20270101-0000000',
    lightgbm_version: '4.7.0',
    objective: 'regression',
    sigmoid: null,
    quantile_alpha: null,
    num_tree_per_iteration: 1,
    average_output: false,
    feature_names: [...FEED_RANKER_INPUTS],
    categories: {},
    trees: [tree],
  };
  return compileGbdt(file);
}

function leafModel(name: string, value: number): CompiledGbdt {
  return model(name, { leaf_value: value });
}

describe('the feed ranker', () => {
  it('the ranker inputs', () => {
    expect(FEED_RANKER_INPUTS).toHaveLength(30);
    expect(FEED_RANKER_INPUTS).toEqual(
      FEED_FEATURE_NAMES.filter((name) => !PLACEMENT_ONLY.includes(name)),
    );
    for (const name of PLACEMENT_ONLY) {
      expect(FEED_RANKER_INPUTS).not.toContain(name);
    }
  });

  it('the worked scores', () => {
    const first = {
      engage: leafModel('feed_engage', 0.3),
      deep: leafModel('feed_deep', 0.05),
      hide: leafModel('feed_hide', 0.02),
    };
    expect(Math.abs(rankerScore(first, {}) - 0.38)).toBeLessThanOrEqual(1e-12);
    const second = {
      engage: leafModel('feed_engage', 0.1),
      deep: leafModel('feed_deep', 0),
      hide: leafModel('feed_hide', 0.1),
    };
    expect(Math.abs(rankerScore(second, {}) - -0.5)).toBeLessThanOrEqual(1e-12);
  });

  it('features reach the model by name', () => {
    const engage = model('feed_engage', {
      split_feature: FEED_RANKER_INPUTS.indexOf('card_type'),
      decision_type: '<=',
      threshold: 4.5,
      default_left: false,
      missing_type: 'None',
      left_child: { leaf_value: 0.2 },
      right_child: { leaf_value: 0.9 },
    });
    const ranker = { engage, deep: leafModel('feed_deep', 0), hide: leafModel('feed_hide', 0) };
    expect(rankerScore(ranker, { card_type: 3 })).toBe(0.2);
    expect(rankerScore(ranker, { card_type: 5 })).toBe(0.9);
    expect(rankerScore(ranker, {})).toBe(0.2);
  });
});
