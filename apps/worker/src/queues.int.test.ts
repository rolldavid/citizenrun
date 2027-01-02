import { readFileSync } from 'node:fs';
import { createEnqueue } from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  getTestBucket,
  getTestDatabaseUrl,
  getTestDb,
} from '@citizenrun/db/testing';
import { JOB_NAMES, createLogger, newId } from '@citizenrun/shared';
import type { JobName, JobPayload } from '@citizenrun/shared';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBoss, deadLetterSource } from './boss.ts';
import type { DeadLetterSource } from './boss.ts';
import type { JobContext, WorkerRuntime } from './context.ts';
import { opsAlertJob } from './jobs/ops/alert.ts';
import { opsDeadJob } from './jobs/ops/dead.ts';
import { PermanentJobError, RetryableJobError } from './jobs/types.ts';
import type { JobDefinition } from './jobs/types.ts';
import { createWorkerPool } from './lib/db.ts';
import { createShutdown } from './lib/shutdown.ts';
import { QUEUE_OPTIONS } from './queue-options.ts';
import {
  QUEUE_REGISTRY,
  QueuePolicyMismatchError,
  SCHEDULE_REGISTRY,
  createQueues,
  registerQueues,
  registerSchedules,
} from './queues.ts';
import type { RegisterOverrides } from './queues.ts';
import { testWorkerEnv } from './testing/env.ts';
import { CaptureMailer } from './testing/fakes/mailer.ts';
import { peekQueue, runJob, runQueued } from './testing/job.ts';

// Retries at once and short polls, so three attempts finish in seconds.
const FAST: RegisterOverrides = { retryBackoff: false, retryDelay: 0, pollingIntervalSeconds: 0.5 };
const WAIT = { timeout: 15_000, interval: 100 };
// The migration that moves a score.offices queue created singleton to stately (D-827 item 3).
const SCORE_OFFICES_STATELY = new URL(
  '../../../packages/db/migrations/20261209155139_score_offices_stately/migration.sql',
  import.meta.url,
);

class FixtureFailure extends Error {
  override readonly name = 'FixtureFailure';
}

const bosses: PgBoss[] = [];

afterEach(async () => {
  for (const boss of bosses.splice(0)) {
    await boss.stop({ graceful: false }).catch(() => undefined);
  }
});

function testLogger(): ReturnType<typeof createLogger> {
  return createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink });
}

// A worker-shaped boss on this worker's database, stopped after the test. Supervision and the cron
// pass stay off: every behaviour under test runs inside fetch, fail and complete.
async function startBoss(options: { max?: number } = {}): Promise<PgBoss> {
  const boss = createBoss({
    connectionString: getTestDatabaseUrl(),
    logger: testLogger(),
    supervise: false,
    schedule: false,
    max: options.max ?? 3,
  });
  bosses.push(boss);
  await boss.start();
  return boss;
}

async function runtimeFor(boss: PgBoss): Promise<WorkerRuntime> {
  const backups = await getTestBucket('backups');
  return {
    env: testWorkerEnv({ DATABASE_URL: getTestDatabaseUrl(), BACKUPS_BUCKET: backups.bucket }),
    logger: testLogger(),
    db: getTestDb(),
    enqueue: createEnqueue(boss),
    storage: { backups },
    mailer: new CaptureMailer(),
    clock: new FakeClock('2027-03-05T09:50:00.000Z'),
    abort: new AbortController(),
  };
}

function definitionOf<N extends JobName>(
  name: N,
  handle: JobDefinition<N>['handle'],
): JobDefinition<N> {
  return { name, queue: QUEUE_OPTIONS[name].queue, work: QUEUE_OPTIONS[name].work, handle };
}

async function jobRow(
  name: string,
  id: string,
): Promise<{
  state: string;
  retry_count: number;
  output: unknown;
  heartbeat_us: number | null;
} | null> {
  const rows = await getTestDb().execute<{
    state: string;
    retry_count: number;
    output: unknown;
    heartbeat_us: number | null;
  }>(
    sql`select state::text as state, retry_count, output,
          (extract(epoch from heartbeat_on) * 1000000)::float8 as heartbeat_us
        from pgboss.job where name = ${name} and id = ${id}::uuid`,
    'objects',
  );
  return rows[0] ?? null;
}

async function jobCount(name: string): Promise<number> {
  const rows = await getTestDb().execute<{ count: number }>(
    sql`select count(*)::int as count from pgboss.job where name = ${name}`,
    'objects',
  );
  return rows[0]?.count ?? 0;
}

