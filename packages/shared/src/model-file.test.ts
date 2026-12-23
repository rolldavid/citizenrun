import { describe, expect, it } from 'vitest';
import { seededRandom } from './testing/random.ts';
import tiny from './gbdt/__fixtures__/tiny.json' with { type: 'json' };
import specs from './model-specs.json' with { type: 'json' };
import { compileGbdt, featureVector, predict, predictRaw } from './gbdt.ts';
import { linearPredict, linearRaw } from './linear-model.ts';
import { FEED_RANKER_INPUTS } from './feed/ranker.ts';
import { EASE_WEIGHTS } from './scoring/ease-weights.ts';
import { TURNOUT_TABLE } from './scoring/turnout.ts';
import { VOTES_MODEL_CODES, VOTES_MODEL_FEATURES } from './scoring/votes-model.ts';
import { SEARCH_RERANK_FEATURES } from './search/rerank.ts';
import {
  GbdtModelFileSchema,
  MODEL_MAX_BYTES,
  PARITY_ROWS,
  expectedModel,
  validateModel,
  type ExpectedModel,
  type GbdtModelFile,
  type GbdtNode,
  type LinearModelFile,
  type ParityFile,
} from './model-file.ts';

const PARITY_SEED = 20270101;

const TINY_EXPECTED: ExpectedModel = {
  format: 'gbdt-v1',
  featureNames: ['x_num', 'x_zero', 'x_cat'],
  categories: { x_cat: ['post', 'run_against', 'deadline', 'results'] },
};

const LINEAR: LinearModelFile = {
  format: 'linear-v1',
  name: 'fixture_linear',
  version: '20270101-0000000',
  link: 'logit',
  intercept: -1.0,
  features: [
    { name: 'name_sim', coef: 4.0, mean: 0.5, scale: 0.25, sign: 1 },
    { name: 'same_office', coef: 1.5, mean: 0.3, scale: 0.45, sign: 1 },
    { name: 'suffix_conflict', coef: -2.0, mean: 0.05, scale: 0.2, sign: -1 },
  ],
  metrics: {},
};

const LINEAR_EXPECTED: ExpectedModel = {
  format: 'linear-v1',
  featureNames: ['name_sim', 'same_office', 'suffix_conflict'],
  categories: {},
};

function tinyModel(): GbdtModelFile {
  return GbdtModelFileSchema.parse(structuredClone(tiny));
}

function pick<T>(random: () => number, choices: readonly T[]): T {
  const choice = choices[Math.floor(random() * choices.length)];
  if (choice === undefined) {
    throw new Error('no choice');
  }
  return choice;
}

/**
 * 200 rows of fixture features with missing values, zeros, and negative, unseen and fractional codes.
 * Any other name of `categories` takes one of its category strings or an unseen one (ML-parity step 5).
 */
function fixtureRows(
  names: readonly string[],
  categories: Readonly<Record<string, readonly string[]>> = {},
): Record<string, number | string>[] {
  const random = seededRandom(PARITY_SEED);
  return Array.from({ length: PARITY_ROWS }, () => {
    const features: Record<string, number | string> = {};
    for (const name of names) {
      if (random() < 0.15) {
        continue;
      }
      const values = Object.hasOwn(categories, name) ? categories[name] : undefined;
      if (name === 'x_zero') {
        features[name] = pick(random, [0, 1e-36, -1e-36, random() * 4 - 2]);
      } else if (name === 'x_cat') {
        features[name] = pick(random, [
          'post',
          'run_against',
          'deadline',
          'results',
          'not_a_type',
          -1,
          -0.5,
          2.7,
        ]);
      } else if (values !== undefined) {
        features[name] = pick(random, [...values, 'not_a_value']);
      } else {
        features[name] = random() * 3 - 1;
      }
    }
    return features;
  });
}

/** The parity file of a gbdt model, scored by the evaluator itself. */
function gbdtParity(model: GbdtModelFile): ParityFile {
  const compiled = compileGbdt(model);
  return {
    format: 'parity-v1',
    model: { name: model.name, version: model.version },
    rows: fixtureRows(model.feature_names, model.categories).map((features) => {
      const x = featureVector(compiled, features);
      return { features, raw: predictRaw(compiled, x), prediction: predict(compiled, x) };
    }),
  };
}

