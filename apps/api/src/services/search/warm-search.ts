import { performance } from 'node:perf_hooks';
import { createDb, createPool } from '@citizenrun/db';
import { VISITOR_PAGE_MAX } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { sqlStateOf } from '../../lib/sql-state.ts';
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

/** How the read ended: every search done, some of them not, or stopped by the caller. */
type Outcome = 'done' | 'failed' | 'stopped';
/** How one search ended; `lost` is a database that cannot be reached or closed the connection. */
type SearchEnd = Outcome | 'lost';

export type SearchWarmUp = {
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

/** Runs one search on a connection of its own for at most `limitMs`, and drops its answer. */
async function readOne(
  deps: Deps,
  q: string,
  limitMs: number,
  stopped: Promise<SearchEnd>,
): Promise<SearchEnd> {
  // Its own pool of one: a search's branches wait for each other here, not for a request's.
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
  const search = async (): Promise<void> => {
    const [row] = await own.db.execute<{ pid: number }>(
      sql`select pg_backend_pid() as pid`,
      'objects',
    );
    backend.pid = row?.pid ?? null;
    await runSearch(
      {
        db: own.db,
        keyRing: own.keyRing,
        ctx: civicReadContextOf(own),
        synonyms: (now) => synonymsFor(own, own.db, now),
        rerank: own.searchRerankCache,
      },
      { viewerId: null, q, type: 'all', limit: VISITOR_PAGE_MAX, now: deps.clock.now() },
    );
  };
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<SearchEnd>((resolve) => {
    timer = setTimeout(() => {
      resolve('failed');
    }, limitMs);
  });
  const ended = await Promise.race([
    search().then(
      (): SearchEnd => 'done',
      (error: unknown): SearchEnd => (isStatementFailure(error) ? 'failed' : 'lost'),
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

/**
 * Starts the searches, one after another on a connection of their own, and returns at once. One that
 * fails or passes its limit is given up and the next one runs; the limit of all, a lost connection
 * and a stop end the rest. One line says how it ended, how long it took and how many searches were
 * done; the read is not repeated.
 */
export function startSearchWarmUp(deps: Deps, limits: WarmUpLimits = WARM_UP_LIMITS): SearchWarmUp {
  const startedAt = performance.now();
  let stop: () => void = () => undefined;
  const stopped = new Promise<SearchEnd>((resolve) => {
    stop = () => {
      resolve('stopped');
    };
  });

  const read = async (): Promise<{ outcome: Outcome; searches: number }> => {
    let searches = 0;
    for (const q of WARM_SEARCHES) {
      const left = Math.ceil(limits.allMs - (performance.now() - startedAt));
      if (left <= 0) {
        break;
      }
      const ended = await readOne(deps, q, Math.min(limits.eachMs, left), stopped);
      if (ended === 'stopped') {
        return { outcome: 'stopped', searches };
      }
      if (ended === 'lost') {
        break;
      }
      searches += ended === 'done' ? 1 : 0;
    }
    return { outcome: searches === WARM_SEARCHES.length ? 'done' : 'failed', searches };
  };

  const done = read().then(({ outcome, searches }) => {
    deps.logger.info('search.warm_up', {
      outcome,
      durationMs: Math.round(performance.now() - startedAt),
      searches,
    });
  });

  return {
    done,
    stop: async () => {
      stop();
      await done;
    },
  };
}
