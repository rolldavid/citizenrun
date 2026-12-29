import { createDb, createPool, shareOfDb } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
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
    max: WORKER_POOL_MAX,
    applicationName: WORKER_APPLICATION_NAME,
    connectionCheckMs: WORKER_CONNECTION_CHECK_MS,
  });
}

/** The worker's Drizzle database over `pool`. */
export function createWorkerDb(pool: Pool): Db {
  return createDb(pool);
}

const pushShares = new WeakMap<Db, Db>();

/** The database as all push jobs together use it. */
export function dbForPushes(db: Db): Db {
  const share = pushShares.get(db) ?? shareOfDb(db, PUSH_CONNECTIONS);
  pushShares.set(db, share);
  return share;
}
