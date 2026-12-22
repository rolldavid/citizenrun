import { describe, expect, it } from 'vitest';
import { FEED_RANKER_INPUTS } from '../feed/ranker.ts';
import {
  GbdtModelFileSchema,
  MODEL_MAX_BYTES,
  expectedModel,
  validateModel,
} from '../model-file.ts';
import type { ExpectedModel, GbdtNode } from '../model-file.ts';
import { TRAINED_SIZE, makeSyntheticFeedRanker, makeSyntheticGbdt } from './synthetic-gbdt.ts';
import type { SyntheticGbdtOptions } from './synthetic-gbdt.ts';

const VERSIONS = { engage: '20270316-aaaaaaa', deep: '20270316-bbbbbbb', hide: '20270316-ccccccc' };
const NAMES = ['feed_engage', 'feed_deep', 'feed_hide'] as const;

/** L-gbdt-format's required keys, in order. */
const HEADER_KEYS = [
  'format',
  'name',
  'version',
  'lightgbm_version',
  'objective',
  'sigmoid',
  'quantile_alpha',
  'num_tree_per_iteration',
  'average_output',
  'feature_names',
  'categories',
  'trees',
];

function feedExpected(): ExpectedModel {
  const expected = expectedModel('feed_engage');
  if (expected === null) {
    throw new Error('feed_engage has no expected inputs.');
  }
  return expected;
}

function feedOptions(overrides: Partial<SyntheticGbdtOptions> = {}): SyntheticGbdtOptions {
  return {
    name: 'feed_engage',
    version: '20270316-aaaaaaa',
    featureNames: FEED_RANKER_INPUTS,
    categories: feedExpected().categories,
    objective: 'binary',
    trees: 3,
    leaves: 4,
    seed: 1,
    ...overrides,
  };
}

