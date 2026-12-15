import { describe, expect, it } from 'vitest';
import tiny from './gbdt/__fixtures__/tiny.json' with { type: 'json' };
import { compileGbdt, featureVector, predict, predictRaw, type FeatureValue } from './gbdt.ts';
import { GbdtModelFileSchema, type GbdtModelFile, type GbdtNode } from './model-file.ts';

const TOLERANCE = 1e-12;

/** A fresh, parsed copy of the hand-built fixture. */
function tinyModel(): GbdtModelFile {
  return GbdtModelFileSchema.parse(structuredClone(tiny));
}

type Row = {
  id: string;
  values: Record<string, FeatureValue>;
  raw: number;
  predict: number;
};

// L-gbdt-eval's table, rows G1 to G8.
const ROWS: readonly Row[] = [
  {
    id: 'G1',
    values: { x_num: 0.2, x_zero: 0.5, x_cat: 'post' },
    raw: 0.17,
    predict: 0.542397940774351,
  },
  {
    id: 'G2',
    values: { x_num: null, x_zero: 0, x_cat: 'post' },
    raw: 0.07,
    predict: 0.5174928576663897,
  },
  {
    id: 'G3',
    values: { x_num: 0.9, x_zero: 2, x_cat: 'run_against' },
    raw: 0.27,
    predict: 0.5670929049654543,
  },
  {
    id: 'G4',
    values: { x_num: 0.9, x_zero: null, x_cat: 'not_a_type' },
    raw: -0.23,
    predict: 0.44275214540144436,
  },
  {
    id: 'G5',
    values: { x_num: 0.5, x_zero: 1e-36, x_cat: 'deadline' },
    raw: 0.07,
    predict: 0.5174928576663897,
  },
  {
    id: 'G6',
    values: { x_num: 1, x_zero: 1, x_cat: -1 },
    raw: -0.13000000000000003,
    predict: 0.4675456936126812,
  },
  {
    id: 'G7',
    values: { x_num: 3, x_zero: -0.5, x_cat: 2.7 },
    raw: 0.37,
    predict: 0.5914589784327801,
  },
  {
    id: 'G8',
    values: { x_num: 1, x_zero: -1e-36, x_cat: -0.5 },
    raw: -0.23,
    predict: 0.44275214540144436,
  },
];

function scores(model: GbdtModelFile): Map<string, { raw: number; predict: number }> {
  const compiled = compileGbdt(model);
  return new Map(
    ROWS.map((row) => {
      const x = featureVector(compiled, row.values);
      return [row.id, { raw: predictRaw(compiled, x), predict: predict(compiled, x) }];
    }),
  );
}

function scoreOf(
  all: Map<string, { raw: number; predict: number }>,
  id: string,
): { raw: number; predict: number } {
  const score = all.get(id);
  if (score === undefined) {
    throw new Error(`no row ${id}`);
  }
  return score;
}

/** A one-split regression model over one numerical feature `x`. */
function oneSplit(threshold: number): GbdtModelFile {
  return {
    format: 'gbdt-v1',
    name: 'fixture_split',
    version: '20270101-0000000',
    lightgbm_version: '4.7.0',
    objective: 'regression',
    sigmoid: null,
    quantile_alpha: null,
    num_tree_per_iteration: 1,
    average_output: false,
    feature_names: ['x'],
    categories: {},
    trees: [
      {
        split_feature: 0,
        decision_type: '<=',
        threshold,
        default_left: false,
        missing_type: 'None',
        left_child: { leaf_value: 1 },
        right_child: { leaf_value: -1 },
      },
    ],
  };
}

/** The split node at `tree`, failing the test when it is a leaf. */
function splitAt(model: GbdtModelFile, tree: number): Exclude<GbdtNode, { leaf_value: number }> {
  const node = model.trees[tree];
  if (node === undefined || 'leaf_value' in node) {
    throw new Error(`tree ${String(tree)} is not a split`);
  }
  return node;
}

