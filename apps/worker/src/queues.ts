import { JOB_PAYLOADS } from '@citizenrun/shared';
import type { JobName, JobPayload, Logger } from '@citizenrun/shared';
import type { JobResult, JobWithMetadata, PgBoss, Queue, UpdateQueueOptions } from 'pg-boss';
import type { z } from 'zod';
import { deadLetterSource } from './boss.ts';
import { createJobContext } from './context.ts';
import type { JobContext, WorkerRuntime } from './context.ts';
import { accountDelete } from './jobs/account/delete.ts';
import { accountExport } from './jobs/account/export.ts';
import { aiLedgerSyncJob } from './jobs/ai/ledger-sync.ts';
import { fieldReportsExport } from './jobs/bundle/field-reports-export.ts';
import { filingsMatch } from './jobs/bundle/filings-match.ts';
import { filingsPoll } from './jobs/bundle/filings-poll.ts';
import { bundleKeep } from './jobs/bundle/keep-editions.ts';
import { bundleLoad } from './jobs/bundle/load.ts';
import { bundlePoll } from './jobs/bundle/poll.ts';
import { bundleRevert } from './jobs/bundle/revert.ts';
import { cleanupRetention } from './jobs/cleanup/retention.ts';
import { dataOpsDigest } from './jobs/data-ops/digest.ts';
import { dataEngineSync } from './jobs/data-ops/engine-sync.ts';
import { dataOpsIngest } from './jobs/data-ops/ingest.ts';
import { dataOpsSaveCopy } from './jobs/data-ops/save-copy.ts';
import { uploadsCleanup } from './jobs/cleanup/uploads-cleanup.ts';
import { partitionsEnsureJob } from './jobs/db/partitions-ensure.ts';
import { dbSizeCheck } from './jobs/db/size-check.ts';
import { affinityDecayJob } from './jobs/feed/affinity-decay.ts';
import { suggestionsBuildJob } from './jobs/feed/suggestions-build.ts';
import { legalDestroyJob } from './jobs/legal/destroy.ts';
import { legalHoldJob } from './jobs/legal/hold.ts';
import { mediaProcessFile } from './jobs/media/process-file.ts';
import { mediaProcessImage } from './jobs/media/process-image.ts';
import { mediaProcessVideo } from './jobs/media/process-video.ts';
import { mlExportJob } from './jobs/ml/export.ts';
import { modelsPollJob } from './jobs/ml/models-poll.ts';
import { moderatePhoto } from './jobs/moderate/photo.ts';
import { moderateRelease } from './jobs/moderate/release.ts';
import { moderateSweep } from './jobs/moderate/sweep.ts';
import { moderateText } from './jobs/moderate/text.ts';
import { notifyDeadlines } from './jobs/notify/deadlines.ts';
import { notifyEmail } from './jobs/notify/email.ts';
import { notifyEvent } from './jobs/notify/event.ts';
import { notifyWalk } from './jobs/notify/walk.ts';
import { notifyPushReceipts } from './jobs/notify/push-receipts.ts';
import { notifyPush } from './jobs/notify/push.ts';
import { opsAlertJob } from './jobs/ops/alert.ts';
import { backupCheckJob } from './jobs/ops/backup-check.ts';
import { connectionsCheckJob } from './jobs/ops/connections-check.ts';
import { costCheckJob } from './jobs/ops/cost-check.ts';
import { opsDeadJob } from './jobs/ops/dead.ts';
import { opsHeartbeatJob } from './jobs/ops/heartbeat.ts';
import { replayLogJob } from './jobs/ops/replay-log.ts';
import { moneyLoad } from './jobs/records/money-load.ts';
import { moneyPoll } from './jobs/records/money-poll.ts';
import { recordNoticesSend } from './jobs/records/record-notices-send.ts';
import { recordOverridesExport } from './jobs/records/record-overrides-export.ts';
import { recordReportsExport } from './jobs/records/record-reports-export.ts';
import { recordReportsSla } from './jobs/records/record-reports-sla.ts';
import { recordsLoad } from './jobs/records/records-load.ts';
import { recordsPoll } from './jobs/records/records-poll.ts';
import { reportsSla } from './jobs/reports/sla.ts';
import { activityRead } from './jobs/activity/read.ts';
import { roomsFill } from './jobs/rooms/fill.ts';
import { keyLogRun } from './jobs/keylog/run.ts';
import { roomsReconcile } from './jobs/rooms/reconcile.ts';
import { roomsRefreshAuthor } from './jobs/rooms/refresh-author.ts';
import { roomsSweepJoins } from './jobs/rooms/sweep-joins.ts';
import { scoreIssues } from './jobs/score/issues.ts';
import { scoreOffices } from './jobs/score/offices.ts';
import { placesOverlapsJob } from './jobs/places/overlaps.ts';
import { zipSharesLoadJob } from './jobs/places/zip-shares.ts';
import { tilesPrewarmJob } from './jobs/tiles/prewarm.ts';
import { sitemapBuild } from './jobs/web/sitemap-build.ts';
import { JobFailedError, PermanentJobError, errorClassOf } from './jobs/types.ts';
import type { AnyJobDefinition, JobDefinition, QueueOptions } from './jobs/types.ts';
import { QUEUE_OPTIONS } from './queue-options.ts';

