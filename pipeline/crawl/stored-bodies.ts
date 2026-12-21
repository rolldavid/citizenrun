import type { RunContext } from '../lib/runner.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { BODIES_FILE, BODIES_STAGE, StoredGoverningBodySchema } from './registry-schema.ts';
import type { GoverningBodyRow } from './registry-schema.ts';

/** Preserve a missing stage separately from a completed output with no usable bodies. */
export async function loadStoredBodies(
  ctx: RunContext,
  state: string,
): Promise<readonly GoverningBodyRow[] | null> {
  const rows = await loadStageRows(
    ctx,
    BODIES_STAGE,
    state,
    BODIES_FILE,
    StoredGoverningBodySchema,
  );
  return rows?.filter((row) => row !== null) ?? null;
}