/** The parity file of a linear model, scored by the evaluator itself. */
function linearParity(model: LinearModelFile): ParityFile {
  const names = model.features.map((feature) => feature.name);
  return {
    format: 'parity-v1',
    model: { name: model.name, version: model.version },
    rows: fixtureRows(names).map((features) => {
      const values: Record<string, number> = {};
      for (const [key, value] of Object.entries(features)) {
        if (typeof value === 'number') {
          values[key] = value;
        }
      }
      return {
        features: values,
        raw: linearRaw(model, values),
        prediction: linearPredict(model, values),
      };
    }),
  };
}

type CheckOptions = {
  modelJson?: string;
  metrics?: string | null;
  parity?: ParityFile | string;
  expected?: ExpectedModel;
};

/** validateModel on a gbdt model object, with its own parity file, `{}` metrics and the tiny names. */
function checkGbdt(model: unknown, options: CheckOptions = {}): ReturnType<typeof validateModel> {
  const parity = options.parity ?? gbdtParity(model as GbdtModelFile);
  return validateModel(
    options.modelJson ?? JSON.stringify(model),
    options.metrics === undefined ? '{}' : options.metrics,
    typeof parity === 'string' ? parity : JSON.stringify(parity),
    options.expected ?? TINY_EXPECTED,
  );
}

function checkLinear(
  model: LinearModelFile,
  options: CheckOptions = {},
): ReturnType<typeof validateModel> {
  const parity = options.parity ?? linearParity(model);
  return validateModel(
    JSON.stringify(model),
    options.metrics === undefined ? '{}' : options.metrics,
    typeof parity === 'string' ? parity : JSON.stringify(parity),
    options.expected ?? LINEAR_EXPECTED,
  );
}

/** `json` followed by spaces up to `length` code units. */
function padTo(json: string, length: number): string {
  return json + ' '.repeat(length - json.length);
}

function splitAt(model: GbdtModelFile, tree: number): Exclude<GbdtNode, { leaf_value: number }> {
  const node = model.trees[tree];
  if (node === undefined || 'leaf_value' in node) {
    throw new Error(`tree ${String(tree)} is not a split`);
  }
  return node;
}

/** A chain of `depth` categorical splits on x_cat, the deepest path running right. */
function chain(depth: number): GbdtNode {
  let node: GbdtNode = { leaf_value: 0.01 };
  for (let i = 0; i < depth; i += 1) {
    node = {
      split_feature: 2,
      decision_type: '==',
      threshold: [i % 4],
      default_left: false,
      missing_type: 'NaN',
      left_child: { leaf_value: i / 1000 },
      right_child: node,
    };
  }
  return node;
}

/** A balanced tree of numerical splits on x_num with exactly `leaves` leaves. */
function withLeaves(leaves: number, low = -1, high = 2): GbdtNode {
  if (leaves === 1) {
    return { leaf_value: (low + high) / 10 };
  }
  const middle = (low + high) / 2;
  const left = Math.floor(leaves / 2);
  return {
    split_feature: 0,
    decision_type: '<=',
    threshold: middle,
    default_left: true,
    missing_type: 'NaN',
    left_child: withLeaves(left, low, middle),
    right_child: withLeaves(leaves - left, middle, high),
  };
}

function expectedOf(name: string): ExpectedModel {
  const expected = expectedModel(name);
  if (expected === null) {
    throw new Error(`no expected inputs for ${name}`);
  }
  return expected;
}

