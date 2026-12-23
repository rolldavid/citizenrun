import { z } from 'zod';
import { compileGbdt, featureVector, predict, predictRaw } from './gbdt.ts';
import { linearPredict, linearRaw } from './linear-model.ts';
import { FEATURE_CODES } from './feed/feature-codes.ts';
import { FEED_RANKER_INPUTS } from './feed/ranker.ts';
import { EASE_WEIGHTS } from './scoring/ease-weights.ts';
import { VOTES_MODEL_CODES, VOTES_MODEL_FEATURES } from './scoring/votes-model.ts';
import { SEARCH_RERANK_FEATURES, SEARCH_RERANK_MODEL } from './search/rerank.ts';

/** The largest model file J-models.poll registers, in bytes of UTF-8. */
export const MODEL_MAX_BYTES = 5_000_000; // L-model-validate; decimal megabytes
/** The most trees a model file may hold. */
export const MODEL_MAX_TREES = 2000; // L-model-validate
/** The most splits on any root-to-leaf path of a tree. */
export const MODEL_MAX_DEPTH = 64; // L-model-validate
/** The most leaves a tree may hold. */
export const MODEL_MAX_LEAVES = 1024; // L-model-validate
/** The number of rows a parity file holds. */
export const PARITY_ROWS = 200; // L-model-parity
/** The largest difference allowed between LightGBM's scores and ours. */
export const PARITY_TOLERANCE = 1e-9; // L-model-parity, D-289
/** The objectives the tree evaluator scores. */
export const MODEL_OBJECTIVE_PATTERN = /^(binary sigmoid:[0-9]+(\.[0-9]+)?|regression|quantile)$/; // L-gbdt-format

const MODEL_NAME = /^[a-z][a-z0-9_]{1,39}$/;
const MODEL_VERSION = /^[0-9]{8}-[0-9a-f]{7}$/;
const FEATURE_NAME = /^[a-z][a-z0-9_]{0,63}$/;

type GbdtSplitBase = {
  split_feature: number;
  default_left: boolean;
  missing_type: 'None' | 'Zero' | 'NaN';
  left_child: GbdtNode;
  right_child: GbdtNode;
};

/** A node of a gbdt-v1 tree: a leaf, a numerical split or a categorical split (L-gbdt-format). */
export type GbdtNode =
  | { leaf_value: number }
  | (GbdtSplitBase & { decision_type: '<='; threshold: number })
  | (GbdtSplitBase & { decision_type: '=='; threshold: number[] });

const MissingTypeSchema = z.enum(['None', 'Zero', 'NaN']);

/** A tree node, as a recursive union of the three strict node shapes (L-gbdt-format). */
export const GbdtNodeSchema: z.ZodType<GbdtNode> = z.lazy(() =>
  z.union([
    z.object({ leaf_value: z.number() }).strict(),
    z
      .object({
        split_feature: z.number().int().min(0),
        decision_type: z.literal('<='),
        threshold: z.number(),
        default_left: z.boolean(),
        missing_type: MissingTypeSchema,
        left_child: GbdtNodeSchema,
        right_child: GbdtNodeSchema,
      })
      .strict(),
    z
      .object({
        split_feature: z.number().int().min(0),
        decision_type: z.literal('=='),
        threshold: z.array(z.number().int().min(0)).min(1),
        default_left: z.boolean(),
        missing_type: MissingTypeSchema,
        left_child: GbdtNodeSchema,
        right_child: GbdtNodeSchema,
      })
      .strict(),
  ]),
);

/** True when no value of `values` appears twice. */
function allUnique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

/** The slim tree-model file (L-gbdt-format). `objective` is any string here: its pattern is its own step. */
export const GbdtModelFileSchema = z
  .object({
    format: z.literal('gbdt-v1'),
    name: z.string().regex(MODEL_NAME),
    version: z.string().regex(MODEL_VERSION),
    lightgbm_version: z.string(),
    objective: z.string(),
    sigmoid: z.number().positive().nullable(),
    quantile_alpha: z.number().gt(0).lt(1).nullable(),
    num_tree_per_iteration: z.literal(1),
    average_output: z.literal(false),
    feature_names: z
      .array(z.string().regex(FEATURE_NAME))
      .min(1)
      .max(200)
      .refine(allUnique, { message: 'feature names repeat' }),
    categories: z.record(
      z.string(),
      z.array(z.string()).min(1).refine(allUnique, { message: 'category values repeat' }),
    ),
    trees: z.array(GbdtNodeSchema).min(1).max(MODEL_MAX_TREES),
  })
  .strict();
