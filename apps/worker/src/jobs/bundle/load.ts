import {
  bucketReader,
  createMediaAssetWriter,
  firstFailedGate,
  loadBundle,
  markBundleRejected,
} from '@citizenrun/db/bundle';
import type { LoadResult } from '@citizenrun/db/bundle';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { deferForCivicLock, withCivicLock } from '../../lib/civic-lock.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError, errorClassOf } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { dataBucketClient, mediaObjectStore, touchingReader } from './io.ts';
import { alertBundleRejected, rejectLoadFailed } from './load-failed.ts';
import { olderFilingsLoading, pendingMatchesBefore, versionTime } from './match-order.ts';

// J-bundle.load: the job around the load core (PIPE-loader). It settles the row, takes the civic
// lock, rejects a superseded bundle, runs the core and sends the one alert of its outcome (D-490).

/** Milliseconds between two heartbeats while the core runs: one upsert statement can outlast the 60-second heartbeat. */
export const HEARTBEAT_TOUCH_MS = 30_000;

const ALERT_WINDOW_SECONDS = 86_400; // J-ops.alert: bundle_held

/** Seconds before a load that waits for an older bundle's match runs again (J-bundle.load step 3). */
const ORDER_RETRY_SECONDS = 120;
/** A load waiting this long past its row's created_at raises bundle_blocked (J-bundle.load step 3). */
const BLOCKED_AFTER_MS = 6 * 60 * 60 * 1000;
const BLOCKED_ALERT_SECONDS = 21_600; // J-ops.alert: bundle_blocked

/** The root manifest, relative to the folder bucketReader resolves against. */
const ROOT_MANIFEST = 'manifest.json';

type BundleRow = { id: string; version: string; kind: string; status: string; created_ms: number };
type Payload = JobPayload<'bundle.load'>;

/** The greatest version of the row's kind that is loaded and newer than the row, sample- versions left out (D-458). */
async function newerLoaded(ctx: JobContext, row: BundleRow): Promise<string | null> {
  // index: data_bundles_version_key
  const [found] = await ctx.db.execute<{ version: string }>(
    sql`select version from data_bundles
        where kind = ${row.kind} and status = 'loaded' and version > ${row.version}
          and version not like 'sample-%'
        order by version desc
        limit 1`,
    'objects',
  );
  return found?.version ?? null;
}

/**
 * The newest loaded full bundle whose version time is not earlier than a filings bundle's: the
 * nightly full bundle carries every source's latest snapshot (PC04-17). sample- versions are left out.
 */
async function fullCoversFilings(ctx: JobContext, row: BundleRow): Promise<string | null> {
  if (row.kind !== 'filings') {
    return null;
  }
  // index: data_bundles_loaded
  const [found] = await ctx.db.execute<{ version: string }>(
    sql`select version from data_bundles
        where kind = 'full' and status = 'loaded' and version not like 'sample-%'
          and left(version, 16) >= ${versionTime(row.version)}
        order by version desc
        limit 1`,
    'objects',
  );
  return found?.version ?? null;
}

/**
 * Rejects the row with gate `superseded` when a newer bundle of its kind is loaded, or, for a new
 * or approved filings bundle, when a loaded full bundle is not older (step 4); true when it did.
 */
async function supersede(ctx: JobContext, row: BundleRow, mode: Payload['mode']): Promise<boolean> {
  const newer =
    (await newerLoaded(ctx, row)) ?? (mode === 'reload' ? null : await fullCoversFilings(ctx, row));
  if (newer === null) {
    return false;
  }
  await markBundleRejected(ctx.db, row.id, 'superseded', newer);
  ctx.log.info('bundle.superseded', { bundleId: row.id, supersededBy: newer });
  return true;
}

