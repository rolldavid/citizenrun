import type { Db } from '@citizenrun/db';
import { VOTES_MODEL_NAMES, VotesModelError, compileVotesModels } from '@citizenrun/shared';
import type { CompiledVotesModels, Logger, VotesModelSlot } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// L-votes-model, D-638: J-score.offices reads the active votes models once per run, before its
// first batch, and scores with them only when all three names are active and compile. Nothing is
// cached between runs, so a deactivation reaches the stored figures on the next run. The log lines
// carry the set's state and versions only, never a model's content.

export type ActiveVotesModels = {
  models: CompiledVotesModels;
  versions: Record<VotesModelSlot, string>;
};

type ActiveRow = { name: string; version: string; model: unknown };

const SLOTS: readonly VotesModelSlot[] = ['point', 'q10', 'q90'];

/** One read of the active votes rows (L-votes-model); null unless all three are active and usable (D-638). */
export async function loadActiveVotesModels(
  db: Db,
  log: Logger,
): Promise<ActiveVotesModels | null> {
  const names = SLOTS.map((slot) => VOTES_MODEL_NAMES[slot]);
  // index: model_versions_one_active
  const rows = await db.execute<ActiveRow>(
    sql`select name, version, model from model_versions
        where status = 'active' and name = any(${sql.param(names)}::text[])`,
    'objects',
  );
  const bySlot = new Map<VotesModelSlot, ActiveRow>();
  for (const slot of SLOTS) {
    const row = rows.find((candidate) => candidate.name === VOTES_MODEL_NAMES[slot]);
    if (row !== undefined) {
      bySlot.set(slot, row);
    }
  }
  const point = bySlot.get('point');
  const q10 = bySlot.get('q10');
  const q90 = bySlot.get('q90');
  if (point === undefined || q10 === undefined || q90 === undefined) {
    log.info('score.votes_models', {
      set: bySlot.size === 0 ? 'none' : 'incomplete',
      active: bySlot.size,
      versions: null,
    });
    return null;
  }
  let models: CompiledVotesModels;
  try {
    // The driver returns jsonb parsed: each model goes to the compiler as it is.
    models = compileVotesModels({ point: point.model, q10: q10.model, q90: q90.model });
  } catch (error) {
    // Only a model that cannot serve its slot falls back to the table; a VotesModelError is a
    // RangeError, so a broader catch would also hide other failures.
    if (!(error instanceof VotesModelError)) {
      throw error;
    }
    log.warn('score.votes_models_unusable', {
      reason: error.reason,
      name: VOTES_MODEL_NAMES[error.slot],
      version: bySlot.get(error.slot)?.version ?? null,
    });
    return null;
  }
  const versions = { point: point.version, q10: q10.version, q90: q90.version };
  log.info('score.votes_models', {
    set: 'active',
    active: 3,
    versions: `${versions.point}+${versions.q10}+${versions.q90}`,
  });
  return { models, versions };
}