function lines(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

function anyLineHolds(text: string): boolean {
  return captureLogs().lines.some((line) => line.raw.includes(text));
}

// The one-hour throttle slots pg-boss aligns to the epoch (J-ops.dead's window).
const HOUR_MS = 3_600_000;

function hourSlot(ms: number): number {
  return Math.floor(ms / HOUR_MS);
}

// Each ops.dead job's start and end, in epoch milliseconds: its handler sent the alert in between.
async function deadLetterTimes(): Promise<{ startedMs: number; completedMs: number }[]> {
  const rows = await getTestDb().execute<{ started_ms: number; completed_ms: number }>(
    sql`select (extract(epoch from started_on) * 1000)::float8 as started_ms,
          (extract(epoch from completed_on) * 1000)::float8 as completed_ms
        from pgboss.job where name = 'ops.dead' and state = 'completed'
        order by created_on`,
    'objects',
  );
  return rows.map((row) => ({ startedMs: row.started_ms, completedMs: row.completed_ms }));
}

async function pendingCount(name: string): Promise<number> {
  const rows = await getTestDb().execute<{ count: number }>(
    sql`select count(*)::int as count from pgboss.job
        where name = ${name} and state in ('created', 'retry', 'active')`,
    'objects',
  );
  return rows[0]?.count ?? 0;
}

async function send(boss: PgBoss, name: string, data: object): Promise<string> {
  const id = await boss.send(name, data);
  if (id === null) {
    throw new Error('pg-boss refused the send');
  }
  return id;
}

describe('the queue registry', () => {
  it('every job name has queue options', () => {
    expect(Object.keys(QUEUE_OPTIONS).sort()).toEqual([...JOB_NAMES].sort());
  });

  it('every queue dead-letters to ops.dead', async () => {
    const boss = await startBoss();
    await createQueues(boss, JOB_NAMES, testLogger());
    for (const name of JOB_NAMES) {
      const queue = await boss.getQueue(name);
      expect(queue).not.toBeNull();
      expect(queue?.retryLimit).toBe(2);
      expect(queue?.retryBackoff).toBe(true);
      expect(queue?.deleteAfterSeconds).toBe(86400);
      if (name === 'ops.dead') {
        expect(queue?.deadLetter ?? null).toBeNull();
      } else {
        expect(queue?.deadLetter).toBe('ops.dead');
      }
    }
  });

  it('every created queue holds the options of 04 section 1.5', async () => {
    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const expected: Record<
      JobName,
      [policy: string, delay: number, delayMax: number, expire: number, heartbeat: number | null]
    > = {
      'ops.dead': ['standard', 60, 600, 300, null],
      'ops.alert': ['standard', 60, 900, 120, null],
      'ops.heartbeat': ['stately', 5, 30, 30, null],
      'backup.check': ['stately', 300, 3600, 300, null],
      'db.connections-check': ['stately', 300, 3600, 120, null],
      'cost.check': ['stately', 300, 3600, 1800, 60],
      'account.delete': ['standard', 60, 3600, 3600, 60],
      'account.export': ['standard', 60, 1800, 1800, 60],
      'cleanup.retention': ['stately', 300, 3600, 7200, 60],
      'uploads.cleanup': ['standard', 30, 900, 300, null],
      'media.process.image': ['standard', 2, 60, 120, null],
      'notify.email': ['standard', 60, 1800, 120, null],
      'bundle.poll': ['singleton', 60, 900, 300, null],
      'bundle.load': ['singleton', 300, 3600, 14400, 60],
      'bundle.revert': ['singleton', 300, 3600, 7200, 60],
      'score.issues': ['standard', 60, 900, 3600, 60],
      'db.size-check': ['stately', 300, 3600, 120, null],
      'field-reports.export': ['stately', 300, 3600, 600, null],
      'score.offices': ['stately', 300, 3600, 14400, 60],
      'tiles.prewarm': ['stately', 300, 3600, 7200, 60],
      'places.overlaps': ['stately', 300, 3600, 7200, 60],
      'zip-shares.load': ['stately', 300, 3600, 1800, 60],
      'bundle.keep': ['stately', 300, 3600, 7200, 60],
      'notify.event': ['standard', 10, 600, 600, 60],
      'notify.push': ['standard', 30, 900, 300, null],
      'notify.push-receipts': ['standard', 300, 1800, 300, null],
      'notify.deadlines': ['stately', 300, 3600, 3600, 60],
      'media.process.video': ['standard', 30, 300, 600, 60],
      'moderate.text': ['standard', 2, 30, 120, null],
      'moderate.release': ['standard', 2, 30, 60, null],
      'moderate.photo': ['standard', 10, 300, 120, null],
      'moderate.sweep': ['stately', 60, 600, 300, null],
      'legal.hold': ['exclusive', 60, 1800, 1800, 60],
      'legal.destroy': ['standard', 60, 1800, 1800, 60],
      'reports.sla': ['stately', 120, 1800, 300, null],
      'ai.ledger-sync': ['stately', 120, 1800, 300, null],
      'replay.log': ['standard', 60, 1800, 120, null],
      'suggestions.build': ['stately', 600, 3600, 7200, 60],
      'affinity.decay': ['stately', 600, 3600, 3600, 60],
      'ml.export': ['stately', 900, 3600, 10800, 60],
      'models.poll': ['stately', 120, 1800, 900, null],
      'partitions.ensure': ['stately', 300, 3600, 300, null],
      'filings.poll': ['singleton', 60, 900, 300, null],
      'filings.match': ['singleton', 300, 3600, 7200, 60],
      'sitemap.build': ['stately', 600, 3600, 3600, 60],
      'money.poll': ['singleton', 60, 900, 300, null],
      'money.load': ['singleton', 300, 3600, 14400, 60],
      'record-reports.export': ['stately', 300, 3600, 600, null],
      'record-overrides.export': ['stately', 60, 900, 300, null],
      'record-reports.sla': ['stately', 120, 1800, 300, null],
      'data-ops.ingest': ['stately', 60, 900, 900, 60],
      'data-ops.save-copy': ['standard', 60, 900, 3600, 60],
      'data-ops.digest': ['stately', 300, 3600, 300, null],
      'data-engine.sync': ['stately', 15, 120, 120, null],
      'records.poll': ['singleton', 60, 900, 300, null],
      'records.load': ['singleton', 300, 3600, 14400, 60],
      'record-notices.send': ['singleton', 300, 3600, 3600, 60],
      'rooms.sweep-joins': ['stately', 60, 600, 120, null],
      'rooms.reconcile': ['stately', 300, 3600, 900, null],
      'activity.read': ['stately', 60, 600, 600, 60],
      'notify.walk': ['standard', 10, 600, 600, 60],
      'rooms.refresh-author': ['standard', 30, 600, 900, null],
      'rooms.fill': ['stately', 30, 600, 300, null],
      'media.process.file': ['standard', 2, 60, 120, null],
      'keylog.run': ['stately', 30, 300, 300, null],
    };
    const boss = await startBoss();
    // ops.dead last: the other queues name it as their dead letter.
    for (const name of [...JOB_NAMES].reverse()) {
      await boss.deleteQueue(name);
    }
    await createQueues(boss, JOB_NAMES, testLogger());
    for (const name of JOB_NAMES) {
      const queue = await boss.getQueue(name);
      const [policy, retryDelay, retryDelayMax, expireInSeconds, heartbeatSeconds] = expected[name];
      expect({
        name,
        policy: queue?.policy,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
      }).toEqual({ name, policy, retryDelay, retryDelayMax, expireInSeconds, heartbeatSeconds });
      expect(queue?.policy).toBe(QUEUE_OPTIONS[name].queue.policy);
    }
  });

  it('a stately queue refuses a second send while one job is queued', async () => {
    const boss = await startBoss();
    await createQueues(boss, ['cost.check'], testLogger());
    expect(await boss.send('cost.check', {})).not.toBeNull();
    expect(await boss.send('cost.check', {})).toBeNull();
    expect(await pendingCount('cost.check')).toBe(1);
  });

  it('a second rescore while one is queued is refused', async () => {
    const boss = await startBoss();
    await createQueues(boss, ['score.offices'], testLogger());
    const enqueue = createEnqueue(boss);
    const payload = { scope: 'all', reason: 'manual' } as const;
    expect(await enqueue('score.offices', payload, { singletonKey: 'score-all' })).not.toBeNull();
    expect(await enqueue('score.offices', payload, { singletonKey: 'score-all' })).toBeNull();
    expect(await pendingCount('score.offices')).toBe(1);
  });

  it('a start gives a queue that exists its new time limit, and a job already sent keeps its own', async () => {
    const boss = await startBoss();
    await createQueues(boss, ['score.offices'], testLogger());
    await boss.updateQueue('score.offices', { expireInSeconds: 7200 }); // the earlier limit
    const enqueue = createEnqueue(boss);
    const old = await enqueue('score.offices', { scope: 'all', reason: 'nightly' });
    await createQueues(boss, ['score.offices'], testLogger());
    expect(await boss.getQueue('score.offices')).toMatchObject({
      expireInSeconds: 14400,
      heartbeatSeconds: 60,
    });
    const next = await enqueue(
      'score.offices',
      { scope: 'offices', reason: 'bundle' },
      { singletonKey: 'score-list' },
    );
    const limits = await getTestDb().execute<{ id: string; seconds: number }>(
      sql`select id::text as id, expire_seconds as seconds from pgboss.job where name = 'score.offices'`,
      'objects',
    );
    expect(Object.fromEntries(limits.map((job) => [job.id, job.seconds]))).toEqual({
      [String(old)]: 7200,
      [String(next)]: 14400,
    });
  });

  it('the migration moves a singleton score.offices queue to stately', async () => {
    const boss = await startBoss();
    await boss.deleteQueue('score.offices');
    await boss.createQueue('score.offices', { policy: 'singleton' }); // the earlier policy
    await expect(createQueues(boss, ['score.offices'], testLogger())).rejects.toBeInstanceOf(
      QueuePolicyMismatchError,
    );
    // The migration's own text, as the runner sends it.
    await boss.getDb().executeSql(readFileSync(SCORE_OFFICES_STATELY, 'utf8'));
    await createQueues(boss, ['score.offices'], testLogger());
    expect((await boss.getQueue('score.offices'))?.policy).toBe('stately');
    const enqueue = createEnqueue(boss);
    const payload = { scope: 'all', reason: 'manual' } as const;
    expect(await enqueue('score.offices', payload, { singletonKey: 'score-all' })).not.toBeNull();
    expect(await enqueue('score.offices', payload, { singletonKey: 'score-all' })).toBeNull();
    expect(await pendingCount('score.offices')).toBe(1);
  });

  it('a queue that exists with another policy stops the boot', async () => {
    const boss = await startBoss();
    await boss.deleteQueue('cost.check');
    await boss.createQueue('cost.check'); // pg-boss's default policy, standard
    try {
      await expect(createQueues(boss, ['cost.check'], testLogger())).rejects.toBeInstanceOf(
        QueuePolicyMismatchError,
      );
      const mismatch = lines('queue.policy_mismatch');
      expect(mismatch).toHaveLength(1);
      expect(mismatch[0]).toMatchObject({
        level: 'error',
        queue: 'cost.check',
        expected: 'stately',
        found: 'standard',
      });
      expect((await boss.getQueue('cost.check'))?.policy).toBe('standard');
    } finally {
      await boss.deleteQueue('cost.check');
      await boss.createQueue('cost.check', { policy: 'stately' });
    }
  });

  it('a changed option takes effect on a queue that exists', async () => {
    const boss = await startBoss();
    await createQueues(boss, ['cost.check'], testLogger(), FAST);
    expect((await boss.getQueue('cost.check'))?.retryBackoff).toBe(false);
    expect((await boss.getQueue('cost.check'))?.retryDelay).toBe(0);
    await createQueues(boss, ['cost.check'], testLogger());
    expect((await boss.getQueue('cost.check'))?.retryBackoff).toBe(true);
    expect((await boss.getQueue('cost.check'))?.retryDelay).toBe(300);
  });

  it('a job failing three times reaches ops.dead', async () => {
    const boss = await startBoss();
    let runs = 0;
    const failing = definitionOf('cost.check', () => {
      runs += 1;
      return Promise.reject(new FixtureFailure('fixture failure'));
    });
    await registerQueues(boss, await runtimeFor(boss), [failing], FAST);
    const id = await send(boss, 'cost.check', {});

    await vi.waitFor(async () => {
      expect((await jobRow('cost.check', id))?.state).toBe('failed');
    }, WAIT);
    expect(runs).toBe(3);
    expect(await jobCount('ops.dead')).toBe(1);

    const [dead] = await boss.fetch<unknown>('ops.dead', { includeMetadata: true });
    expect(dead).toBeDefined();
    if (dead === undefined) {
      return;
    }
    // pg-boss 12 keeps the source in the dead letter's metadata; its data is the failed payload.
    expect(dead.data).toEqual({});
    expect(dead.sourceName).toBe('cost.check');
    expect(dead.sourceId).toBe(id);
    expect(deadLetterSource(dead)).toEqual({
      queue: 'cost.check',
      jobId: id,
      errorClass: 'FixtureFailure',
    });
    // Two retries logged at warn, the last attempt at error, each with its class.
    const failed = lines('job.failed');
    expect(failed.map((line) => line.level)).toEqual(['warn', 'warn', 'error']);
    expect(failed.map((line) => line.attempt)).toEqual([1, 2, 3]);
    expect(failed.every((line) => line.errorClass === 'FixtureFailure')).toBe(true);
    expect(failed.every((line) => line.job === 'cost.check' && line.jobId === id)).toBe(true);
  });

  it('a dead letter reaches the ops.dead handler with its source', async () => {
    const boss = await startBoss();
    const seen: (DeadLetterSource | null)[] = [];
    const failing = definitionOf('cost.check', () => Promise.reject(new FixtureFailure()));
    const dead = definitionOf('ops.dead', (_payload, ctx) => {
      seen.push(ctx.job.deadLetter);
      return Promise.resolve();
    });
    await registerQueues(boss, await runtimeFor(boss), [failing, dead], FAST);
    const id = await send(boss, 'cost.check', {});

    await vi.waitFor(() => {
      expect(seen).toHaveLength(1);
    }, WAIT);
    expect(seen[0]).toEqual({ queue: 'cost.check', jobId: id, errorClass: 'FixtureFailure' });
  });

  it('a provider error is stored and logged without its text', async () => {
    const boss = await startBoss();
    const failing = definitionOf('cost.check', () =>
      Promise.reject(new Error(`provider said ${marker()}`)),
    );
    await registerQueues(boss, await runtimeFor(boss), [failing], FAST);
    const id = await send(boss, 'cost.check', {});

    await vi.waitFor(async () => {
      expect((await jobRow('cost.check', id))?.state).toBe('failed');
    }, WAIT);
    const [stored] = await boss.findJobs('cost.check', { id });
    expect(stored?.state).toBe('failed');
    expect(JSON.stringify(stored?.output)).not.toContain(marker());
    expect(stored?.output).toMatchObject({ name: 'Error', message: 'Error' });
    expect(anyLineHolds(marker())).toBe(false);

    const [dead] = await boss.fetch<unknown>('ops.dead', { includeMetadata: true });
    expect(JSON.stringify(dead?.sourceOutput)).not.toContain(marker());
    expect(dead === undefined ? null : deadLetterSource(dead)?.errorClass).toBe('Error');
  });

  it('a permanent failure completes without a retry or a dead letter', async () => {
    const boss = await startBoss();
    let runs = 0;
    const permanent = definitionOf('cost.check', () => {
      runs += 1;
      return Promise.reject(new PermanentJobError());
    });
    await registerQueues(boss, await runtimeFor(boss), [permanent], FAST);
    const id = await send(boss, 'cost.check', {});

    await vi.waitFor(async () => {
      expect((await jobRow('cost.check', id))?.state).toBe('completed');
    }, WAIT);
    expect(runs).toBe(1);
    expect(await jobCount('ops.dead')).toBe(0);
    const failed = lines('job.failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      level: 'warn',
      job: 'cost.check',
      jobId: id,
      attempt: 1,
      errorClass: 'PermanentJobError',
      permanent: true,
    });
    expect(typeof failed[0]?.durationMs).toBe('number');
  });

  it('an invalid payload is a permanent failure', async () => {
    const boss = await startBoss();
    let runs = 0;
    const heartbeat = definitionOf('ops.heartbeat', () => {
      runs += 1;
      return Promise.resolve();
    });
    await registerQueues(boss, await runtimeFor(boss), [heartbeat], FAST);
    const id = await send(boss, 'ops.heartbeat', { extra: 'payload-value-fixture' });

    await vi.waitFor(async () => {
      expect((await jobRow('ops.heartbeat', id))?.state).toBe('completed');
    }, WAIT);
    expect(runs).toBe(0);
    const invalid = lines('job.payload_invalid');
    expect(invalid).toHaveLength(1);
    expect(invalid[0]).toMatchObject({ level: 'warn', job: 'ops.heartbeat', jobId: id });
    expect(Array.isArray(invalid[0]?.issuePaths)).toBe(true);
    expect(anyLineHolds('payload-value-fixture')).toBe(false);
    expect(await jobCount('ops.dead')).toBe(0);
  });

  it('schedules are registered and a stale one is removed', async () => {
    const boss = await startBoss();
    await boss.schedule('backup.check', '0 0 * * *', {}, { tz: 'UTC', key: 'stale' });
    try {
      await registerSchedules(boss, testLogger(), [
        {
          id: 'S-cost.check',
          queue: 'cost.check',
          cron: '50 9 * * *',
          data: {},
          key: '',
          missed: 'once',
        },
      ]);
      const schedules = await boss.getSchedules();
      expect(schedules).toHaveLength(1);
      expect(schedules[0]).toMatchObject({
        name: 'cost.check',
        cron: '50 9 * * *',
        key: '',
        timezone: 'UTC',
      });
      expect(schedules[0]?.options?.missed).toBe('once');
      expect(schedules[0]?.options?.singletonKey).toBeUndefined();
      expect(
        lines('schedule.removed').some(
          (line) => line.queue === 'backup.check' && line.key === 'stale',
        ),
      ).toBe(true);
    } finally {
      await boss.unschedule('cost.check', '');
      await boss.unschedule('backup.check', 'stale');
    }
  });

  it('a schedule with a key sends with it as the singleton key', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger(), [
        {
          id: 'S-fixture',
          queue: 'cost.check',
          cron: '5 * * * *',
          data: {},
          key: 'hourly',
          missed: 'skip',
        },
      ]);
      const [schedule] = await boss.getSchedules();
      expect(schedule).toMatchObject({ name: 'cost.check', key: 'hourly', timezone: 'UTC' });
      expect(schedule?.options?.singletonKey).toBe('hourly');
      expect(schedule?.options?.missed).toBe('skip');
    } finally {
      await boss.unschedule('cost.check', 'hourly');
    }
  });

  it('send to a queue never created throws', async () => {
    const boss = await startBoss();
    const sender = createBoss({
      connectionString: getTestDatabaseUrl(),
      logger: testLogger(),
      supervise: false,
      schedule: false,
      max: 3,
    });
    bosses.push(sender);
    await sender.start();
    expect(await boss.getQueue('ops.never-created')).toBeNull();
    await expect(sender.send('ops.never-created', {})).rejects.toBeInstanceOf(Error);
    expect(await jobCount('ops.never-created')).toBe(0);
  });

  it('a running job finishes inside the drain', async () => {
    const boss = await startBoss();
    let release: () => void = () => undefined;
    const latch = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = false;
    const slow = definitionOf('ops.heartbeat', async () => {
      started = true;
      await latch;
    });
    const runtime = await runtimeFor(boss);
    await registerQueues(boss, runtime, [slow], FAST);
    const id = await send(boss, 'ops.heartbeat', {});
    await vi.waitFor(() => {
      expect(started).toBe(true);
    }, WAIT);

    const exit = vi.fn<(code: number) => void>();
    const shutdown = createShutdown({
      // The handler is released only once the drain has begun.
      boss: {
        stop: async (options) => {
          const stopping = boss.stop(options);
          release();
          await stopping;
        },
      },
      pool: createWorkerPool(runtime.env),
      abort: runtime.abort,
      logger: runtime.logger,
      exit,
      stopTimeoutMs: 5000,
    });
    await shutdown.run('SIGTERM');

    expect((await jobRow('ops.heartbeat', id))?.state).toBe('completed');
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    expect(lines('worker.stopping')).toHaveLength(1);
    expect(lines('worker.stopped')).toHaveLength(1);
    expect(lines('job.done')).toEqual([
      expect.objectContaining({ job: 'ops.heartbeat', jobId: id, attempt: 1 }),
    ]);
  });

  it('a job cut off by the drain is retried', async () => {
    const boss = await startBoss();
    let started = false;
    const stuck = definitionOf(
      'ops.heartbeat',
      (_payload, ctx: JobContext) =>
        new Promise<void>((_resolve, reject) => {
          started = true;
          ctx.signal.addEventListener(
            'abort',
            () => {
              reject(new RetryableJobError('shutdown'));
            },
            { once: true },
          );
        }),
    );
    const runtime = await runtimeFor(boss);
    await registerQueues(boss, runtime, [stuck], FAST);
    const id = await send(boss, 'ops.heartbeat', {});
    await vi.waitFor(() => {
      expect(started).toBe(true);
    }, WAIT);

    const exit = vi.fn<(code: number) => void>();
    await createShutdown({
      boss,
      pool: createWorkerPool(runtime.env),
      abort: runtime.abort,
      logger: runtime.logger,
      exit,
      stopTimeoutMs: 500,
    }).run('SIGTERM');

    const row = await jobRow('ops.heartbeat', id);
    expect(row?.state).toBe('retry');
    expect(exit).toHaveBeenCalledWith(0);
    expect(lines('job.failed')).toEqual([
      expect.objectContaining({ level: 'warn', errorClass: 'RetryableJobError', attempt: 1 }),
    ]);
  });

  it('boss errors are logged by class', async () => {
    const boss = await startBoss();
    expect(() => boss.emit('error', new Error(marker()))).not.toThrow();
    const errors = lines('boss.error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ level: 'error', errorClass: 'Error' });
    expect(anyLineHolds(marker())).toBe(false);
  });

  it('touch keeps a long job alive', async () => {
    const boss = await startBoss();
    const beats: (number | null)[] = [];
    const long = definitionOf('cost.check', async (_payload, ctx) => {
      beats.push((await jobRow('cost.check', ctx.job.id))?.heartbeat_us ?? null);
      await ctx.touch();
      beats.push((await jobRow('cost.check', ctx.job.id))?.heartbeat_us ?? null);
    });
    await registerQueues(boss, await runtimeFor(boss), [long], FAST);
    const id = await send(boss, 'cost.check', {});

    await vi.waitFor(async () => {
      expect((await jobRow('cost.check', id))?.state).toBe('completed');
    }, WAIT);
    // Microseconds since the epoch: the claim stamps the heartbeat, and touch moves it on.
    const [before, after] = beats;
    expect(typeof before).toBe('number');
    expect(typeof after).toBe('number');
    expect(after ?? 0).toBeGreaterThan(before ?? Number.POSITIVE_INFINITY);
  });

  it('the filings queues hold their work options and S-filings.poll its schedule', () => {
    expect(QUEUE_OPTIONS['filings.poll'].work).toEqual({
      localConcurrency: 1,
      pollingIntervalSeconds: 10,
    });
    expect(QUEUE_OPTIONS['filings.match'].work).toEqual({
      localConcurrency: 1,
      pollingIntervalSeconds: 5,
    });
    for (const name of ['filings.poll', 'filings.match'] as const) {
      expect(QUEUE_OPTIONS[name].queue).toMatchObject({
        retryLimit: 2,
        retryBackoff: true,
        deleteAfterSeconds: 86400,
        deadLetter: 'ops.dead',
      });
    }
    expect(SCHEDULE_REGISTRY.find((entry) => entry.id === 'S-filings.poll')).toEqual({
      id: 'S-filings.poll',
      queue: 'filings.poll',
      cron: '*/5 * * * *',
      data: {},
      key: '',
      missed: 'skip',
    });
  });

  it('the jobs of a batch run side by side and each has its own outcome', async () => {
    const boss = await startBoss();
    const seen: string[] = [];
    let together = 0;
    let most = 0;
    const push = definitionOf('notify.push', async (payload) => {
      if (payload.kind !== 'notification') {
        return;
      }
      together += 1;
      most = Math.max(most, together);
      await new Promise((resolve) => setTimeout(resolve, 200));
      together -= 1;
      seen.push(payload.notificationId);
      if (payload.notificationId === failing) {
        throw new FixtureFailure('private text');
      }
    });
    const failing = newId();
    const others = Array.from({ length: 59 }, () => newId());
    await registerQueues(boss, await runtimeFor(boss), [push], FAST);
    const enqueue = createEnqueue(boss);
    const started = performance.now();
    const ids = await Promise.all(
      [failing, ...others].map((notificationId) =>
        enqueue('notify.push', { kind: 'notification', notificationId, sessionIds: null }),
      ),
    );
    await expect.poll(() => new Set(seen).size, WAIT).toBe(60);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(most).toBeGreaterThan(10);
    const [failed = '', passed = ''] = ids.map((id) => id ?? '');
    await expect
      .poll(async () => (await jobRow('notify.push', failed))?.state, WAIT)
      .toBe('failed');
    expect(seen.filter((id) => id === failing)).toHaveLength(3);
    for (const id of others) {
      expect(seen.filter((one) => one === id)).toHaveLength(1);
    }
    expect((await jobRow('notify.push', passed))?.state).toBe('completed');
    const output = JSON.stringify((await jobRow('notify.push', failed))?.output);
    expect(output).toContain('FixtureFailure');
    expect(output).not.toContain('private text');
  });

  it('every job name has a registry entry and every entry is a job name', () => {
    expect(QUEUE_REGISTRY.map((definition) => definition.name).sort()).toEqual(
      [...JOB_NAMES].sort(),
    );
  });

  it('every schedule exists after boot with its cron, key and missed value', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const schedules = await boss.getSchedules();
      // By queue, then key: the two retention schedules share a queue.
      const byQueue = (
        left: { name: string; key: string },
        right: { name: string; key: string },
      ): number => left.name.localeCompare(right.name) || left.key.localeCompare(right.key);
      expect(
        [...schedules].sort(byQueue).map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          data: schedule.data,
        })),
      ).toEqual(
        SCHEDULE_REGISTRY.map((entry) => ({
          name: entry.queue,
          cron: entry.cron,
          key: entry.key,
          timezone: 'UTC',
          missed: entry.missed,
          data: entry.data,
        })).sort(byQueue),
      );
      expect(SCHEDULE_REGISTRY.map((entry) => [entry.id, entry.cron, entry.missed])).toEqual([
        ['S-ops.heartbeat', '* * * * *', 'skip'],
        ['S-backup.check', '30 9 * * *', 'once'],
        ['S-db.connections-check', '40 9 * * *', 'once'],
        ['S-cost.check', '50 9 * * *', 'once'],
        ['S-cleanup.retention.hourly', '5 * * * *', 'skip'],
        ['S-cleanup.retention.nightly', '15 7 * * *', 'once'],
        ['S-cleanup.retention.weekly', '45 8 * * 0', 'once'],
        ['S-bundle.poll', '*/5 * * * *', 'skip'],
        ['S-db.size-check', '25 * * * *', 'skip'],
        ['S-field-reports.export', '30 5 * * *', 'once'],
        ['S-score.issues.weekly', '30 12 * * 0', 'once'],
        ['S-score.offices.nightly', '10 11 * * *', 'once'],
        ['S-notify.deadlines', '5 16 * * *', 'once'],
        ['S-moderate.sweep', '*/5 * * * *', 'skip'],
        ['S-reports.sla.hourly', '10 * * * *', 'skip'],
        ['S-reports.sla.digest', '2 14 * * *', 'once'],
        ['S-ai.ledger-sync', '20 * * * *', 'skip'],
        ['S-suggestions.build', '20 9 * * *', 'once'],
        ['S-affinity.decay', '25 10 * * *', 'once'],
        ['S-rooms.sweep-joins', '* * * * *', 'skip'],
        ['S-rooms.reconcile', '55 7 * * *', 'skip'],
        ['S-keylog.run', '* * * * *', 'skip'],
        ['S-activity.read', '*/10 * * * *', 'skip'],
        ['S-zip-shares.load', '15 10 * * *', 'once'],
        ['S-bundle.keep', '40 6 * * *', 'once'],
        ['S-partitions.ensure', '35 6 * * *', 'once'],
        ['S-filings.poll', '*/5 * * * *', 'skip'],
        ['S-ml.export', '30 10 * * 0', 'once'],
        ['S-models.poll', '7,22,37,52 * * * *', 'skip'],
        ['S-sitemap.build', '20 8 * * 1', 'once'],
        ['S-money.poll', '5,15,25,35,45,55 * * * *', 'skip'],
        ['S-record-reports.export', '40 5 * * *', 'once'],
        ['S-record-overrides.export', '45 5 * * *', 'once'],
        ['S-record-reports.sla', '15 * * * *', 'skip'],
        ['S-data-ops.ingest', '35 * * * *', 'skip'],
        ['S-data-engine.sync', '*/5 * * * *', 'skip'],
        ['S-data-ops.digest', '5 13 * * 1', 'once'],
        ['S-records.poll', '*/10 * * * *', 'skip'],
      ]);
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });

  it('a job failing three times reaches ops.dead and mails the admin once', async () => {
    const boss = await startBoss();
    const mailer = new CaptureMailer();
    const runtime: WorkerRuntime = { ...(await runtimeFor(boss)), mailer };
    let runs = 0;
    const failing = definitionOf('backup.check', () => {
      runs += 1;
      return Promise.reject(new FixtureFailure(`provider said ${marker()}`));
    });
    await registerQueues(boss, runtime, [failing, opsDeadJob, opsAlertJob], FAST);
    const id = await send(boss, 'backup.check', {});

    await vi.waitFor(() => {
      expect(mailer.sent).toHaveLength(1);
    }, WAIT);
    expect(runs).toBe(3);
    const [email] = mailer.sent;
    expect(email?.to).toEqual(['admin@example.test']);
    expect(email?.subject.endsWith('backup.check')).toBe(true);
    expect(email?.text).toContain(id);
    expect(email?.text).toContain('FixtureFailure');
    expect(JSON.stringify(email)).not.toContain(marker());
    expect(anyLineHolds(marker())).toBe(false);
    await vi.waitFor(async () => {
      expect(await pendingCount('ops.alert')).toBe(0);
    }, WAIT);
    expect(await jobCount('ops.alert')).toBe(1);
    expect(mailer.sent).toHaveLength(1);
  });

  it('a second failure from the same queue within the hour sends no second email', async () => {
    const boss = await startBoss();
    const mailer = new CaptureMailer();
    const runtime: WorkerRuntime = { ...(await runtimeFor(boss)), mailer };
    const failing = definitionOf('backup.check', () => Promise.reject(new FixtureFailure()));
    await registerQueues(boss, runtime, [failing, opsDeadJob, opsAlertJob], FAST);

    // The queue may be stately: each job is sent once the one before it has failed for good.
    for (let index = 0; index < 5; index += 1) {
      const id = await send(boss, 'backup.check', {});
      await vi.waitFor(async () => {
        expect((await jobRow('backup.check', id))?.state).toBe('failed');
      }, WAIT);
    }
    await vi.waitFor(async () => {
      expect(await deadLetterTimes()).toHaveLength(5);
      expect(await pendingCount('ops.dead')).toBe(0);
      expect(await pendingCount('ops.alert')).toBe(0);
    }, WAIT);

    const times = await deadLetterTimes();
    const slots = new Set(times.map((time) => hourSlot(time.startedMs)));
    const straddled = times.some((time) => hourSlot(time.startedMs) !== hourSlot(time.completedMs));
    if (straddled) {
      // A handler that ran across the top of an hour sent in one of the two slots.
      const reachable = new Set(
        times.flatMap((time) => [hourSlot(time.startedMs), hourSlot(time.completedMs)]),
      );
      expect(mailer.sent.length).toBeGreaterThanOrEqual(slots.size);
      expect(mailer.sent.length).toBeLessThanOrEqual(reachable.size);
    } else {
      expect(mailer.sent).toHaveLength(slots.size);
    }
    expect(mailer.sent.every((email) => email.subject.endsWith('backup.check'))).toBe(true);
  }, 90_000);

  it('deadLetterSource needs the source queue and job id', () => {
    expect(deadLetterSource({ sourceName: null, sourceId: null, sourceOutput: null })).toBeNull();
    expect(deadLetterSource({})).toBeNull();
    expect(
      deadLetterSource({
        sourceName: 'backup.check',
        sourceId: 'fixture-id',
        sourceOutput: { name: 'not a class', message: 'TypeError' },
      }),
    ).toEqual({ queue: 'backup.check', jobId: 'fixture-id', errorClass: 'TypeError' });
    expect(
      deadLetterSource({
        sourceName: 'backup.check',
        sourceId: 'fixture-id',
        sourceOutput: { value: 'pg-boss shut down while active' },
      }),
    ).toEqual({ queue: 'backup.check', jobId: 'fixture-id', errorClass: 'Error' });
  });
});

