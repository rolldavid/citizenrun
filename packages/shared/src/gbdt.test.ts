import { describe, expect, it } from 'vitest';
import fixtureBinaryModel from './gbdt/__fixtures__/fixture_binary.model.json' with { type: 'json' };
import fixtureBinaryParity from './gbdt/__fixtures__/fixture_binary.parity.json' with { type: 'json' };
import fixtureLinearModel from './gbdt/__fixtures__/fixture_linear.model.json' with { type: 'json' };
import fixtureLinearParity from './gbdt/__fixtures__/fixture_linear.parity.json' with { type: 'json' };
import fixtureQuantileModel from './gbdt/__fixtures__/fixture_quantile.model.json' with { type: 'json' };
import fixtureQuantileParity from './gbdt/__fixtures__/fixture_quantile.parity.json' with { type: 'json' };
import fixtureRegressionModel from './gbdt/__fixtures__/fixture_regression.model.json' with { type: 'json' };
import fixtureRegressionParity from './gbdt/__fixtures__/fixture_regression.parity.json' with { type: 'json' };
import tiny from './gbdt/__fixtures__/tiny.json' with { type: 'json' };
import {
  compileGbdt,
  featureVector,
  predict,
  predictRaw,
  type CompiledGbdt,
  type FeatureValue,
} from './gbdt.ts';
import { linearPredict, linearRaw } from './linear-model.ts';
import {
  GbdtModelFileSchema,
  LinearModelFileSchema,
  PARITY_ROWS,
  PARITY_TOLERANCE,
  ParityFileSchema,
  type GbdtModelFile,
  type GbdtNode,
  type ParityFile,
} from './model-file.ts';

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

// The four synthetic models trained with LightGBM 4.7.0 and scikit-learn, and their parity rows
// (TEST-gbdt-parity, D-289). The files are generated once and committed; this test never trains.
type TreeFixture = { name: string; model: GbdtModelFile; parity: ParityFile };

const BINARY: TreeFixture = {
  name: 'fixture_binary',
  model: GbdtModelFileSchema.parse(fixtureBinaryModel),
  parity: ParityFileSchema.parse(fixtureBinaryParity),
};
const REGRESSION: TreeFixture = {
  name: 'fixture_regression',
  model: GbdtModelFileSchema.parse(fixtureRegressionModel),
  parity: ParityFileSchema.parse(fixtureRegressionParity),
};
const QUANTILE: TreeFixture = {
  name: 'fixture_quantile',
  model: GbdtModelFileSchema.parse(fixtureQuantileModel),
  parity: ParityFileSchema.parse(fixtureQuantileParity),
};
const TREE_FIXTURES: readonly TreeFixture[] = [BINARY, REGRESSION, QUANTILE];
const LINEAR = {
  model: LinearModelFileSchema.parse(fixtureLinearModel),
  parity: ParityFileSchema.parse(fixtureLinearParity),
};

const ZERO_THRESHOLD = 1e-35; // LightGBM's kZeroThreshold

type SplitNode = Exclude<GbdtNode, { leaf_value: number }>;
type Visit = { split: SplitNode; missingDecided: boolean; nanBecameZero: boolean };

/** A walker written apart from gbdt.ts, applying L-gbdt-eval's rules and recording every split it visits. */
function walk(model: GbdtModelFile, x: Float64Array, visits: Visit[]): number {
  let sum = 0;
  for (const tree of model.trees) {
    let node: GbdtNode = tree;
    while (!('leaf_value' in node)) {
      const value = x[node.split_feature] ?? Number.NaN;
      let left: boolean;
      if (node.decision_type === '==') {
        const code = Math.trunc(value);
        left = !Number.isNaN(value) && code >= 0 && node.threshold.includes(code);
        visits.push({ split: node, missingDecided: false, nanBecameZero: false });
      } else {
        const nanBecameZero = Number.isNaN(value) && node.missing_type !== 'NaN';
        const v = nanBecameZero ? 0 : value;
        const missing =
          (node.missing_type === 'Zero' && v >= -ZERO_THRESHOLD && v <= ZERO_THRESHOLD) ||
          (node.missing_type === 'NaN' && Number.isNaN(v));
        left = missing ? node.default_left : v <= node.threshold;
        visits.push({ split: node, missingDecided: missing, nanBecameZero });
      }
      node = left ? node.left_child : node.right_child;
    }
    sum += node.leaf_value;
  }
  return sum;
}

