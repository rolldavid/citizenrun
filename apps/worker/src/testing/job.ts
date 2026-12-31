import type { ScreeningClient } from '@citizenrun/ai';
import { createEnqueue, createFlagReader } from '@citizenrun/db';
import type { Db, Enqueue, FlagReader } from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  getTestBucket,
  getTestDatabaseUrl,
  getTestDb,
} from '@citizenrun/db/testing';
import type { CapturedLine } from '@citizenrun/db/testing';
import { createLogger, newId } from '@citizenrun/shared';
import type { JobName, JobPayload } from '@citizenrun/shared';
import { loadKeyRing } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { afterAll } from 'vitest';
import { deadLetterSource } from '../boss.ts';
import type { DeadLetterSource } from '../boss.ts';
import { createJobContext } from '../context.ts';
import type { JobContext, WorkerRuntime } from '../context.ts';
import type { WorkerEnv } from '../env.ts';
import { JobFailedError, errorClassOf } from '../jobs/types.ts';
import type { AnyJobDefinition, JobDefinition } from '../jobs/types.ts';
import type { WorkerKeyLog } from '../lib/key-log.ts';
import type { ImageClassifier } from '../lib/media/classifier.ts';
import type { KnownMaterialMatcher } from '../lib/media/known-material.ts';
import type { OutboundFetch } from '../lib/outbound-fetch.ts';
import type { PushClient } from '../lib/push.ts';
import type { Bucket } from '../lib/storage.ts';
import { QUEUE_OPTIONS } from '../queue-options.ts';
import { QUEUE_REGISTRY, executeJob } from '../queues.ts';
import { legalBucketEnv, testWorkerEnv } from './env.ts';
import { FakeClassifier } from './fakes/classifier.ts';
import { stubKnownMaterial } from './fakes/known-material.ts';
import { CaptureMailer } from './fakes/mailer.ts';
import { createFakeOutbound } from './fakes/outbound.ts';
import { FakePush } from './fakes/push.ts';

/**
 * Changes to the test environment, in which every owner value is null (rule 2.8). A string, or
 * `undefined` to remove one, is a raw variable read through loadEnv as the worker reads it, so
 * the values derived from it follow (`APP_ENV: 'local'`, `ADMIN_EMAILS: 'a@example.test'`). Any
 * other value (a number, a boolean, null, a list), and any value of a derived member, replaces
 * the parsed value as given (`EMAIL_DAILY_QUOTA: 0`).
 */
export type RunJobEnv = Partial<WorkerEnv> | Readonly<Record<string, string | undefined>>;

export type RunJobOverrides = {
  clock?: FakeClock;
  mailer?: CaptureMailer;
  env?: RunJobEnv;
  db?: Db;
  enqueue?: Enqueue;
  storage?: Partial<JobContext['storage']>;
  /** Default: the test `media` bucket (the same as `storage.media`). */
  media?: Bucket;
  /** Default: the key ring of the test environment's APP_SECRET, `'0123456789abcdef'.repeat(4)`. */
  keys?: KeyRing;
  /** Default: a fake with no routes, so any outside call throws UnexpectedOutboundCall. */
  outbound?: OutboundFetch;
  /** Default: a new FakePush. */
  push?: PushClient;
  /** Default: the test `legal` bucket; only job runs get it, never the API's test app. */
  legal?: Bucket | null;
  /** Default: null, as in local and ci with no screening key. */
  ai?: ScreeningClient | null;
  /** Default: a new FakeClassifier, whose answer is a pass. */
  classifier?: ImageClassifier;
  /** Default: a new stubKnownMaterial(), which answers 'no_match'. */
  knownMaterial?: KnownMaterialMatcher;
  /** Default: a new flag reader on the test database, timed by the call's clock. */
  flags?: FlagReader;
  /** Default: what the environment describes, which is no key log. */
  keyLog?: WorkerKeyLog | null;
  /** Which builds have Chats; default CHATS_CLIENT_MIN. */
  chatsClientMin?: JobContext['chatsClientMin'];
  /** The job's metadata: drives `isFinalAttempt` and the replay key. */
  job?: Partial<{ id: string; retryCount: number; createdOn: Date }>;
  retryCount?: number;
  jobId?: string;
  signal?: AbortSignal;
  deadLetter?: DeadLetterSource | null;
};