describe('the account job queues and schedules', () => {
  it('the account job queues have their options', async () => {
    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const expected: Partial<
      Record<
        JobName,
        {
          policy: string;
          localConcurrency: number;
          retryDelay: number;
          retryDelayMax: number;
          expireInSeconds: number;
          heartbeatSeconds: number | null;
          pollingIntervalSeconds: number;
        }
      >
    > = {
      'account.delete': {
        policy: 'standard',
        localConcurrency: 2,
        retryDelay: 60,
        retryDelayMax: 3600,
        expireInSeconds: 3600,
        heartbeatSeconds: 60,
        pollingIntervalSeconds: 5,
      },
      'account.export': {
        policy: 'standard',
        localConcurrency: 2,
        retryDelay: 60,
        retryDelayMax: 1800,
        expireInSeconds: 1800,
        heartbeatSeconds: 60,
        pollingIntervalSeconds: 5,
      },
      'cleanup.retention': {
        policy: 'stately',
        localConcurrency: 1,
        retryDelay: 300,
        retryDelayMax: 3600,
        expireInSeconds: 7200,
        heartbeatSeconds: 60,
        pollingIntervalSeconds: 10,
      },
      'uploads.cleanup': {
        policy: 'standard',
        localConcurrency: 4,
        retryDelay: 30,
        retryDelayMax: 900,
        expireInSeconds: 300,
        heartbeatSeconds: null,
        pollingIntervalSeconds: 5,
      },
      'media.process.image': {
        policy: 'standard',
        localConcurrency: 2,
        retryDelay: 2,
        retryDelayMax: 60,
        expireInSeconds: 120,
        heartbeatSeconds: null,
        pollingIntervalSeconds: 1,
      },
      'notify.email': {
        policy: 'standard',
        localConcurrency: 4,
        retryDelay: 60,
        retryDelayMax: 1800,
        expireInSeconds: 120,
        heartbeatSeconds: null,
        pollingIntervalSeconds: 2,
      },
    };
    const names = Object.keys(expected) as JobName[];
    const registry = QUEUE_REGISTRY.filter((definition) => names.includes(definition.name));
    expect(registry.map((definition) => definition.name).sort()).toEqual([...names].sort());

    const boss = await startBoss();
    for (const name of names) {
      await boss.deleteQueue(name);
    }
    // The options registerQueues gives `work`, recorded instead of starting a worker, so no job
    // of an earlier case runs here.
    const workOptions = new Map<string, unknown>();
    const record = (name: string, options: unknown): Promise<string> => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    };
    vi.spyOn(boss, 'work').mockImplementation(record);
    await registerQueues(boss, await runtimeFor(boss), registry);

    for (const name of names) {
      const row = expected[name];
      const queue = await boss.getQueue(name);
      expect({
        name,
        policy: queue?.policy,
        retryLimit: queue?.retryLimit,
        retryBackoff: queue?.retryBackoff,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
        deleteAfterSeconds: queue?.deleteAfterSeconds,
        deadLetter: queue?.deadLetter,
      }).toEqual({
        name,
        policy: row?.policy,
        retryLimit: 2,
        retryBackoff: true,
        retryDelay: row?.retryDelay,
        retryDelayMax: row?.retryDelayMax,
        expireInSeconds: row?.expireInSeconds,
        heartbeatSeconds: row?.heartbeatSeconds,
        deleteAfterSeconds: 86400,
        deadLetter: 'ops.dead',
      });
      const definition = registry.find((entry) => entry.name === name);
      expect({ name, ...definition?.work }).toEqual({
        name,
        localConcurrency: row?.localConcurrency,
        pollingIntervalSeconds: row?.pollingIntervalSeconds,
      });
      expect(workOptions.get(name)).toEqual({
        batchSize: 1,
        includeMetadata: true,
        localConcurrency: row?.localConcurrency,
        pollingIntervalSeconds: row?.pollingIntervalSeconds,
      });
    }
  });

  it('the retention schedules exist', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const schedules = await boss.getSchedules();
      const retention = schedules
        .filter((schedule) => schedule.name === 'cleanup.retention')
        .sort((left, right) => left.key.localeCompare(right.key))
        .map((schedule) => ({
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(retention).toEqual([
        {
          cron: '5 * * * *',
          data: { scope: 'hourly' },
          key: 'hourly',
          timezone: 'UTC',
          missed: 'skip',
          singletonKey: 'hourly',
        },
        {
          cron: '15 7 * * *',
          data: { scope: 'nightly' },
          key: 'nightly',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: 'nightly',
        },
        {
          cron: '45 8 * * 0',
          data: { scope: 'weekly' },
          key: 'weekly',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: 'weekly',
        },
      ]);
      // The two moderation-clock schedules share a queue, so each has its key as its singleton.
      const sla = schedules
        .filter((schedule) => schedule.name === 'reports.sla')
        .sort((left, right) => left.key.localeCompare(right.key))
        .map((schedule) => ({
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(sla).toEqual([
        {
          cron: '2 14 * * *',
          data: { scope: 'digest' },
          key: 'digest',
          missed: 'once',
          singletonKey: 'digest',
        },
        {
          cron: '10 * * * *',
          data: { scope: 'hourly' },
          key: 'hourly',
          missed: 'skip',
          singletonKey: 'hourly',
        },
      ]);
      const others = schedules.filter(
        (schedule) => schedule.name !== 'cleanup.retention' && schedule.name !== 'reports.sla',
      );
      expect(others.map((schedule) => schedule.name).sort()).toEqual([
        'activity.read',
        'affinity.decay',
        'ai.ledger-sync',
        'backup.check',
        'bundle.keep',
        'bundle.poll',
        'cost.check',
        'data-engine.sync',
        'data-ops.digest',
        'data-ops.ingest',
        'db.connections-check',
        'db.size-check',
        'field-reports.export',
        'filings.poll',
        'keylog.run',
        'ml.export',
        'models.poll',
        'moderate.sweep',
        'money.poll',
        'notify.deadlines',
        'ops.heartbeat',
        'partitions.ensure',
        'record-overrides.export',
        'record-reports.export',
        'record-reports.sla',
        'records.poll',
        'rooms.reconcile',
        'rooms.sweep-joins',
        'score.issues',
        'score.offices',
        'sitemap.build',
        'suggestions.build',
        'zip-shares.load',
      ]);
      for (const schedule of others) {
        expect(schedule.key).toBe('');
        expect(schedule.options?.singletonKey).toBeUndefined();
      }
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });

  it('a nightly retention run is not refused behind an hourly one', async () => {
    const boss = await startBoss();
    await boss.deleteQueue('cleanup.retention');
    await createQueues(boss, ['cleanup.retention'], testLogger());
    const hourly = await boss.send(
      'cleanup.retention',
      { scope: 'hourly' },
      { singletonKey: 'hourly' },
    );
    const nightly = await boss.send(
      'cleanup.retention',
      { scope: 'nightly' },
      { singletonKey: 'nightly' },
    );
    expect(hourly).not.toBeNull();
    expect(nightly).not.toBeNull();
    expect(
      await boss.send('cleanup.retention', { scope: 'hourly' }, { singletonKey: 'hourly' }),
    ).toBeNull();
    expect(await pendingCount('cleanup.retention')).toBe(2);
  });
});

describe('the bundle job queues and schedules', () => {
  it('the bundle and scoring queues have their options and dead-letter to ops.dead', async () => {
    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const expected: Partial<
      Record<
        JobName,
        {
          policy: string;
          localConcurrency: number;
          retryDelay: number;
          retryDelayMax: number;
          expireInSeconds: number;
          heartbeatSeconds: number | null;
          pollingIntervalSeconds: number;
        }
      >
    > = {
      'bundle.poll': {
        policy: 'singleton',
        localConcurrency: 1,
        retryDelay: 60,
        retryDelayMax: 900,
        expireInSeconds: 300,
        heartbeatSeconds: null,
        pollingIntervalSeconds: 10,
      },
      'bundle.load': {
        policy: 'singleton',
        localConcurrency: 1,
        retryDelay: 300,
        retryDelayMax: 3600,
        expireInSeconds: 14400,
        heartbeatSeconds: 60,
        pollingIntervalSeconds: 5,
      },
      'bundle.revert': {
        policy: 'singleton',
        localConcurrency: 1,
        retryDelay: 300,
        retryDelayMax: 3600,
        expireInSeconds: 7200,
        heartbeatSeconds: 60,
        pollingIntervalSeconds: 5,
      },
      'score.issues': {
        policy: 'standard',
        localConcurrency: 1,
        retryDelay: 60,
        retryDelayMax: 900,
        expireInSeconds: 3600,
        heartbeatSeconds: 60,
        pollingIntervalSeconds: 5,
      },
    };
    const names = Object.keys(expected) as JobName[];
    const registry = QUEUE_REGISTRY.filter((definition) => names.includes(definition.name));
    expect(registry.map((definition) => definition.name).sort()).toEqual([...names].sort());

    const boss = await startBoss();
    for (const name of names) {
      await boss.deleteQueue(name);
    }
    const workOptions = new Map<string, unknown>();
    const record = (name: string, options: unknown): Promise<string> => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    };
    vi.spyOn(boss, 'work').mockImplementation(record);
    await registerQueues(boss, await runtimeFor(boss), registry);

    for (const name of names) {
      const row = expected[name];
      const queue = await boss.getQueue(name);
      expect({
        name,
        policy: queue?.policy,
        retryLimit: queue?.retryLimit,
        retryBackoff: queue?.retryBackoff,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
        deleteAfterSeconds: queue?.deleteAfterSeconds,
        deadLetter: queue?.deadLetter,
      }).toEqual({
        name,
        policy: row?.policy,
        retryLimit: 2,
        retryBackoff: true,
        retryDelay: row?.retryDelay,
        retryDelayMax: row?.retryDelayMax,
        expireInSeconds: row?.expireInSeconds,
        heartbeatSeconds: row?.heartbeatSeconds,
        deleteAfterSeconds: 86400,
        deadLetter: 'ops.dead',
      });
      expect(workOptions.get(name)).toEqual({
        batchSize: 1,
        includeMetadata: true,
        localConcurrency: row?.localConcurrency,
        pollingIntervalSeconds: row?.pollingIntervalSeconds,
      });
    }
  });

  it('the bundle poll and weekly issue schedules exist after boot', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => schedule.name === 'bundle.poll' || schedule.name === 'score.issues')
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(found).toEqual([
        {
          name: 'bundle.poll',
          cron: '*/5 * * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'skip',
          singletonKey: undefined,
        },
        {
          name: 'score.issues',
          cron: '30 12 * * 0',
          data: { scope: 'all' },
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
      ]);
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });
});

describe('the job test helpers', () => {
  it('runJob runs a handler with the test dependencies and reports each outcome', async () => {
    const clock = new FakeClock('2027-03-05T09:50:00.000Z');
    let seen: JobContext | null = null;
    const ok = definitionOf('cost.check', (_payload, ctx) => {
      seen = ctx;
      return Promise.resolve();
    });
    const done = await runJob(ok, {}, { clock, jobId: '0195d2c4-0000-7000-8000-000000000001' });
    expect(done.outcome).toBe('completed');
    expect(done.ctx).toBe(seen);
    expect(done.ctx.now().toISOString()).toBe('2027-03-05T09:50:00.000Z');
    expect(done.ctx.job).toMatchObject({
      id: '0195d2c4-0000-7000-8000-000000000001',
      name: 'cost.check',
      retryCount: 0,
      retryLimit: 2,
      isFinalAttempt: false,
      deadLetter: null,
    });
    expect(done.ctx.env.APP_ENV).toBe('ci');
    expect(done.ctx.env.captureMail).toBe(true);
    expect(done.ctx.mailer).toBe(done.mailer);
    expect(done.mailer).toBeInstanceOf(CaptureMailer);
    expect(done.logs.some((line) => line.parsed.event === 'job.done')).toBe(true);

    const final = await runJob(
      definitionOf('cost.check', () => Promise.reject(new FixtureFailure())),
      {},
      { retryCount: 2 },
    );
    expect(final.outcome).toBe('failed');
    expect(final.error).toBeInstanceOf(FixtureFailure);
    expect(final.ctx.job.isFinalAttempt).toBe(true);
    expect(lines('job.failed').at(-1)).toMatchObject({ level: 'error', attempt: 3 });

    const permanent = await runJob(
      definitionOf('cost.check', () => Promise.reject(new PermanentJobError())),
      {},
    );
    expect(permanent.outcome).toBe('permanent');
  });

  it('runJob never hands an invalid payload to the handler', async () => {
    let runs = 0;
    const alert = definitionOf('ops.alert', () => {
      runs += 1;
      return Promise.resolve();
    });
    const result = await runJob(alert, {
      kind: 'job_failed',
      values: { 'Bad-Key': 1 },
    });
    expect(result.outcome).toBe('permanent');
    expect(result.error).toBeInstanceOf(PermanentJobError);
    expect(runs).toBe(0);
    expect(lines('job.payload_invalid')).toHaveLength(1);
  });

  it('runQueued runs waiting jobs oldest first and peekQueue shows them unrun', async () => {
    const enqueue = createEnqueue(await createTestBoss());
    const first = await enqueue('ops.alert', {
      kind: 'job_failed',
      values: { queue: 'cost.check' },
    });
    const second = await enqueue(
      'ops.alert',
      { kind: 'dump_stale', values: { hoursSinceNewest: null } },
      { singletonKey: 'fixture-key' },
    );
    const waiting = await peekQueue('ops.alert');
    expect(waiting.map((job) => job.id)).toEqual([first, second]);
    expect(waiting[0]?.data).toEqual({ kind: 'job_failed', values: { queue: 'cost.check' } });
    expect(waiting[0]?.startAfter).toBeInstanceOf(Date);
    expect(waiting[1]?.singletonKey).toBe('fixture-key');

    const kinds: string[] = [];
    const alert = definitionOf('ops.alert', (payload) => {
      kinds.push(payload.kind);
      return payload.kind === 'dump_stale'
        ? Promise.reject(new FixtureFailure())
        : Promise.resolve();
    });
    const ran = await runQueued({ registry: [alert], max: 2 });
    expect(ran).toEqual([
      { name: 'ops.alert', id: first, outcome: 'completed' },
      { name: 'ops.alert', id: second, outcome: 'failed' },
    ]);
    expect(kinds).toEqual(['job_failed', 'dump_stale']);
    expect(await peekQueue('ops.alert')).toEqual([]);
  });

  it('runQueued refuses a queue with no handler', async () => {
    const enqueue = createEnqueue(await createTestBoss());
    await enqueue('cost.check', {});
    await expect(runQueued({ queues: ['cost.check'], registry: [] })).rejects.toThrow(
      'No handler is registered for the queue cost.check.',
    );
  });
});

describe('the database size and field-report export queues and schedules', () => {
  it('both queues have their options and dead-letter to ops.dead', async () => {
    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const expected = {
      'db.size-check': { expireInSeconds: 120 },
      'field-reports.export': { expireInSeconds: 600 },
    } as const;
    const names = Object.keys(expected) as (keyof typeof expected)[];
    const registry = QUEUE_REGISTRY.filter((definition) =>
      (names as readonly string[]).includes(definition.name),
    );
    expect(registry.map((definition) => definition.name).sort()).toEqual([...names].sort());

    const boss = await startBoss();
    for (const name of names) {
      await boss.deleteQueue(name);
    }
    const workOptions = new Map<string, unknown>();
    const record = (name: string, options: unknown): Promise<string> => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    };
    vi.spyOn(boss, 'work').mockImplementation(record);
    await registerQueues(boss, await runtimeFor(boss), registry);

    for (const name of names) {
      const queue = await boss.getQueue(name);
      expect({
        name,
        policy: queue?.policy,
        retryLimit: queue?.retryLimit,
        retryBackoff: queue?.retryBackoff,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
        deleteAfterSeconds: queue?.deleteAfterSeconds,
        deadLetter: queue?.deadLetter,
      }).toEqual({
        name,
        policy: 'stately',
        retryLimit: 2,
        retryBackoff: true,
        retryDelay: 300,
        retryDelayMax: 3600,
        expireInSeconds: expected[name].expireInSeconds,
        heartbeatSeconds: null,
        deleteAfterSeconds: 86400,
        deadLetter: 'ops.dead',
      });
      expect(workOptions.get(name)).toEqual({
        batchSize: 1,
        includeMetadata: true,
        localConcurrency: 1,
        pollingIntervalSeconds: 10,
      });
    }
  });

  it('the size check and export schedules exist after boot', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter(
          (schedule) =>
            schedule.name === 'db.size-check' || schedule.name === 'field-reports.export',
        )
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(found).toEqual([
        {
          name: 'db.size-check',
          cron: '25 * * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'skip',
          singletonKey: undefined,
        },
        {
          name: 'field-reports.export',
          cron: '30 5 * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
      ]);
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });
});

describe('the office scoring queue and schedule', () => {
  it('score.offices has its options and dead-letters to ops.dead', async () => {
    expect(JOB_NAMES).toContain('score.offices');
    const registry = QUEUE_REGISTRY.filter((definition) => definition.name === 'score.offices');
    expect(registry).toHaveLength(1);

    const boss = await startBoss();
    await boss.deleteQueue('score.offices');
    const workOptions = new Map<string, unknown>();
    const record = (name: string, options: unknown): Promise<string> => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    };
    vi.spyOn(boss, 'work').mockImplementation(record);
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const queue = await boss.getQueue('score.offices');
    expect({
      policy: queue?.policy,
      retryLimit: queue?.retryLimit,
      retryBackoff: queue?.retryBackoff,
      retryDelay: queue?.retryDelay,
      retryDelayMax: queue?.retryDelayMax,
      expireInSeconds: queue?.expireInSeconds,
      heartbeatSeconds: queue?.heartbeatSeconds ?? null,
      deleteAfterSeconds: queue?.deleteAfterSeconds,
      deadLetter: queue?.deadLetter,
    }).toEqual({
      policy: 'stately',
      retryLimit: 2,
      retryBackoff: true,
      retryDelay: 300,
      retryDelayMax: 3600,
      expireInSeconds: 14400,
      heartbeatSeconds: 60,
      deleteAfterSeconds: 86400,
      deadLetter: 'ops.dead',
    });
    expect(workOptions.get('score.offices')).toEqual({
      batchSize: 1,
      includeMetadata: true,
      localConcurrency: 1,
      pollingIntervalSeconds: 5,
    });
  });

  it('the nightly scoring schedule exists after boot', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => schedule.name === 'score.offices')
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(found).toEqual([
        {
          name: 'score.offices',
          cron: '10 11 * * *',
          data: { scope: 'all', reason: 'nightly' },
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
      ]);
      expect(SCHEDULE_REGISTRY.find((entry) => entry.queue === 'score.offices')?.id).toBe(
        'S-score.offices.nightly',
      );
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });
});

