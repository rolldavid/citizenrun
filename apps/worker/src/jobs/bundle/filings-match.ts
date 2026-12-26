import { matchFilings } from '@citizenrun/db';
import type { MatchResult } from '@citizenrun/db';
import {
  BundleRestageError,
  bucketReader,
  restageForMatch,
  skippedFilesOf,
} from '@citizenrun/db/bundle';
import type { BundleReader } from '@citizenrun/db/bundle';
import type { JobPayload, FilingMatchReceipt } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { deferForCivicLock, withCivicLock } from '../../lib/civic-lock.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { checkOpenPlacements } from './filing-recheck.ts';
import { dataBucketClient } from './io.ts';
import { pendingMatchesBefore } from './match-order.ts';
import { recordMatchReceipt } from './match-receipt.ts';

// J-filings.match: a loaded bundle's staged filings become candidacies through the match core
// (PIPE-filing-match), under the civic lock and after every older bundle's match. The job sends the
// alerts of the core's gates and holds; the core enqueues the notices.

/** Milliseconds between two heartbeats while the core runs. */
export const MATCH_TOUCH_INTERVAL_MS = 30_000; // J-filings.match

/** Seconds before a job that waits for an older match runs again. */
const ORDER_RETRY_SECONDS = 120; // J-filings.match

const WITHDRAWAL_ALERT_SECONDS = 86_400; // J-ops.alert: filings_withdrawal_gate
const MISSING_ALERT_SECONDS = 172_800; // J-ops.alert: filings_missing
const INCOMPLETE_ALERT_SECONDS = 86_400; // J-ops.alert: filings_incomplete
const HELD_ALERT_SECONDS = 86_400; // J-ops.alert: bundle_held

/** The files whose staged rows the match reads, with the manifest's count of each. */
const MATCH_FILE_NAMES = ['filings', 'results'] as const;

type Payload = JobPayload<'filings.match'>;
type BundleRow = { id: string; version: string; status: string; matched: boolean };