export type GbdtModelFile = z.infer<typeof GbdtModelFileSchema>;

/** The linear-model file (L-linear-format). */
export const LinearModelFileSchema = z
  .object({
    format: z.literal('linear-v1'),
    name: z.string().regex(MODEL_NAME),
    version: z.string().regex(MODEL_VERSION),
    link: z.literal('logit'),
    intercept: z.number(),
    features: z
      .array(
        z
          .object({
            name: z.string().regex(FEATURE_NAME),
            coef: z.number(),
            mean: z.number(),
            scale: z.number().positive(),
            sign: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
          })
          .strict(),
      )
      .min(1)
      .max(50),
    metrics: z.record(z.string(), z.unknown()),
  })
  .strict();
export type LinearModelFile = z.infer<typeof LinearModelFileSchema>;

/** The parity file a model ships with (L-model-parity). */
export const ParityFileSchema = z
  .object({
    format: z.literal('parity-v1'),
    model: z.object({ name: z.string(), version: z.string() }).strict(),
    rows: z.array(
      z
        .object({
          features: z.record(z.string(), z.union([z.number(), z.string()])),
          raw: z.number(),
          prediction: z.number(),
        })
        .strict(),
    ),
  })
  .strict();
export type ParityFile = z.infer<typeof ParityFileSchema>;

export type ModelRejection =
  | 'too_large'
  | 'bad_format'
  | 'unsupported_objective'
  | 'missing_metrics'
  | 'feature_mismatch'
  | 'categories_mismatch'
  | 'sign_violation'
  | 'parity_failed';

export type ExpectedModel = {
  featureNames: readonly string[];
  categories: Readonly<Record<string, readonly string[]>>;
  format: 'gbdt-v1' | 'linear-v1';
};

/** The UTF-8 byte length of `text`, counted per code point; a lone surrogate counts 3 (as U+FFFD). */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) {
      bytes += 1;
    } else if (unit < 0x800) {
      bytes += 2;
    } else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** The parsed JSON of `text`, or `undefined` when it does not parse. */
function parseJson(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return undefined;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether every tree of a parsed file stays within the depth and leaf caps, walked with a stack before
 * the recursive schema sees it. A value without a `trees` array passes here; the schema refuses it.
 */
function treesWithinCaps(parsed: unknown): boolean {
  if (!isPlainObject(parsed) || !Array.isArray(parsed.trees)) {
    return true;
  }
  for (const tree of parsed.trees as unknown[]) {
    const stack: { value: unknown; splits: number }[] = [{ value: tree, splits: 0 }];
    let leaves = 0;
    for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
      const { value: node, splits } = entry;
      if (isPlainObject(node) && ('left_child' in node || 'right_child' in node)) {
        if (splits + 1 > MODEL_MAX_DEPTH) {
          return false;
        }
        stack.push({ value: node.left_child, splits: splits + 1 });
        stack.push({ value: node.right_child, splits: splits + 1 });
      } else {
        leaves += 1;
        if (leaves > MODEL_MAX_LEAVES) {
          return false;
        }
      }
    }
  }
  return true;
}

/** Whether every split of every tree names a feature below `featureCount`. */
function splitFeaturesInRange(trees: readonly GbdtNode[], featureCount: number): boolean {
  const stack: GbdtNode[] = [...trees];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if ('leaf_value' in node) {
      continue;
    }
    if (node.split_feature >= featureCount) {
      return false;
    }
    stack.push(node.left_child, node.right_child);
  }
  return true;
}