describe('the tile pre-warm queue', () => {
  it("tiles.prewarm is registered with 04's options", async () => {
    expect(JOB_NAMES.indexOf('tiles.prewarm')).toBe(JOB_NAMES.indexOf('score.offices') + 1);
    const registry = QUEUE_REGISTRY.filter((definition) => definition.name === 'tiles.prewarm');
    expect(registry).toHaveLength(1);

    const boss = await startBoss();
    await boss.deleteQueue('tiles.prewarm');
    const workOptions = new Map<string, unknown>();
    const record = (name: string, options: unknown): Promise<string> => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    };
    vi.spyOn(boss, 'work').mockImplementation(record);
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const queue = await boss.getQueue('tiles.prewarm');
    expect({
      policy: queue?.policy,
      retryLimit: queue?.retryLimit,
      retryBackoff: queue?.retryBackoff,
      retryDelay: queue?.retryDelay,
      retryDelayMax: queue?.retryDelayMax,
      expireInSeconds: queue?.expireInSeconds,
      heartbeatSeconds: queue?.heartbeatSeconds ?? null,
      deleteAfterSeconds: queue?.deleteAfterSeconds,
      deadLetter: queue?.deadLetter,
    }).toEqual({
      policy: 'stately',
      retryLimit: 2,
      retryBackoff: true,
      retryDelay: 300,
      retryDelayMax: 3600,
      expireInSeconds: 7200,
      heartbeatSeconds: 60,
      deleteAfterSeconds: 86400,
      deadLetter: 'ops.dead',
    });
    expect(workOptions.get('tiles.prewarm')).toEqual({
      batchSize: 1,
      includeMetadata: true,
      localConcurrency: 1,
      pollingIntervalSeconds: 10,
    });
    // A second send while one pre-warm is queued is refused.
    expect(await boss.send('tiles.prewarm', { reason: 'score' })).not.toBeNull();
    expect(await boss.send('tiles.prewarm', { reason: 'score' })).toBeNull();
    // No schedule: J-score.offices enqueues it.
    expect(SCHEDULE_REGISTRY.some((entry) => entry.queue === 'tiles.prewarm')).toBe(false);
    try {
      await registerSchedules(boss, testLogger());
      expect(
        (await boss.getSchedules()).filter((schedule) => schedule.name === 'tiles.prewarm'),
      ).toEqual([]);
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });
});