function bytesOf(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** The number of leaves and the depth (splits on the longest path) of a tree. */
function shape(node: GbdtNode): { leaves: number; depth: number } {
  if ('leaf_value' in node) {
    return { leaves: 1, depth: 0 };
  }
  const left = shape(node.left_child);
  const right = shape(node.right_child);
  return { leaves: left.leaves + right.leaves, depth: 1 + Math.max(left.depth, right.depth) };
}

const ranker = makeSyntheticFeedRanker(VERSIONS);

describe('makeSyntheticGbdt', () => {
  it('a synthetic feed ranker passes validation', () => {
    for (const name of NAMES) {
      const files = ranker[name];
      const expected = expectedModel(name);
      expect(expected).not.toBeNull();
      if (expected === null) {
        return;
      }
      expect(validateModel(files.modelJson, files.metricsJson, files.parityJson, expected)).toBe(
        null,
      );
      expect(GbdtModelFileSchema.safeParse(JSON.parse(files.modelJson)).success).toBe(true);
    }
  });

  it('trained size', () => {
    expect(TRAINED_SIZE).toEqual({ trees: 300, leaves: 31 });
    for (const name of NAMES) {
      const files = ranker[name];
      expect(files.model.trees).toHaveLength(300);
      for (const tree of files.model.trees) {
        expect(shape(tree)).toEqual({ leaves: 31, depth: 5 });
      }
      const bytes = bytesOf(files.modelJson);
      expect(bytes).toBeGreaterThan(1_000_000);
      expect(bytes).toBeLessThan(MODEL_MAX_BYTES);
    }
  });

  it('the same seed gives the same model', () => {
    const options = feedOptions({ trees: 20, leaves: 31, seed: 20261115 });
    const first = makeSyntheticGbdt(options);
    const second = makeSyntheticGbdt(options);
    const third = makeSyntheticGbdt({ ...options, seed: options.seed + 1 });
    expect(second.modelJson).toBe(first.modelJson);
    expect(second.parityJson).toBe(first.parityJson);
    expect(third.modelJson).not.toBe(first.modelJson);
    expect(third.parityJson).not.toBe(first.parityJson);
  });

  it('the three feed models differ', () => {
    const engage = JSON.stringify(ranker.feed_engage.model.trees);
    const deep = JSON.stringify(ranker.feed_deep.model.trees);
    const hide = JSON.stringify(ranker.feed_hide.model.trees);
    expect(new Set([engage, deep, hide]).size).toBe(3);
  });

  it('header keys follow the format', () => {
    const model = ranker.feed_engage.model;
    expect(Object.keys(model)).toEqual(HEADER_KEYS);
    expect(Object.keys(JSON.parse(ranker.feed_engage.modelJson) as object)).toEqual(HEADER_KEYS);
    expect(Object.keys(model.categories)).toEqual([
      'card_type',
      'office_level',
      'item_issue',
      'platform',
    ]);
    const inputOrder = Object.keys(model.categories).map((key) =>
      (FEED_RANKER_INPUTS as readonly string[]).indexOf(key),
    );
    expect([...inputOrder].sort((a, b) => a - b)).toEqual(inputOrder);
    expect(model).toMatchObject({
      format: 'gbdt-v1',
      lightgbm_version: '4.7.0',
      objective: 'binary sigmoid:1',
      sigmoid: 1,
      quantile_alpha: null,
      num_tree_per_iteration: 1,
      average_output: false,
    });
    expect(ranker.feed_engage.metrics).toMatchObject({
      format: 'metrics-v1',
      fixture: 'synthetic',
    });
  });

  it('parity rows reach every edge', () => {
    const rows = ranker.feed_engage.parity.rows;
    expect(rows).toHaveLength(200);
    const edges = rows.slice(140);
    const cardTypes = edges.map((row) => row.features.card_type);
    expect(cardTypes).toContain(-1);
    expect(cardTypes).toContain(14);
    expect(cardTypes).toContain(1.5);
    expect(edges.some((row) => !Object.hasOwn(row.features, 'card_type'))).toBe(true);
    expect(edges.some((row) => row.features.term_r === 0)).toBe(true);
    // Each edge row is a copy of a drawn row with one feature changed or removed.
    for (let k = 140; k < 200; k += 1) {
      const base = rows[k - 140]?.features ?? {};
      const edge = rows[k]?.features ?? {};
      const changed = new Set([...Object.keys(base), ...Object.keys(edge)]);
      const differing = [...changed].filter((key) => base[key] !== edge[key]);
      expect(differing.length).toBeLessThanOrEqual(1);
    }
  });

  it('objectives', () => {
    const regression = makeSyntheticGbdt(feedOptions({ objective: 'regression' }));
    expect(regression.model.objective).toBe('regression');
    expect(regression.model.sigmoid).toBeNull();
    for (const row of regression.parity.rows) {
      expect(row.prediction).toBe(row.raw);
    }
    const quantile = makeSyntheticGbdt(feedOptions({ objective: 'quantile', quantileAlpha: 0.9 }));
    expect(quantile.model.objective).toBe('quantile');
    expect(quantile.model.quantile_alpha).toBe(0.9);
    expect(quantile.model.sigmoid).toBeNull();
    expect(() => makeSyntheticGbdt(feedOptions({ objective: 'quantile' }))).toThrow(RangeError);
    expect(() =>
      makeSyntheticGbdt(feedOptions({ objective: 'binary', quantileAlpha: 0.5 })),
    ).toThrow(RangeError);
  });

  it('sizes beyond the caps are built and refused by validation', () => {
    const expected = feedExpected();
    for (const size of [
      { trees: 2001, leaves: 2 },
      { trees: 1, leaves: 1025 },
    ]) {
      const files = makeSyntheticGbdt(feedOptions(size));
      expect(files.model.trees).toHaveLength(size.trees);
      expect(validateModel(files.modelJson, files.metricsJson, files.parityJson, expected)).toBe(
        'bad_format',
      );
    }
    const wide = makeSyntheticGbdt(feedOptions({ trees: 1, leaves: 1025 }));
    const [tree] = wide.model.trees;
    expect(tree === undefined ? null : shape(tree)).toEqual({ leaves: 1025, depth: 11 });
  });

  it('bad options are refused', () => {
    const bad: Partial<SyntheticGbdtOptions>[] = [
      { version: '2027-03-16' },
      { name: 'Feed' },
      { trees: 0 },
      { leaves: 1.5 },
      { categories: { nope: ['a'] } },
      { featureNames: [] },
      { trees: 5001 },
      { leaves: 4097 },
    ];
    for (const overrides of bad) {
      expect(() => makeSyntheticGbdt(feedOptions(overrides)), JSON.stringify(overrides)).toThrow(
        RangeError,
      );
    }
  });
});
