import { compileGbdt } from '../gbdt.ts';
import type { CompiledGbdt } from '../gbdt.ts';
import { GbdtModelFileSchema } from '../model-file.ts';
import type { GbdtModelFile } from '../model-file.ts';
import {
  VOTES_MODEL_ALPHAS,
  VOTES_MODEL_CODES,
  VOTES_MODEL_FEATURES,
  VOTES_MODEL_NAMES,
  VotesModelError,
  type CompiledVotesModels,
  type VotesModelSlot,
} from './votes-model.ts';

// L-votes-model's compileVotesModels. It sits apart from votes-model.ts because it parses with
// model-file.ts's schema, and model-file.ts reads votes-model.ts's constants while it loads.

const CATEGORICAL_FEATURES = ['office_type', 'state', 'turnout_class'] as const;

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function hasVotesFeatures(file: GbdtModelFile): boolean {
  if (!sameList(file.feature_names, VOTES_MODEL_FEATURES)) {
    return false;
  }
  const keys = Object.keys(file.categories);
  if (
    keys.length !== CATEGORICAL_FEATURES.length ||
    !CATEGORICAL_FEATURES.every((key) => Object.hasOwn(file.categories, key))
  ) {
    return false;
  }
  return CATEGORICAL_FEATURES.every((key) =>
    sameList(file.categories[key] ?? [], VOTES_MODEL_CODES[key]),
  );
}

function compileSlot(slot: VotesModelSlot, value: unknown): CompiledGbdt {
  if (value === null || typeof value !== 'object') {
    throw new VotesModelError('parse', slot);
  }
  const parsed = GbdtModelFileSchema.safeParse(value);
  if (!parsed.success) {
    throw new VotesModelError('parse', slot);
  }
  const file = parsed.data;
  if (file.name !== VOTES_MODEL_NAMES[slot]) {
    throw new VotesModelError('name', slot);
  }
  const alpha = VOTES_MODEL_ALPHAS[slot];
  const objectiveOk =
    alpha === null
      ? file.objective === 'regression' && file.quantile_alpha === null
      : file.objective === 'quantile' && file.quantile_alpha === alpha;
  if (!objectiveOk) {
    throw new VotesModelError('objective', slot);
  }
  if (!hasVotesFeatures(file)) {
    throw new VotesModelError('features', slot);
  }
  return compileGbdt(file);
}

/** Parses, checks and compiles the three stored model files (the `model` column of the active rows), slot by slot. */
export function compileVotesModels(
  files: Readonly<Record<VotesModelSlot, unknown>>,
): CompiledVotesModels {
  const point = compileSlot('point', files.point);
  const q10 = compileSlot('q10', files.q10);
  const q90 = compileSlot('q90', files.q90);
  return { point, q10, q90 };
}