describe('the notification queues and schedule', () => {
  const NOTIFICATION_QUEUES = [
    'notify.event',
    'notify.push',
    'notify.push-receipts',
    'notify.deadlines',
  ] as const satisfies readonly JobName[];

  it('the notification queues are created with their options', async () => {
    const registry = QUEUE_REGISTRY.filter((definition) =>
      (NOTIFICATION_QUEUES as readonly string[]).includes(definition.name),
    );
    // One registry entry each, in JOB_NAMES order.
    expect(registry.map((definition) => definition.name)).toEqual([...NOTIFICATION_QUEUES]);

    const boss = await startBoss();
    for (const name of NOTIFICATION_QUEUES) {
      await boss.deleteQueue(name);
    }
    const workOptions = new Map<string, unknown>();
    const record = (name: string, options: unknown): Promise<string> => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    };
    vi.spyOn(boss, 'work').mockImplementation(record);
    await registerQueues(boss, await runtimeFor(boss), registry);

    for (const name of NOTIFICATION_QUEUES) {
      const queue = await boss.getQueue(name);
      const options = QUEUE_OPTIONS[name];
      expect({
        name,
        policy: queue?.policy,
        retryLimit: queue?.retryLimit,
        retryBackoff: queue?.retryBackoff,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
        deleteAfterSeconds: queue?.deleteAfterSeconds,
        deadLetter: queue?.deadLetter,
      }).toEqual({
        name,
        policy: options.queue.policy,
        retryLimit: options.queue.retryLimit,
        retryBackoff: options.queue.retryBackoff,
        retryDelay: options.queue.retryDelay,
        retryDelayMax: options.queue.retryDelayMax,
        expireInSeconds: options.queue.expireInSeconds,
        heartbeatSeconds: options.queue.heartbeatSeconds,
        deleteAfterSeconds: options.queue.deleteAfterSeconds,
        deadLetter: 'ops.dead',
      });
      expect(workOptions.get(name)).toEqual({
        ...(name === 'notify.push'
          ? { batchSize: 25, perJobResults: true, burstWhenBatchFull: true }
          : { batchSize: 1 }),
        includeMetadata: true,
        localConcurrency: options.work.localConcurrency,
        pollingIntervalSeconds: options.work.pollingIntervalSeconds,
      });
    }
  });

  it('the daily reminder schedule is registered', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => (NOTIFICATION_QUEUES as readonly string[]).includes(schedule.name))
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      // The reminders are the one scheduled notification queue; the others are sent by producers.
      expect(found).toEqual([
        {
          name: 'notify.deadlines',
          cron: '5 16 * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
      ]);
      expect(SCHEDULE_REGISTRY.find((entry) => entry.queue === 'notify.deadlines')?.id).toBe(
        'S-notify.deadlines',
      );
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });
});

