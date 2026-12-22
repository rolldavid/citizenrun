import { compileGbdt, featureVector, predict, predictRaw } from '../gbdt.ts';
import { expectedModel } from '../model-file.ts';
import type { GbdtModelFile, GbdtNode } from '../model-file.ts';
import { FEED_RANKER_INPUTS } from '../feed/ranker.ts';
import { seededRandom } from './random.ts';

// Synthetic gbdt-v1 models of any size, for tests only (L-gbdt-format, L-model-parity). Their parity
// rows are scored by this package's own evaluator, so parity holds by construction: these models
// test size, caps, registration and serving, never agreement with LightGBM (TEST-gbdt-parity).
// Pure: no clock, no platform module and no test runner, so a script can load it.

export type SyntheticObjective = 'binary' | 'regression' | 'quantile';

export type SyntheticGbdtOptions = {
  /** ^[a-z][a-z0-9_]{1,39}$ (L-gbdt-format). */
  name: string;
  /** ^[0-9]{8}-[0-9a-f]{7}$. */
  version: string;
  featureNames: readonly string[];
  /** Only categorical features; each a key of featureNames. */
  categories: Readonly<Record<string, readonly string[]>>;
  objective: SyntheticObjective;
  /** Required for 'quantile', in (0, 1); refused for the others. */
  quantileAlpha?: number;
  /** Integer 1..5,000: above the tree cap on purpose, for refusal cases. */
  trees: number;
  /** Leaves per tree, integer 1..4,096: above the leaf cap on purpose. */
  leaves: number;
  seed: number;
};

export type SyntheticParityRow = {
  features: Record<string, number>;
  raw: number;
  prediction: number;
};

export type SyntheticParityFile = {
  format: 'parity-v1';
  model: { name: string; version: string };
  rows: SyntheticParityRow[];
};

export type SyntheticGbdt = {
  model: GbdtModelFile;
  parity: SyntheticParityFile;
  metrics: Record<string, unknown>;
  /** JSON.stringify of each: the bytes J-models.poll reads. */
  modelJson: string;
  parityJson: string;
  metricsJson: string;
};

/** The size real training writes: LGB_ROUNDS trees of num_leaves leaves (ML-train-params). */
export const TRAINED_SIZE: { readonly trees: 300; readonly leaves: 31 } = Object.freeze({
  trees: 300,
  leaves: 31,
});

export type SyntheticFeedVersions = { engage: string; deep: string; hide: string };

export type SyntheticFeedRanker = Record<'feed_engage' | 'feed_deep' | 'feed_hide', SyntheticGbdt>;

const MODEL_NAME = /^[a-z][a-z0-9_]{1,39}$/; // L-gbdt-format
const MODEL_VERSION = /^[0-9]{8}-[0-9a-f]{7}$/; // L-gbdt-format
const MAX_TREES = 5000;
const MAX_LEAVES = 4096;
const PARITY_ROWS = 200; // L-model-parity
const RANDOM_ROWS = 140;
const PRESENT_SHARE = 0.9;
const LIGHTGBM_VERSION = '4.7.0'; // D-290
const MISSING_TYPES = ['None', 'Zero', 'NaN'] as const;
const MAX_CATEGORY_DRAWS = 4;
const DEFAULT_FEED_SEED = 20261115;
const PARITY_SEED_OFFSET = 7919;

/** One way a parity edge row changes a copied row (ML-parity). */
type Edge =
  { feature: string; kind: 'missing' } | { feature: string; kind: 'value'; value: number };

function checkOptions(options: SyntheticGbdtOptions): void {
  if (!MODEL_NAME.test(options.name)) {
    throw new RangeError('The model name does not match its pattern.');
  }
  if (!MODEL_VERSION.test(options.version)) {
    throw new RangeError('The model version does not match its pattern.');
  }
  if (!Number.isInteger(options.trees) || options.trees < 1 || options.trees > MAX_TREES) {
    throw new RangeError(`trees must be an integer from 1 to ${String(MAX_TREES)}.`);
  }
  if (!Number.isInteger(options.leaves) || options.leaves < 1 || options.leaves > MAX_LEAVES) {
    throw new RangeError(`leaves must be an integer from 1 to ${String(MAX_LEAVES)}.`);
  }
  if (options.objective === 'quantile') {
    const alpha = options.quantileAlpha;
    if (alpha === undefined || !(alpha > 0 && alpha < 1)) {
      throw new RangeError('A quantile model needs a quantileAlpha in (0, 1).');
    }
  } else if (options.quantileAlpha !== undefined) {
    throw new RangeError('Only a quantile model takes a quantileAlpha.');
  }
  if (options.featureNames.length === 0) {
    throw new RangeError('A model needs at least one feature.');
  }
  const names = new Set(options.featureNames);
  for (const key of Object.keys(options.categories)) {
    if (!names.has(key)) {
      throw new RangeError('A category list names a feature the model does not have.');
    }
  }
}