describe('validateModel', () => {
  it('a valid model passes', () => {
    expect(checkGbdt(tinyModel())).toBeNull();
    expect(checkLinear(LINEAR)).toBeNull();
  });

  describe('too_large', () => {
    it('counts the file padded past the limit', () => {
      const model = tinyModel();
      const json = JSON.stringify(model);
      expect(checkGbdt(model, { modelJson: padTo(json, MODEL_MAX_BYTES + 1) })).toBe('too_large');
      expect(checkGbdt(model, { modelJson: padTo(json, MODEL_MAX_BYTES) })).toBeNull();
    });

    it('counts bytes of UTF-8, not code units', () => {
      const model = { ...tinyModel(), lightgbm_version: '4.7.0éé' };
      const json = JSON.stringify(model);
      // 4,999,999 code units, two of them two bytes long: 5,000,001 bytes.
      expect(checkGbdt(model, { modelJson: padTo(json, MODEL_MAX_BYTES - 1) })).toBe('too_large');
      expect(checkGbdt(model, { modelJson: padTo(json, MODEL_MAX_BYTES - 2) })).toBeNull();
    });

    it('counts a surrogate pair as four bytes and a lone surrogate as three', () => {
      const model = { ...tinyModel(), lightgbm_version: '4.7.0\u{1F600}' };
      const json = JSON.stringify(model);
      // One code point of four bytes in two code units.
      expect(checkGbdt(model, { modelJson: padTo(json, MODEL_MAX_BYTES - 2) })).toBeNull();
      expect(checkGbdt(model, { modelJson: padTo(json, MODEL_MAX_BYTES - 1) })).toBe('too_large');

      const lone = '\ud800'.repeat(1_666_667);
      expect(checkGbdt(model, { modelJson: lone })).toBe('too_large');
      expect(checkGbdt(model, { modelJson: `${'\ud800'.repeat(1_666_666)}  ` })).toBe('bad_format');
    });
  });

  describe('bad_format', () => {
    it('refuses a file that is not JSON', () => {
      expect(checkGbdt(tinyModel(), { modelJson: 'nope' })).toBe('bad_format');
    });

    it('refuses keys and values the schema does not allow', () => {
      expect(checkGbdt({ ...tinyModel(), extra: 1 })).toBe('bad_format');
      expect(checkGbdt({ ...tinyModel(), num_tree_per_iteration: 2 })).toBe('bad_format');
      expect(checkGbdt({ ...tinyModel(), average_output: true })).toBe('bad_format');
      expect(checkGbdt({ ...tinyModel(), version: '2027-01-01' })).toBe('bad_format');
      expect(checkGbdt({ ...tinyModel(), format: 'linear-v1' })).toBe('bad_format');
    });

    it('refuses a linear tree leaf', () => {
      const model = tinyModel();
      const trees: unknown[] = [...model.trees.slice(0, 2), { leaf_value: 0.02, leaf_const: 0.1 }];
      expect(checkGbdt({ ...model, trees }, { parity: gbdtParity(model) })).toBe('bad_format');
    });

    it('refuses a split feature past the feature names', () => {
      const model = tinyModel();
      const parity = gbdtParity(model);
      splitAt(model, 1).split_feature = 3;
      expect(checkGbdt(model, { parity })).toBe('bad_format');
    });

    it('caps the depth of a tree', () => {
      const deepest = { ...tinyModel(), trees: [...tinyModel().trees, chain(64)] };
      expect(checkGbdt(deepest)).toBeNull();
      const tooDeep = { ...tinyModel(), trees: [...tinyModel().trees, chain(65)] };
      expect(checkGbdt(tooDeep, { parity: gbdtParity(deepest) })).toBe('bad_format');
    });

    it('refuses a very deep tree without overflowing the stack', () => {
      const depth = 20_000;
      const split =
        '{"split_feature":2,"decision_type":"==","threshold":[1],"default_left":false,' +
        '"missing_type":"NaN","left_child":{"leaf_value":0},"right_child":';
      const tree = `${split.repeat(depth)}{"leaf_value":0}${'}'.repeat(depth)}`;
      const json = JSON.stringify({ ...tinyModel(), trees: [] }).replace(
        '"trees":[]',
        `"trees":[${tree}]`,
      );
      expect(checkGbdt(tinyModel(), { modelJson: json })).toBe('bad_format');
    });

    it('caps the leaves of a tree', () => {
      const most = { ...tinyModel(), trees: [withLeaves(1024)] };
      expect(checkGbdt(most)).toBeNull();
      const tooMany = { ...tinyModel(), trees: [withLeaves(1025)] };
      expect(checkGbdt(tooMany, { parity: gbdtParity(most) })).toBe('bad_format');
    });

    it('caps the number of trees', () => {
      const leaves = (count: number): GbdtNode[] =>
        Array.from({ length: count }, () => ({ leaf_value: 0.001 }));
      const most = { ...tinyModel(), trees: leaves(2000) };
      expect(checkGbdt(most)).toBeNull();
      expect(checkGbdt({ ...tinyModel(), trees: leaves(2001) }, { parity: gbdtParity(most) })).toBe(
        'bad_format',
      );
    });

    it('refuses numbers that disagree with the objective', () => {
      const parity = gbdtParity(tinyModel());
      expect(checkGbdt({ ...tinyModel(), sigmoid: 2 }, { parity })).toBe('bad_format');
      expect(checkGbdt({ ...tinyModel(), sigmoid: null }, { parity })).toBe('bad_format');
      expect(
        checkGbdt(
          { ...tinyModel(), objective: 'quantile', sigmoid: null, quantile_alpha: null },
          { parity },
        ),
      ).toBe('bad_format');
      expect(
        checkGbdt(
          { ...tinyModel(), objective: 'regression', sigmoid: 1, quantile_alpha: null },
          { parity },
        ),
      ).toBe('bad_format');
      expect(
        checkGbdt(
          { ...tinyModel(), objective: 'regression', sigmoid: null, quantile_alpha: 0.5 },
          { parity },
        ),
      ).toBe('bad_format');
    });

    it('accepts a quantile model with its alpha', () => {
      expect(
        checkGbdt({ ...tinyModel(), objective: 'quantile', sigmoid: null, quantile_alpha: 0.9 }),
      ).toBeNull();
    });

    it('refuses a linear file that breaks its schema', () => {
      expect(checkLinear({ ...LINEAR, link: 'probit' } as unknown as LinearModelFile)).toBe(
        'bad_format',
      );
      const zeroScale = {
        ...LINEAR,
        features: [{ ...LINEAR.features[0], scale: 0 }],
      } as LinearModelFile;
      expect(checkLinear(zeroScale, { parity: linearParity(LINEAR) })).toBe('bad_format');
    });
  });

  it('unsupported_objective', () => {
    const parity = gbdtParity(tinyModel());
    expect(checkGbdt({ ...tinyModel(), objective: 'multiclass', sigmoid: null }, { parity })).toBe(
      'unsupported_objective',
    );
    expect(
      checkGbdt({ ...tinyModel(), objective: 'regression sqrt', sigmoid: null }, { parity }),
    ).toBe('unsupported_objective');
    expect(
      checkGbdt(
        { ...tinyModel(), objective: 'quantile_l2', sigmoid: null, quantile_alpha: 0.5 },
        { parity },
      ),
    ).toBe('unsupported_objective');
  });

  it('missing_metrics', () => {
    for (const metrics of [null, '[1]', 'null', 'nope', '3']) {
      expect(checkGbdt(tinyModel(), { metrics }), String(metrics)).toBe('missing_metrics');
    }
  });

  it('feature_mismatch', () => {
    const reordered = { ...TINY_EXPECTED, featureNames: ['x_zero', 'x_num', 'x_cat'] };
    expect(checkGbdt(tinyModel(), { expected: reordered })).toBe('feature_mismatch');
    const missing = { ...TINY_EXPECTED, featureNames: ['x_num', 'x_zero'] };
    expect(checkGbdt(tinyModel(), { expected: missing })).toBe('feature_mismatch');
    const linear = { ...LINEAR_EXPECTED, featureNames: ['name_sim', 'same_office'] };
    expect(checkLinear(LINEAR, { expected: linear })).toBe('feature_mismatch');
  });

  it('categories_mismatch', () => {
    const reordered = {
      ...TINY_EXPECTED,
      categories: { x_cat: ['run_against', 'post', 'deadline', 'results'] },
    };
    expect(checkGbdt(tinyModel(), { expected: reordered })).toBe('categories_mismatch');
    const keyMissing = { ...TINY_EXPECTED, categories: {} };
    expect(checkGbdt(tinyModel(), { expected: keyMissing })).toBe('categories_mismatch');
    const keyAdded = {
      ...TINY_EXPECTED,
      categories: { ...TINY_EXPECTED.categories, x_num: ['a'] },
    };
    expect(checkGbdt(tinyModel(), { expected: keyAdded })).toBe('categories_mismatch');
    const linear = { ...LINEAR_EXPECTED, categories: { name_sim: ['a'] } };
    expect(checkLinear(LINEAR, { expected: linear })).toBe('categories_mismatch');
  });

  it('sign_violation', () => {
    const against = {
      ...LINEAR,
      features: LINEAR.features.map((feature) =>
        feature.name === 'name_sim' ? { ...feature, coef: -0.1 } : feature,
      ),
    };
    expect(checkLinear(against)).toBe('sign_violation');
    const negativeAgainst = {
      ...LINEAR,
      features: LINEAR.features.map((feature) =>
        feature.name === 'suffix_conflict' ? { ...feature, coef: 0.1 } : feature,
      ),
    };
    expect(checkLinear(negativeAgainst)).toBe('sign_violation');
    const clamped = {
      ...LINEAR,
      features: LINEAR.features.map((feature) =>
        feature.name === 'name_sim' ? { ...feature, coef: 0 } : feature,
      ),
    };
    expect(checkLinear(clamped)).toBeNull();
  });

  describe('parity_failed', () => {
    it('holds the scores to 1e-9', () => {
      const model = tinyModel();
      const off = gbdtParity(model);
      const first = off.rows[0];
      if (first === undefined) {
        throw new Error('no rows');
      }
      first.raw += 2e-9;
      expect(checkGbdt(model, { parity: off })).toBe('parity_failed');

      const close = gbdtParity(model);
      const closeFirst = close.rows[0];
      if (closeFirst === undefined) {
        throw new Error('no rows');
      }
      closeFirst.raw += 5e-10;
      expect(checkGbdt(model, { parity: close })).toBeNull();

      const prediction = gbdtParity(model);
      const predictionFirst = prediction.rows[0];
      if (predictionFirst === undefined) {
        throw new Error('no rows');
      }
      predictionFirst.prediction -= 2e-9;
      expect(checkGbdt(model, { parity: prediction })).toBe('parity_failed');
    });

    it('needs exactly the parity rows of the same model', () => {
      const model = tinyModel();
      const parity = gbdtParity(model);
      expect(checkGbdt(model, { parity: { ...parity, rows: parity.rows.slice(1) } })).toBe(
        'parity_failed',
      );
      expect(
        checkGbdt(model, {
          parity: { ...parity, model: { ...parity.model, version: '20270102-0000000' } },
        }),
      ).toBe('parity_failed');
      expect(
        checkGbdt(model, {
          parity: { ...parity, model: { ...parity.model, name: 'fixture_other' } },
        }),
      ).toBe('parity_failed');
      expect(checkGbdt(model, { parity: 'nope' })).toBe('parity_failed');
    });

    it('refuses a raw score written as a string', () => {
      const model = tinyModel();
      const parity = gbdtParity(model);
      const rows: unknown[] = [{ ...parity.rows[0], raw: 'NaN' }, ...parity.rows.slice(1)];
      expect(checkGbdt(model, { parity: JSON.stringify({ ...parity, rows }) })).toBe(
        'parity_failed',
      );
    });

    it('refuses a string value in a linear row', () => {
      const parity = linearParity(LINEAR);
      const first = parity.rows[0];
      if (first === undefined) {
        throw new Error('no rows');
      }
      first.features = { ...first.features, same_office: 'yes' };
      expect(checkLinear(LINEAR, { parity })).toBe('parity_failed');
    });
  });

  it('checks run in order', () => {
    const model = tinyModel();
    const parity = gbdtParity(model);
    const badParity = { ...parity, rows: parity.rows.slice(1) };
    const wrongNames = { ...TINY_EXPECTED, featureNames: ['x_zero', 'x_num', 'x_cat'] };
    const wrongCategories = { ...TINY_EXPECTED, categories: {} };

    expect(checkGbdt(model, { modelJson: `{${' '.repeat(MODEL_MAX_BYTES)}` })).toBe('too_large');
    expect(
      checkGbdt({ ...model, objective: 'multiclass', sigmoid: null, extra: 1 }, { parity }),
    ).toBe('bad_format');
    expect(
      checkGbdt({ ...model, objective: 'multiclass', sigmoid: null }, { parity, metrics: null }),
    ).toBe('unsupported_objective');
    expect(checkGbdt(model, { metrics: null, expected: wrongNames })).toBe('missing_metrics');
    expect(checkGbdt(model, { expected: { ...wrongNames, categories: {} } })).toBe(
      'feature_mismatch',
    );
    expect(checkGbdt(model, { expected: wrongCategories, parity: badParity })).toBe(
      'categories_mismatch',
    );

    const against = {
      ...LINEAR,
      features: LINEAR.features.map((feature) =>
        feature.name === 'name_sim' ? { ...feature, coef: -0.1 } : feature,
      ),
    };
    const linearBadParity = linearParity(against);
    expect(checkLinear(against, { parity: { ...linearBadParity, rows: [] } })).toBe(
      'sign_violation',
    );
  });

  it('never throws for any string input', () => {
    const random = seededRandom(PARITY_SEED);
    const json = JSON.stringify(tinyModel());
    const parity = JSON.stringify(gbdtParity(tinyModel()));
    const alphabet = Array.from('{}[]":,0123456789.-eE ntrufalsx_\\');
    for (let i = 0; i < 300; i += 1) {
      const cut = Math.floor(random() * json.length);
      const noise = Array.from({ length: 4 }, () => pick(random, alphabet)).join('');
      const mangled = json.slice(0, cut) + noise + json.slice(cut + 4);
      expect(() => validateModel(mangled, '{}', parity, TINY_EXPECTED)).not.toThrow();
      expect(() => validateModel(json, mangled, mangled, TINY_EXPECTED)).not.toThrow();
    }
  });
});