export type RunJobResult = {
  outcome: 'completed' | 'permanent' | 'failed';
  error: unknown;
  ctx: JobContext;
  mailer: CaptureMailer;
  /** The push client the handler got. */
  push: PushClient;
  /** The screening client, classifier, matcher and flag reader the handler got. */
  ai: ScreeningClient | null;
  classifier: ImageClassifier;
  knownMaterial: KnownMaterialMatcher;
  flags: FlagReader;
  logs: CapturedLine[];
};

/** The members of a job context that runJob and runQueued fill with a test default. */
type ContextOverrides = {
  legal?: Bucket | null;
  ai?: ScreeningClient | null;
  classifier?: ImageClassifier;
  knownMaterial?: KnownMaterialMatcher;
  flags?: FlagReader;
  keyLog?: WorkerKeyLog | null;
  /** Which builds have Chats; default CHATS_CLIENT_MIN. */
  chatsClientMin?: JobContext['chatsClientMin'];
};

const DEFAULT_RUN_QUEUED_MAX = 50;

// One send-only boss for this test file's process, started on first use and stopped after the file.
let bossStarting: Promise<PgBoss> | null = null;

function testBoss(): Promise<PgBoss> {
  bossStarting ??= createTestBoss();
  return bossStarting;
}

afterAll(async () => {
  const starting = bossStarting;
  bossStarting = null;
  if (starting !== null) {
    const boss = await starting.catch(() => null);
    await boss?.stop({ graceful: false }).catch(() => undefined);
  }
});

// No-op: a job run here holds no pg-boss claim whose heartbeat could be refreshed.
const touch = (): Promise<void> => Promise.resolve();

// Members of WorkerEnv that loadEnv derives and no variable sets.
const DERIVED_ENV_MEMBERS: ReadonlySet<string> = new Set([
  'ownerInputReport',
  'captureMail',
  'capturePush',
  'autoApproveBundleHolds',
  'envLabel',
  'keyLog',
]);

function buildEnv(base: Record<string, string>, overrides: RunJobEnv | undefined): WorkerEnv {
  const raw: Record<string, string | undefined> = {};
  const replaced: Record<string, unknown> = {};
  for (const entry of Object.entries(overrides ?? {})) {
    const name = entry[0];
    const value: unknown = entry[1];
    if (!DERIVED_ENV_MEMBERS.has(name) && (typeof value === 'string' || value === undefined)) {
      raw[name] = value;
    } else {
      replaced[name] = value;
    }
  }
  const parsed = testWorkerEnv({ ...base, ...raw });
  if (Object.keys(replaced).length === 0) {
    return parsed;
  }
  // Each replaced value is a member of the Partial<WorkerEnv> the test passed.
  return Object.freeze({ ...parsed, ...replaced });
}

async function testRuntime(input: {
  clock: FakeClock;
  mailer: CaptureMailer;
  push: PushClient;
  env?: RunJobEnv;
  db?: Db;
  enqueue?: Enqueue;
  storage?: Partial<JobContext['storage']>;
  media?: Bucket;
  keys?: KeyRing;
  outbound?: OutboundFetch;
  context?: ContextOverrides;
}): Promise<WorkerRuntime> {
  const backups = input.storage?.backups ?? (await getTestBucket('backups'));
  const media = input.media ?? input.storage?.media ?? (await getTestBucket('media'));
  const data = input.storage?.data ?? (await getTestBucket('data'));
  const context = input.context ?? {};
  const legal =
    context.legal !== undefined
      ? context.legal
      : input.storage?.legal !== undefined
        ? input.storage.legal
        : await getTestBucket('legal');
  const env = buildEnv(
    {
      DATABASE_URL: getTestDatabaseUrl(),
      BACKUPS_BUCKET: backups.bucket,
      MEDIA_BUCKET: media.bucket,
      DATA_BUCKET: data.bucket,
      ...legalBucketEnv(legal === null ? null : legal.bucket),
    },
    input.env,
  );
  return {
    env,
    logger: createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink }),
    db: input.db ?? getTestDb(),
    enqueue: input.enqueue ?? createEnqueue(await testBoss()),
    storage: { backups, media, data, legal },
    mailer: input.mailer,
    push: input.push,
    keys: input.keys ?? loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS),
    outbound: input.outbound ?? createFakeOutbound().fetch,
    ai: context.ai === undefined ? null : context.ai,
    classifier: context.classifier ?? new FakeClassifier(),
    knownMaterial: context.knownMaterial ?? stubKnownMaterial(),
    flags: context.flags ?? createFlagReader(getTestDb(), input.clock),
    ...(context.keyLog !== undefined && { keyLog: context.keyLog }),
    ...(context.chatsClientMin && { chatsClientMin: context.chatsClientMin }),
    clock: input.clock,
    abort: new AbortController(),
  };
}

