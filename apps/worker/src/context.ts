import type { ScreeningClient } from '@citizenrun/ai';
import { createFlagReader } from '@citizenrun/db';
import type { Db, Enqueue, FlagReader } from '@citizenrun/db';
import type { CHATS_CLIENT_MIN, JobName, Logger } from '@citizenrun/shared';
import { loadKeyRing } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import type { DeadLetterSource } from './boss.ts';
import type { WorkerEnv } from './env.ts';
import { createWorkerAi } from './lib/ai.ts';
import type { WorkerMailer } from './lib/mailer.ts';
import { dbForJob } from './lib/db.ts';
import { ClassifierError } from './lib/media/classifier.ts';
import type { ImageClassifier } from './lib/media/classifier.ts';
import { createWorkerKeyLog } from './lib/key-log.ts';
import type { WorkerKeyLog } from './lib/key-log.ts';
import { matchKnownMaterial } from './lib/media/known-material.ts';
import type { KnownMaterialMatcher } from './lib/media/known-material.ts';
import { createOutboundFetch } from './lib/outbound-fetch.ts';
import type { OutboundFetch } from './lib/outbound-fetch.ts';
import { createPushClient } from './lib/push.ts';
import type { PushClient } from './lib/push.ts';
import { createWorkerBuckets, guardDataBucket } from './lib/storage.ts';
import type { Bucket } from './lib/storage.ts';

/** What a handler receives beside its payload. */
export type JobContext = {
  job: {
    id: string;
    name: JobName;
    retryCount: number;
    retryLimit: number;
    createdOn: Date;
    isFinalAttempt: boolean;
    /** Set from deadLetterSource(job) for jobs on ops.dead; null elsewhere. */
    deadLetter: DeadLetterSource | null;
  };
  /** The clock; tests inject a fixed one. */
  now(): Date;
  /** Aborted at shutdown, when the drain's time is up. */
  signal: AbortSignal;
  /** The worker's logger with `job` and `jobId` on every line. */
  log: Logger;
  /** The app pool (D-138); without just-in-time compilation for the jobs of notices. */
  db: Db;
  enqueue: Enqueue;
  /**
   * `media` is the MEDIA_* bucket; `data` the DATA_* bucket the pipeline publishes bundles to,
   * seen through guardDataBucket for the job's name; `legal` the legal bucket of preserved material, null where the worker holds no keys for it.
   */
  storage: { backups: Bucket; media: Bucket; data: Bucket; legal: Bucket | null };
  mailer: WorkerMailer;
  /** The push client: the push service, or the capture client in local and ci (D-557). */
  push: PushClient;
  /** The screening client; null while ANTHROPIC_API_KEY is unset, which only local and ci allow (D-557). */
  ai: ScreeningClient | null;
  /** The image classifier, its two sessions built once at boot (D-279). */
  classifier: ImageClassifier;
  /** The known-material matcher (D-280). */
  knownMaterial: KnownMaterialMatcher;
  /** The one flag reader of the process; every flag a job reads goes through it. */
  flags: FlagReader;
  /** The key ring of APP_SECRET and APP_SECRET_PREVIOUS, built once at boot (CTL-07). */
  keys: KeyRing;
  /** The worker's outbound fetch (INV-39), built once at boot; tests pass a fake. */
  outbound: OutboundFetch;
  env: WorkerEnv;
  /** The key log of protected chats; null while its secrets are not set. */
  keyLog: WorkerKeyLog | null;
  /** Which builds have Chats, in place of CHATS_CLIENT_MIN; for tests. */
  chatsClientMin?: typeof CHATS_CLIENT_MIN;
  /** Keeps a long job alive; handlers call it once per batch of work. */
  touch(): Promise<void>;
};

/**
 * The process-wide dependencies every job context is built from. `main.ts` and the test harness
 * give `storage.media`, `storage.data`, `storage.legal`, `keys`, `outbound`, `push`, `ai`,
 * `classifier`, `knownMaterial` and `flags`; a runtime without one of them gets it built once from
 * its `env`, as `main.ts` builds it, except the classifier, whose models only an entry file finds.
 */