/** The launch signs of the Ease weights, in weights order (D-290). */
const EASE_SIGNS: Readonly<Record<string, -1 | 1>> = {
  votes_to_win: -1,
  uncontested: 1,
  open_seat: 1,
  margin: 1,
  incumbent_cash: -1,
  cash_advantage: -1,
  ballot_cost: -1,
  deadline_pressure: -1,
};

/** A hand-built votes model: a categorical split on office_type, then a numerical split on log10_electorate. */
function votesModel(name: string, objective: string, alpha: number | null): GbdtModelFile {
  return GbdtModelFileSchema.parse({
    format: 'gbdt-v1',
    name,
    version: '20281120-1a2b3c4',
    lightgbm_version: '4.7.0',
    objective,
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
    trees: [
      {
        split_feature: 0,
        decision_type: '==',
        threshold: [3],
        default_left: false,
        missing_type: 'NaN',
        left_child: { leaf_value: 0.05 },
        right_child: { leaf_value: 0.12 },
      },
      {
        split_feature: 3,
        decision_type: '<=',
        threshold: 4.0,
        default_left: true,
        missing_type: 'NaN',
        left_child: { leaf_value: 0.01 },
        right_child: { leaf_value: -0.02 },
      },
    ],
  });
}

/** A linear model of `features` named `name`, with mean 0 and scale 1. */
function linearModel(
  name: string,
  features: readonly { name: string; coef: number; sign: -1 | 0 | 1 }[],
): LinearModelFile {
  return {
    format: 'linear-v1',
    name,
    version: '20281120-1a2b3c4',
    link: 'logit',
    intercept: 0.3,
    features: features.map((feature) => ({ ...feature, mean: 0, scale: 1 })),
    metrics: {},
  };
}