/** Runs the core with a heartbeat; on the last attempt a failure ends the row `rejected` with `load_error`. */
async function runCore(ctx: JobContext, row: BundleRow, payload: Payload): Promise<LoadResult> {
  const manifestKey = `bundles/${row.version}/manifest.json`;
  const reader = touchingReader(bucketReader(dataBucketClient(ctx.storage.data), manifestKey), () =>
    ctx.touch(),
  );
  const timer = setInterval(() => {
    // A failed heartbeat is not this job's failure; pg-boss decides when a job has gone quiet.
    ctx.touch().catch(() => undefined);
  }, HEARTBEAT_TOUCH_MS);
  try {
    return await loadBundle(ctx.db, reader, ROOT_MANIFEST, {
      bundleId: row.id,
      approved: payload.mode === 'approved' || ctx.env.autoApproveBundleHolds,
      now: ctx.now(),
      enqueue: ctx.enqueue,
      media: createMediaAssetWriter(mediaObjectStore(ctx.storage.media)),
      log: ctx.log,
    });
  } catch (error) {
    if (ctx.job.isFinalAttempt) {
      // The class name only: a zod or SQL message can carry bundle content.
      await markBundleRejected(ctx.db, row.id, 'load_error', errorClassOf(error));
      await alertBundleRejected(ctx, row, 'load_error');
    }
    throw error;
  } finally {
    clearInterval(timer);
  }
}

/**
 * Step 3: the load waits while an older bundle's filings match is pending, and a filings bundle
 * also while an older filings bundle is still loading, so no staged row a match needs is cleared
 * under it. True when the job was re-sent.
 */
async function waitForOrder(ctx: JobContext, row: BundleRow, payload: Payload): Promise<boolean> {
  const pending = await pendingMatchesBefore(ctx.db, row);
  const waits =
    pending.length > 0 || (row.kind === 'filings' && (await olderFilingsLoading(ctx.db, row)));
  if (!waits) {
    return false;
  }
  await ctx.enqueue('bundle.load', payload, { startAfter: ORDER_RETRY_SECONDS });
  if (ctx.now().getTime() - row.created_ms > BLOCKED_AFTER_MS) {
    // A throttled send returns null; that is success.
    await ctx.enqueue(
      'ops.alert',
      { kind: 'bundle_blocked', values: { bundleId: row.id } },
      { throttle: { seconds: BLOCKED_ALERT_SECONDS, key: 'bundle_blocked' } },
    );
  }
  ctx.log.info('bundle.load.waiting', { bundleId: row.id, pending: pending.length });
  return true;
}

async function loadUnderLock(ctx: JobContext, row: BundleRow, payload: Payload): Promise<void> {
  if (await waitForOrder(ctx, row, payload)) {
    return;
  }
  // Supersession of a new or approved load; a reload was checked at the settle step.
  if (payload.mode !== 'reload' && (await supersede(ctx, row, payload.mode))) {
    return;
  }
  const result = await runCore(ctx, row, payload);
  switch (result.status) {
    case 'rejected':
      await alertBundleRejected(ctx, row, firstFailedGate(result.stats)?.name ?? null);
      return;
    case 'held':
      await ctx.enqueue(
        'ops.alert',
        { kind: 'bundle_held', values: { bundleId: row.id, version: row.version } },
        { throttle: { seconds: ALERT_WINDOW_SECONDS, key: `bundle_held:${row.id}` } },
      );
      ctx.log.warn('bundle.held', { bundleId: row.id, holds: result.stats.holds });
      return;
    case 'loaded': {
      // The follow-on jobs were sent by the core in its record transaction.
      const counts: Record<string, { inserted: number; updated: number; retired: number }> = {};
      for (const [table, count] of Object.entries(result.stats.counts)) {
        counts[table] = {
          inserted: count.inserted,
          updated: count.updated,
          retired: count.retired,
        };
      }
      ctx.log.info('bundle.loaded', { bundleId: row.id, counts });
      return;
    }
  }
}

export const bundleLoad: JobDefinition<'bundle.load'> = {
  name: 'bundle.load',
  queue: QUEUE_OPTIONS['bundle.load'].queue,
  work: QUEUE_OPTIONS['bundle.load'].work,
  async handle(payload, ctx) {
    // Settle: every mode acts only on a `loading` row.
    const [row] = await ctx.db.execute<BundleRow>(
      sql`select id, version, kind, status,
                 (extract(epoch from created_at) * 1000)::float8 as created_ms
          from data_bundles where id = ${payload.bundleId}::uuid`,
      'objects',
    );
    if (row === undefined) {
      throw new PermanentJobError('bundle not found');
    }
    if (row.status !== 'loading') {
      ctx.log.info('bundle.load.skipped', { bundleId: row.id, status: row.status });
      return;
    }
    try {
      if (payload.mode === 'reload' && (await supersede(ctx, row, payload.mode))) {
        return;
      }
      const locked = await withCivicLock(ctx.db, () => loadUnderLock(ctx, row, payload));
      if (!locked.ran) {
        await deferForCivicLock(ctx, 'bundle.load', payload);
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
