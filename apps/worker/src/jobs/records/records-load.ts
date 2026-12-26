import { bucketReader } from '@citizenrun/db/bundle';
import { loadRecordsBundle } from '@citizenrun/db/records';
import type { RecordsLoadResult } from '@citizenrun/db/records';
import { KindBundleStatsSchema } from '@citizenrun/shared/kinds';
import type { JobPayload } from '@citizenrun/shared';
import type { KindBundleStats } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { deferForCivicLock, withCivicLock } from '../../lib/civic-lock.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { recordLoadStart } from '../bundle/edition-lanes.ts';
import { dataBucketClient } from '../bundle/io.ts';
import { HEARTBEAT_TOUCH_MS } from '../bundle/load.ts';
import { alertBundleRejected, emptyKindStats, rejectLoadFailed } from '../bundle/load-failed.ts';
import { PermanentJobError, errorClassOf } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { touchingKindReader } from './money-load.ts';

// J-records.load: the job around the records load core (PIPE-records-loader). It settles the row,
// takes the civic lock, rejects a superseded bundle, runs the core, sends the one alert of its
// outcome and, after a load, releases the split claim holds the bundle's build settles. A body
// that moves to `listed` or `directed` sends no notice and tells no user (INV-85, D-415).

const ALERT_WINDOW_SECONDS = 86_400; // J-ops.alert: bundle_held

/** The manifest, relative to the folder bucketReader resolves against. */
const ROOT_MANIFEST = 'manifest.json';

/** A records version: the UTC time its build started, then `-records`. */
const VERSION_TIME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-records$/;

type BundleRow = { id: string; version: string; kind: string; status: string };
type Payload = JobPayload<'records.load'>;
type RejectGate = 'superseded' | 'load_error';

/** The stats of a records bundle rejected before or around the core: one failed gate, nothing else. */
function rejectedStats(gate: RejectGate): KindBundleStats {
  return KindBundleStatsSchema.parse({
    ...emptyKindStats(),
    gates: [{ name: gate, passed: false, detail: null }],
  } satisfies KindBundleStats);
}

/**
 * Sets a row that is still `loading` to `rejected` with the stats of one failed gate, keeping the
 * ids the notices of an earlier load read (D-1115).
 */
async function markRejected(ctx: JobContext, bundleId: string, gate: RejectGate): Promise<void> {
  await ctx.db.execute(
    sql`update data_bundles
        set status = 'rejected', stats = ${JSON.stringify(rejectedStats(gate))}::jsonb
              || case when stats ? 'new_roll_calls'
                      then jsonb_build_object('new_roll_calls', stats -> 'new_roll_calls')
                      else '{}'::jsonb end
        where id = ${bundleId}::uuid and status = 'loading'`,
  );
}

/** True when a `records` bundle of a greater version is loaded, sample- versions left out (D-458). */
async function newerLoaded(ctx: JobContext, row: BundleRow): Promise<boolean> {
  // index: data_bundles_version_key
  const [found] = await ctx.db.execute<{ id: string }>(
    sql`select id from data_bundles
        where kind = 'records' and status = 'loaded' and version > ${row.version}
          and version not like 'sample-%'
        limit 1`,
    'objects',
  );
  return found !== undefined;
}

/** Rejects the row with gate `superseded` when a greater records bundle is loaded; true when it did. */
async function supersede(ctx: JobContext, row: BundleRow): Promise<boolean> {
  if (!(await newerLoaded(ctx, row))) {
    return false;
  }
  await markRejected(ctx, row.id, 'superseded');
  ctx.log.info('bundle.superseded', { kind: 'records', bundleId: row.id });
  return true;
}

/** The instant a records version's build started; null for a version without one (a sample). */
export function versionTimeOf(version: string): Date | null {
  if (!VERSION_TIME.test(version)) {
    return null;
  }
  const at = new Date(version.replace(VERSION_TIME, '$1-$2-$3T$4:$5:$6Z'));
  return Number.isNaN(at.getTime()) ? null : at;
}

/** Runs the core with a heartbeat; on the last attempt a failure ends the row `rejected` with `load_error`. */
async function runCore(
  ctx: JobContext,
  row: BundleRow,
  payload: Payload,
): Promise<RecordsLoadResult> {
  const manifestKey = `bundles/${row.version}/manifest.json`;
  const reader = touchingKindReader(
    bucketReader(dataBucketClient(ctx.storage.data), manifestKey),
    () => ctx.touch(),
  );
  const timer = setInterval(() => {
    // A failed heartbeat is not this job's failure; pg-boss decides when a job has gone quiet.
    ctx.touch().catch(() => undefined);
  }, HEARTBEAT_TOUCH_MS);
  try {
    return await loadRecordsBundle(ctx.db, reader, ROOT_MANIFEST, {
      bundleId: row.id,
      approved: payload.mode === 'approved' || ctx.env.autoApproveBundleHolds,
      now: ctx.now(),
      enqueue: ctx.enqueue,
    });
  } catch (error) {
    if (ctx.job.isFinalAttempt) {
      await markRejected(ctx, row.id, 'load_error');
      await alertBundleRejected(ctx, row, 'load_error');
    }
    throw error;
  } finally {
    clearInterval(timer);
  }
}

