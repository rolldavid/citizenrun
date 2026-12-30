import {
  engineQuiet,
  ingestSnapshot,
  insertRunRecords,
  knownRunRecordIds,
  readDataEngine,
} from '@citizenrun/db';
import type { IngestSnapshotResult } from '@citizenrun/db';
import {
  OPS_JOB_ALARMS_KEY,
  OPS_JOB_ALARMS_MAX_BYTES,
  OPS_SNAPSHOT_MAX_BYTES,
  OpsSnapshotSchema,
  RunRecordSchema,
  WorkflowJobAlarmsReportSchema,
} from '@citizenrun/shared';
import type { RunRecord } from '@citizenrun/shared';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, getObjectBytes } from '../../lib/bucket-ops.ts';
import { listAllObjects } from '../../lib/storage.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { isMissingObject } from '../bundle/io.ts';
import type { JobDefinition } from '../types.ts';
import { planJobAlarmAlerts } from './job-alarm-alerts.ts';

// J-data-ops.ingest: copies the newest ops snapshot and the new run records from the `data`
// bucket into the admin tables (D-986). Logs counts and the keys of invalid files only.

/** The newest ops snapshot (PIPE-bucket-layout). */
export const OPS_LATEST_KEY = 'reports/ops/latest.json';
/** Run records, one folder per UTC day (PIPE-bucket-layout). */
export const RUN_RECORDS_PREFIX = 'reports/runs/';
/** The UTC days whose run records one ingest lists: the day and the two before it. */
export const RUN_RECORD_DAYS = 3;
/** The most run records one ingest reads. */
export const RUN_RECORDS_PER_INGEST = 5000;
/** The largest run record read; a record holds at most 30 counts and no free text. */
export const RUN_RECORD_MAX_BYTES = 65_536;

const DAY_MS = 86_400_000;
// Records read between two inserts and heartbeats.
const RECORD_BATCH = 500;
const RECORD_FILE =
  /^reports\/runs\/\d{4}-\d{2}-\d{2}\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;

type Read = { kind: 'missing' } | { kind: 'invalid' } | { kind: 'ok'; value: unknown };

function invalid(ctx: JobContext, objectKey: string): Read {
  // The key only: the file's bytes are never logged.
  ctx.log.warn('data_ops.ingest.invalid', { objectKey });
  return { kind: 'invalid' };
}

async function readJson(ctx: JobContext, key: string, maxBytes: number): Promise<Read> {
  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(ctx.storage.data, key, maxBytes, ctx.signal);
  } catch (error) {
    if (isMissingObject(error)) {
      return { kind: 'missing' };
    }
    if (error instanceof ObjectTooLargeError) {
      return invalid(ctx, key);
    }
    throw error;
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return { kind: 'ok', value };
  } catch {
    return invalid(ctx, key);
  }
}

type SnapshotOutcome =
  { outcome: 'none' | 'invalid' | 'current' } | { outcome: 'new'; result: IngestSnapshotResult };

async function ingestLatest(ctx: JobContext): Promise<SnapshotOutcome> {
  const read = await readJson(ctx, OPS_LATEST_KEY, OPS_SNAPSHOT_MAX_BYTES);
  if (read.kind !== 'ok') {
    return { outcome: read.kind === 'missing' ? 'none' : 'invalid' };
  }
  const snapshot = OpsSnapshotSchema.safeParse(read.value);
  if (!snapshot.success) {
    invalid(ctx, OPS_LATEST_KEY);
    return { outcome: 'invalid' };
  }
  const generatedAt = new Date(snapshot.data.generated_at);
  const result = await ctx.db.transaction((tx) => ingestSnapshot(tx, snapshot.data, generatedAt));
  return result === null ? { outcome: 'current' } : { outcome: 'new', result };
}

type JobAlarmsOutcome = { outcome: 'none' | 'invalid' | 'ok'; queued: number };