/**
 * Runs one handler in process with the test dependencies (TEST-harness-job): this worker's
 * database, a send-only boss, the test `backups`, `media`, `data` and `legal` buckets, a new CaptureMailer, the
 * test key ring, an outbound fake with no routes, a new FakePush, no screening client, a new
 * FakeClassifier, a stub matcher answering 'no_match', a new flag reader, the log capture, the test
 * environment, a FakeClock, a no-op `touch` and `retryLimit` 2. The payload is parsed as the worker parses it; a
 * payload that fails its schema never reaches `handle` and is `permanent`. Reports `completed`,
 * `permanent` or `failed` without throwing.
 */
export async function runJob<N extends JobName>(
  definition: JobDefinition<N>,
  payload: JobPayload<N>,
  overrides: RunJobOverrides = {},
): Promise<RunJobResult> {
  const clock = overrides.clock ?? new FakeClock();
  const mailer = overrides.mailer ?? new CaptureMailer();
  const push = overrides.push ?? new FakePush();
  const runtime = await testRuntime({
    clock,
    mailer,
    push,
    ...(overrides.env === undefined ? {} : { env: overrides.env }),
    ...(overrides.db === undefined ? {} : { db: overrides.db }),
    ...(overrides.enqueue === undefined ? {} : { enqueue: overrides.enqueue }),
    ...(overrides.storage === undefined ? {} : { storage: overrides.storage }),
    ...(overrides.media === undefined ? {} : { media: overrides.media }),
    ...(overrides.keys === undefined ? {} : { keys: overrides.keys }),
    ...(overrides.outbound === undefined ? {} : { outbound: overrides.outbound }),
    context: contextOverrides(overrides),
  });
  const built = createJobContext(
    runtime,
    {
      id: overrides.job?.id ?? overrides.jobId ?? newId(),
      name: definition.name,
      retryCount: overrides.job?.retryCount ?? overrides.retryCount ?? 0,
      retryLimit: QUEUE_OPTIONS[definition.name].queue.retryLimit,
      createdOn: overrides.job?.createdOn ?? clock.now(),
      deadLetter: overrides.deadLetter ?? null,
    },
    touch,
  );
  const ctx = overrides.signal === undefined ? built : { ...built, signal: overrides.signal };
  const result = await executeJob(definition, payload, ctx);
  return {
    outcome: result.outcome,
    error: result.error,
    ctx,
    mailer,
    push: ctx.push,
    ai: ctx.ai,
    classifier: ctx.classifier,
    knownMaterial: ctx.knownMaterial,
    flags: ctx.flags,
    logs: captureLogs().lines,
  };
}

// Only the members a caller set, so an absent one takes its default.
function contextOverrides(options: ContextOverrides): ContextOverrides {
  return {
    ...(options.legal === undefined ? {} : { legal: options.legal }),
    ...(options.ai === undefined ? {} : { ai: options.ai }),
    ...(options.classifier === undefined ? {} : { classifier: options.classifier }),
    ...(options.knownMaterial === undefined ? {} : { knownMaterial: options.knownMaterial }),
    ...(options.flags === undefined ? {} : { flags: options.flags }),
    ...(options.keyLog === undefined ? {} : { keyLog: options.keyLog }),
    ...(options.chatsClientMin === undefined ? {} : { chatsClientMin: options.chatsClientMin }),
  };
}

