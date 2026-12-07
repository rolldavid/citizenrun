// PIPE-owner-saves: `pipeline-state/owner-saves/index.json` (OwnerSavesIndexSchema), rewritten
// by every load: the stored saves with their items and seeds, and the folder's unmatched files.
import { OwnerSavesIndexSchema } from '@citizenrun/shared';
import type { OwnerSaveEntry, OwnerSavesIndex } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';

export type UnmatchedLocal = OwnerSavesIndex['unmatched_local'][number];

/** The index the last load wrote; null when there is none or it fails its schema. */
export function readOwnerSavesIndex(ctx: RunContext): Promise<OwnerSavesIndex | null> {
  return ctx.bucket.readIndexFile(bucketKeys.ownerSavesIndex(), OwnerSavesIndexSchema);
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * The new index: saves in folder then save-id order, unmatched files in folder then name order,
 * and `new_since_previous` the saves whose SHA-256 the previous index lacked.
 */
export function buildOwnerSavesIndex(input: {
  readonly now: Date;
  readonly previous: OwnerSavesIndex | null;
  readonly saves: readonly OwnerSaveEntry[];
  readonly unmatched: readonly UnmatchedLocal[];
}): OwnerSavesIndex {
  const known = new Set((input.previous?.saves ?? []).map((save) => save.sha256));
  const saves = [...input.saves].sort(
    (a, b) => byteOrder(a.folder, b.folder) || byteOrder(a.save_id, b.save_id),
  );
  const unmatched = [...input.unmatched].sort(
    (a, b) => byteOrder(a.folder, b.folder) || byteOrder(a.name, b.name),
  );
  return OwnerSavesIndexSchema.parse({
    version: 1,
    generated_at: input.now.toISOString(),
    previous_generated_at: input.previous?.generated_at ?? null,
    new_since_previous: saves.filter((save) => !known.has(save.sha256)).length,
    saves,
    unmatched_local: unmatched,
  });
}

export function writeOwnerSavesIndex(ctx: RunContext, index: OwnerSavesIndex): Promise<void> {
  return ctx.bucket.putJson(bucketKeys.ownerSavesIndex(), index, OwnerSavesIndexSchema);
}
