import type { GbdtModelFile, GbdtNode } from './model-file.ts';

/** LightGBM's `kZeroThreshold`: a value this close to 0 counts as zero for `missing_type` Zero. */
const LIGHTGBM_ZERO_THRESHOLD = 1e-35; // L-gbdt-eval

/** The binary half of MODEL_OBJECTIVE_PATTERN, with the sigmoid scale as its group. */
const BINARY_OBJECTIVE = /^binary sigmoid:[0-9]+(\.[0-9]+)?$/;

export type FeatureValue = number | string | boolean | null;

/** A model compiled for scoring; its fields are private to this module. */
export type CompiledGbdt = { readonly kind: 'compiled-gbdt' };

type MissingType = 'None' | 'Zero' | 'NaN';

type CompiledNode =
  | { readonly split: false; readonly value: number }
  | {
      readonly split: true;
      readonly categorical: false;
      readonly feature: number;
      readonly threshold: number;
      readonly defaultLeft: boolean;
      readonly missing: MissingType;
      readonly left: CompiledNode;
      readonly right: CompiledNode;
    }
  | {
      readonly split: true;
      readonly categorical: true;
      readonly feature: number;
      readonly codes: ReadonlySet<number>;
      readonly left: CompiledNode;
      readonly right: CompiledNode;
    };

class Compiled implements CompiledGbdt {
  readonly kind = 'compiled-gbdt';
  readonly featureNames: readonly string[];
  readonly categories: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** The sigmoid scale of a binary model; null for the identity of regression and quantile. */
  readonly sigmoid: number | null;
  readonly trees: readonly CompiledNode[];

  constructor(
    featureNames: readonly string[],
    categories: ReadonlyMap<string, ReadonlyMap<string, number>>,
    sigmoid: number | null,
    trees: readonly CompiledNode[],
  ) {
    this.featureNames = featureNames;
    this.categories = categories;
    this.sigmoid = sigmoid;
    this.trees = trees;
  }
}

function compiledOf(model: CompiledGbdt): Compiled {
  if (!(model instanceof Compiled)) {
    throw new TypeError('not a model compileGbdt returned');
  }
  return model;
}

function compileNode(source: GbdtNode, featureCount: number): CompiledNode {
  if ('leaf_value' in source) {
    return { split: false, value: source.leaf_value };
  }
  if (source.split_feature >= featureCount) {
    throw new RangeError(
      `split_feature ${String(source.split_feature)} is not below ${String(featureCount)}`,
    );
  }
  const left = compileNode(source.left_child, featureCount);
  const right = compileNode(source.right_child, featureCount);
  if (source.decision_type === '==') {
    return {
      split: true,
      categorical: true,
      feature: source.split_feature,
      codes: new Set(source.threshold),
      left,
      right,
    };
  }
  return {
    split: true,
    categorical: false,
    feature: source.split_feature,
    threshold: source.threshold,
    defaultLeft: source.default_left,
    missing: source.missing_type,
    left,
    right,
  };
}

/** Compiles a validated gbdt-v1 model for scoring (L-gbdt-eval). */
export function compileGbdt(model: GbdtModelFile): CompiledGbdt {
  let sigmoid: number | null;
  if (BINARY_OBJECTIVE.test(model.objective)) {
    if (model.sigmoid === null) {
      throw new RangeError('a binary model needs its sigmoid');
    }
    sigmoid = model.sigmoid;
  } else if (model.objective === 'regression' || model.objective === 'quantile') {
    sigmoid = null;
  } else {
    throw new RangeError('the objective is not one the evaluator scores');
  }
  const featureCount = model.feature_names.length;
  const categories = new Map<string, ReadonlyMap<string, number>>();
  for (const [feature, values] of Object.entries(model.categories)) {
    categories.set(feature, new Map(values.map((value, code) => [value, code])));
  }
  const trees = model.trees.map((tree) => compileNode(tree, featureCount));
  return new Compiled([...model.feature_names], categories, sigmoid, trees);
}

/** Feature values in feature_names order as float64; missing as NaN; categories as codes (L-gbdt-eval). */
export function featureVector(
  model: CompiledGbdt,
  values: Readonly<Record<string, FeatureValue>>,
): Float64Array {
  const compiled = compiledOf(model);
  const x = new Float64Array(compiled.featureNames.length);
  compiled.featureNames.forEach((name, index) => {
    const value: unknown = Object.hasOwn(values, name) ? values[name] : undefined;
    if (typeof value === 'number') {
      x[index] = value;
    } else if (typeof value === 'boolean') {
      x[index] = value ? 1 : 0;
    } else if (typeof value === 'string') {
      x[index] = compiled.categories.get(name)?.get(value) ?? Number.NaN;
    } else {
      x[index] = Number.NaN;
    }
  });
  return x;
}

/** The child a split sends `v` to, by LightGBM's `tree.h` rules. */
function nextNode(branch: Exclude<CompiledNode, { split: false }>, v: number): CompiledNode {
  if (branch.categorical) {
    if (Number.isNaN(v)) {
      return branch.right;
    }
    const code = Math.trunc(v);
    if (code < 0) {
      return branch.right;
    }
    return branch.codes.has(code) ? branch.left : branch.right;
  }
  let value = v;
  if (Number.isNaN(value) && branch.missing !== 'NaN') {
    value = 0;
  }
  if (
    (branch.missing === 'Zero' &&
      value >= -LIGHTGBM_ZERO_THRESHOLD &&
      value <= LIGHTGBM_ZERO_THRESHOLD) ||
    (branch.missing === 'NaN' && Number.isNaN(value))
  ) {
    return branch.defaultLeft ? branch.left : branch.right;
  }
  return value <= branch.threshold ? branch.left : branch.right;
}

/** Sum of leaf values over all trees, in tree order (L-gbdt-eval). */
export function predictRaw(model: CompiledGbdt, x: Float64Array): number {
  const compiled = compiledOf(model);
  let sum = 0;
  for (const tree of compiled.trees) {
    let node = tree;
    while (node.split) {
      node = nextNode(node, x[node.feature] ?? Number.NaN);
    }
    sum += node.value;
  }
  return sum;
}

/** sigmoid(sigmoid × raw) for binary; raw for regression and quantile (L-gbdt-eval). */
export function predict(model: CompiledGbdt, x: Float64Array): number {
  const compiled = compiledOf(model);
  const raw = predictRaw(compiled, x);
  return compiled.sigmoid === null ? raw : 1 / (1 + Math.exp(-compiled.sigmoid * raw));
}