// The queue among `names` whose oldest ready job (created or retry, start time reached) is oldest.
async function oldestReadyQueue(names: readonly JobName[]): Promise<JobName | null> {
  const rows = await getTestDb().execute<{ name: string }>(
    sql`select name from pgboss.job
        where name in ${[...names]}
          and state in ('created', 'retry')
          and start_after <= now()
        order by created_on, id
        limit 1`,
    'objects',
  );
  const found = rows[0]?.name;
  return names.find((name) => name === found) ?? null;
}

/**
 * Fetches queued jobs from the test boss and runs the handler `registry` (default QUEUE_REGISTRY)
 * gives each queue, oldest first, completing or failing each job, until no ready job is left in
 * `queues` (default every registry queue) or `max` (default 50) ran. A permanent failure completes
 * its job. Throws when a ready job's queue has no handler in the registry. The contexts get
 * runJob's defaults: the test buckets and key ring, an outbound fake with no routes, a new
 * FakePush, no screening client, a FakeClassifier, a stub matcher and a flag reader, one instance
 * of each shared by every job of the call.
 */
export async function runQueued(
  options: {
    queues?: readonly JobName[];
    max?: number;
    registry?: readonly AnyJobDefinition[];
    clock?: FakeClock;
    mailer?: CaptureMailer;
    push?: PushClient;
  } & ContextOverrides = {},
): Promise<{ name: string; id: string; outcome: 'completed' | 'failed' }[]> {
  const registry = options.registry ?? QUEUE_REGISTRY;
  const names = options.queues ?? registry.map((definition) => definition.name);
  const max = options.max ?? DEFAULT_RUN_QUEUED_MAX;
  const ran: { name: string; id: string; outcome: 'completed' | 'failed' }[] = [];
  if (names.length === 0) {
    return ran;
  }
  const boss = await testBoss();
  const runtime = await testRuntime({
    clock: options.clock ?? new FakeClock(),
    mailer: options.mailer ?? new CaptureMailer(),
    push: options.push ?? new FakePush(),
    context: contextOverrides(options),
  });
  while (ran.length < max) {
    const name = await oldestReadyQueue(names);
    if (name === null) {
      break;
    }
    const definition = registry.find((entry) => entry.name === name);
    if (definition === undefined) {
      throw new Error(`No handler is registered for the queue ${name}.`);
    }
    const [job] = await boss.fetch<unknown>(name, { batchSize: 1, includeMetadata: true });
    if (job === undefined) {
      break;
    }
    const ctx = createJobContext(
      runtime,
      {
        id: job.id,
        name,
        retryCount: job.retryCount,
        retryLimit: job.retryLimit,
        createdOn: job.createdOn,
        deadLetter: name === 'ops.dead' ? deadLetterSource(job) : null,
      },
      touch,
    );
    const result = await executeJob(definition, job.data, ctx);
    if (result.outcome === 'failed') {
      await boss.fail(name, job.id, new JobFailedError(errorClassOf(result.error)));
      ran.push({ name, id: job.id, outcome: 'failed' });
    } else {
      await boss.complete(name, job.id);
      ran.push({ name, id: job.id, outcome: 'completed' });
    }
  }
  return ran;
}

/** The priority of each waiting job of a queue, oldest first: of the jobs that are due, the highest goes first. */
export async function peekPriorities(name: JobName): Promise<number[]> {
  const rows = await getTestDb().execute<{ priority: number }>(
    sql`select priority from pgboss.job where name = ${name} and state = 'created'
        order by created_on, id`,
    'objects',
  );
  return rows.map((row) => row.priority);
}

/** The jobs waiting in one queue (state `created`), oldest first, without running them. */
export async function peekQueue(
  name: JobName,
): Promise<{ id: string; data: unknown; startAfter: Date; singletonKey: string | null }[]> {
  // The start time is read as epoch milliseconds: the driver hands timestamps back as text here.
  const rows = await getTestDb().execute<{
    id: string;
    data: unknown;
    start_after_ms: number;
    singleton_key: string | null;
  }>(
    sql`select id::text as id, data,
          (extract(epoch from start_after) * 1000)::float8 as start_after_ms, singleton_key
        from pgboss.job
        where name = ${name} and state = 'created'
        order by created_on, id`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    data: row.data,
    startAfter: new Date(Math.round(row.start_after_ms)),
    singletonKey: row.singleton_key,
  }));
}