/** An Ease calibration model in weights order: each coefficient on its launch sign's side, open_seat at 0. */
function easeModel(): LinearModelFile {
  return linearModel(
    'ease_calibration',
    Object.keys(EASE_WEIGHTS.weights).map((key) => {
      const sign = EASE_SIGNS[key] ?? 0;
      return { name: key, coef: key === 'open_seat' ? 0.0 : sign * 0.4, sign };
    }),
  );
}

/** A hand-built search re-rank model: a numerical split on rules_rank, then a categorical one on office_level. */
function searchModel(): GbdtModelFile {
  return GbdtModelFileSchema.parse({
    format: 'gbdt-v1',
    name: 'search_rerank',
    version: '20281120-1a2b3c4',
    lightgbm_version: '4.7.0',
    objective: 'binary sigmoid:1',
    sigmoid: 1,
    quantile_alpha: null,
    num_tree_per_iteration: 1,
    average_output: false,
    feature_names: [...SEARCH_RERANK_FEATURES],
    categories: { office_level: ['local', 'county', 'state', 'federal', 'special'] },
    trees: [
      {
        split_feature: 0,
        decision_type: '<=',
        threshold: 2.5,
        default_left: true,
        missing_type: 'NaN',
        left_child: { leaf_value: 0.2 },
        right_child: { leaf_value: -0.1 },
      },
      {
        split_feature: 1,
        decision_type: '==',
        threshold: [0, 1],
        default_left: false,
        missing_type: 'NaN',
        left_child: { leaf_value: 0.05 },
        right_child: { leaf_value: -0.05 },
      },
    ],
  });
}

