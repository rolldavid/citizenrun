import { performance } from 'node:perf_hooks';
import { createDb, createPool } from '@citizenrun/db';
import { VISITOR_PAGE_MAX } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { runSearch } from './search.ts';
import { synonymsFor } from './synonym-cache.ts';

// D-1102: the first search for a common word reads thousands of pages, which can pass the API's
// statement limit when the database holds none of them in memory. A few searches after the start,
// their answers dropped, load them.

/**
 * Words that many offices hold, each a visitor's search. Between them they read most of the pages
 * of the common words left out: of clerk, county, council member, commissioner and assessor among
 * others.
 */
export const WARM_SEARCHES = [
  'school board',
  'city council',
  'mayor',
  'judge',
  'sheriff',
  'treasurer',
  'senator',
  'president',
] as const;

export type WarmUpLimits = { eachMs: number; allMs: number };
/** The time limits of one search and of all of them, in place of the API's own. */
export const WARM_UP_LIMITS: WarmUpLimits = { eachMs: 30_000, allMs: 90_000 };
/** The name its connection has in the database. */
export const WARM_UP_APPLICATION = 'api-warm-up';

type Outcome = 'done' | 'failed' | 'stopped';

export type SearchWarmUp = {
  /** Settles when the read has ended, however it ended; never rejects. */
  done: Promise<void>;
  /** Ends a read that still runs, so that a stop does not wait for it. */
  stop: () => Promise<void>;
};

/**
 * Starts the searches, one after another on a connection of their own, and returns at once. The
 * first that fails or passes a limit ends the rest. One line says how it ended, how long it took
 * and how many searches were done; the read is not repeated.
 */
export function startSearchWarmUp(deps: Deps, limits: WarmUpLimits = WARM_UP_LIMITS): SearchWarmUp {
  const startedAt = performance.now();
  // Its own pool of one: a search's branches wait for each other here, not for a request's.
  const pool = createPool(deps.env.DATABASE_URL, {
    max: 1,
    statementTimeoutMs: limits.eachMs,
    jit: false,
    applicationName: WARM_UP_APPLICATION,
  });
  // A connection lost inside a transaction also raises an event, which nobody else listens to.
  pool.on('connect', (client) => {
    client.on('error', () => undefined);
  });
  const own: Deps = { ...deps, db: createDb(pool) };

  let end: (outcome: Outcome) => void = () => undefined;
  const ended = new Promise<Outcome>((resolve) => {
    end = resolve;
  });
  let timer: NodeJS.Timeout | undefined;
  let backend: number | null = null;
  let searches = 0;

  const limitNext = (): void => {
    clearTimeout(timer);
    const left = limits.allMs - (performance.now() - startedAt);
    timer = setTimeout(
      () => {
        end('failed');
      },
      Math.max(0, Math.min(limits.eachMs, left)),
    );
  };

  const read = async (): Promise<void> => {
    limitNext();
    const [row] = await own.db.execute<{ pid: number }>(
      sql`select pg_backend_pid() as pid`,
      'objects',
    );
    backend = row?.pid ?? null;
    for (const q of WARM_SEARCHES) {
      limitNext();
      await runSearch(
        {
          db: own.db,
          keyRing: own.keyRing,
          ctx: civicReadContextOf(own),
          synonyms: (now) => synonymsFor(own, own.db, now),
          rerank: own.searchRerankCache,
        },
        { viewerId: null, q, type: 'all', limit: VISITOR_PAGE_MAX, now: own.clock.now() },
      );
      searches += 1;
    }
  };

  read().then(
    () => {
      end('done');
    },
    () => {
      end('failed');
    },
  );

  const done = ended.then(async (outcome) => {
    clearTimeout(timer);
    // From here on the pool starts nothing; what still runs is cancelled below.
    pool.end().catch(() => undefined);
    if (outcome !== 'done' && backend !== null) {
      await deps.db.execute(sql`select pg_cancel_backend(${backend}::int)`).catch(() => undefined);
    }
    deps.logger.info('search.warm_up', {
      outcome,
      durationMs: Math.round(performance.now() - startedAt),
      searches,
    });
  });

  return {
    done,
    stop: async () => {
      end('stopped');
      await done;
    },
  };
}
