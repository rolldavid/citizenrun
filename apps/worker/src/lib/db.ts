import { createDb, createPool, shareOfDb, withoutJit } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import type { JobName } from '@citizenrun/shared';
import type { WorkerEnv } from '../env.ts';

/** The `pg` pool type, as `@citizenrun/db` makes it. */
export type Pool = ReturnType<typeof createPool>;

// D-138: the worker's handlers share at most 10 database connections, beside pg-boss's own 10.
const WORKER_POOL_MAX = 10;
// Up to a hundred push jobs run at once; a third of the connections stays free for every other job.
const PUSH_CONNECTIONS = Math.floor((WORKER_POOL_MAX * 2) / 3);
const WORKER_APPLICATION_NAME = 'worker';
// The worker's queries have no time limit of their own. A worker that is stopped mid-query would
// leave it running on the server for as long as it takes, and its retry would add one more.
const WORKER_CONNECTION_CHECK_MS = 10_000;

/** The worker's app pool on `DATABASE_URL`. Opens no connection itself. */
export function createWorkerPool(env: WorkerEnv): Pool {
  return createPool(env.DATABASE_URL, {
    // The key log's one connection to its own database comes out of these.
    max: env.keyLog === null ? WORKER_POOL_MAX : WORKER_POOL_MAX - 1,
    applicationName: WORKER_APPLICATION_NAME,
    connectionCheckMs: WORKER_CONNECTION_CHECK_MS,
  });
}

// Beside each database of the worker, the same one without just-in-time compilation.
const noticeViews = new WeakMap<Db, Db>();

/** The worker's Drizzle database over `pool`. */
export function createWorkerDb(pool: Pool): Db {
  const db = createDb(pool);
  noticeViews.set(db, withoutJit(db));
  return db;
}

const pushShares = new WeakMap<Db, Db>();

/** The database as all push jobs together use it. */
export function dbForPushes(db: Db): Db {
  const share = pushShares.get(db) ?? shareOfDb(db, PUSH_CONNECTIONS);
  pushShares.set(db, share);
  return share;
}

/**
 * The database as a job uses it. The jobs that write, count and send notices have many short statements
 * over long conditions, which take longer to compile than to run: they run without just-in-time
 * compilation, as the API does. Scoring and loading keep it. A database that `createWorkerDb` did not
 * make is used as it is given.
 */
export function dbForJob(db: Db, name: JobName): Db {
  if (!name.startsWith('notify.') && name !== 'activity.read') {
    return db;
  }
  return noticeViews.get(db) ?? db;
}
