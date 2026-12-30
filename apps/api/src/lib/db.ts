import { createDb, createPool } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import type { ApiEnv } from '../env.ts';
import { KEY_LOG_CONNECTIONS } from './key-log.ts';

/** The `pg` pool type, as `@citizenrun/db` makes it. */
export type Pool = ReturnType<typeof createPool>;

// D-138: each API replica holds at most 10 database connections for its own queries.
const API_POOL_MAX = 10;
const API_APPLICATION_NAME = 'api';

/**
 * How long a statement of the API waits for a lock: a load can hold a row for minutes, and every request
 * that waits for it holds one of the few connections. The answer is then `unavailable`.
 */
export const API_LOCK_TIMEOUT_MS = 3000;

/**
 * The API's `pg` pool on `DATABASE_URL`. Opens no connection itself. Just-in-time compilation is off:
 * the API's statements are short, and compiling one took longer than running it.
 */
export function createApiPool(env: ApiEnv): Pool {
  return createPool(env.DATABASE_URL, {
    // The key log's connections to its own database come out of these.
    max: env.keyLog === null ? API_POOL_MAX : API_POOL_MAX - KEY_LOG_CONNECTIONS,
    applicationName: API_APPLICATION_NAME,
    lockTimeoutMs: API_LOCK_TIMEOUT_MS,
    jit: false,
  });
}

/** The API's Drizzle database over `pool`. */
export function createApiDb(pool: Pool): Db {
  return createDb(pool);
}