/** The category list of a feature, or undefined for a numerical one. */
function categoryList(
  categories: Readonly<Record<string, readonly string[]>>,
  feature: string,
): readonly string[] | undefined {
  return Object.hasOwn(categories, feature) ? categories[feature] : undefined;
}

/** A tree of `leaves` leaves, built in pre-order from `rng`. */
function makeNode(
  leaves: number,
  rng: () => number,
  featureNames: readonly string[],
  categories: Readonly<Record<string, readonly string[]>>,
): GbdtNode {
  if (leaves === 1) {
    return { leaf_value: Math.round((rng() * 0.1 - 0.05) * 1e8) / 1e8 };
  }
  const f = Math.floor(rng() * featureNames.length);
  const list = categoryList(categories, featureNames[f] ?? '');
  let split:
    { decision_type: '<='; threshold: number } | { decision_type: '=='; threshold: number[] };
  if (list !== undefined && list.length > 0) {
    const c = list.length;
    const k = 1 + Math.floor(rng() * Math.min(MAX_CATEGORY_DRAWS, c));
    const codes = new Set<number>();
    for (let i = 0; i < k; i += 1) {
      codes.add(Math.floor(rng() * c));
    }
    split = { decision_type: '==', threshold: [...codes].sort((a, b) => a - b) };
  } else {
    split = { decision_type: '<=', threshold: Math.round(rng() * 1e6) / 1e6 };
  }
  const defaultLeft = rng() < 0.5;
  const missingType = MISSING_TYPES[Math.floor(rng() * MISSING_TYPES.length)] ?? 'None';
  const leftLeaves = Math.floor(leaves / 2);
  const left = makeNode(leftLeaves, rng, featureNames, categories);
  const right = makeNode(leaves - leftLeaves, rng, featureNames, categories);
  if (split.decision_type === '==') {
    return {
      split_feature: f,
      decision_type: '==',
      threshold: split.threshold,
      default_left: defaultLeft,
      missing_type: missingType,
      left_child: left,
      right_child: right,
    };
  }
  return {
    split_feature: f,
    decision_type: '<=',
    threshold: split.threshold,
    default_left: defaultLeft,
    missing_type: missingType,
    left_child: left,
    right_child: right,
  };
}

/** The first numerical threshold of feature `index` in a pre-order walk of the trees, in tree order. */
function firstThreshold(trees: readonly GbdtNode[], index: number): number | undefined {
  const stack: GbdtNode[] = [...trees].reverse();
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if ('leaf_value' in node) {
      continue;
    }
    if (node.decision_type === '<=' && node.split_feature === index) {
      return node.threshold;
    }
    stack.push(node.right_child, node.left_child);
  }
  return undefined;
}

/** The edge list of ML-parity: categorical edges first, then numerical, each in featureNames order. */
function edgeList(
  featureNames: readonly string[],
  categories: Readonly<Record<string, readonly string[]>>,
  trees: readonly GbdtNode[],
): Edge[] {
  const edges: Edge[] = [];
  for (const feature of featureNames) {
    const list = categoryList(categories, feature);
    if (list !== undefined) {
      edges.push(
        { feature, kind: 'missing' },
        { feature, kind: 'value', value: -1 },
        { feature, kind: 'value', value: list.length },
        { feature, kind: 'value', value: 1.5 },
      );
    }
  }
  featureNames.forEach((feature, index) => {
    if (categoryList(categories, feature) === undefined) {
      edges.push(
        { feature, kind: 'missing' },
        { feature, kind: 'value', value: 0 },
        { feature, kind: 'value', value: firstThreshold(trees, index) ?? 0.5 },
      );
    }
  });
  return edges;
}