/**
 * Releases every active split hold on a person's claims (`<person key>|*`) placed before the
 * loaded bundle's build started: that build carries both people's rebuilt claims, or none for a
 * person with no claim. A hold placed after the build stays. Returns the number released.
 */
async function releaseSplitClaimHolds(ctx: JobContext, row: BundleRow): Promise<number> {
  const built = versionTimeOf(row.version);
  if (built === null) {
    return 0;
  }
  const now = ctx.now().toISOString();
  return ctx.db.transaction(async (tx) => {
    // index: record_holds_active_person
    const released = await tx.execute<{ id: string }>(
      sql`update record_holds h
          set status = 'released', released_at = ${now}::timestamptz, release_reason = 'recomputed'
          where h.status = 'active' and h.placed_by = 'split' and h.target_type = 'claim'
            and h.target_key like '%|*'
            and ${built.toISOString()}::timestamptz > h.created_at
          returning h.id`,
      'objects',
    );
    return released.length;
  });
}

/** The sum of one count over every table of the load. */
function total(stats: KindBundleStats, field: 'rows' | 'inserted' | 'updated' | 'retired'): number {
  return Object.values(stats.counts).reduce((sum, count) => sum + count[field], 0);
}

async function loadUnderLock(ctx: JobContext, row: BundleRow, payload: Payload): Promise<void> {
  // Supersession of a new or approved load; a reload was checked at the settle step.
  if (payload.mode !== 'reload' && (await supersede(ctx, row))) {
    return;
  }
  await recordLoadStart(ctx, row);
  const result = await runCore(ctx, row, payload);
  switch (result.status) {
    case 'rejected':
      await alertBundleRejected(
        ctx,
        row,
        result.stats.gates.find((gate) => !gate.passed)?.name ?? null,
      );
      return;
    case 'held':
      await ctx.enqueue(
        'ops.alert',
        {
          kind: 'bundle_held',
          values: { kind: 'records', bundleId: row.id, version: row.version },
        },
        { throttle: { seconds: ALERT_WINDOW_SECONDS, key: `records:${row.id}` } },
      );
      ctx.log.warn('bundle.held', { kind: 'records', bundleId: row.id });
      return;
    case 'loaded': {
      // The core sent record-overrides.export in its own transaction when it retired an
      // override; nothing else is sent after a load (INV-85).
      const splitHoldsReleased = await releaseSplitClaimHolds(ctx, row);
      // Counts only; never a key, a name or a URL.
      const { stats, ignored } = result;
      ctx.log.info('bundle.loaded', {
        kind: 'records',
        bundleId: row.id,
        rows: total(stats, 'rows'),
        inserted: total(stats, 'inserted'),
        updated: total(stats, 'updated'),
        retired: total(stats, 'retired'),
        partsLoaded: stats.parts_loaded?.length ?? 0,
        pendingFilings: stats.pending_filings,
        overridesRetired: stats.overrides_retired,
        reportResolutions: stats.report_resolutions,
        holdsOrphaned: stats.holds_orphaned,
        splitHoldsReleased,
        ignoredOverrideResolutions: ignored.overrideResolutions,
        ignoredReportResolutions: ignored.reportResolutions,
      });
      return;
    }
  }
}

export const recordsLoad: JobDefinition<'records.load'> = {
  name: 'records.load',
  queue: QUEUE_OPTIONS['records.load'].queue,
  work: QUEUE_OPTIONS['records.load'].work,
  async handle(payload, ctx) {
    // Settle: every mode acts only on a `loading` records row.
    const [row] = await ctx.db.execute<BundleRow>(
      sql`select id, version, kind, status from data_bundles where id = ${payload.bundleId}::uuid`,
      'objects',
    );
    if (row?.kind !== 'records' || row.status !== 'loading') {
      ctx.log.info('bundle.load.skipped', {
        kind: 'records',
        bundleId: payload.bundleId,
        status: row?.status ?? null,
      });
      return;
    }
    try {
      // A reload after an undo (D-587) finds the greater bundles reverted, not loaded.
      if (payload.mode === 'reload' && (await supersede(ctx, row))) {
        return;
      }
      const locked = await withCivicLock(ctx.db, () => loadUnderLock(ctx, row, payload));
      if (!locked.ran) {
        await deferForCivicLock(ctx, 'records.load', payload);
      }
    } catch (error) {
      // No attempt is left to settle the row: a failure the core's own `load_error` did not
      // settle ends it `rejected` with `load_failed`, so it never stays `loading`.
      if (ctx.job.isFinalAttempt || error instanceof PermanentJobError) {
        await rejectLoadFailed(ctx, row.id, errorClassOf(error));
      }
      throw error;
    }
  },
};
