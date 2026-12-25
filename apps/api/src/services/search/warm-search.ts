import { performance } from 'node:perf_hooks';
import { VISITOR_PAGE_MAX } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { warmRead } from '../../lib/warm-read.ts';
import type { WarmReadEnd, WarmUp, WarmUpOutcome } from '../../lib/warm-read.ts';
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
/** One visitor's search, its answer dropped. */
async function searchOnce(own: Deps, q: string): Promise<void> {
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
}

/**
 * Starts the searches, one after another on a connection of their own, and returns at once. One that
 * fails or passes its limit is given up and the next one runs; the limit of all, a lost connection
 * and a stop end the rest. One line says how it ended, how long it took and how many searches were
 * done; the read is not repeated.
 */
export function startSearchWarmUp(deps: Deps, limits: WarmUpLimits = WARM_UP_LIMITS): WarmUp {
  const startedAt = performance.now();
  let stop: () => void = () => undefined;
  const stopped = new Promise<WarmReadEnd>((resolve) => {
    stop = () => {
      resolve('stopped');
    };
  });

  const read = async (): Promise<{ outcome: WarmUpOutcome; searches: number }> => {
    let searches = 0;
    for (const q of WARM_SEARCHES) {
      const left = Math.ceil(limits.allMs - (performance.now() - startedAt));
      if (left <= 0) {
        break;
      }
      const ended = await warmRead(deps, Math.min(limits.eachMs, left), stopped, (own) =>
        searchOnce(own, q),
      );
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
