import { setTimeout as sleep } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { Pool, PoolClient, PoolConfig } from 'pg';

export type Db = NodePgDatabase;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** The database did not answer within the wait window (D-140). Holds no connection detail. */
export class DatabaseUnavailableError extends Error {
  override readonly name = 'DatabaseUnavailableError';

  constructor() {
    super('The database did not answer within the wait window.');
  }
}

const DEFAULT_POOL_MAX = 10;
const DEFAULT_APPLICATION_NAME = 'os';
// The driver's own 10 seconds makes a quiet service open a new connection, and plan its queries
// again, for almost every request.
const IDLE_TIMEOUT_MS = 300_000;
const DEFAULT_WAIT_TIMEOUT_MS = 30_000;
const DEFAULT_WAIT_INTERVAL_MS = 1_000;

/**
 * A `pg` pool on `databaseUrl`: at most `max` clients (default 10), `application_name` (default
 * `os`), a `statement_timeout` when `statementTimeoutMs` is given, a `lock_timeout` when
 * `lockTimeoutMs` is given (a statement that waits that long for a lock then fails with 55P03), a
 * `client_connection_check_interval` when `connectionCheckMs` is given (the server then ends a
 * running query whose client is gone, which it otherwise notices only once it has the answer), no
 * just-in-time compilation when `jit` is false. An idle client stays open for five minutes, so a
 * process that is done must end its pool. An idle client's error goes to `onError` (default:
 * ignored), so it never crashes the process. Opens no connection itself.
 */
export function createPool(
  databaseUrl: string,
  options: {
    max?: number;
    statementTimeoutMs?: number;
    lockTimeoutMs?: number;
    connectionCheckMs?: number;
    jit?: boolean;
    applicationName?: string;
    onError?: (error: Error) => void;
  } = {},
): Pool {
  const config: PoolConfig = {
    connectionString: databaseUrl,
    max: options.max ?? DEFAULT_POOL_MAX,
    application_name: options.applicationName ?? DEFAULT_APPLICATION_NAME,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
  };
  const settings: string[] = [];
  if (options.statementTimeoutMs !== undefined) {
    settings.push(`-c statement_timeout=${String(options.statementTimeoutMs)}`);
  }
  if (options.lockTimeoutMs !== undefined) {
    settings.push(`-c lock_timeout=${String(options.lockTimeoutMs)}`);
  }
  if (options.connectionCheckMs !== undefined) {
    settings.push(`-c client_connection_check_interval=${String(options.connectionCheckMs)}`);
  }
  if (options.jit === false) {
    settings.push('-c jit=off');
  }
  if (settings.length > 0) {
    config.options = settings.join(' ');
  }
  const pool = new pg.Pool(config);
  const onError = options.onError ?? ((): void => undefined);
  pool.on('error', (error) => {
    onError(error);
  });
  return pool;
}

// One `select 1`, given at most `withinMs`: true when it answered in time. An attempt that hangs
// (a server that accepts and never replies) is abandoned, and its later rejection is handled here,
// so it never surfaces as an unhandled rejection. The error text can name the host or the user;
// it is dropped.
async function answersWithin(pool: Pool, withinMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      resolve(false);
    }, withinMs);
  });
  const answered = pool.query('select 1').then(
    () => true,
    () => false,
  );
  try {
    return await Promise.race([answered, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs `select 1` every `intervalMs` (default 1,000) until it succeeds; throws
 * DatabaseUnavailableError once `timeoutMs` (default 30,000) has passed without an answer, also
 * when an attempt hangs.
 */
export async function waitForDatabase(
  pool: Pool,
  options: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_WAIT_INTERVAL_MS;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await answersWithin(pool, Math.max(deadline - Date.now(), 0))) {
      return;
    }
    if (Date.now() + intervalMs > deadline) {
      throw new DatabaseUnavailableError();
    }
    await sleep(intervalMs);
  }
}

/** The same database, whose every connection comes from `connect` instead of the pool. */
function viewOfDb(pool: Pool, connect: () => Promise<PoolClient>): Db {
  // A query without a transaction asks the pool for its connection as well.
  const view = Object.create(pool, {
    connect: {
      value: (done?: (error: Error | undefined, client?: PoolClient) => void) => {
        if (done === undefined) {
          return connect();
        }
        connect().then(
          (client) => {
            done(undefined, client);
          },
          (error: unknown) => {
            done(error instanceof Error ? error : new Error('no connection'));
          },
        );
        return undefined;
      },
    },
  }) as Pool;
  return createDb(view);
}

function poolOf(db: Db): Pool {
  return (db as Db & { $client: Pool }).$client;
}

/**
 * The same database for short statements: just-in-time compilation is off on a connection while this
 * work holds it, and as it was before for whoever takes the connection next.
 */
export function withoutJit(db: Db): Db {
  const pool = poolOf(db);
  return viewOfDb(pool, async () => {
    const client = await pool.connect();
    const release = client.release.bind(client);
    try {
      await client.query('set jit = off');
    } catch (error) {
      release(true);
      throw error;
    }
    client.release = (error) => {
      if (error !== undefined && error !== false) {
        release(error);
        return;
      }
      client.query('reset jit').then(
        () => {
          release();
        },
        () => {
          // A connection that keeps the setting is closed, not handed on.
          release(true);
        },
      );
    };
    return client;
  });
}

/**
 * The same database for a kind of work that takes at most `connections` of the pool's connections at a
 * time, so that the pool's other users always find one free. Work inside a transaction must stay on its
 * connection.
 */
export function shareOfDb(db: Db, connections: number): Db {
  const pool = poolOf(db);
  const waiting: (() => void)[] = [];
  let taken = 0;
  const free = (): void => {
    const next = waiting.shift();
    if (next === undefined) {
      taken -= 1;
    } else {
      next();
    }
  };
  const connect = async (): Promise<PoolClient> => {
    if (taken < connections) {
      taken += 1;
    } else {
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    }
    let client: PoolClient;
    try {
      client = await pool.connect();
    } catch (error) {
      free();
      throw error;
    }
    // The pool gives each checkout a release of its own.
    const release = client.release.bind(client);
    client.release = (error) => {
      release(error);
      free();
    };
    return client;
  };
  return viewOfDb(pool, connect);
}

/** A Drizzle database over `pool` with the `pg` driver and no relational schema (D-235). */
export function createDb(pool: Pool): Db {
  return drizzle({ client: pool });
}