/** One cron schedule: registered at boot in UTC, removed at boot once it leaves the registry. */
export type ScheduleEntry = {
  id: string;
  queue: JobName;
  cron: string;
  data: Readonly<Record<string, string>>;
  key: string;
  missed: 'skip' | 'once';
};

/** Every queue the worker works, one job definition each. */
export const QUEUE_REGISTRY: readonly AnyJobDefinition[] = [
  opsDeadJob,
  opsAlertJob,
  opsHeartbeatJob,
  backupCheckJob,
  connectionsCheckJob,
  costCheckJob,
  accountDelete,
  accountExport,
  cleanupRetention,
  uploadsCleanup,
  mediaProcessImage,
  notifyEmail,
  bundlePoll,
  bundleLoad,
  bundleRevert,
  scoreIssues,
  dbSizeCheck,
  fieldReportsExport,
  scoreOffices,
  tilesPrewarmJob,
  placesOverlapsJob,
  zipSharesLoadJob,
  bundleKeep,
  roomsSweepJoins,
  roomsReconcile,
  activityRead,
  roomsRefreshAuthor,
  roomsFill,
  mediaProcessFile,
  keyLogRun,
  notifyEvent,
  notifyWalk,
  notifyPush,
  notifyPushReceipts,
  notifyDeadlines,
  mediaProcessVideo,
  moderateText,
  moderateRelease,
  moderatePhoto,
  moderateSweep,
  legalHoldJob,
  legalDestroyJob,
  reportsSla,
  aiLedgerSyncJob,
  replayLogJob,
  suggestionsBuildJob,
  affinityDecayJob,
  mlExportJob,
  modelsPollJob,
  partitionsEnsureJob,
  filingsPoll,
  filingsMatch,
  sitemapBuild,
  moneyPoll,
  moneyLoad,
  recordReportsExport,
  recordOverridesExport,
  recordReportsSla,
  dataOpsIngest,
  dataOpsSaveCopy,
  dataOpsDigest,
  dataEngineSync,
  recordsPoll,
  recordsLoad,
  recordNoticesSend,
];

