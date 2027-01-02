import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  createEnqueue,
  createFlagReader,
  waitForDatabase,
  withEmailCounters,
} from '@citizenrun/db';
import { EnvError, createLogger } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { loadKeyRing } from '@citizenrun/shared/crypto';
import { createBoss } from './boss.ts';
import type { WorkerRuntime } from './context.ts';
import { loadEnv, logMissingOwnerInputs } from './env.ts';
import type { WorkerEnv } from './env.ts';
import { processStartedAt, writeHeartbeat } from './jobs/ops/heartbeat.ts';
import { keepRestoreMark, watchDatabaseStart } from './jobs/ops/restore-mark.ts';
import { errorClassOf } from './jobs/types.ts';
import { createWorkerAi } from './lib/ai.ts';
import { createWorkerDb, createWorkerPool } from './lib/db.ts';
import { createWorkerKeyLog } from './lib/key-log.ts';
import { createMailer } from './lib/mailer.ts';
import {
  ModelFilesError,
  createOnnxClassifier,
  readModelManifest,
  verifyModelFiles,
} from './lib/media/classifier.ts';
import type { ImageClassifier } from './lib/media/classifier.ts';
import { matchKnownMaterial } from './lib/media/known-material.ts';
import { createOutboundFetch } from './lib/outbound-fetch.ts';
import { createPushClient } from './lib/push.ts';
import { installProcessErrorHandlers } from './lib/process-errors.ts';
import { configureSharp } from './lib/sharp-setup.ts';
import { createShutdown, installShutdown } from './lib/shutdown.ts';
import { createWorkerBuckets } from './lib/storage.ts';
import { QUEUE_REGISTRY, registerQueues, registerSchedules } from './queues.ts';

function readEnv(): WorkerEnv {
  try {
    return loadEnv();
  } catch (error) {
    const bootLogger = createLogger({ service: 'worker', level: 'info' });
    // Names only: an EnvError never holds a value (INV-38).
    bootLogger.error('env.invalid', {
      variables: error instanceof EnvError ? error.variables : [],
    });
    process.exit(1);
  }
}

// The vendored classifier files: `apps/worker/models/` from both `src/main.ts` and `dist/main.js`.
const MODELS_DIR = fileURLToPath(new URL('../models/', import.meta.url));

/**
 * Checks the model files against their pins and creates both sessions once, before any job can be
 * fetched (D-279). A missing or changed file stops the boot, as an invalid environment does.
 */
async function loadClassifier(logger: Logger): Promise<ImageClassifier> {
  const started = performance.now();
  try {
    const models = await readModelManifest(MODELS_DIR);
    await verifyModelFiles(MODELS_DIR, models);
    const classifier = await createOnnxClassifier(MODELS_DIR, models);
    logger.info('classifier.ready', {
      models: models.length,
      ms: Math.round(performance.now() - started),
    });
    return classifier;
  } catch (error) {
    if (error instanceof ModelFilesError) {
      // The file's name only, never a path.
      logger.error('classifier.models_invalid', { file: error.file });
      process.exit(1);
    }
    throw error;
  }
}

async function start(env: WorkerEnv, logger: Logger): Promise<void> {
  const pool = createWorkerPool(env);
  // D-140: the database may be restarting; wait for it before anything else connects.
  await waitForDatabase(pool);
  const db = createWorkerDb(pool);
  const storage = createWorkerBuckets(env);
  const clock = { now: () => new Date() };
  // Every message handed to Resend or the capture mailer is counted (D-428).
  const plainMailer = createMailer(env, logger);
  const mailer = {
    ...withEmailCounters(plainMailer, db, clock, logger),
    unblock: (address: string) => plainMailer.unblock(address),
  };
  const push = createPushClient(env, logger);
  const keys = loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS);
  const outbound = createOutboundFetch(env);
  const abort = new AbortController();
  // Boot step 3: the image library's process settings, before any job can run (D-250).
  configureSharp();
  const classifier = await loadClassifier(logger);
  const ai = createWorkerAi(env, logger);
  // The one flag reader of the process (D-556).
  const flags = createFlagReader(db, clock);
  const keyLog = createWorkerKeyLog(env);

  const boss = createBoss({ connectionString: env.DATABASE_URL, logger });
  await boss.start();

  const runtime: WorkerRuntime = {
    env,
    logger,
    db,
    enqueue: createEnqueue(boss),
    storage,
    mailer,
    push,
    keys,
    outbound,
    ai,
    classifier,
    knownMaterial: matchKnownMaterial,
    flags,
    keyLog,
    clock,
    abort,
  };
  await registerQueues(boss, runtime);
  // One beat at once, so `/readyz` reports the worker ready as soon as it is up (D-145).
  await writeHeartbeat(db, {
    beatAt: runtime.clock.now(),
    startedAt: processStartedAt(),
    version: env.RAILWAY_GIT_COMMIT_SHA,
  });
  // And the mark at once, so private chats open with the worker and not a minute later.
  const markDeps = { db, storage, enqueue: runtime.enqueue, log: logger };
  await keepRestoreMark(markDeps);
  const stopWatching = watchDatabaseStart(markDeps);
  await registerSchedules(boss, logger);

  installShutdown(
    createShutdown({
      boss,
      pool: {
        end: () => {
          stopWatching();
          return Promise.all([pool.end(), keyLog?.end()]).then(() => undefined);
        },
      },
      abort,
      logger,
      exit: (code) => process.exit(code),
    }),
  );
  logger.info('worker.started', {
    commit: env.RAILWAY_GIT_COMMIT_SHA,
    queueCount: QUEUE_REGISTRY.length,
  });
}

const env = readEnv();
const logger = createLogger({ service: 'worker', level: env.LOG_LEVEL });
installProcessErrorHandlers(logger, 'worker.crashed');
logMissingOwnerInputs(env, logger);
start(env, logger).catch((error: unknown) => {
  // The class only: a driver's message can name a host or a user.
  logger.error('worker.start_failed', { errorClass: errorClassOf(error) });
  process.exit(1);
});