async function bundleOf(ctx: JobContext, bundleId: string): Promise<BundleRow | null> {
  const [row] = await ctx.db.execute<BundleRow>(
    sql`select id, version, status, (stats ->> 'matched_at') is not null as matched
        from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  return row ?? null;
}

/** The bundle's staged rows of each file the match reads. */
async function stagedCounts(ctx: JobContext, bundleId: string): Promise<Map<string, number>> {
  // index: bundle_rows pkey (bundle_id, file prefix)
  const rows = await ctx.db.execute<{ file: string; n: number }>(
    sql`select file, count(*)::int as n from staging.bundle_rows
        where bundle_id = ${bundleId}::uuid and file in ('filings', 'results', 'filing_sources')
        group by file`,
    'objects',
  );
  return new Map(rows.map((row) => [row.file, row.n]));
}

/**
 * Step 3: the unlogged staging table loses its rows in a crash. When the staged counts differ from
 * the manifest's, the bundle's match files are staged again with the loader's checks; files that no
 * longer match their manifest are a permanent failure. A file the load left out as unchanged has no
 * staged rows and is not read again (D-1135).
 */
async function ensureStaged(ctx: JobContext, row: BundleRow): Promise<void> {
  const reader: BundleReader = bucketReader(
    dataBucketClient(ctx.storage.data),
    `bundles/${row.version}/manifest.json`,
  );
  const manifest = await reader.readManifest('manifest.json');
  const staged = await stagedCounts(ctx, row.id);
  const skipped = await skippedFilesOf(ctx.db, row.id);
  const expected = new Map<string, number>([['filing_sources', manifest.filing_sources.length]]);
  for (const name of MATCH_FILE_NAMES) {
    const file = manifest.files.find((entry) => entry.name === name);
    expected.set(name, skipped.has(name) ? 0 : (file?.rows ?? 0));
  }
  const differs = [...expected].some(([file, rows]) => (staged.get(file) ?? 0) !== rows);
  if (!differs) {
    return;
  }
  ctx.log.warn('filings.restage', { bundleId: row.id });
  try {
    await restageForMatch(ctx.db, reader, 'manifest.json', row.id);
  } catch (error) {
    if (error instanceof BundleRestageError) {
      throw new PermanentJobError('the bundle files no longer match their manifest');
    }
    throw error;
  }
}

/** Steps 4 to 6 under the lock; false when an older match is still pending. */
async function matchUnderLock(
  ctx: JobContext,
  row: BundleRow,
  payload: Payload,
): Promise<{ result: MatchResult; recheck: FilingMatchReceipt['recheck'] } | null> {
  if ((await pendingMatchesBefore(ctx.db, row)).length > 0) {
    await ctx.enqueue('filings.match', payload, { startAfter: ORDER_RETRY_SECONDS });
    ctx.log.info('filings.match.waiting', { bundleId: row.id });
    return null;
  }
  await ensureStaged(ctx, row);
  const timer = setInterval(() => {
    // A failed heartbeat is not this job's failure; pg-boss decides when a job has gone quiet.
    ctx.touch().catch(() => undefined);
  }, MATCH_TOUCH_INTERVAL_MS);
  let result: MatchResult;
  let recheck: FilingMatchReceipt['recheck'];
  try {
    recheck = await checkOpenPlacements(ctx, row.id);
    result = await matchFilings(ctx.db, row.id, {
      approved: payload.approved,
      now: ctx.now(),
      enqueue: ctx.enqueue,
      log: ctx.log,
    });
  } finally {
    clearInterval(timer);
  }
  for (const gate of result.failedGates) {
    const state = gate.startsWith('withdrawal:') ? gate.slice('withdrawal:'.length) : null;
    if (state === null) {
      continue;
    }
    await ctx.enqueue(
      'ops.alert',
      { kind: 'filings_withdrawal_gate', values: { bundleId: row.id, state } },
      // Of the state, not of the edition: the same list fails in every edition that carries it.
      { throttle: { seconds: WITHDRAWAL_ALERT_SECONDS, key: `withdrawal:${state}` } },
    );
  }
  for (const { source, state, missing, known } of result.lacking) {
    await ctx.enqueue(
      'ops.alert',
      { kind: 'filings_missing', values: { bundleId: row.id, source, state, missing, known } },
      // Of the list: the two days until its filings are withdrawn are told of once.
      { throttle: { seconds: MISSING_ALERT_SECONDS, key: `filings_missing:${source}:${state}` } },
    );
  }
  for (const { source, state, badRows, days } of result.incomplete) {
    await ctx.enqueue(
      'ops.alert',
      { kind: 'filings_incomplete', values: { bundleId: row.id, source, state, badRows, days } },
      // The core tells of a list once a week.
      { throttle: { seconds: INCOMPLETE_ALERT_SECONDS, key: `filings_incomplete:${source}` } },
    );
  }
  if (result.status === 'held') {
    await ctx.enqueue(
      'ops.alert',
      { kind: 'bundle_held', values: { bundleId: row.id, version: row.version } },
      { throttle: { seconds: HELD_ALERT_SECONDS, key: `bundle_held:${row.id}` } },
    );
  }
  return { result, recheck };
}

export const filingsMatch: JobDefinition<'filings.match'> = {
  name: 'filings.match',
  queue: QUEUE_OPTIONS['filings.match'].queue,
  work: QUEUE_OPTIONS['filings.match'].work,
  async handle(payload, ctx) {
    const row = await bundleOf(ctx, payload.bundleId);
    if (row === null || row.status !== 'loaded' || row.matched) {
      ctx.log.info('filings.match.skipped', {
        bundleId: payload.bundleId,
        status: row?.status ?? 'missing',
      });
      return;
    }
    const locked = await withCivicLock(ctx.db, () => matchUnderLock(ctx, row, payload));
    if (!locked.ran) {
      await deferForCivicLock(ctx, 'filings.match', payload);
      return;
    }
    if (locked.value === null) {
      return;
    }
    const { result, recheck } = locked.value;
    await recordMatchReceipt(ctx, row.version, result, recheck);
    const { matcher } = result;
    if (matcher.status === 'unusable') {
      ctx.log.warn('filings.matcher_unusable', {
        bundleId: row.id,
        version: matcher.version,
        reason: matcher.reason,
      });
    }
    // Counts, enum values and the model version only: no name, filing key, office or coefficient.
    ctx.log.info('filings.matched', {
      bundleId: row.id,
      status: result.status,
      ...result.match,
      matcher: matcher.status,
      matcherVersion: matcher.version,
    });
  },
};
