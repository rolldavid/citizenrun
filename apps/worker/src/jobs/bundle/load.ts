import {
  bucketReader,
  DEADLINE_NOTICE_DELAY_SECONDS,
  createMediaAssetWriter,
  firstFailedGate,
  loadBundle,
  markBundleRejected,
} from '@citizenrun/db/bundle';
import type { LoadResult } from '@citizenrun/db/bundle';
import { statesWithoutResults } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { deferForCivicLock, withCivicLock } from '../../lib/civic-lock.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError, errorClassOf } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { recordLoadStart } from './edition-lanes.ts';
import { dataBucketClient, mediaObjectStore, touchingReader } from './io.ts';
import { alertBundleRejected, rejectLoadFailed } from './load-failed.ts';
import { olderFilingsLoading, pendingMatchesBefore } from './match-order.ts';
import { fullCoversFilings, newerLoaded } from './superseding.ts';

// J-bundle.load: the job around the load core (PIPE-loader). It settles the row, takes the civic
// lock, rejects a superseded bundle, runs the core and sends the one alert of its outcome (D-490).

/** Milliseconds between two heartbeats while the core runs: one upsert statement can outlast the 60-second heartbeat. */
export const HEARTBEAT_TOUCH_MS = 30_000;

const ALERT_WINDOW_SECONDS = 86_400; // J-ops.alert: bundle_held, parts_behind

/** Seconds before a load that waits for an older bundle's match runs again (J-bundle.load step 3). */
const ORDER_RETRY_SECONDS = 120;
/** A load waiting this long past its row's created_at raises bundle_blocked (J-bundle.load step 3). */
const BLOCKED_AFTER_MS = 6 * 60 * 60 * 1000;
const BLOCKED_ALERT_SECONDS = 21_600; // J-ops.alert: bundle_blocked

/** The root manifest, relative to the folder bucketReader resolves against. */
const ROOT_MANIFEST = 'manifest.json';

type BundleRow = { id: string; version: string; kind: string; status: string; created_ms: number };
type Payload = JobPayload<'bundle.load'>;

/**
 * Rejects the row with gate `superseded` when a newer bundle of its kind is loaded, or, for a new
 * or approved filings bundle, when a loaded full bundle is not older (step 4); true when it did. An
 * approval goes on with the load its match held, so only a full bundle that loaded after that one
 * counts: an admin may have loaded the filings again over an earlier one.
 */
async function supersede(ctx: JobContext, row: BundleRow, mode: Payload['mode']): Promise<boolean> {
  const newer =
    (await newerLoaded(ctx.db, row)) ??
    (mode === 'reload'
      ? null
      : await fullCoversFilings(ctx.db, row, mode === 'approved' ? row.id : undefined));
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

/** The most characters a text value of an alert may have (`ops.alert`). */
const ALERT_TEXT_CHARS = 120;

/** The parts, comma-joined, as many as fit an alert, and how many more there are. */
function partsText(parts: readonly string[]): string {
  for (let shown = parts.length; shown > 0; shown -= 1) {
    const more = parts.length - shown;
    const text = parts.slice(0, shown).join(', ') + (more > 0 ? ` and ${String(more)} more` : '');
    if (text.length <= ALERT_TEXT_CHARS) return text;
  }
  return `${String(parts.length)} parts`;
}

/** What a loaded edition is short of or carries from an older one: nothing is held for it (PIPE-loader-gates). */
async function tellOfWarnings(
  ctx: JobContext,
  row: BundleRow,
  { gates, parts_behind: behind = {} }: LoadResult['stats'],
): Promise<void> {
  const short = gates.find((gate) => gate.name === 'shrink:results')?.detail ?? null;
  if (short !== null) {
    ctx.log.warn('bundle.results_short', { bundleId: row.id, detail: short });
  }
  const parts = [
    // A state whose results are all missing: the live ones stay, and none is renewed.
    ...statesWithoutResults(short ?? '').map((state) => `${state} (no results)`),
    ...Object.entries(behind)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([part, days]) => `${part} (${String(days)} days)`),
  ];
  if (parts.length > 0) {
    await ctx.enqueue(
      'ops.alert',
      { kind: 'parts_behind', values: { bundleId: row.id, parts: partsText(parts) } },
      { throttle: { seconds: ALERT_WINDOW_SECONDS, key: 'parts_behind' } },
    );
  }
}

async function loadUnderLock(ctx: JobContext, row: BundleRow, payload: Payload): Promise<void> {
  if (await waitForOrder(ctx, row, payload)) {
    return;
  }
  // Supersession of a new or approved load; a reload was checked at the settle step.
  if (payload.mode !== 'reload' && (await supersede(ctx, row, payload.mode))) {
    return;
  }
  await recordLoadStart(ctx, row);
  if (row.kind === 'full') {
    // Sent before the load, so that no crash after it can lose the notice: it waits for the bundle to
    // be `loaded` and is dropped with one that is not. Its own delay leaves time for a load that
    // takes the news back. One sent twice tells nobody twice.
    await ctx.enqueue(
      'notify.event',
      { event: 'office_news', bundleId: row.id },
      { startAfter: DEADLINE_NOTICE_DELAY_SECONDS },
    );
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
      await tellOfWarnings(ctx, row, result.stats);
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