/** Every split node of a model, in pre-order. */
function splits(model: GbdtModelFile): SplitNode[] {
  const out: SplitNode[] = [];
  const stack: GbdtNode[] = [...model.trees].reverse();
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (!('leaf_value' in node)) {
      out.push(node);
      stack.push(node.right_child, node.left_child);
    }
  }
  return out;
}

/** The largest raw and prediction differences between the evaluator and the parity rows. */
function treeDifferences(fixture: TreeFixture): { raw: number; prediction: number } {
  const compiled = compileGbdt(fixture.model);
  let raw = 0;
  let prediction = 0;
  for (const row of fixture.parity.rows) {
    const x = featureVector(compiled, row.features);
    raw = Math.max(raw, Math.abs(predictRaw(compiled, x) - row.raw));
    prediction = Math.max(prediction, Math.abs(predict(compiled, x) - row.prediction));
  }
  return { raw, prediction };
}

/** A parity row's features as the linear evaluator takes them; every value of the linear fixture is a number. */
function numeric(features: Readonly<Record<string, number | string>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, value] of Object.entries(features)) {
    if (typeof value !== 'number') {
      throw new Error(`feature ${name} is not a number`);
    }
    out[name] = value;
  }
  return out;
}

/** A single-leaf model over one feature `x`. */
function singleLeaf(
  objective: 'regression' | 'quantile',
  quantileAlpha: number | null,
  leaf: number,
): CompiledGbdt {
  return compileGbdt({
    format: 'gbdt-v1',
    name: 'fixture_leaf',
    version: '20261115-0000000',
    lightgbm_version: '4.7.0',
    objective,
    sigmoid: null,
    quantile_alpha: quantileAlpha,
    num_tree_per_iteration: 1,
    average_output: false,
    feature_names: ['x'],
    categories: {},
    trees: [{ leaf_value: leaf }],
  });
}