describe('the video queue', () => {
  it('the video queue is created with its options', async () => {
    const registry = QUEUE_REGISTRY.filter(
      (definition) => definition.name === 'media.process.video',
    );
    expect(registry).toHaveLength(1);

    const boss = await startBoss();
    await boss.deleteQueue('media.process.video');
    const workOptions = new Map<string, unknown>();
    vi.spyOn(boss, 'work').mockImplementation((name: string, options: unknown) => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    });
    await registerQueues(boss, await runtimeFor(boss), registry);

    const queue = await boss.getQueue('media.process.video');
    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here (D-238).
    expect({
      policy: queue?.policy,
      retryLimit: queue?.retryLimit,
      retryBackoff: queue?.retryBackoff,
      retryDelay: queue?.retryDelay,
      retryDelayMax: queue?.retryDelayMax,
      expireInSeconds: queue?.expireInSeconds,
      heartbeatSeconds: queue?.heartbeatSeconds ?? null,
      deleteAfterSeconds: queue?.deleteAfterSeconds,
      deadLetter: queue?.deadLetter,
    }).toEqual({
      policy: 'standard',
      retryLimit: 2,
      retryBackoff: true,
      retryDelay: 30,
      retryDelayMax: 300,
      expireInSeconds: 600,
      heartbeatSeconds: 60,
      deleteAfterSeconds: 86400,
      deadLetter: 'ops.dead',
    });
    expect(workOptions.get('media.process.video')).toEqual({
      batchSize: 1,
      includeMetadata: true,
      localConcurrency: 1,
      pollingIntervalSeconds: 1,
    });
    // Photos run on their own queue, two at a time, never behind a video.
    expect(QUEUE_OPTIONS['media.process.image'].work.localConcurrency).toBe(2);
    // The same for the files of the chats: one takes seconds when it was made to.
    expect(QUEUE_OPTIONS['media.process.file'].work.localConcurrency).toBe(1);
  });
});

describe('the moderation queues and schedule', () => {
  const MODERATION_QUEUES = [
    'moderate.text',
    'moderate.release',
    'moderate.photo',
    'moderate.sweep',
  ] as const satisfies readonly JobName[];

  it('the moderation queues are created with their options', async () => {
    const registry = QUEUE_REGISTRY.filter((definition) =>
      (MODERATION_QUEUES as readonly string[]).includes(definition.name),
    );
    // One registry entry each, in JOB_NAMES order.
    expect(registry.map((definition) => definition.name)).toEqual([...MODERATION_QUEUES]);

    const boss = await startBoss();
    for (const name of MODERATION_QUEUES) {
      await boss.deleteQueue(name);
    }
    const workOptions = new Map<string, unknown>();
    vi.spyOn(boss, 'work').mockImplementation((name: string, options: unknown) => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    });
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const expected = {
      'moderate.text': {
        policy: 'standard',
        concurrency: 4,
        delay: 2,
        max: 30,
        expire: 120,
        poll: 1,
      },
      'moderate.release': {
        policy: 'standard',
        concurrency: 2,
        delay: 2,
        max: 30,
        expire: 60,
        poll: 1,
      },
      'moderate.photo': {
        policy: 'standard',
        concurrency: 2,
        delay: 10,
        max: 300,
        expire: 120,
        poll: 1,
      },
      'moderate.sweep': {
        policy: 'stately',
        concurrency: 1,
        delay: 60,
        max: 600,
        expire: 300,
        poll: 10,
      },
    } as const;
    for (const name of MODERATION_QUEUES) {
      const queue = await boss.getQueue(name);
      const row = expected[name];
      expect({
        name,
        policy: queue?.policy,
        retryLimit: queue?.retryLimit,
        retryBackoff: queue?.retryBackoff,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
        deleteAfterSeconds: queue?.deleteAfterSeconds,
        deadLetter: queue?.deadLetter,
      }).toEqual({
        name,
        policy: row.policy,
        retryLimit: 2,
        retryBackoff: true,
        retryDelay: row.delay,
        retryDelayMax: row.max,
        expireInSeconds: row.expire,
        heartbeatSeconds: null,
        deleteAfterSeconds: 86400,
        deadLetter: 'ops.dead',
      });
      expect(workOptions.get(name)).toEqual({
        batchSize: 1,
        includeMetadata: true,
        localConcurrency: row.concurrency,
        pollingIntervalSeconds: row.poll,
      });
    }
  });

  it('the sweep runs every five minutes', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => (MODERATION_QUEUES as readonly string[]).includes(schedule.name))
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      // The sweep is the one scheduled moderation queue; the others are sent by producers.
      expect(found).toEqual([
        {
          name: 'moderate.sweep',
          cron: '*/5 * * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'skip',
          singletonKey: undefined,
        },
      ]);
      expect(SCHEDULE_REGISTRY.find((entry) => entry.queue === 'moderate.sweep')?.id).toBe(
        'S-moderate.sweep',
      );
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });
});

describe('the feed job queues and schedules', () => {
  const FEED_QUEUES = [
    'suggestions.build',
    'affinity.decay',
    'partitions.ensure',
  ] as const satisfies readonly JobName[];

  it('the feed queues and schedules', async () => {
    const registry = QUEUE_REGISTRY.filter((definition) =>
      (FEED_QUEUES as readonly string[]).includes(definition.name),
    );
    // One registry entry each, in JOB_NAMES order.
    expect(registry.map((definition) => definition.name)).toEqual([...FEED_QUEUES]);

    const boss = await startBoss();
    for (const name of FEED_QUEUES) {
      await boss.deleteQueue(name);
    }
    const workOptions = new Map<string, unknown>();
    vi.spyOn(boss, 'work').mockImplementation((name: string, options: unknown) => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    });
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const expected = {
      'suggestions.build': { delay: 600, max: 3600, expire: 7200, heartbeat: 60 },
      'affinity.decay': { delay: 600, max: 3600, expire: 3600, heartbeat: 60 },
      'partitions.ensure': { delay: 300, max: 3600, expire: 300, heartbeat: null },
    } as const;
    for (const name of FEED_QUEUES) {
      const queue = await boss.getQueue(name);
      const row = expected[name];
      expect({
        name,
        policy: queue?.policy,
        retryLimit: queue?.retryLimit,
        retryBackoff: queue?.retryBackoff,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
        deleteAfterSeconds: queue?.deleteAfterSeconds,
        deadLetter: queue?.deadLetter,
      }).toEqual({
        name,
        policy: 'stately',
        retryLimit: 2,
        retryBackoff: true,
        retryDelay: row.delay,
        retryDelayMax: row.max,
        expireInSeconds: row.expire,
        heartbeatSeconds: row.heartbeat,
        deleteAfterSeconds: 86400,
        deadLetter: 'ops.dead',
      });
      expect(workOptions.get(name)).toEqual({
        batchSize: 1,
        includeMetadata: true,
        localConcurrency: 1,
        pollingIntervalSeconds: 10,
      });
    }

    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => (FEED_QUEUES as readonly string[]).includes(schedule.name))
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(found).toEqual([
        {
          name: 'affinity.decay',
          cron: '25 10 * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
        {
          name: 'partitions.ensure',
          cron: '35 6 * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
        {
          name: 'suggestions.build',
          cron: '20 9 * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
      ]);
      expect(
        SCHEDULE_REGISTRY.filter((entry) =>
          (FEED_QUEUES as readonly string[]).includes(entry.queue),
        ).map((entry) => entry.id),
      ).toEqual(['S-suggestions.build', 'S-affinity.decay', 'S-partitions.ensure']);
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });
});

describe('the training export queue and schedule', () => {
  it('ml.export is registered with its options and its weekly schedule', async () => {
    const registry = QUEUE_REGISTRY.filter((definition) => definition.name === 'ml.export');
    expect(registry).toHaveLength(1);

    const boss = await startBoss();
    await boss.deleteQueue('ml.export');
    const workOptions = new Map<string, unknown>();
    vi.spyOn(boss, 'work').mockImplementation((name: string, options: unknown) => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    });
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const queue = await boss.getQueue('ml.export');
    expect({
      policy: queue?.policy,
      retryLimit: queue?.retryLimit,
      retryBackoff: queue?.retryBackoff,
      retryDelay: queue?.retryDelay,
      retryDelayMax: queue?.retryDelayMax,
      expireInSeconds: queue?.expireInSeconds,
      heartbeatSeconds: queue?.heartbeatSeconds ?? null,
      deleteAfterSeconds: queue?.deleteAfterSeconds,
      deadLetter: queue?.deadLetter,
    }).toEqual({
      policy: 'stately',
      retryLimit: 2,
      retryBackoff: true,
      retryDelay: 900,
      retryDelayMax: 3600,
      expireInSeconds: 10800,
      heartbeatSeconds: 60,
      deleteAfterSeconds: 86400,
      deadLetter: 'ops.dead',
    });
    expect(workOptions.get('ml.export')).toEqual({
      batchSize: 1,
      includeMetadata: true,
      localConcurrency: 1,
      pollingIntervalSeconds: 10,
    });

    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => schedule.name === 'ml.export')
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(found).toEqual([
        {
          name: 'ml.export',
          cron: '30 10 * * 0',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
      ]);
      expect(
        SCHEDULE_REGISTRY.filter((entry) => entry.queue === 'ml.export').map((entry) => entry.id),
      ).toEqual(['S-ml.export']);
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });

  it('a second ml.export send is dropped while one is queued', async () => {
    const boss = await startBoss();
    await boss.deleteQueue('ml.export');
    await createQueues(boss, ['ml.export'], testLogger());
    const enqueue = createEnqueue(boss);
    expect(await enqueue('ml.export', {})).not.toBeNull();
    expect(await enqueue('ml.export', {})).toBeNull();
    expect(await peekQueue('ml.export')).toHaveLength(1);
  });
});

