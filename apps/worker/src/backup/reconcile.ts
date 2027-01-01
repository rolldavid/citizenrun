import { createEnqueue, createPool, restoreMarkCountedAt } from '@citizenrun/db';
import { EnvError, createLogger } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { loadKeyRing } from '@citizenrun/shared/crypto';
import { PgBoss } from 'pg-boss';
import { loadEnv } from '../env.ts';
import type { WorkerEnv } from '../env.ts';
import { createWorkerDb } from '../lib/db.ts';
import { createWorkerKeyLog } from '../lib/key-log.ts';
import { acceptRestoredDatabase } from '../lib/restore-mark.ts';
import { signatureChecks } from '../lib/signature-checks.ts';
import { createWorkerBuckets } from '../lib/storage.ts';
import { compareNames } from './reconcile-key-log.ts';
import {
  RECONCILE_USAGE,
  ReconcileStepError,
  SinceTooLateError,
  isWhole,
  parseReconcileArgs,
  parseScratchUrl,
  runReconcile,
} from './reconcile-run.ts';
import type { ReconcileOptions } from './reconcile-run.ts';
import { createReconcileObjects, createReconcileStore } from './reconcile-store.ts';

// OPS-restore-reconcile's command, bundled to dist/reconcile.js and run inside the worker's
// container: node apps/worker/dist/reconcile.js --since <ISO> [--target live|scratch] [--apply] [--accept-missing].
// The only file of the reconciliation that ends the process: 0 when the run finished with every
// replay entry readable and in its place, 1 on a failure, an entry that was not, or a restore point
// older than what is kept of ended sessions and lists of devices, 2 on a usage or setup refusal,
// which a restore point after the backup is as well.
// A scratch database's URL is read from standard input and never logged or printed.

const STDIN_WAIT_MS = 30_000;
const APPLICATION_NAME = 'reconcile';
const POOL_MAX = 2;

function errorClassOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const name = error.name;
    if (typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)) {
      return name;
    }
  }
  return 'Error';
}

async function flush(stream: NodeJS.WriteStream): Promise<void> {
  await new Promise<void>((resolve) => {
    stream.write('', () => {
      resolve();
    });
  });
}

// Standard input up to the first newline or its end, waiting at most STDIN_WAIT_MS; '' when
// nothing complete arrived in time.
function readFirstLine(): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    let buffer = '';
    let settled = false;
    const finish = (text: string): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      stdin.off('data', onData);
      stdin.off('end', onEnd);
      stdin.off('error', onError);
      stdin.pause();
      stdin.unref();
      resolve(text);
    };
    const onData = (chunk: string): void => {
      buffer += chunk;
      if (buffer.includes('\n')) {
        finish(buffer);
      }
    };
    const onEnd = (): void => {
      finish(buffer);
    };
    const onError = (): void => {
      finish('');
    };
    const timer = setTimeout(() => {
      finish('');
    }, STDIN_WAIT_MS);
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
    stdin.on('end', onEnd);
    stdin.on('error', onError);
  });
}

async function targetUrl(
  env: WorkerEnv,
  options: ReconcileOptions,
  log: Logger,
): Promise<string | null> {
  if (options.target === 'live') {
    return env.DATABASE_URL;
  }
  const url = parseScratchUrl(await readFirstLine());
  if (url === null) {
    log.error('reconcile.scratch_url_missing');
    return null;
  }
  if (url === env.DATABASE_URL) {
    log.error('reconcile.scratch_is_live');
    return null;
  }
  return url;
}

async function run(env: WorkerEnv, options: ReconcileOptions, log: Logger): Promise<number> {
  const url = await targetUrl(env, options, log);
  if (url === null) {
    return 2;
  }
  const pool = createPool(url, { max: POOL_MAX, applicationName: APPLICATION_NAME });
  const db = createWorkerDb(pool);
  // Send-only: no supervision, no schedules, no migration, and never createQueue, work or schedule.
  const boss = new PgBoss({
    connectionString: url,
    supervise: false,
    schedule: false,
    migrate: false,
    max: POOL_MAX,
    application_name: APPLICATION_NAME,
  });
  boss.on('error', (error: unknown) => {
    log.error('reconcile.boss_error', { errorClass: errorClassOf(error) });
  });
  const buckets = createWorkerBuckets(env);
  const keyLog = createWorkerKeyLog(env);
  const now = () => new Date();
  try {
    await boss.start();
    const report = await runReconcile(
      {
        store: createReconcileStore({
          db,
          boss,
          enqueue: createEnqueue(boss),
          checks: signatureChecks,
        }),
        objects: createReconcileObjects({ backups: buckets.backups, media: buckets.media }),
        keys: loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS),
        compareNames: (asked) => compareNames({ db, keyLog, backups: buckets.backups, now }, asked),
        acceptDatabase: () => acceptRestoredDatabase(db, buckets.backups),
        lastCounted: () => restoreMarkCountedAt(db),
        log,
        now,
      },
      options,
    );
    return isWhole(report) ? 0 : 1;
  } catch (error) {
    if (error instanceof SinceTooLateError) {
      const lastCounted = error.lastCounted.toISOString();
      log.error('reconcile.since_too_late', { lastCounted });
      return 2;
    }
    // A pg error can name the host and the user: the class only.
    if (error instanceof ReconcileStepError) {
      log.error('reconcile.failed', { step: error.step, errorClass: error.errorClass });
    } else {
      log.error('reconcile.failed', { step: 0, errorClass: errorClassOf(error) });
    }
    return 1;
  } finally {
    await boss.stop({ graceful: false }).catch(() => undefined);
    await pool.end().catch(() => undefined);
    await keyLog?.end().catch(() => undefined);
    for (const bucket of Object.values(buckets)) {
      bucket.client.destroy();
    }
  }
}

async function main(): Promise<number> {
  const parsed = parseReconcileArgs(process.argv.slice(2), new Date());
  if (!parsed.ok) {
    process.stderr.write(`${RECONCILE_USAGE}\n${parsed.message}\n`);
    return 2;
  }
  let env: WorkerEnv;
  try {
    env = loadEnv();
  } catch (error) {
    // Names only: an EnvError never holds a value.
    createLogger({ service: 'worker', level: 'info' }).error('reconcile.env_invalid', {
      variables: error instanceof EnvError ? error.variables : [],
    });
    return 2;
  }
  return run(env, parsed.options, createLogger({ service: 'worker', level: env.LOG_LEVEL }));
}

const code = await main();
await flush(process.stdout);
await flush(process.stderr);
process.exit(code);