async function ingestJobAlarms(ctx: JobContext): Promise<JobAlarmsOutcome> {
  const read = await readJson(ctx, OPS_JOB_ALARMS_KEY, OPS_JOB_ALARMS_MAX_BYTES);
  if (read.kind !== 'ok') {
    return { outcome: read.kind === 'missing' ? 'none' : 'invalid', queued: 0 };
  }
  const parsed = WorkflowJobAlarmsReportSchema.safeParse(read.value);
  if (!parsed.success) {
    invalid(ctx, OPS_JOB_ALARMS_KEY);
    return { outcome: 'invalid', queued: 0 };
  }
  // Jobs that did not run because the engine was off are no alarm.
  if (engineQuiet(await readDataEngine(ctx.db), ctx.now())) {
    return { outcome: 'ok', queued: 0 };
  }
  let queued = 0;
  for (const planned of planJobAlarmAlerts(parsed.data, ctx.now())) {
    const jobId = await ctx.enqueue('ops.alert', planned.payload, {
      throttle: { seconds: planned.throttleSeconds, key: planned.throttleKey },
    });
    if (jobId !== null) queued += 1;
  }
  return { outcome: 'ok', queued };
}

function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

type RunCounts = { listed: number; stored: number; invalid: number; left: number };

async function ingestRuns(ctx: JobContext): Promise<RunCounts> {
  const now = ctx.now();
  const candidates: { key: string; recordId: string }[] = [];
  let invalidCount = 0;
  for (let back = 0; back < RUN_RECORD_DAYS; back += 1) {
    const prefix = `${RUN_RECORDS_PREFIX}${utcDay(new Date(now.getTime() - back * DAY_MS))}/`;
    for await (const object of listAllObjects(ctx.storage.data, prefix, { signal: ctx.signal })) {
      const match = RECORD_FILE.exec(object.key);
      const recordId = match?.[1];
      if (recordId === undefined) {
        invalid(ctx, object.key);
        invalidCount += 1;
        continue;
      }
      candidates.push({ key: object.key, recordId });
    }
  }
  const known = await knownRunRecordIds(
    ctx.db,
    candidates.map((candidate) => candidate.recordId),
  );
  const fresh = candidates.filter((candidate) => !known.has(candidate.recordId));
  const batch = fresh.slice(0, RUN_RECORDS_PER_INGEST);
  let stored = 0;
  let pending: RunRecord[] = [];
  const flush = async (): Promise<void> => {
    if (pending.length > 0) {
      stored += await insertRunRecords(ctx.db, pending);
      pending = [];
    }
    await ctx.touch();
  };
  for (const [index, candidate] of batch.entries()) {
    const read = await readJson(ctx, candidate.key, RUN_RECORD_MAX_BYTES);
    if (read.kind === 'ok') {
      const record = RunRecordSchema.safeParse(read.value);
      if (record.success && record.data.record_id === candidate.recordId) {
        pending.push(record.data);
      } else {
        invalid(ctx, candidate.key);
        invalidCount += 1;
      }
    } else if (read.kind === 'invalid') {
      invalidCount += 1;
    }
    if ((index + 1) % RECORD_BATCH === 0) {
      await flush();
    }
  }
  await flush();
  return {
    listed: candidates.length,
    stored,
    invalid: invalidCount,
    left: fresh.length - batch.length,
  };
}

/**
 * J-data-ops.ingest: stores `reports/ops/latest.json` when it is newer than the newest stored
 * snapshot and applies it to the blockers in one transaction (`ingestSnapshot`), then stores each
 * run record of the UTC day and the two before it that is not stored yet, at most 5,000 a run. An
 * invalid file is logged as `data_ops.ingest.invalid` with its key and skipped.
 */
export const dataOpsIngest: JobDefinition<'data-ops.ingest'> = {
  name: 'data-ops.ingest',
  queue: QUEUE_OPTIONS['data-ops.ingest'].queue,
  work: QUEUE_OPTIONS['data-ops.ingest'].work,
  async handle(_payload, ctx) {
    const snapshot = await ingestLatest(ctx);
    const jobAlarms = await ingestJobAlarms(ctx);
    const runs = await ingestRuns(ctx);
    ctx.log.info('data_ops.ingest.done', {
      snapshot: snapshot.outcome,
      ...(snapshot.outcome === 'new'
        ? {
            blockers: snapshot.result.blockers,
            blockersAdded: snapshot.result.added,
            blockersCleared: snapshot.result.cleared,
            blockersReceived: snapshot.result.received,
            blockersLoaded: snapshot.result.loaded,
          }
        : {}),
      ...(jobAlarms.outcome === 'none'
        ? {}
        : { jobAlarms: jobAlarms.outcome, jobAlertsQueued: jobAlarms.queued }),
      runsListed: runs.listed,
      runsStored: runs.stored,
      runsInvalid: runs.invalid,
      runsLeft: runs.left,
    });
  },
};