describe('expected inputs by name', () => {
  it('knows the nine model names', () => {
    for (const name of ['feed_engage', 'feed_deep', 'feed_hide']) {
      const expected = expectedOf(name);
      expect(expected.format).toBe('gbdt-v1');
      expect(expected.featureNames).toEqual(FEED_RANKER_INPUTS);
      expect(Object.keys(expected.categories)).toEqual([
        'card_type',
        'office_level',
        'item_issue',
        'platform',
      ]);
    }
    for (const name of ['votes_share', 'votes_share_q10', 'votes_share_q90']) {
      const expected = expectedOf(name);
      expect(expected.format).toBe('gbdt-v1');
      expect(expected.featureNames).toEqual(VOTES_MODEL_FEATURES);
      expect(Object.keys(expected.categories)).toEqual(['office_type', 'state', 'turnout_class']);
      expect(expected.categories.office_type).toEqual(VOTES_MODEL_CODES.office_type);
      expect(expected.categories.state).toEqual(VOTES_MODEL_CODES.state);
      expect(expected.categories.turnout_class).toEqual(VOTES_MODEL_CODES.turnout_class);
    }
    expect(expectedOf('ease_calibration')).toEqual({
      format: 'linear-v1',
      featureNames: [
        'votes_to_win',
        'uncontested',
        'open_seat',
        'margin',
        'incumbent_cash',
        'cash_advantage',
        'ballot_cost',
        'deadline_pressure',
      ],
      categories: {},
    });
    expect(expectedOf('ease_calibration').featureNames).toEqual(Object.keys(EASE_WEIGHTS.weights));
    expect(expectedOf('filing_matcher')).toEqual({
      format: 'linear-v1',
      featureNames: ['name_sim', 'same_office', 'same_place', 'alias_hit', 'party_match'],
      categories: {},
    });
    expect(expectedOf('search_rerank')).toEqual({
      format: 'gbdt-v1',
      featureNames: SEARCH_RERANK_FEATURES,
      categories: { office_level: ['local', 'county', 'state', 'federal', 'special'] },
    });
  });

  it('gives null for every other name', () => {
    for (const name of ['votes_point', 'search', 'constructor', 'feed', '']) {
      expect(expectedModel(name), name).toBeNull();
    }
  });
});