describe('parity with LightGBM', () => {
  it('matches LightGBM', () => {
    for (const fixture of TREE_FIXTURES) {
      expect(fixture.parity.model, fixture.name).toEqual({
        name: fixture.name,
        version: fixture.model.version,
      });
      expect(fixture.parity.rows, fixture.name).toHaveLength(PARITY_ROWS);
      const differences = treeDifferences(fixture);
      expect(differences.raw, fixture.name).toBeLessThanOrEqual(PARITY_TOLERANCE);
      expect(differences.prediction, fixture.name).toBeLessThanOrEqual(PARITY_TOLERANCE);
    }

    expect(LINEAR.parity.model).toEqual({ name: 'fixture_linear', version: LINEAR.model.version });
    expect(LINEAR.parity.rows).toHaveLength(PARITY_ROWS);
    let raw = 0;
    let prediction = 0;
    for (const row of LINEAR.parity.rows) {
      const values = numeric(row.features);
      raw = Math.max(raw, Math.abs(linearRaw(LINEAR.model, values) - row.raw));
      prediction = Math.max(
        prediction,
        Math.abs(linearPredict(LINEAR.model, values) - row.prediction),
      );
    }
    expect(raw).toBeLessThanOrEqual(PARITY_TOLERANCE);
    expect(prediction).toBeLessThanOrEqual(PARITY_TOLERANCE);
  });

  it('split rules', () => {
    for (const fixture of TREE_FIXTURES) {
      for (const split of splits(fixture.model)) {
        if (typeof split.threshold === 'number') {
          expect(split.decision_type, fixture.name).toBe('<=');
        } else {
          expect(split.decision_type, fixture.name).toBe('==');
          expect(fixture.name).toBe('fixture_binary');
          expect(fixture.model.feature_names[split.split_feature]).toBe('cat');
        }
      }
    }
    expect(splits(BINARY.model).some((split) => split.decision_type === '==')).toBe(true);

    const reached = new Set<string>();
    for (const fixture of TREE_FIXTURES) {
      const compiled = compileGbdt(fixture.model);
      const visits: Visit[] = [];
      for (const row of fixture.parity.rows) {
        const x = featureVector(compiled, row.features);
        expect(walk(fixture.model, x, visits), fixture.name).toBe(predictRaw(compiled, x));
      }
      for (const visit of visits) {
        const type = visit.split.missing_type;
        if ((type === 'NaN' || type === 'Zero') && visit.missingDecided) {
          reached.add(`${fixture.name} ${type}`);
        }
        if (type === 'None' && visit.nanBecameZero) {
          reached.add(`${fixture.name} None`);
        }
      }
    }
    expect(reached.has('fixture_binary NaN')).toBe(true);
    expect(reached.has('fixture_regression Zero')).toBe(true);
    expect(reached.has('fixture_quantile None')).toBe(true);
  });

  it('missing and unseen', () => {
    const compiled = compileGbdt(BINARY.model);
    const cat = BINARY.model.feature_names.indexOf('cat');
    expect(cat).toBe(6);

    const empty = featureVector(compiled, {});
    expect(Array.from(empty).every((value) => Number.isNaN(value))).toBe(true);
    expect(featureVector(compiled, { cat: 'e' })[cat]).toBe(4);
    expect(Number.isNaN(featureVector(compiled, { cat: 'zzz' })[cat])).toBe(true);

    const kinds = new Set<string>();
    for (const row of BINARY.parity.rows) {
      const value = row.features.cat;
      let kind: string | null = null;
      if (value === undefined) {
        kind = 'absent';
      } else if (value === -1) {
        kind = 'negative';
      } else if (value === 5) {
        kind = 'unseen';
      } else if (typeof value === 'number' && !Number.isInteger(value)) {
        kind = 'fractional';
      }
      if (kind === null) {
        continue;
      }
      kinds.add(kind);
      const x = featureVector(compiled, row.features);
      expect(Math.abs(predictRaw(compiled, x) - row.raw), kind).toBeLessThanOrEqual(
        PARITY_TOLERANCE,
      );
      expect(Math.abs(predict(compiled, x) - row.prediction), kind).toBeLessThanOrEqual(
        PARITY_TOLERANCE,
      );
    }
    expect([...kinds].sort()).toEqual(['absent', 'fractional', 'negative', 'unseen']);
  });

  it('output transforms', () => {
    expect(BINARY.model.objective).toBe('binary sigmoid:1');
    expect(BINARY.model.sigmoid).toBe(1);
    const binary = compileGbdt(BINARY.model);
    for (const row of BINARY.parity.rows) {
      const x = featureVector(binary, row.features);
      expect(predict(binary, x)).toBe(1 / (1 + Math.exp(-predictRaw(binary, x))));
    }

    expect(REGRESSION.model.objective).toBe('regression');
    expect(REGRESSION.model.quantile_alpha).toBeNull();
    expect(QUANTILE.model.objective).toBe('quantile');
    expect(QUANTILE.model.quantile_alpha).toBe(0.9);
    for (const fixture of [REGRESSION, QUANTILE]) {
      const compiled = compileGbdt(fixture.model);
      for (const row of fixture.parity.rows) {
        const x = featureVector(compiled, row.features);
        expect(Object.is(predict(compiled, x), predictRaw(compiled, x)), fixture.name).toBe(true);
      }
    }
  });

  it('vote ranges', () => {
    const x = new Float64Array([0.5]);
    const point = predict(singleLeaf('regression', null, 0.4), x);
    const q10 = predict(singleLeaf('quantile', 0.1, 0.45), x);
    const q90 = predict(singleLeaf('quantile', 0.9, 0.35), x);
    // The quantiles cross on both sides, and the evaluator returns them unchanged (D-289).
    expect([q10, point, q90]).toEqual([0.45, 0.4, 0.35]);
    const low = Math.min(q10, point);
    const high = Math.max(q90, point);
    expect(low).toBe(0.4);
    expect(high).toBe(0.4);
    expect(low <= point && point <= high).toBe(true);
  });
});