describe('the tree evaluator', () => {
  it('fixture_tiny rows', () => {
    const all = scores(tinyModel());
    for (const row of ROWS) {
      const score = scoreOf(all, row.id);
      expect(Math.abs(score.raw - row.raw), row.id).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(score.predict - row.predict), row.id).toBeLessThanOrEqual(TOLERANCE);
    }
  });

  it('fixture_tiny_regression', () => {
    const model = { ...tinyModel(), objective: 'regression', sigmoid: null };
    const all = scores(model);
    for (const row of ROWS) {
      const score = scoreOf(all, row.id);
      expect(score.predict, row.id).toBe(score.raw);
      expect(Math.abs(score.raw - row.raw), row.id).toBeLessThanOrEqual(TOLERANCE);
    }
  });

  it('fixture_tiny_none', () => {
    const model = tinyModel();
    splitAt(model, 1).missing_type = 'None';
    const changed = new Map([
      ['G2', 0.17],
      ['G4', -0.13000000000000003],
      ['G5', 0.17],
      ['G8', -0.13000000000000003],
    ]);
    const all = scores(model);
    for (const row of ROWS) {
      const expected = changed.get(row.id) ?? row.raw;
      expect(Math.abs(scoreOf(all, row.id).raw - expected), row.id).toBeLessThanOrEqual(TOLERANCE);
    }
  });

  it('sigmoid scale', () => {
    const model = { ...tinyModel(), objective: 'binary sigmoid:2', sigmoid: 2 };
    const all = scores(model);
    const expected = new Map([
      ['G1', 0.5841905229354074],
      ['G2', 0.5349429451582145],
      ['G4', 0.38698582386066455],
      ['G6', 0.4353637081969708],
    ]);
    for (const [id, value] of expected) {
      expect(Math.abs(scoreOf(all, id).predict - value), id).toBeLessThanOrEqual(TOLERANCE);
    }
  });

  it('categorical splits ignore default_left', () => {
    const model = tinyModel();
    const root = splitAt(model, 0);
    const categorical = root.right_child;
    if ('leaf_value' in categorical || categorical.decision_type !== '==') {
      throw new Error('tree 0 has no categorical split');
    }
    categorical.default_left = true;
    const plain = scores(tinyModel());
    const flipped = scores(model);
    for (const row of ROWS) {
      expect(scoreOf(flipped, row.id), row.id).toEqual(scoreOf(plain, row.id));
    }
  });

  it('the feature vector', () => {
    const compiled = compileGbdt(tinyModel());
    const missing = featureVector(compiled, { x_num: null, x_zero: undefined } as unknown as Record<
      string,
      FeatureValue
    >);
    expect(missing).toBeInstanceOf(Float64Array);
    expect(missing).toHaveLength(3);
    expect(Array.from(missing).every((value) => Number.isNaN(value))).toBe(true);

    const booleans = featureVector(compiled, { x_num: true, x_zero: false, x_cat: 'deadline' });
    expect(Array.from(booleans)).toEqual([1, 0, 2]);

    const strings = featureVector(compiled, { x_num: 'post', x_zero: 0.25, x_cat: 'nope' });
    expect(Number.isNaN(strings[0])).toBe(true);
    expect(strings[1]).toBe(0.25);
    expect(Number.isNaN(strings[2])).toBe(true);

    const ordered = featureVector(compiled, { x_cat: 2.7, extra: 9, x_zero: -3, x_num: 4 });
    expect(Array.from(ordered)).toEqual([4, -3, 2.7]);
  });

  it('a key on the object prototype is missing', () => {
    const model = { ...tinyModel(), feature_names: ['constructor', 'x_zero', 'x_cat'] };
    const x = featureVector(compileGbdt(model), {});
    expect(Number.isNaN(x[0])).toBe(true);
  });

  it('infinite thresholds', () => {
    const high = compileGbdt(oneSplit(1e300));
    expect(predictRaw(high, new Float64Array([1e299]))).toBe(1);
    const low = compileGbdt(oneSplit(-1e300));
    expect(predictRaw(low, new Float64Array([-1e299]))).toBe(-1);
  });

  it('compile refuses a bad split feature', () => {
    const model = tinyModel();
    splitAt(model, 1).split_feature = 3;
    expect(() => compileGbdt(model)).toThrow(RangeError);
  });

  it('compile refuses an objective it does not score', () => {
    expect(() => compileGbdt({ ...tinyModel(), objective: 'multiclass' })).toThrow(RangeError);
    expect(() => compileGbdt({ ...tinyModel(), sigmoid: null })).toThrow(RangeError);
  });

  it('refuses a handle it did not compile', () => {
    expect(() => predictRaw({ kind: 'compiled-gbdt' }, new Float64Array(3))).toThrow(TypeError);
  });
});
