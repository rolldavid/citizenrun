import { createDb, createPool } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { Deps } from '../deps.ts';
import { sqlStateOf } from './sql-state.ts';

// A read the API makes for itself after its start, on a connection of its own and with a limit of its
// own: a database that holds nothing in memory needs longer than a visitor's statement may take.

/** The name its connection has in the database. */
export const WARM_UP_APPLICATION = 'api-warm-up';

/** How reading ended: all of it done, some of it not, or stopped by the caller. */
export type WarmUpOutcome = 'done' | 'failed' | 'stopped';
/** How one read ended; `lost` is a database that cannot be reached or closed the connection. */
export type WarmReadEnd = WarmUpOutcome | 'lost';

export type WarmUp = {
  /** Settles when the read has ended, however it ended; never rejects. */
  done: Promise<void>;
  /** Ends a read that still runs, so that a stop does not wait for it. */
  stop: () => Promise<void>;
};

/** Whether the server answered with an error of the statement, not of the connection (classes 08 and 57P). */
function isStatementFailure(error: unknown): boolean {
  const state = sqlStateOf(error);
  return state !== null && !state.startsWith('08') && !state.startsWith('57P');
}

/** Runs `read` over a connection of its own for at most `limitMs`; never rejects. */
export async function warmRead(
  deps: Deps,
  limitMs: number,
  stopped: Promise<WarmReadEnd>,
  read: (own: Deps) => Promise<void>,
): Promise<WarmReadEnd> {
  // Its own pool of one: the statements of a read wait for each other here, not for a request's.
  const pool = createPool(deps.env.DATABASE_URL, {
    max: 1,
    statementTimeoutMs: limitMs,
    jit: false,
    applicationName: WARM_UP_APPLICATION,
  });
  // A connection lost inside a transaction also raises an event, which nobody else listens to.
  pool.on('connect', (client) => {
    client.on('error', () => undefined);
  });
  const own: Deps = { ...deps, db: createDb(pool) };
  const backend: { pid: number | null } = { pid: null };
  const run = async (): Promise<void> => {
    const [row] = await own.db.execute<{ pid: number }>(
      sql`select pg_backend_pid() as pid`,
      'objects',
    );
    backend.pid = row?.pid ?? null;
    await read(own);
  };
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<WarmReadEnd>((resolve) => {
    timer = setTimeout(() => {
      resolve('failed');
    }, limitMs);
  });
  const ended = await Promise.race([
    run().then(
      (): WarmReadEnd => 'done',
      (error: unknown): WarmReadEnd => (isStatementFailure(error) ? 'failed' : 'lost'),
    ),
    limit,
    stopped,
  ]);
  clearTimeout(timer);
  // From here on the pool starts nothing; what still runs is cancelled.
  pool.end().catch(() => undefined);
  if (ended !== 'done' && backend.pid !== null) {
    await deps.db
      .execute(sql`select pg_cancel_backend(${backend.pid}::int)`)
      .catch(() => undefined);
  }
  return ended;
}