describe('model-specs mirrors the constants', () => {
  it('lists the nine models with their expected inputs', () => {
    expect(specs.format).toBe('model-specs-v1');
    expect(Object.keys(specs.models)).toEqual([
      'feed_engage',
      'feed_deep',
      'feed_hide',
      'votes_share',
      'votes_share_q10',
      'votes_share_q90',
      'ease_calibration',
      'filing_matcher',
      'search_rerank',
    ]);
    for (const [name, spec] of Object.entries(specs.models)) {
      const expected = expectedOf(name);
      expect(spec.feature_names, name).toEqual(expected.featureNames);
      expect(spec.categories, name).toEqual(expected.categories);
      expect(Object.keys(spec.categories), name).toEqual(Object.keys(expected.categories));
    }
  });

  it('holds the turnout table shares', () => {
    expect(Object.keys(specs.turnout_share_pct)).toEqual(Object.keys(TURNOUT_TABLE));
    for (const [turnoutClass, entry] of Object.entries(TURNOUT_TABLE)) {
      expect((specs.turnout_share_pct as Record<string, number>)[turnoutClass], turnoutClass).toBe(
        entry.sharePct,
      );
    }
  });
});

describe('the models of the later trainers register', () => {
  it('a votes model with the expected inputs registers', () => {
    const expected = expectedOf('votes_share');
    const model = votesModel('votes_share', 'regression', null);
    const parity = gbdtParity(model);
    // The parity rows carry category strings, and some take the categorical split's code 3.
    expect(VOTES_MODEL_CODES.office_type[3]).toBe('city-officer');
    expect(parity.rows.some((row) => row.features.office_type === 'city-officer')).toBe(true);
    expect(checkGbdt(model, { expected })).toBeNull();

    const reversed = {
      ...model,
      categories: { ...model.categories, state: [...VOTES_MODEL_CODES.state].reverse() },
    };
    expect(checkGbdt(reversed, { expected, parity })).toBe('categories_mismatch');

    const fourInputs = { ...model, feature_names: [...VOTES_MODEL_FEATURES].slice(0, 4) };
    expect(checkGbdt(fourInputs, { expected, parity })).toBe('feature_mismatch');
  });

  it('a range model keeps its alpha', () => {
    const expected = expectedOf('votes_share_q10');
    const model = votesModel('votes_share_q10', 'quantile', 0.1);
    expect(checkGbdt(model, { expected })).toBeNull();
    expect(
      checkGbdt({ ...model, quantile_alpha: null }, { expected, parity: gbdtParity(model) }),
    ).toBe('bad_format');
  });

  it('an Ease calibration model registers with its signs', () => {
    const expected = expectedOf('ease_calibration');
    const model = easeModel();
    expect(checkLinear(model, { expected })).toBeNull();

    const wrongSide = {
      ...model,
      features: model.features.map((feature) =>
        feature.name === 'open_seat' ? { ...feature, coef: -0.2 } : feature,
      ),
    };
    expect(checkLinear(wrongSide, { expected })).toBe('sign_violation');

    const swapped = [...model.features];
    const margin = swapped.findIndex((feature) => feature.name === 'margin');
    const openSeat = swapped.findIndex((feature) => feature.name === 'open_seat');
    const marginFeature = swapped[margin];
    const openSeatFeature = swapped[openSeat];
    if (marginFeature === undefined || openSeatFeature === undefined) {
      throw new Error('no margin or open_seat feature');
    }
    swapped[margin] = openSeatFeature;
    swapped[openSeat] = marginFeature;
    expect(checkLinear({ ...model, features: swapped }, { expected })).toBe('feature_mismatch');
  });

  it('a search model with the expected inputs registers', () => {
    const expected = expectedOf('search_rerank');
    const model = searchModel();
    // The export writes office_level as its code, so the parity rows do too.
    const compiled = compileGbdt(model);
    const levels = expected.categories.office_level ?? [];
    const rows = fixtureRows(model.feature_names).map((features, index) => {
      const coded = { ...features, rules_rank: index % 6, office_level: index % levels.length };
      const x = featureVector(compiled, coded);
      return { features: coded, raw: predictRaw(compiled, x), prediction: predict(compiled, x) };
    });
    const parity: ParityFile = { ...gbdtParity(model), rows };
    expect(rows).toHaveLength(PARITY_ROWS);
    expect(rows[0]?.raw).toBeCloseTo(0.25, 12);
    expect(rows[3]?.raw).toBeCloseTo(-0.15, 12);
    expect(checkGbdt(model, { expected, parity })).toBeNull();

    const noQuestion = {
      ...model,
      feature_names: model.feature_names.filter((name) => name !== 'question'),
    };
    expect(checkGbdt(noQuestion, { expected, parity })).toBe('feature_mismatch');
    const reversed = { ...model, categories: { office_level: [...levels].reverse() } };
    expect(checkGbdt(reversed, { expected, parity })).toBe('categories_mismatch');
  });

  it('a filing matcher model registers', () => {
    const expected = expectedOf('filing_matcher');
    const model = linearModel(
      'filing_matcher',
      ['name_sim', 'same_office', 'same_place', 'alias_hit', 'party_match'].map((name, index) => ({
        name,
        coef: 0.5 - index * 0.2,
        sign: 0,
      })),
    );
    expect(checkLinear(model, { expected })).toBeNull();

    const asTrees = votesModel('filing_matcher', 'regression', null);
    expect(checkGbdt(asTrees, { expected, parity: gbdtParity(asTrees) })).toBe('bad_format');
  });
});