/** Every schedule, crons in UTC; nothing else calls pg-boss `schedule`. */
export const SCHEDULE_REGISTRY: readonly ScheduleEntry[] = [
  // Every 60 seconds (D-145).
  {
    id: 'S-ops.heartbeat',
    queue: 'ops.heartbeat',
    cron: '* * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // After the 08:00 dump and its 30-minute limit (D-144, D-028).
  {
    id: 'S-backup.check',
    queue: 'backup.check',
    cron: '30 9 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // Daily (D-138).
  {
    id: 'S-db.connections-check',
    queue: 'db.connections-check',
    cron: '40 9 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // Daily (D-405).
  {
    id: 'S-cost.check',
    queue: 'cost.check',
    cron: '50 9 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // Hourly rules (D-240). The key is also the singleton key, so a queued hourly run never
  // refuses the nightly one.
  {
    id: 'S-cleanup.retention.hourly',
    queue: 'cleanup.retention',
    cron: '5 * * * *',
    data: { scope: 'hourly' },
    key: 'hourly',
    missed: 'skip',
  },
  // Nightly, with one catch-up run after downtime (D-238).
  {
    id: 'S-cleanup.retention.nightly',
    queue: 'cleanup.retention',
    cron: '15 7 * * *',
    data: { scope: 'nightly' },
    key: 'nightly',
    missed: 'once',
  },
  // Weekly, for what lists a whole part of the bucket.
  {
    id: 'S-cleanup.retention.weekly',
    queue: 'cleanup.retention',
    cron: '45 8 * * 0',
    data: { scope: 'weekly' },
    key: 'weekly',
    missed: 'once',
  },
  // Every 5 minutes (D-1135); the next tick comes soon, so a missed one is skipped.
  {
    id: 'S-bundle.poll',
    queue: 'bundle.poll',
    cron: '*/5 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // Hourly, so a growing database is seen well before the volume fills (D-137).
  {
    id: 'S-db.size-check',
    queue: 'db.size-check',
    cron: '25 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // Before the pipeline's nightly bundle build (D-405).
  {
    id: 'S-field-reports.export',
    queue: 'field-reports.export',
    cron: '30 5 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // Weekly full rebuild, after a migration changes issue_powers.
  {
    id: 'S-score.issues.weekly',
    queue: 'score.issues',
    cron: '30 12 * * 0',
    data: { scope: 'all' },
    key: '',
    missed: 'once',
  },
  // Nightly (D-238); 11:10 UTC is after midnight in every US zone, so deadline pressure uses the
  // new day.
  {
    id: 'S-score.offices.nightly',
    queue: 'score.offices',
    cron: '10 11 * * *',
    data: { scope: 'all', reason: 'nightly' },
    key: '',
    missed: 'once',
  },
  // 8:05 am Pacific standard time; earlier zones are held to 08:00 by quiet hours.
  {
    id: 'S-notify.deadlines',
    queue: 'notify.deadlines',
    cron: '5 16 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // The backstop for screening and media jobs (PC04-39).
  {
    id: 'S-moderate.sweep',
    queue: 'moderate.sweep',
    cron: '*/5 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // The 24-hour report clock and the removal requests' 48-hour and business-day clocks
  // (D-353). The key is also the singleton key, so a queued hourly run never refuses the digest.
  {
    id: 'S-reports.sla.hourly',
    queue: 'reports.sla',
    cron: '10 * * * *',
    data: { scope: 'hourly' },
    key: 'hourly',
    missed: 'skip',
  },
  // Morning Eastern digest of the moderation counts.
  {
    id: 'S-reports.sla.digest',
    queue: 'reports.sla',
    cron: '2 14 * * *',
    data: { scope: 'digest' },
    key: 'digest',
    missed: 'once',
  },
  // Hourly: the worker's AI spend to the ledger file and the pipeline's total to its counter (D-283).
  {
    id: 'S-ai.ledger-sync',
    queue: 'ai.ledger-sync',
    cron: '20 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // Nightly (D-238).
  {
    id: 'S-suggestions.build',
    queue: 'suggestions.build',
    cron: '20 9 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // Daily: weights lose 2% a day.
  {
    id: 'S-affinity.decay',
    queue: 'affinity.decay',
    cron: '25 10 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // Every minute: a follow whose room was busy gets its chat within a minute or two.
  {
    id: 'S-rooms.sweep-joins',
    queue: 'rooms.sweep-joins',
    cron: '* * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // Every night, after the retention rules.
  {
    id: 'S-rooms.reconcile',
    queue: 'rooms.reconcile',
    cron: '55 7 * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // A change of a list of devices is in the key log a minute later. Does nothing while the log is off.
  {
    id: 'S-keylog.run',
    queue: 'keylog.run',
    cron: '* * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // A load is read half an hour after its filings were matched, so ten minutes is soon enough.
  {
    id: 'S-activity.read',
    queue: 'activity.read',
    cron: '*/10 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // Daily: a file made by hand is read by the next morning, and so is a district that arrived since.
  {
    id: 'S-zip-shares.load',
    queue: 'zip-shares.load',
    cron: '15 10 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // Daily, before the nightly clean-up of the editions' folders.
  {
    id: 'S-bundle.keep',
    queue: 'bundle.keep',
    cron: '40 6 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // Daily, so next month's partitions exist well before the month turns (D-237).
  {
    id: 'S-partitions.ensure',
    queue: 'partitions.ensure',
    cron: '35 6 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // Every 5 minutes: a filings-only bundle is read within minutes of its publication (D-083).
  {
    id: 'S-filings.poll',
    queue: 'filings.poll',
    cron: '*/5 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // Weekly, Sunday; the training workflow runs after it.
  {
    id: 'S-ml.export',
    queue: 'ml.export',
    cron: '30 10 * * 0',
    data: {},
    key: '',
    missed: 'once',
  },
  // Every 15 minutes, off the minutes the bundle polls take.
  {
    id: 'S-models.poll',
    queue: 'models.poll',
    cron: '7,22,37,52 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // Weekly, Monday morning UTC: the sitemap of offices and candidates.
  {
    id: 'S-sitemap.build',
    queue: 'sitemap.build',
    cron: '20 8 * * 1',
    data: {},
    key: '',
    missed: 'once',
  },
  // Every 10 minutes (D-1135), five minutes from the records poll.
  {
    id: 'S-money.poll',
    queue: 'money.poll',
    cron: '5,15,25,35,45,55 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // Daily, before the pipeline's dispute loop reads the bucket.
  {
    id: 'S-record-reports.export',
    queue: 'record-reports.export',
    cron: '40 5 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // Daily, besides the sends of the routes and loads that change an override.
  {
    id: 'S-record-overrides.export',
    queue: 'record-overrides.export',
    cron: '45 5 * * *',
    data: {},
    key: '',
    missed: 'once',
  },
  // The hourly dispute clock: due and overdue alerts on open record reports.
  {
    id: 'S-record-reports.sla',
    queue: 'record-reports.sla',
    cron: '15 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // Hourly, after the pipeline's ops job writes its snapshot (D-986); the next tick comes soon.
  {
    id: 'S-data-ops.ingest',
    queue: 'data-ops.ingest',
    cron: '35 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // Besides the send of every change in the admin: the engine's switch, and what its valve says.
  {
    id: 'S-data-engine.sync',
    queue: 'data-engine.sync',
    cron: '*/5 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
  // The weekly data digest, Monday morning Eastern (D-986).
  {
    id: 'S-data-ops.digest',
    queue: 'data-ops.digest',
    cron: '5 13 * * 1',
    data: {},
    key: '',
    missed: 'once',
  },
  // Every 10 minutes (D-1135), five minutes from the money poll.
  {
    id: 'S-records.poll',
    queue: 'records.poll',
    cron: '*/10 * * * *',
    data: {},
    key: '',
    missed: 'skip',
  },
];

/** Options only tests pass, so retries and polls finish in seconds. */
export type RegisterOverrides = {
  retryBackoff?: false;
  retryDelay?: number;
  pollingIntervalSeconds?: number;
};

/** What `work` calls with each batch of one job, fetched with its metadata. */
export type WorkHandler = (jobs: JobWithMetadata<unknown>[]) => Promise<void>;

/** What `work` calls with a batch whose jobs run side by side; one job's failure leaves the others be. */
export type BatchHandler = (jobs: JobWithMetadata<unknown>[]) => Promise<JobResult[]>;

/** How one run of a handler ended. */
export type JobOutcome = { outcome: 'completed' | 'permanent' | 'failed'; error: unknown };

const DEAD_LETTER_QUEUE = 'ops.dead' satisfies JobName;

/** A queue that exists with a policy other than its registry row's; the worker does not start (D-827). */
export class QueuePolicyMismatchError extends Error {
  override readonly name = 'QueuePolicyMismatchError';

  constructor() {
    super('A queue exists with a policy other than its registry row.');
  }
}

// pg-boss accepts a cap on the delay only with backoff, which only a test override turns off.
function createOptions(options: QueueOptions, overrides: RegisterOverrides): Omit<Queue, 'name'> {
  const retryBackoff = overrides.retryBackoff ?? options.retryBackoff;
  return {
    policy: options.policy,
    retryLimit: options.retryLimit,
    retryDelay: overrides.retryDelay ?? options.retryDelay,
    retryBackoff,
    ...(retryBackoff ? { retryDelayMax: options.retryDelayMax } : {}),
    expireInSeconds: options.expireInSeconds,
    deleteAfterSeconds: options.deleteAfterSeconds,
    ...(options.heartbeatSeconds === null ? {} : { heartbeatSeconds: options.heartbeatSeconds }),
    ...(options.deadLetter === null ? {} : { deadLetter: options.deadLetter }),
  };
}

// pg-boss 12 cannot change a queue's policy after creation; every other option is applied, and a
// null heartbeat or dead letter clears the queue's.
function updateOptions(options: QueueOptions, overrides: RegisterOverrides): UpdateQueueOptions {
  const retryBackoff = overrides.retryBackoff ?? options.retryBackoff;
  return {
    retryLimit: options.retryLimit,
    retryDelay: overrides.retryDelay ?? options.retryDelay,
    retryBackoff,
    retryDelayMax: retryBackoff ? options.retryDelayMax : null,
    expireInSeconds: options.expireInSeconds,
    deleteAfterSeconds: options.deleteAfterSeconds,
    heartbeatSeconds: options.heartbeatSeconds,
    deadLetter: options.deadLetter,
  };
}

/**
 * Creates each queue with its QUEUE_OPTIONS, ops.dead first because a queue's dead letter must
 * exist before the queue names it; a queue that exists is updated, so a changed option takes effect.
 * pg-boss fixes a policy when the queue is created, so a queue that exists with another policy is
 * logged as `queue.policy_mismatch` and refused with QueuePolicyMismatchError (D-827).
 */
export async function createQueues(
  boss: PgBoss,
  names: readonly JobName[],
  logger: Logger,
  overrides: RegisterOverrides = {},
): Promise<void> {
  const ordered: JobName[] = [
    DEAD_LETTER_QUEUE,
    ...new Set(names.filter((name) => name !== DEAD_LETTER_QUEUE)),
  ];
  for (const name of ordered) {
    const options = QUEUE_OPTIONS[name].queue;
    const existing = await boss.getQueue(name);
    if (existing === null) {
      await boss.createQueue(name, createOptions(options, overrides));
      continue;
    }
    const found = existing.policy ?? 'standard';
    if (found !== options.policy) {
      logger.error('queue.policy_mismatch', { queue: name, expected: options.policy, found });
      throw new QueuePolicyMismatchError();
    }
    await boss.updateQueue(name, updateOptions(options, overrides));
  }
}

// The zod issue paths of a payload that failed its schema, as dotted strings; never the values.
function issuePathsOf(error: z.ZodError): string[] {
  return error.issues.map((issue) => issue.path.map(String).join('.'));
}

/**
 * Runs one job's handler as the worker does: parses the payload with its schema (a failure is
 * permanent and logged with the issue paths only), calls `handle`, and logs `job.done` or
 * `job.failed` through `ctx.log`, which carries `job` and `jobId`. Never logs the payload or an
 * error message. Never throws.
 */
export async function executeJob<N extends JobName>(
  definition: JobDefinition<N>,
  data: unknown,
  ctx: JobContext,
): Promise<JobOutcome> {
  const started = performance.now();
  const attempt = ctx.job.retryCount + 1;
  const schema: z.ZodType = JOB_PAYLOADS[definition.name];
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    ctx.log.warn('job.payload_invalid', { issuePaths: issuePathsOf(parsed.error) });
    return {
      outcome: 'permanent',
      error: new PermanentJobError('The payload does not match its schema.'),
    };
  }
  try {
    await definition.handle(parsed.data as JobPayload<N>, ctx); // the schema of definition.name parsed it
  } catch (error) {
    const durationMs = Math.round(performance.now() - started);
    const errorClass = errorClassOf(error);
    if (error instanceof PermanentJobError) {
      ctx.log.warn('job.failed', { attempt, durationMs, errorClass, permanent: true });
      return { outcome: 'permanent', error };
    }
    if (ctx.job.isFinalAttempt) {
      ctx.log.error('job.failed', { attempt, durationMs, errorClass });
    } else {
      ctx.log.warn('job.failed', { attempt, durationMs, errorClass });
    }
    return { outcome: 'failed', error };
  }
  ctx.log.info('job.done', { attempt, durationMs: Math.round(performance.now() - started) });
  return { outcome: 'completed', error: null };
}

/**
 * The handler `work` runs for a definition: builds each job's context (with its dead-letter source
 * on ops.dead), runs it through executeJob, and on a retryable failure throws JobFailedError, whose
 * name and message are the error class, so pg-boss stores no provider or database text (CTL-26).
 * pg-boss 12's `work` also refreshes a running job's heartbeat on its own; `touch` refreshes it at
 * once through `boss.touch`, fenced to this attempt.
 */
export function wrapHandler(
  definition: AnyJobDefinition,
  runtime: WorkerRuntime,
  boss: PgBoss,
): WorkHandler {
  return async (jobs) => {
    for (const job of jobs) {
      const touch = async (): Promise<void> => {
        await boss.touch(definition.name, { id: job.id, retryCount: job.retryCount });
      };
      const ctx = createJobContext(
        runtime,
        {
          id: job.id,
          name: definition.name,
          retryCount: job.retryCount,
          retryLimit: job.retryLimit,
          createdOn: job.createdOn,
          deadLetter: definition.name === DEAD_LETTER_QUEUE ? deadLetterSource(job) : null,
        },
        touch,
      );
      const result = await executeJob(definition, job.data, ctx);
      if (result.outcome === 'failed') {
        throw new JobFailedError(errorClassOf(result.error));
      }
    }
  };
}

/** The handler `work` runs for a definition with a batch size: wrapHandler for each job, all at once. */
export function wrapBatchHandler(
  definition: AnyJobDefinition,
  runtime: WorkerRuntime,
  boss: PgBoss,
): BatchHandler {
  const handle = wrapHandler(definition, runtime, boss);
  return (jobs) =>
    Promise.all(
      jobs.map((job) =>
        handle([job]).then(
          (): JobResult => ({ id: job.id, status: 'completed' }),
          (output: unknown): JobResult => ({ id: job.id, status: 'failed', output }),
        ),
      ),
    );
}

/**
 * Creates every queue of `registry` (default QUEUE_REGISTRY) and subscribes each handler with the job's
 * metadata, one job per batch or the definition's batch size. A full batch is followed by the next one at
 * once, so that a queue with a batch size is not held to its polls.
 */
export async function registerQueues(
  boss: PgBoss,
  runtime: WorkerRuntime,
  registry: readonly AnyJobDefinition[] = QUEUE_REGISTRY,
  overrides: RegisterOverrides = {},
): Promise<void> {
  await createQueues(
    boss,
    registry.map((definition) => definition.name),
    runtime.logger,
    overrides,
  );
  for (const definition of registry) {
    const { localConcurrency, batchSize = 1 } = definition.work;
    const options = {
      batchSize,
      includeMetadata: true,
      localConcurrency,
      pollingIntervalSeconds:
        overrides.pollingIntervalSeconds ?? definition.work.pollingIntervalSeconds,
    } as const;
    if (batchSize === 1) {
      await boss.work(definition.name, options, wrapHandler(definition, runtime, boss));
    } else {
      await boss.work(
        definition.name,
        { ...options, perJobResults: true, burstWhenBatchFull: true },
        wrapBatchHandler(definition, runtime, boss),
      );
    }
  }
}

/**
 * Registers every schedule of `registry` (default SCHEDULE_REGISTRY) in UTC, with the schedule's key
 * as the singleton key when it is not '', then removes every schedule not in the registry.
 */
export async function registerSchedules(
  boss: PgBoss,
  logger: Logger,
  registry: readonly ScheduleEntry[] = SCHEDULE_REGISTRY,
): Promise<void> {
  for (const entry of registry) {
    await boss.schedule(
      entry.queue,
      entry.cron,
      { ...entry.data },
      {
        tz: 'UTC',
        key: entry.key,
        missed: entry.missed,
        ...(entry.key === '' ? {} : { singletonKey: entry.key }),
      },
    );
  }
  const wanted = new Set(registry.map((entry) => JSON.stringify([entry.queue, entry.key])));
  for (const schedule of await boss.getSchedules()) {
    if (!wanted.has(JSON.stringify([schedule.name, schedule.key]))) {
      await boss.unschedule(schedule.name, schedule.key);
      logger.info('schedule.removed', { queue: schedule.name, key: schedule.key });
    }
  }
}
