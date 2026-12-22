import { modelVersions } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  VOTES_MODEL_ALPHAS,
  VOTES_MODEL_CODES,
  VOTES_MODEL_FEATURES,
  VOTES_MODEL_NAMES,
  newId,
} from '@citizenrun/shared';
import type { GbdtModelFile, VotesModelSlot } from '@citizenrun/shared';

// Test fixtures only, never imported by the job: hand-built votes models (L-gbdt-format,
// L-votes-model) and their model_versions rows. The leaf values were chosen by hand.

export const VOTES_FIXTURE_VERSION = '20270301-aaaaaaa';

const SLOTS: readonly VotesModelSlot[] = ['point', 'q10', 'q90'];

/** The two leaves of each slot's one tree: left for log10_electorate <= 4, right above. */
const LEAVES: Readonly<Record<VotesModelSlot, { left: number; right: number }>> = {
  point: { left: 0.3, right: 0.12 },
  q10: { left: 0.2, right: 0.08 },
  q90: { left: 0.45, right: 0.21 },
};

function fixtureFile(slot: VotesModelSlot): GbdtModelFile {
  const alpha = VOTES_MODEL_ALPHAS[slot];
  const leaves = LEAVES[slot];
  return {
    format: 'gbdt-v1',
    name: VOTES_MODEL_NAMES[slot],
    version: VOTES_FIXTURE_VERSION,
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
    trees: [
      {
        split_feature: VOTES_MODEL_FEATURES.indexOf('log10_electorate'),
        decision_type: '<=',
        threshold: 4.0,
        default_left: true,
        missing_type: 'None',
        left_child: { leaf_value: leaves.left },
        right_child: { leaf_value: leaves.right },
      },
    ],
  };
}

/**
 * Three valid gbdt-v1 files built from VOTES_MODEL_FEATURES and VOTES_MODEL_CODES. Each is one tree:
 * a numerical split on log10_electorate (split_feature 3, threshold 4.0, '<=', default_left true,
 * missing_type 'None'); point: left 0.30, right 0.12; q10: left 0.20, right 0.08; q90: left 0.45,
 * right 0.21.
 */
export function votesFixtureModelFiles(): Record<VotesModelSlot, GbdtModelFile> {
  return { point: fixtureFile('point'), q10: fixtureFile('q10'), q90: fixtureFile('q90') };
}

/** A value for the jsonb `model` column: null, or an object as the driver would return it. */
function modelColumn(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return Object.fromEntries(Object.entries(value));
}

/**
 * Inserts one model_versions row per listed slot, with the given status per slot, in the shape of
 * the registry factory's rows. `files` replaces a slot's stored model (a wrong file, or null).
 */
export async function insertVotesModelRows(
  db: Db,
  statuses: Partial<Record<VotesModelSlot, 'candidate' | 'active' | 'retired'>>,
  files: Partial<Record<VotesModelSlot, unknown>> = {},
): Promise<void> {
  const defaults = votesFixtureModelFiles();
  for (const slot of SLOTS) {
    const status = statuses[slot];
    if (status === undefined) {
      continue;
    }
    const name = VOTES_MODEL_NAMES[slot];
    const at = new Date();
    await db.insert(modelVersions).values({
      id: newId(),
      name,
      version: VOTES_FIXTURE_VERSION,
      objectKey: `models/${name}/${VOTES_FIXTURE_VERSION}/model.json`,
      model: modelColumn(Object.hasOwn(files, slot) ? files[slot] : defaults[slot]),
      metrics: {},
      status,
      activatedAt: status === 'active' ? at : null,
      activatedBy: null,
      retiredAt: status === 'retired' ? at : null,
    });
  }
}
