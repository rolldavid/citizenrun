import { revertBundle } from '@citizenrun/db/bundle';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { deferForCivicLock, withCivicLock } from '../../lib/civic-lock.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

// J-bundle.revert: undoes a loaded bundle and every later load of its kind, newest first.
// Geometry is not reverted. The admin who asked is in admin_actions, never in a log line.

export const REVERTABLE_LOADS = 7; // PIPE-loader-hold-revert

/** The bundle kinds J-bundle.revert refuses: their loads write no bundle_changes (D-587). */
export const NOT_REVERTABLE_KINDS: ReadonlySet<string> = new Set(['money', 'records']);

type BundleRow = { id: string; kind: string; status: string; version: string };

/** True when the bundle is among the REVERTABLE_LOADS newest loads of its kind, sample- versions left out (D-458). */
async function isRevertable(ctx: JobContext, row: BundleRow): Promise<boolean> {
  if (row.status !== 'loaded' || row.version.startsWith('sample-')) {
    return false;
  }
  // index: data_bundles_loaded
  const newest = await ctx.db.execute<{ id: string }>(
    sql`select id from data_bundles
        where kind = ${row.kind} and status = 'loaded' and version not like 'sample-%'
        order by loaded_at desc
        limit ${REVERTABLE_LOADS}`,
    'objects',
  );
  return newest.some((loaded) => loaded.id === row.id);
}

/**
 * Reverts every loaded bundle of the kind created after this one, newest first, then this one, or
 * refuses when undo records of any of them were deleted; returns the count and the candidacy inserts the keep rule left live.
 */
async function revertFrom(
  ctx: JobContext,
  row: BundleRow,
): Promise<{ count: number; keptCandidacies: number }> {
  const undone = await ctx.db.execute<{ id: string; lost: boolean }>(
    sql`select id, changes_purged_at is not null as lost from data_bundles
        where (kind = ${row.kind} and status = 'loaded' and version not like 'sample-%'
               and created_at > (select created_at from data_bundles where id = ${row.id}::uuid))
           or id = ${row.id}::uuid
        order by created_at desc`,
    'objects',
  );
  const missing = undone.filter((bundle) => bundle.lost).map((bundle) => bundle.id);
  if (missing.length > 0) {
    // Refused before the first one is reverted, so nothing is half undone.
    ctx.log.warn('bundle.revert_refused', {
      bundleId: row.id,
      reason: 'undo_records_deleted',
      missing,
    });
    throw new PermanentJobError('undo records deleted');
  }
  // Each revert is its own transaction inside the core; a retry skips the ones already reverted.
  let keptCandidacies = 0;
  for (const bundle of undone) {
    keptCandidacies += (await revertBundle(ctx.db, bundle.id, ctx.now())).keptCandidacies;
  }
  return { count: undone.length, keptCandidacies };
}

export const bundleRevert: JobDefinition<'bundle.revert'> = {
  name: 'bundle.revert',
  queue: QUEUE_OPTIONS['bundle.revert'].queue,
  work: QUEUE_OPTIONS['bundle.revert'].work,
  async handle(payload, ctx) {
    const [row] = await ctx.db.execute<BundleRow>(
      sql`select id, kind, status, version from data_bundles where id = ${payload.bundleId}::uuid`,
      'objects',
    );
    // These kinds write no bundle_changes: a bad load is undone by reloading an earlier one (D-587).
    if (row !== undefined && NOT_REVERTABLE_KINDS.has(row.kind)) {
      ctx.log.warn('bundle.revert_refused', { bundleId: row.id, kind: row.kind });
      return;
    }
    if (row?.status === 'reverted') {
      // A retry may follow an attempt that reverted and stopped before its follow-up, so it sends
      // the rescoring again; a first attempt for a bundle reverted earlier sends nothing.
      if (ctx.job.retryCount > 0) {
        await ctx.enqueue('score.issues', { scope: 'all' });
        await ctx.enqueue('score.offices', { scope: 'all', reason: 'revert' });
      }
      ctx.log.info('bundle.revert.skipped', { bundleId: row.id, status: row.status });
      return;
    }
    if (row === undefined || !(await isRevertable(ctx, row))) {
      throw new PermanentJobError('not revertable');
    }
    const locked = await withCivicLock(ctx.db, () => revertFrom(ctx, row));
    if (!locked.ran) {
      await deferForCivicLock(ctx, 'bundle.revert', payload);
      return;
    }
    // Every office's issues are rebuilt from the restored powers and its scores from the restored rows.
    await ctx.enqueue('score.issues', { scope: 'all' });
    await ctx.enqueue('score.offices', { scope: 'all', reason: 'revert' });
    ctx.log.info('bundle.reverted', {
      bundleId: row.id,
      count: locked.value.count,
      keptCandidacies: locked.value.keptCandidacies,
    });
  },
};
