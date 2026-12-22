import {
  BUNDLE_LOAD_STATUS_KEY,
  BundleLoadStatusSchema,
  SHRINK_MIN_PERCENT,
  SHRINK_TABLES,
} from '@citizenrun/shared';
import type { BundleLoadStatus } from '@citizenrun/shared';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';

// The worker polls every fifteen minutes. A missed poll is possible. Older metadata
// must not label a new edition as live. The timing is from report start, not release time.
const MAX_AGE_MS = 60 * 60_000;
export async function currentLoads(
  bucket: DataBucket,
  now: Date,
): Promise<BundleLoadStatus | null> {
  try {
    const receipt = await bucket.readIndexFile(BUNDLE_LOAD_STATUS_KEY, BundleLoadStatusSchema);
    if (!receipt) return null;
    const checked = Date.parse(receipt.checked_at);
    const age = now.getTime() - checked;
    if (!Number.isFinite(age) || age > MAX_AGE_MS || age < -60_000) return null;
    if (receipt.loads.some((r) => r.active && !(Date.parse(r.active.loaded_at) <= checked)))
      return null;
    return receipt;
  } catch {
    // The advisory is independent of the schema revision check and of all loader gates.
    return null;
  }
}

type ActiveRows = NonNullable<BundleLoadStatus['loads'][number]['active']>['rows'];
export function shrinkWarnings(
  accepted: ActiveRows,
  files: readonly { name: string; rows: number }[],
) {
  const totals = new Map<string, number>();
  for (const f of files) totals.set(f.name, (totals.get(f.name) ?? 0) + f.rows);
  return SHRINK_TABLES.flatMap((table) => {
    const rows = totals.get(table);
    const before = accepted[table];
    // Missing files leave the table untouched. Explicitly empty files do not.
    if (rows === undefined || before === undefined || rows * 100 >= before * SHRINK_MIN_PERCENT)
      return [];
    return [
      { table, before, rows, shortfall: Math.ceil((before * SHRINK_MIN_PERCENT) / 100) - rows },
    ];
  });
}

/** Manifest counts can differ from the actual database. Only the loader checks live rows. */
export function adviseOnShrink(
  ctx: RunContext,
  loads: BundleLoadStatus | null,
  files: readonly { name: string; rows: number }[],
): void {
  const active = loads?.loads.find((row) => row.kind === 'full')?.active;
  if (!active || Object.keys(active.rows).length === 0) {
    ctx.log.warn('bundle.accepted_counts_unavailable', {});
    return;
  }
  for (const difference of shrinkWarnings(active.rows, files)) {
    ctx.log.warn('bundle.shrink_risk', { version: active.version, ...difference });
  }
}