export type WorkerRuntime = {
  env: WorkerEnv;
  logger: Logger;
  db: Db;
  enqueue: Enqueue;
  storage: { backups: Bucket; media?: Bucket; data?: Bucket; legal?: Bucket | null };
  mailer: WorkerMailer;
  push?: PushClient;
  keys?: KeyRing;
  outbound?: OutboundFetch;
  ai?: ScreeningClient | null;
  classifier?: ImageClassifier;
  knownMaterial?: KnownMaterialMatcher;
  flags?: FlagReader;
  keyLog?: WorkerKeyLog | null;
  chatsClientMin?: typeof CHATS_CLIENT_MIN;
  clock: { now(): Date };
  abort: AbortController;
};

type RuntimeExtras = {
  media: Bucket;
  data: Bucket;
  legal: Bucket | null;
  keys: KeyRing;
  outbound: OutboundFetch;
  push: PushClient;
  ai: ScreeningClient | null;
  classifier: ImageClassifier;
  knownMaterial: KnownMaterialMatcher;
  flags: FlagReader;
  keyLog: WorkerKeyLog | null;
};

// A runtime given no classifier holds every image instead of passing it unscored: each call fails
// as a classifier error does. main.ts and the test harness always give one.
const NO_CLASSIFIER: ImageClassifier = {
  score: () => Promise.reject(new ClassifierError('no classifier in this runtime')),
};

// Built at most once per runtime object, so a job never rebuilds a client, the key ring or the
// flag reader's cache.
const builtExtras = new WeakMap<WorkerRuntime, RuntimeExtras>();

function extrasOf(runtime: WorkerRuntime): RuntimeExtras {
  let built = builtExtras.get(runtime);
  if (built === undefined) {
    const { media, data, legal } = runtime.storage;
    // The env's buckets are built at most once, and only when one is missing.
    let fromEnv: ReturnType<typeof createWorkerBuckets> | null = null;
    const envBuckets = (): ReturnType<typeof createWorkerBuckets> =>
      (fromEnv ??= createWorkerBuckets(runtime.env));
    built = {
      media: media ?? envBuckets().media,
      data: data ?? envBuckets().data,
      legal: legal === undefined ? envBuckets().legal : legal,
      keys: runtime.keys ?? loadKeyRing(runtime.env.APP_SECRET, runtime.env.APP_SECRET_PREVIOUS),
      outbound: runtime.outbound ?? createOutboundFetch(runtime.env),
      push: runtime.push ?? createPushClient(runtime.env, runtime.logger),
      ai: runtime.ai === undefined ? createWorkerAi(runtime.env, runtime.logger) : runtime.ai,
      classifier: runtime.classifier ?? NO_CLASSIFIER,
      knownMaterial: runtime.knownMaterial ?? matchKnownMaterial,
      flags: runtime.flags ?? createFlagReader(runtime.db, runtime.clock),
      keyLog: runtime.keyLog === undefined ? createWorkerKeyLog(runtime.env) : runtime.keyLog,
    };
    builtExtras.set(runtime, built);
  }
  return built;
}

/** The context of one job run; `isFinalAttempt` is `retryCount >= retryLimit`. */
export function createJobContext(
  runtime: WorkerRuntime,
  job: {
    id: string;
    name: JobName;
    retryCount: number;
    retryLimit: number;
    createdOn: Date;
    deadLetter: DeadLetterSource | null;
  },
  touch: () => Promise<void>,
): JobContext {
  const extras = extrasOf(runtime);
  return {
    job: { ...job, isFinalAttempt: job.retryCount >= job.retryLimit },
    now: () => runtime.clock.now(),
    signal: runtime.abort.signal,
    log: runtime.logger.child({ job: job.name, jobId: job.id }),
    db: dbForJob(runtime.db, job.name),
    enqueue: runtime.enqueue,
    storage: {
      backups: runtime.storage.backups,
      media: extras.media,
      // Every job sees the data bucket through the private-prefix guard (INV-86).
      data: guardDataBucket(extras.data, job.name),
      legal: extras.legal,
    },
    mailer: runtime.mailer,
    push: extras.push,
    ai: extras.ai,
    classifier: extras.classifier,
    knownMaterial: extras.knownMaterial,
    flags: extras.flags,
    keys: extras.keys,
    outbound: extras.outbound,
    env: runtime.env,
    keyLog: extras.keyLog,
    ...(runtime.chatsClientMin && { chatsClientMin: runtime.chatsClientMin }),
    touch,
  };
}
