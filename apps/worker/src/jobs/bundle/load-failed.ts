import type { Tx } from '@citizenrun/db';
import { emptyStats } from '@citizenrun/db/bundle';
import type { JobName } from '@citizenrun/shared';
import { KindBundleStatsSchema } from '@citizenrun/shared/kinds';
import type { KindBundleStats } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';

// A `loading` bundle row whose load can no longer finish: the last attempt of its job failed, or
// no job that could settle it is left. Either way the row ends `rejected` with gate `load_failed`
// and the loader's `bundle_rejected` alert, so it never holds the admin's busy check.

export const LOAD_FAILED_GATE = 'load_failed';

/** The detail of a row J-bundle.poll finds `loading` with no open job to settle it. */
export const NO_OPEN_JOB_DETAIL = 'no_open_job';

/** Minutes after its created_at before a `loading` row with no open job is swept by J-bundle.poll. */
export const ABANDONED_LOAD_MINUTES = 30;

/** The queues whose open job, naming the row in `data.bundleId`, keeps a `loading` row alive. */
export const LOAD_QUEUES = [
  'bundle.load',
  'bundle.revert',
  'money.load',
  'records.load',
] as const satisfies readonly JobName[];

const MINUTE_MS = 60_000;
const ALERT_WINDOW_SECONDS = 86_400; // J-ops.alert: bundle_rejected

/** The bundle kinds whose stats follow KindBundleStatsSchema and whose alert names the kind. */
const KIND_BUNDLES: ReadonlySet<string> = new Set(['money', 'records']);

export type RejectedBundle = { id: string; version: string; kind: string };

/** The stats of a money or records bundle with nothing recorded yet. */
export function emptyKindStats(): KindBundleStats {
  return KindBundleStatsSchema.parse({
    schema_version: null,
    geometry_version: null,
    counts: {},
    gates: [],
    holds: [],
    datasets: {},
    two_source_fields: null,
    notices: { deadline_changed: 0, new_candidacies: 0 },
    matched_at: null,
    match: null,
    files: null,
    parts_loaded: null,
    pending_filings: null,
    race_downgrades: null,
    overrides_retired: null,
    report_resolutions: null,
    holds_orphaned: null,
  } satisfies KindBundleStats);
}

/**
 * The `set` list that rejects a row and appends the failed `load_failed` gate to its stats; a row
 * with no stats object gets its kind's empty stats first. `detail` is an error class or a fixed
 * code, never an error message.
 */
function rejectLoadFailedSet(detail: string): SQL {
  const gate = JSON.stringify([{ name: LOAD_FAILED_GATE, passed: false, detail }]);
  const kinds = [...KIND_BUNDLES];
  return sql`status = 'rejected',
    stats = jsonb_set(
      case when jsonb_typeof(stats) = 'object' then stats
           when kind in ${kinds} then ${JSON.stringify(emptyKindStats())}::jsonb
           else ${JSON.stringify(emptyStats())}::jsonb end,
      '{gates}',
      case when jsonb_typeof(stats -> 'gates') = 'array' then stats -> 'gates' else '[]'::jsonb end
        || ${gate}::jsonb)`;
}

/** Sends the loader's `bundle_rejected` alert for the row's kind, in `tx` when given. */
async function sendRejectedAlert(
  ctx: JobContext,
  row: RejectedBundle,
  gate: string | null,
  tx?: Tx,
): Promise<void> {
  const inTx = tx === undefined ? {} : { tx };
  // A throttled send returns null; that is success.
  if (KIND_BUNDLES.has(row.kind)) {
    await ctx.enqueue(
      'ops.alert',
      {
        kind: 'bundle_rejected',
        values: { kind: row.kind, bundleId: row.id, version: row.version, gate },
      },
      { ...inTx, throttle: { seconds: ALERT_WINDOW_SECONDS, key: `${row.kind}:${row.id}` } },
    );
    return;
  }
  await ctx.enqueue(
    'ops.alert',
    { kind: 'bundle_rejected', values: { bundleId: row.id, version: row.version, gate } },
    { ...inTx, throttle: { seconds: ALERT_WINDOW_SECONDS, key: `bundle_rejected:${row.id}` } },
  );
}

function logRejected(ctx: JobContext, row: RejectedBundle, gate: string | null): void {
  if (KIND_BUNDLES.has(row.kind)) {
    ctx.log.warn('bundle.rejected', { kind: row.kind, bundleId: row.id, gate });
  } else {
    ctx.log.warn('bundle.rejected', { bundleId: row.id, gate });
  }
}

/** The loader's `bundle_rejected` alert for a rejected row of any kind, and its log line. */
export async function alertBundleRejected(
  ctx: JobContext,
  row: RejectedBundle,
  gate: string | null,
): Promise<void> {
  await sendRejectedAlert(ctx, row, gate);
  logRejected(ctx, row, gate);
}

/** Runs the guarded update and sends one alert per row it rejected in one transaction, then logs each. */
async function rejectAndAlert(ctx: JobContext, update: SQL): Promise<RejectedBundle[]> {
  const rows = await ctx.db.transaction(async (tx) => {
    const rejected = await tx.execute<RejectedBundle>(update, 'objects');
    for (const row of rejected) {
      await sendRejectedAlert(ctx, row, LOAD_FAILED_GATE, tx);
    }
    return rejected;
  });
  for (const row of rows) {
    logRejected(ctx, row, LOAD_FAILED_GATE);
  }
  return rows;
}

/**
 * The final failure of a load job: when the row is still `loading`, sets it `rejected` with gate
 * `load_failed` and `detail` (the error class) and sends the `bundle_rejected` alert. A row the
 * job already settled is left as it is. True when it rejected the row.
 */
export async function rejectLoadFailed(
  ctx: JobContext,
  bundleId: string,
  detail: string,
): Promise<boolean> {
  const rows = await rejectAndAlert(
    ctx,
    sql`update data_bundles set ${rejectLoadFailedSet(detail)}
        where id = ${bundleId}::uuid and status = 'loading'
        returning id, version, kind`,
  );
  return rows.length > 0;
}

/**
 * Rejects, as rejectLoadFailed does, every `loading` row created more than ABANDONED_LOAD_MINUTES
 * before `ctx.now()` that no open job of LOAD_QUEUES (state created, retry or active) names in
 * `data.bundleId`: its job died or ran out of attempts without settling it. Returns the rows.
 */
export async function rejectAbandonedLoads(ctx: JobContext): Promise<RejectedBundle[]> {
  const cutoff = new Date(ctx.now().getTime() - ABANDONED_LOAD_MINUTES * MINUTE_MS);
  return rejectAndAlert(
    ctx,
    sql`update data_bundles b set ${rejectLoadFailedSet(NO_OPEN_JOB_DETAIL)}
        where b.status = 'loading'
          and b.created_at < ${cutoff.toISOString()}::timestamptz
          and not exists (
            select 1 from pgboss.job j
            where j.name in ${[...LOAD_QUEUES]}
              and j.state in ('created', 'retry', 'active')
              and j.data ->> 'bundleId' = b.id::text
          )
        returning b.id, b.version, b.kind`,
  );
}
