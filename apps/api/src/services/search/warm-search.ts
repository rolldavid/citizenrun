import { performance } from 'node:perf_hooks';
import { nameOffices } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import type { Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// D-1102: the first search for a common word reads most of the title index, which can pass the
// API's statement limit when the database holds none of it in memory. One search after the start,
// its answer dropped, loads it.

/** A word that many offices hold. */
const WARM_SEARCH_WORD = 'county';
/** The time limit of the read, in place of the API's own. A common word is one statement. */
export const WARM_SEARCH_LIMIT_MS = 30_000;

export type SearchWarmUp = {
  /** Settles when the read has ended, however it ended; never rejects. */
  done: Promise<void>;
  /** Ends a read that still runs, so that closing the pool does not wait for it. */
  stop: () => Promise<void>;
};

/** Starts the read and returns at once. Logs its duration and outcome alone, and is not repeated. */
export function startSearchWarmUp(
  deps: { db: Db; log: Logger },
  limitMs: number = WARM_SEARCH_LIMIT_MS,
): SearchWarmUp {
  const startedAt = performance.now();
  let stopped = false;
  // The backend while it runs the read; null before and after, when it may serve a request.
  let backend: number | null = null;

  const read = async (): Promise<'done' | 'stopped'> =>
    deps.db.transaction(async (tx) => {
      const [row] = await tx.execute<{ pid: number }>(
        sql`select pg_backend_pid() as pid,
                   set_config('statement_timeout', ${String(limitMs)}, true)`,
        'objects',
      );
      if (stopped) {
        return 'stopped';
      }
      backend = row?.pid ?? null;
      try {
        await nameOffices(tx, WARM_SEARCH_WORD);
      } finally {
        backend = null;
      }
      return 'done';
    });

  const done = read()
    .catch(() => (stopped ? 'stopped' : 'failed'))
    .then((outcome) => {
      deps.log.info('search.warm_up', {
        outcome,
        durationMs: Math.round(performance.now() - startedAt),
      });
    });

  return {
    done,
    stop: async () => {
      stopped = true;
      if (backend !== null) {
        await deps.db
          .execute(sql`select pg_cancel_backend(${backend}::int)`)
          .catch(() => undefined);
      }
      await done;
    },
  };
}