/** The feature maps of the 200 parity rows: 140 drawn, then 60 copies with one edge each. */
function parityFeatures(
  seed: number,
  featureNames: readonly string[],
  categories: Readonly<Record<string, readonly string[]>>,
  trees: readonly GbdtNode[],
): Record<string, number>[] {
  const prng = seededRandom(seed + PARITY_SEED_OFFSET);
  const rows: Record<string, number>[] = [];
  for (let r = 0; r < RANDOM_ROWS; r += 1) {
    const features: Record<string, number> = {};
    for (const feature of featureNames) {
      if (prng() < PRESENT_SHARE) {
        const list = categoryList(categories, feature);
        features[feature] =
          list === undefined ? Math.round(prng() * 1e6) / 1e6 : Math.floor(prng() * list.length);
      }
    }
    rows.push(features);
  }
  const edges = edgeList(featureNames, categories, trees);
  for (let k = RANDOM_ROWS; k < PARITY_ROWS; k += 1) {
    const base = rows[k - RANDOM_ROWS] ?? {};
    const edge = edges[(k - RANDOM_ROWS) % edges.length];
    if (edge === undefined) {
      rows.push({ ...base });
    } else if (edge.kind === 'missing') {
      rows.push(Object.fromEntries(Object.entries(base).filter(([key]) => key !== edge.feature)));
    } else {
      rows.push({ ...base, [edge.feature]: edge.value });
    }
  }
  return rows;
}

function objectiveText(objective: SyntheticObjective): string {
  if (objective === 'binary') {
    return 'binary sigmoid:1';
  }
  return objective;
}

/** A valid gbdt-v1 model of the given size and its 200-row parity file scored by L-gbdt-eval. Test fixture only. */
export function makeSyntheticGbdt(options: SyntheticGbdtOptions): SyntheticGbdt {
  checkOptions(options);
  const { name, version, featureNames, categories, objective, seed } = options;
  const rng = seededRandom(seed);
  const trees: GbdtNode[] = [];
  for (let t = 0; t < options.trees; t += 1) {
    trees.push(makeNode(options.leaves, rng, featureNames, categories));
  }
  const orderedCategories: Record<string, string[]> = {};
  for (const feature of featureNames) {
    const list = categoryList(categories, feature);
    if (list !== undefined) {
      orderedCategories[feature] = [...list];
    }
  }
  const model: GbdtModelFile = {
    format: 'gbdt-v1',
    name,
    version,
    lightgbm_version: LIGHTGBM_VERSION,
    objective: objectiveText(objective),
    sigmoid: objective === 'binary' ? 1 : null,
    quantile_alpha: objective === 'quantile' ? (options.quantileAlpha ?? null) : null,
    num_tree_per_iteration: 1,
    average_output: false,
    feature_names: [...featureNames],
    categories: orderedCategories,
    trees,
  };

  const compiled = compileGbdt(model);
  const rows = parityFeatures(seed, featureNames, categories, trees).map((features) => {
    const x = featureVector(compiled, features);
    return { features, raw: predictRaw(compiled, x), prediction: predict(compiled, x) };
  });
  const parity: SyntheticParityFile = { format: 'parity-v1', model: { name, version }, rows };
  const metrics: Record<string, unknown> = {
    format: 'metrics-v1',
    name,
    version,
    lightgbm_version: LIGHTGBM_VERSION,
    fixture: 'synthetic',
    params: { num_boost_round: options.trees, num_leaves: options.leaves },
    eval: {},
    gate: {},
  };
  return {
    model,
    parity,
    metrics,
    modelJson: JSON.stringify(model),
    parityJson: JSON.stringify(parity),
    metricsJson: JSON.stringify(metrics),
  };
}

/** The three feed ranker models (FEED_RANKER_INPUTS, the four category lists), seeds seed, seed + 1, seed + 2. */
export function makeSyntheticFeedRanker(
  versions: SyntheticFeedVersions,
  seed: number = DEFAULT_FEED_SEED,
  size: { trees: number; leaves: number } = TRAINED_SIZE,
): SyntheticFeedRanker {
  const expected = expectedModel('feed_engage');
  if (expected === null) {
    throw new RangeError('feed_engage has no expected inputs.');
  }
  const make = (name: string, version: string, modelSeed: number): SyntheticGbdt =>
    makeSyntheticGbdt({
      name,
      version,
      featureNames: FEED_RANKER_INPUTS,
      categories: expected.categories,
      objective: 'binary',
      trees: size.trees,
      leaves: size.leaves,
      seed: modelSeed,
    });
  return {
    feed_engage: make('feed_engage', versions.engage, seed),
    feed_deep: make('feed_deep', versions.deep, seed + 1),
    feed_hide: make('feed_hide', versions.hide, seed + 2),
  };
}