describe('the sitemap queue and schedule', () => {
  it('sitemap.build is registered with its options and its weekly schedule', async () => {
    const registry = QUEUE_REGISTRY.filter((definition) => definition.name === 'sitemap.build');
    expect(registry).toHaveLength(1);

    const boss = await startBoss();
    await boss.deleteQueue('sitemap.build');
    const workOptions = new Map<string, unknown>();
    vi.spyOn(boss, 'work').mockImplementation((name: string, options: unknown) => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    });
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const queue = await boss.getQueue('sitemap.build');
    expect({
      policy: queue?.policy,
      retryLimit: queue?.retryLimit,
      retryBackoff: queue?.retryBackoff,
      retryDelay: queue?.retryDelay,
      retryDelayMax: queue?.retryDelayMax,
      expireInSeconds: queue?.expireInSeconds,
      heartbeatSeconds: queue?.heartbeatSeconds ?? null,
      deleteAfterSeconds: queue?.deleteAfterSeconds,
      deadLetter: queue?.deadLetter,
    }).toEqual({
      policy: 'stately',
      retryLimit: 2,
      retryBackoff: true,
      retryDelay: 600,
      retryDelayMax: 3600,
      expireInSeconds: 3600,
      heartbeatSeconds: 60,
      deleteAfterSeconds: 86400,
      deadLetter: 'ops.dead',
    });
    expect(workOptions.get('sitemap.build')).toEqual({
      batchSize: 1,
      includeMetadata: true,
      localConcurrency: 1,
      pollingIntervalSeconds: 10,
    });

    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => schedule.name === 'sitemap.build')
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(found).toEqual([
        {
          name: 'sitemap.build',
          cron: '20 8 * * 1',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
      ]);
      expect(
        SCHEDULE_REGISTRY.filter((entry) => entry.queue === 'sitemap.build').map(
          (entry) => entry.id,
        ),
      ).toEqual(['S-sitemap.build']);
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });
});

describe('the model registration queue and schedule', () => {
  it('models.poll is registered with its options and its schedule', async () => {
    const registry = QUEUE_REGISTRY.filter((definition) => definition.name === 'models.poll');
    expect(registry).toHaveLength(1);

    const boss = await startBoss();
    await boss.deleteQueue('models.poll');
    const workOptions = new Map<string, unknown>();
    vi.spyOn(boss, 'work').mockImplementation((name: string, options: unknown) => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    });
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const queue = await boss.getQueue('models.poll');
    expect({
      policy: queue?.policy,
      retryLimit: queue?.retryLimit,
      retryBackoff: queue?.retryBackoff,
      retryDelay: queue?.retryDelay,
      retryDelayMax: queue?.retryDelayMax,
      expireInSeconds: queue?.expireInSeconds,
      heartbeatSeconds: queue?.heartbeatSeconds ?? null,
      deleteAfterSeconds: queue?.deleteAfterSeconds,
      deadLetter: queue?.deadLetter,
    }).toEqual({
      policy: 'stately',
      retryLimit: 2,
      retryBackoff: true,
      retryDelay: 120,
      retryDelayMax: 1800,
      expireInSeconds: 900,
      heartbeatSeconds: null,
      deleteAfterSeconds: 86400,
      deadLetter: 'ops.dead',
    });
    expect(workOptions.get('models.poll')).toEqual({
      batchSize: 1,
      includeMetadata: true,
      localConcurrency: 1,
      pollingIntervalSeconds: 10,
    });

    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => schedule.name === 'models.poll')
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(found).toEqual([
        {
          name: 'models.poll',
          cron: '7,22,37,52 * * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'skip',
          singletonKey: undefined,
        },
      ]);
      expect(
        SCHEDULE_REGISTRY.filter((entry) => entry.queue === 'models.poll').map((entry) => entry.id),
      ).toEqual(['S-models.poll']);
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });
});

describe('the money queues and schedule', () => {
  const MONEY_QUEUES = ['money.poll', 'money.load'] as const satisfies readonly JobName[];

  it('money.poll and money.load are registered with their options', async () => {
    const registry = QUEUE_REGISTRY.filter((definition) =>
      (MONEY_QUEUES as readonly string[]).includes(definition.name),
    );
    expect(registry.map((definition) => definition.name)).toEqual([...MONEY_QUEUES]);

    const boss = await startBoss();
    for (const name of MONEY_QUEUES) {
      await boss.deleteQueue(name);
    }
    const workOptions = new Map<string, unknown>();
    const record = (name: string, options: unknown): Promise<string> => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    };
    vi.spyOn(boss, 'work').mockImplementation(record);
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const expected = {
      'money.poll': {
        retryDelay: 60,
        retryDelayMax: 900,
        expireInSeconds: 300,
        heartbeatSeconds: null,
        pollingIntervalSeconds: 10,
      },
      'money.load': {
        retryDelay: 300,
        retryDelayMax: 3600,
        expireInSeconds: 14400,
        heartbeatSeconds: 60,
        pollingIntervalSeconds: 5,
      },
    } as const;
    for (const name of MONEY_QUEUES) {
      const queue = await boss.getQueue(name);
      const want = expected[name];
      expect({
        name,
        policy: queue?.policy,
        retryLimit: queue?.retryLimit,
        retryBackoff: queue?.retryBackoff,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
        deleteAfterSeconds: queue?.deleteAfterSeconds,
        deadLetter: queue?.deadLetter,
      }).toEqual({
        name,
        policy: 'singleton',
        retryLimit: 2,
        retryBackoff: true,
        retryDelay: want.retryDelay,
        retryDelayMax: want.retryDelayMax,
        expireInSeconds: want.expireInSeconds,
        heartbeatSeconds: want.heartbeatSeconds,
        deleteAfterSeconds: 86400,
        deadLetter: 'ops.dead',
      });
      expect(workOptions.get(name)).toEqual({
        batchSize: 1,
        includeMetadata: true,
        localConcurrency: 1,
        pollingIntervalSeconds: want.pollingIntervalSeconds,
      });
    }
  });

  it('the money poll is scheduled every 10 minutes and the load is not', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => (MONEY_QUEUES as readonly string[]).includes(schedule.name))
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(found).toEqual([
        {
          name: 'money.poll',
          cron: '5,15,25,35,45,55 * * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'skip',
          singletonKey: undefined,
        },
      ]);
      expect(SCHEDULE_REGISTRY.find((entry) => entry.queue === 'money.poll')?.id).toBe(
        'S-money.poll',
      );
      expect(JOB_NAMES).toContain('money.load');
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });
});

describe('the record export queues and schedules', () => {
  const RECORD_QUEUES = [
    'record-reports.export',
    'record-overrides.export',
    'record-reports.sla',
  ] as const satisfies readonly JobName[];

  it('the record export queues are registered with their options', async () => {
    const registry = QUEUE_REGISTRY.filter((definition) =>
      (RECORD_QUEUES as readonly string[]).includes(definition.name),
    );
    expect(registry.map((definition) => definition.name)).toEqual([...RECORD_QUEUES]);

    const boss = await startBoss();
    for (const name of RECORD_QUEUES) {
      await boss.deleteQueue(name);
    }
    const workOptions = new Map<string, unknown>();
    const record = (name: string, options: unknown): Promise<string> => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    };
    vi.spyOn(boss, 'work').mockImplementation(record);
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const expected = {
      'record-reports.export': {
        retryDelay: 300,
        retryDelayMax: 3600,
        expireInSeconds: 600,
        pollingIntervalSeconds: 10,
      },
      'record-overrides.export': {
        retryDelay: 60,
        retryDelayMax: 900,
        expireInSeconds: 300,
        pollingIntervalSeconds: 5,
      },
      'record-reports.sla': {
        retryDelay: 120,
        retryDelayMax: 1800,
        expireInSeconds: 300,
        pollingIntervalSeconds: 10,
      },
    } as const;
    for (const name of RECORD_QUEUES) {
      const queue = await boss.getQueue(name);
      const want = expected[name];
      expect({
        name,
        policy: queue?.policy,
        retryLimit: queue?.retryLimit,
        retryBackoff: queue?.retryBackoff,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
        deleteAfterSeconds: queue?.deleteAfterSeconds,
        deadLetter: queue?.deadLetter,
      }).toEqual({
        name,
        policy: 'stately',
        retryLimit: 2,
        retryBackoff: true,
        retryDelay: want.retryDelay,
        retryDelayMax: want.retryDelayMax,
        expireInSeconds: want.expireInSeconds,
        heartbeatSeconds: null,
        deleteAfterSeconds: 86400,
        deadLetter: 'ops.dead',
      });
      expect(workOptions.get(name)).toEqual({
        batchSize: 1,
        includeMetadata: true,
        localConcurrency: 1,
        pollingIntervalSeconds: want.pollingIntervalSeconds,
      });
    }
  });

  it('the two daily export schedules and the dispute clock exist after boot', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => (RECORD_QUEUES as readonly string[]).includes(schedule.name))
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(found).toEqual([
        {
          name: 'record-overrides.export',
          cron: '45 5 * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
        {
          name: 'record-reports.export',
          cron: '40 5 * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
        {
          name: 'record-reports.sla',
          cron: '15 * * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'skip',
          singletonKey: undefined,
        },
      ]);
      expect(
        SCHEDULE_REGISTRY.filter((entry) =>
          (RECORD_QUEUES as readonly string[]).includes(entry.queue),
        ).map((entry) => entry.id),
      ).toEqual(['S-record-reports.export', 'S-record-overrides.export', 'S-record-reports.sla']);
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });

  it('a second override export send is dropped while one is queued', async () => {
    const boss = await startBoss();
    const send = createEnqueue(boss);
    await createQueues(boss, ['record-overrides.export'], testLogger());
    const first = await send('record-overrides.export', {}, { singletonKey: 'record-overrides' });
    const second = await send('record-overrides.export', {}, { singletonKey: 'record-overrides' });
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(await peekQueue('record-overrides.export')).toHaveLength(1);
  });
});

describe('the data operations queues and schedules', () => {
  const DATA_OPS_QUEUES = [
    'data-ops.ingest',
    'data-ops.save-copy',
    'data-ops.digest',
  ] as const satisfies readonly JobName[];

  it('the data operations queues are registered with their options', async () => {
    const registry = QUEUE_REGISTRY.filter((definition) =>
      (DATA_OPS_QUEUES as readonly string[]).includes(definition.name),
    );
    expect(registry.map((definition) => definition.name)).toEqual([...DATA_OPS_QUEUES]);

    const boss = await startBoss();
    for (const name of DATA_OPS_QUEUES) {
      await boss.deleteQueue(name);
    }
    const workOptions = new Map<string, unknown>();
    const record = (name: string, options: unknown): Promise<string> => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    };
    vi.spyOn(boss, 'work').mockImplementation(record);
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const expected = {
      'data-ops.ingest': {
        policy: 'stately',
        retryDelay: 60,
        retryDelayMax: 900,
        expireInSeconds: 900,
        heartbeatSeconds: 60,
        pollingIntervalSeconds: 10,
      },
      'data-ops.save-copy': {
        policy: 'standard',
        retryDelay: 60,
        retryDelayMax: 900,
        expireInSeconds: 3600,
        heartbeatSeconds: 60,
        pollingIntervalSeconds: 5,
      },
      'data-ops.digest': {
        policy: 'stately',
        retryDelay: 300,
        retryDelayMax: 3600,
        expireInSeconds: 300,
        heartbeatSeconds: null,
        pollingIntervalSeconds: 10,
      },
    } as const;
    for (const name of DATA_OPS_QUEUES) {
      const queue = await boss.getQueue(name);
      const want = expected[name];
      expect({
        name,
        policy: queue?.policy,
        retryLimit: queue?.retryLimit,
        retryBackoff: queue?.retryBackoff,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
        deleteAfterSeconds: queue?.deleteAfterSeconds,
        deadLetter: queue?.deadLetter,
      }).toEqual({
        name,
        policy: want.policy,
        retryLimit: 2,
        retryBackoff: true,
        retryDelay: want.retryDelay,
        retryDelayMax: want.retryDelayMax,
        expireInSeconds: want.expireInSeconds,
        heartbeatSeconds: want.heartbeatSeconds,
        deleteAfterSeconds: 86400,
        deadLetter: 'ops.dead',
      });
      expect(workOptions.get(name)).toEqual({
        batchSize: 1,
        includeMetadata: true,
        localConcurrency: 1,
        pollingIntervalSeconds: want.pollingIntervalSeconds,
      });
    }
  });

  it('the hourly ingest and the weekly digest are scheduled and the copy is not', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => (DATA_OPS_QUEUES as readonly string[]).includes(schedule.name))
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(found).toEqual([
        {
          name: 'data-ops.digest',
          cron: '5 13 * * 1',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: undefined,
        },
        {
          name: 'data-ops.ingest',
          cron: '35 * * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'skip',
          singletonKey: undefined,
        },
      ]);
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });

  it('a second ingest send is dropped while one is queued', async () => {
    const boss = await startBoss();
    const send = createEnqueue(boss);
    await createQueues(boss, ['data-ops.ingest'], testLogger());
    const first = await send('data-ops.ingest', {}, { singletonKey: 'fixture-ingest' });
    const second = await send('data-ops.ingest', {}, { singletonKey: 'fixture-ingest' });
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(await peekQueue('data-ops.ingest')).toHaveLength(1);
  });
});