/** Whether a gbdt file's `sigmoid` and `quantile_alpha` agree with an objective of the pattern. */
function objectiveNumbersAgree(model: GbdtModelFile): boolean {
  const binary = /^binary sigmoid:([0-9]+(?:\.[0-9]+)?)$/.exec(model.objective);
  if (binary?.[1] !== undefined) {
    return (
      model.sigmoid !== null && model.sigmoid === Number(binary[1]) && model.quantile_alpha === null
    );
  }
  if (model.objective === 'regression') {
    return model.sigmoid === null && model.quantile_alpha === null;
  }
  // quantile
  return model.sigmoid === null && model.quantile_alpha !== null;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameCategories(
  actual: Readonly<Record<string, readonly string[]>>,
  expected: Readonly<Record<string, readonly string[]>>,
): boolean {
  const keys = Object.keys(actual);
  if (keys.length !== Object.keys(expected).length) {
    return false;
  }
  return keys.every((key) => {
    const want = Object.hasOwn(expected, key) ? expected[key] : undefined;
    const have = actual[key];
    return want !== undefined && have !== undefined && sameList(have, want);
  });
}

/** Whether `actual` is within the parity tolerance of `expected`; a NaN difference fails. */
function withinTolerance(actual: number, expected: number): boolean {
  return Math.abs(actual - expected) <= PARITY_TOLERANCE;
}

/** The parity step for a validated gbdt file. */
function gbdtParity(model: GbdtModelFile, parity: ParityFile): boolean {
  const compiled = compileGbdt(model);
  return parity.rows.every((row) => {
    const x = featureVector(compiled, row.features);
    return (
      withinTolerance(predictRaw(compiled, x), row.raw) &&
      withinTolerance(predict(compiled, x), row.prediction)
    );
  });
}

/** The parity step for a validated linear file; a string value fails it. */
function linearParity(model: LinearModelFile, parity: ParityFile): boolean {
  return parity.rows.every((row) => {
    const values: Record<string, number> = {};
    for (const [key, value] of Object.entries(row.features)) {
      if (typeof value !== 'number') {
        return false;
      }
      values[key] = value;
    }
    return (
      withinTolerance(linearRaw(model, values), row.raw) &&
      withinTolerance(linearPredict(model, values), row.prediction)
    );
  });
}

/** The parsed parity file, or null when it fails L-model-parity's shape or its model identity. */
function readParity(parityJson: string, name: string, version: string): ParityFile | null {
  const parsed = parseJson(parityJson);
  if (parsed === undefined) {
    return null;
  }
  const parity = ParityFileSchema.safeParse(parsed.value);
  if (!parity.success) {
    return null;
  }
  const file = parity.data;
  if (
    file.rows.length !== PARITY_ROWS ||
    file.model.name !== name ||
    file.model.version !== version
  ) {
    return null;
  }
  return file;
}

/**
 * Validates a model file and its parity file (L-model-validate, L-model-parity): the first rejection
 * code that applies, in the order `ModelRejection` lists them, or null when the model may be registered.
 * Never throws.
 */
export function validateModel(
  modelJson: string,
  metricsJson: string | null,
  parityJson: string,
  expected: ExpectedModel,
): ModelRejection | null {
  if (utf8ByteLength(modelJson) > MODEL_MAX_BYTES) {
    return 'too_large';
  }

  const parsed = parseJson(modelJson);
  if (parsed === undefined || !treesWithinCaps(parsed.value)) {
    return 'bad_format';
  }
  let model: { kind: 'gbdt'; file: GbdtModelFile } | { kind: 'linear'; file: LinearModelFile };
  if (expected.format === 'gbdt-v1') {
    const result = GbdtModelFileSchema.safeParse(parsed.value);
    if (!result.success) {
      return 'bad_format';
    }
    const file = result.data;
    if (!splitFeaturesInRange(file.trees, file.feature_names.length)) {
      return 'bad_format';
    }
    // The numbers are checked against the objective only when it is one the pattern admits.
    const objectiveKnown = MODEL_OBJECTIVE_PATTERN.test(file.objective);
    if (objectiveKnown && !objectiveNumbersAgree(file)) {
      return 'bad_format';
    }
    if (!objectiveKnown) {
      return 'unsupported_objective';
    }
    model = { kind: 'gbdt', file };
  } else {
    const result = LinearModelFileSchema.safeParse(parsed.value);
    if (!result.success) {
      return 'bad_format';
    }
    model = { kind: 'linear', file: result.data };
  }

  const metrics = metricsJson === null ? undefined : parseJson(metricsJson);
  if (metrics === undefined || !isPlainObject(metrics.value)) {
    return 'missing_metrics';
  }

  const featureNames =
    model.kind === 'gbdt'
      ? model.file.feature_names
      : model.file.features.map((feature) => feature.name);
  if (!sameList(featureNames, expected.featureNames)) {
    return 'feature_mismatch';
  }

  if (
    model.kind === 'gbdt'
      ? !sameCategories(model.file.categories, expected.categories)
      : Object.keys(expected.categories).length > 0
  ) {
    return 'categories_mismatch';
  }

  if (
    model.kind === 'linear' &&
    model.file.features.some(
      (feature) =>
        (feature.sign === 1 && feature.coef < 0) || (feature.sign === -1 && feature.coef > 0),
    )
  ) {
    return 'sign_violation';
  }

  const parity = readParity(parityJson, model.file.name, model.file.version);
  if (parity === null) {
    return 'parity_failed';
  }
  const matches =
    model.kind === 'gbdt' ? gbdtParity(model.file, parity) : linearParity(model.file, parity);
  return matches ? null : 'parity_failed';
}

/** The feed ranker's categorical inputs, each with its `FEATURE_CODES` list, in `FEED_RANKER_INPUTS` order. */
const FEED_RANKER_EXPECTED: ExpectedModel = Object.freeze({
  format: 'gbdt-v1',
  featureNames: FEED_RANKER_INPUTS,
  categories: Object.freeze({
    card_type: FEATURE_CODES.card_type,
    office_level: FEATURE_CODES.office_level,
    item_issue: FEATURE_CODES.item_issue,
    platform: FEATURE_CODES.platform,
  }),
});

/** The votes models' inputs (L-votes-model), with the categories keyed in feature order. */
const VOTES_EXPECTED: ExpectedModel = Object.freeze({
  format: 'gbdt-v1',
  featureNames: VOTES_MODEL_FEATURES,
  categories: Object.freeze({
    office_type: VOTES_MODEL_CODES.office_type,
    state: VOTES_MODEL_CODES.state,
    turnout_class: VOTES_MODEL_CODES.turnout_class,
  }),
});

/** The Ease calibration model's inputs: the keys of the published weights, in file order (L-model-validate). */
const EASE_CALIBRATION_EXPECTED: ExpectedModel = Object.freeze({
  format: 'linear-v1',
  featureNames: Object.freeze(Object.keys(EASE_WEIGHTS.weights)),
  categories: Object.freeze({}),
});

/** The filing matcher's five inputs (L-matcher-model). */
const FILING_MATCHER_INPUTS = [
  'name_sim',
  'same_office',
  'same_place',
  'alias_hit',
  'party_match',
] as const;

const FILING_MATCHER_EXPECTED: ExpectedModel = Object.freeze({
  format: 'linear-v1',
  featureNames: FILING_MATCHER_INPUTS,
  categories: Object.freeze({}),
});

/** The search re-rank's eight inputs (L-search-rerank). */
const SEARCH_RERANK_EXPECTED: ExpectedModel = Object.freeze({
  format: 'gbdt-v1',
  featureNames: SEARCH_RERANK_FEATURES,
  categories: Object.freeze({ office_level: FEATURE_CODES.office_level }),
});

const EXPECTED_BY_NAME: ReadonlyMap<string, ExpectedModel> = new Map([
  ['feed_engage', FEED_RANKER_EXPECTED],
  ['feed_deep', FEED_RANKER_EXPECTED],
  ['feed_hide', FEED_RANKER_EXPECTED],
  ['votes_share', VOTES_EXPECTED],
  ['votes_share_q10', VOTES_EXPECTED],
  ['votes_share_q90', VOTES_EXPECTED],
  ['ease_calibration', EASE_CALIBRATION_EXPECTED],
  ['filing_matcher', FILING_MATCHER_EXPECTED],
  [SEARCH_RERANK_MODEL, SEARCH_RERANK_EXPECTED],
]);

/**
 * The expected inputs of a model name: the nine names of model-specs.json. Null for any other name
 * (J-models.poll answers feature_mismatch).
 */
export function expectedModel(name: string): ExpectedModel | null {
  return EXPECTED_BY_NAME.get(name) ?? null;
}
