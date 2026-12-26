import { bucketReader } from '@citizenrun/db/bundle';
import type { KindBundleReader } from '@citizenrun/db/bundle';
import { loadMoneyBundle } from '@citizenrun/db/records';
import type { MoneyLoadResult } from '@citizenrun/db/records';
import { KindBundleStatsSchema } from '@citizenrun/shared/kinds';
import type { JobPayload } from '@citizenrun/shared';
import type { KindBundleStats } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { deferForCivicLock, withCivicLock } from '../../lib/civic-lock.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { recordLoadStart } from '../bundle/edition-lanes.ts';
import { TOUCH_EVERY_LINES, dataBucketClient } from '../bundle/io.ts';
import { HEARTBEAT_TOUCH_MS } from '../bundle/load.ts';
import { alertBundleRejected, emptyKindStats, rejectLoadFailed } from '../bundle/load-failed.ts';
import { PermanentJobError, errorClassOf } from '../types.ts';
import type { JobDefinition } from '../types.ts';

// J-money.load: the job around the money load core (PIPE-money-loader). It settles the row, takes
// the civic lock, rejects a superseded bundle, runs the core and sends the one alert of its
// outcome. It sends nothing else after a load (INV-73).

const ALERT_WINDOW_SECONDS = 86_400; // J-ops.alert: bundle_held

/** The manifest, relative to the folder bucketReader resolves against. */
const ROOT_MANIFEST = 'manifest.json';

type BundleRow = { id: string; version: string; kind: string; status: string };
type Payload = JobPayload<'money.load'>;
type RejectGate = 'superseded' | 'load_error';

/** The stats of a money bundle rejected before or around the core: one failed gate, nothing else. */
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
              || case when stats ? 'new_money_people'
                      then jsonb_build_object('new_money_people', stats -> 'new_money_people')
                      else '{}'::jsonb end
        where id = ${bundleId}::uuid and status = 'loading'`,
  );
}

/** True when a `money` bundle of a greater version is loaded, sample- versions left out (D-458). */
async function newerLoaded(ctx: JobContext, row: BundleRow): Promise<boolean> {
  // index: data_bundles_version_key
  const [found] = await ctx.db.execute<{ id: string }>(
    sql`select id from data_bundles
        where kind = 'money' and status = 'loaded' and version > ${row.version}
          and version not like 'sample-%'
        limit 1`,
    'objects',
  );
  return found !== undefined;
}

/** Rejects the row with gate `superseded` when a greater money bundle is loaded; true when it did. */
async function supersede(ctx: JobContext, row: BundleRow): Promise<boolean> {
  if (!(await newerLoaded(ctx, row))) {
    return false;
  }
  await markRejected(ctx, row.id, 'superseded');
  ctx.log.info('bundle.superseded', { kind: 'money', bundleId: row.id });
  return true;
}

/**
 * The bucket reader with a heartbeat: every TOUCH_EVERY_LINES lines read call `touch`. Each member
 * is forwarded by name, so no method of the reader is lost.
 */
export function touchingKindReader(
  reader: KindBundleReader,
  touch: () => Promise<void>,
): KindBundleReader {
  let read = 0;
  return {
    readManifest(path) {
      return reader.readManifest(path);
    },
    readKindManifest(path) {
      return reader.readKindManifest(path);
    },
    bytes(path, expect) {
      return reader.bytes(path, expect);
    },
    lines(path, expect) {
      const source = reader.lines(path, expect);
      return {
        async *[Symbol.asyncIterator]() {
          for await (const line of source) {
            read += 1;
            if (read % TOUCH_EVERY_LINES === 0) {
              await touch();
            }
            yield line;
          }
        },
      };
    },
  };
}

/** Runs the core with a heartbeat; on the last attempt a failure ends the row `rejected` with `load_error`. */
async function runCore(
  ctx: JobContext,
  row: BundleRow,
  payload: Payload,
): Promise<MoneyLoadResult> {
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
    return await loadMoneyBundle(ctx.db, reader, ROOT_MANIFEST, {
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
      if (result.stopped !== null) {
        // That check was too slow, which says nothing about the bundle. The alert names a gate that
        // truly failed before it, if there is one.
        ctx.log.error('bundle.gate_timeout', {
          kind: 'money',
          bundleId: row.id,
          gate: result.stopped.gate,
          limitSeconds: Math.round(result.stopped.limitMs / 1000),
        });
      }
      await alertBundleRejected(
        ctx,
        row,
        result.stats.gates.find((gate) => !gate.passed)?.name ?? null,
      );
      return;
    case 'held':
      await ctx.enqueue(
        'ops.alert',
        { kind: 'bundle_held', values: { kind: 'money', bundleId: row.id, version: row.version } },
        { throttle: { seconds: ALERT_WINDOW_SECONDS, key: `money:${row.id}` } },
      );
      ctx.log.warn('bundle.held', { kind: 'money', bundleId: row.id });
      return;
    case 'loaded': {
      // Counts only; never a key, a name or a URL.
      const { stats, ignored } = result;
      ctx.log.info('bundle.loaded', {
        kind: 'money',
        bundleId: row.id,
        rows: total(stats, 'rows'),
        inserted: total(stats, 'inserted'),
        updated: total(stats, 'updated'),
        retired: total(stats, 'retired'),
        pendingFilings: stats.pending_filings,
        raceDowngrades: stats.race_downgrades,
        overridesRetired: stats.overrides_retired,
        reportResolutions: stats.report_resolutions,
        holdsOrphaned: stats.holds_orphaned,
        ignoredOverrideResolutions: ignored.overrideResolutions,
        ignoredReportResolutions: ignored.reportResolutions,
        skippedFiles: stats.skipped_files?.length ?? 0,
      });
      return;
    }
  }
}

export const moneyLoad: JobDefinition<'money.load'> = {
  name: 'money.load',
  queue: QUEUE_OPTIONS['money.load'].queue,
  work: QUEUE_OPTIONS['money.load'].work,
  async handle(payload, ctx) {
    // Settle: every mode acts only on a `loading` money row.
    const [row] = await ctx.db.execute<BundleRow>(
      sql`select id, version, kind, status from data_bundles where id = ${payload.bundleId}::uuid`,
      'objects',
    );
    if (row?.kind !== 'money' || row.status !== 'loading') {
      ctx.log.info('bundle.load.skipped', {
        kind: 'money',
        bundleId: payload.bundleId,
        status: row?.status ?? null,
      });
      return;
    }
    try {
      if (payload.mode === 'reload' && (await supersede(ctx, row))) {
        return;
      }
      const locked = await withCivicLock(ctx.db, () => loadUnderLock(ctx, row, payload));
      if (!locked.ran) {
        await deferForCivicLock(ctx, 'money.load', payload);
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