describe('the records queues and schedule', () => {
  const RECORDS_QUEUES = ['records.poll', 'records.load'] as const satisfies readonly JobName[];

  it('records.poll and records.load are registered with their options', async () => {
    const registry = QUEUE_REGISTRY.filter((definition) =>
      (RECORDS_QUEUES as readonly string[]).includes(definition.name),
    );
    expect(registry.map((definition) => definition.name)).toEqual([...RECORDS_QUEUES]);

    const boss = await startBoss();
    for (const name of RECORDS_QUEUES) {
      await boss.deleteQueue(name);
    }
    const workOptions = new Map<string, unknown>();
    const record = (name: string, options: unknown): Promise<string> => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    };
    vi.spyOn(boss, 'work').mockImplementation(record);
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const expected = {
      'records.poll': {
        retryDelay: 60,
        retryDelayMax: 900,
        expireInSeconds: 300,
        heartbeatSeconds: null,
        pollingIntervalSeconds: 10,
      },
      'records.load': {
        retryDelay: 300,
        retryDelayMax: 3600,
        expireInSeconds: 14400,
        heartbeatSeconds: 60,
        pollingIntervalSeconds: 5,
      },
    } as const;
    for (const name of RECORDS_QUEUES) {
      const queue = await boss.getQueue(name);
      const want = expected[name];
      expect({
        name,
        policy: queue?.policy,
        retryLimit: queue?.retryLimit,
        retryBackoff: queue?.retryBackoff,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
        deleteAfterSeconds: queue?.deleteAfterSeconds,
        deadLetter: queue?.deadLetter,
      }).toEqual({
        name,
        policy: 'singleton',
        retryLimit: 2,
        retryBackoff: true,
        retryDelay: want.retryDelay,
        retryDelayMax: want.retryDelayMax,
        expireInSeconds: want.expireInSeconds,
        heartbeatSeconds: want.heartbeatSeconds,
        deleteAfterSeconds: 86400,
        deadLetter: 'ops.dead',
      });
      expect(workOptions.get(name)).toEqual({
        batchSize: 1,
        includeMetadata: true,
        localConcurrency: 1,
        pollingIntervalSeconds: want.pollingIntervalSeconds,
      });
    }
  });

  it('the records poll is scheduled every 10 minutes and the load is not', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => (RECORDS_QUEUES as readonly string[]).includes(schedule.name))
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      expect(found).toEqual([
        {
          name: 'records.poll',
          cron: '*/10 * * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'skip',
          singletonKey: undefined,
        },
      ]);
      expect(SCHEDULE_REGISTRY.find((entry) => entry.queue === 'records.poll')?.id).toBe(
        'S-records.poll',
      );
      expect(JOB_NAMES).toContain('records.load');
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });
});

describe('the notice queue', () => {
  it('record-notices.send is registered with its options and has no schedule', async () => {
    const registry = QUEUE_REGISTRY.filter(
      (definition) => definition.name === 'record-notices.send',
    );
    expect(registry).toHaveLength(1);
    expect(SCHEDULE_REGISTRY.some((entry) => entry.queue === 'record-notices.send')).toBe(false);

    const boss = await startBoss();
    await boss.deleteQueue('record-notices.send');
    const workOptions = new Map<string, unknown>();
    const record = (name: string, options: unknown): Promise<string> => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    };
    vi.spyOn(boss, 'work').mockImplementation(record);
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const queue = await boss.getQueue('record-notices.send');
    expect({
      policy: queue?.policy,
      retryLimit: queue?.retryLimit,
      retryBackoff: queue?.retryBackoff,
      retryDelay: queue?.retryDelay,
      retryDelayMax: queue?.retryDelayMax,
      expireInSeconds: queue?.expireInSeconds,
      heartbeatSeconds: queue?.heartbeatSeconds ?? null,
      deleteAfterSeconds: queue?.deleteAfterSeconds,
      deadLetter: queue?.deadLetter,
    }).toEqual({
      policy: 'singleton',
      retryLimit: 2,
      retryBackoff: true,
      retryDelay: 300,
      retryDelayMax: 3600,
      expireInSeconds: 3600,
      heartbeatSeconds: 60,
      deleteAfterSeconds: 86400,
      deadLetter: 'ops.dead',
    });
    expect(workOptions.get('record-notices.send')).toEqual({
      batchSize: 1,
      includeMetadata: true,
      localConcurrency: 1,
      pollingIntervalSeconds: 10,
    });
  });
});

describe('the legal hold, moderation clock, ledger and replay queues', () => {
  const COMPLIANCE_QUEUES = [
    'legal.hold',
    'legal.destroy',
    'reports.sla',
    'ai.ledger-sync',
    'replay.log',
  ] as const satisfies readonly JobName[];

  it('the five queues are created with their options', async () => {
    const registry = QUEUE_REGISTRY.filter((definition) =>
      (COMPLIANCE_QUEUES as readonly string[]).includes(definition.name),
    );
    // One registry entry each, in JOB_NAMES order.
    expect(registry.map((definition) => definition.name)).toEqual([...COMPLIANCE_QUEUES]);

    const boss = await startBoss();
    for (const name of COMPLIANCE_QUEUES) {
      await boss.deleteQueue(name);
    }
    const workOptions = new Map<string, unknown>();
    vi.spyOn(boss, 'work').mockImplementation((name: string, options: unknown) => {
      workOptions.set(name, options);
      return Promise.resolve(`fixture-worker-${name}`);
    });
    await registerQueues(boss, await runtimeFor(boss), registry);

    // Written out, not read from QUEUE_OPTIONS, so a changed value fails here.
    const expected = {
      'legal.hold': {
        policy: 'exclusive',
        concurrency: 1,
        delay: 60,
        max: 1800,
        expire: 1800,
        heartbeat: 60,
        poll: 5,
      },
      'legal.destroy': {
        policy: 'standard',
        concurrency: 1,
        delay: 60,
        max: 1800,
        expire: 1800,
        heartbeat: 60,
        poll: 5,
      },
      'reports.sla': {
        policy: 'stately',
        concurrency: 1,
        delay: 120,
        max: 1800,
        expire: 300,
        heartbeat: null,
        poll: 10,
      },
      'ai.ledger-sync': {
        policy: 'stately',
        concurrency: 1,
        delay: 120,
        max: 1800,
        expire: 300,
        heartbeat: null,
        poll: 10,
      },
      'replay.log': {
        policy: 'standard',
        concurrency: 2,
        delay: 60,
        max: 1800,
        expire: 120,
        heartbeat: null,
        poll: 5,
      },
    } as const;
    for (const name of COMPLIANCE_QUEUES) {
      const queue = await boss.getQueue(name);
      const row = expected[name];
      expect({
        name,
        policy: queue?.policy,
        retryLimit: queue?.retryLimit,
        retryBackoff: queue?.retryBackoff,
        retryDelay: queue?.retryDelay,
        retryDelayMax: queue?.retryDelayMax,
        expireInSeconds: queue?.expireInSeconds,
        heartbeatSeconds: queue?.heartbeatSeconds ?? null,
        deleteAfterSeconds: queue?.deleteAfterSeconds,
        deadLetter: queue?.deadLetter,
      }).toEqual({
        name,
        policy: row.policy,
        retryLimit: 2,
        retryBackoff: true,
        retryDelay: row.delay,
        retryDelayMax: row.max,
        expireInSeconds: row.expire,
        heartbeatSeconds: row.heartbeat,
        deleteAfterSeconds: 86400,
        deadLetter: 'ops.dead',
      });
      expect(workOptions.get(name)).toEqual({
        batchSize: 1,
        includeMetadata: true,
        localConcurrency: row.concurrency,
        pollingIntervalSeconds: row.poll,
      });
    }
  });

  it('the three schedules have their cron, data, key and missed value', async () => {
    const boss = await startBoss();
    try {
      await registerSchedules(boss, testLogger());
      const found = (await boss.getSchedules())
        .filter((schedule) => (COMPLIANCE_QUEUES as readonly string[]).includes(schedule.name))
        .sort(
          (left, right) => left.name.localeCompare(right.name) || left.key.localeCompare(right.key),
        )
        .map((schedule) => ({
          name: schedule.name,
          cron: schedule.cron,
          data: schedule.data,
          key: schedule.key,
          timezone: schedule.timezone,
          missed: schedule.options?.missed,
          singletonKey: schedule.options?.singletonKey,
        }));
      // The holds, the destroy and the replay log are sent by their producers, never scheduled.
      expect(found).toEqual([
        {
          name: 'ai.ledger-sync',
          cron: '20 * * * *',
          data: {},
          key: '',
          timezone: 'UTC',
          missed: 'skip',
          singletonKey: undefined,
        },
        {
          name: 'reports.sla',
          cron: '2 14 * * *',
          data: { scope: 'digest' },
          key: 'digest',
          timezone: 'UTC',
          missed: 'once',
          singletonKey: 'digest',
        },
        {
          name: 'reports.sla',
          cron: '10 * * * *',
          data: { scope: 'hourly' },
          key: 'hourly',
          timezone: 'UTC',
          missed: 'skip',
          singletonKey: 'hourly',
        },
      ]);
      expect(
        SCHEDULE_REGISTRY.filter((entry) =>
          (COMPLIANCE_QUEUES as readonly string[]).includes(entry.queue),
        ).map((entry) => entry.id),
      ).toEqual(['S-reports.sla.hourly', 'S-reports.sla.digest', 'S-ai.ledger-sync']);
    } finally {
      for (const entry of SCHEDULE_REGISTRY) {
        await boss.unschedule(entry.queue, entry.key);
      }
    }
  });

  it('a second legal.hold send with the same key is refused', async () => {
    const boss = await startBoss();
    // The queue as boot creates it, with no handler polling it.
    await boss.deleteQueue('legal.hold');
    await createQueues(boss, ['legal.hold'], testLogger());
    expect((await boss.getQueue('legal.hold'))?.policy).toBe(
      QUEUE_OPTIONS['legal.hold'].queue.policy,
    );
    const enqueue = createEnqueue(boss);
    const targetId = '0190a3c4-0000-7000-8000-0000000000a1';
    const adminId = '0190a3c4-0000-7000-8000-0000000000a2';
    const singletonKey = `legal-hold:post:${targetId}`;
    const hold = (): JobPayload<'legal.hold'> => ({
      holdId: newId(),
      reason: 'preservation_request',
      targetType: 'post',
      targetId,
      adminId,
    });

    const first = await enqueue('legal.hold', hold(), { singletonKey });
    expect(first).not.toBeNull();
    const firstId = first ?? '';
    expect((await jobRow('legal.hold', firstId))?.state).toBe('created');
    // Queued: a second hold of the same target is refused.
    expect(await enqueue('legal.hold', hold(), { singletonKey })).toBeNull();

    const [fetched] = await boss.fetch('legal.hold', { batchSize: 1 });
    expect(fetched?.id).toBe(firstId);
    expect((await jobRow('legal.hold', firstId))?.state).toBe('active');
    // Running: refused again.
    expect(await enqueue('legal.hold', hold(), { singletonKey })).toBeNull();
    expect(await jobCount('legal.hold')).toBe(1);
  });
});
