import { performance } from 'node:perf_hooks';
import type { Deps } from '../../deps.ts';
import { warmRead } from '../../lib/warm-read.ts';
import type { WarmReadEnd, WarmUp } from '../../lib/warm-read.ts';
import { exploreFirstSource } from '../../web/public-pages/explore-first.ts';

// Explore's first page is the first thing most visitors open. A database that holds none of it in
// memory can need longer for it than a visitor's statement may take, so each API process reads it
// once at its start, before it takes requests. The offices of GET /v1/landing stand on no page: they
// are read when an app asks for them.

/** The limit of the read, in place of the API's own. */
export const LANDING_WARM_UP_MS = 30_000;
/** How long the start waits for it. The read goes on after that; a health check has a minute. */
export const LANDING_START_WAIT_MS = 10_000;

/** Settles with `done`, or after `ms`. */
export async function waitAtMost(done: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  await Promise.race([done, limit]);
  clearTimeout(timer);
}

/**
 * Reads the list the server writes into Explore's first page on a connection of its own and keeps it
 * for `deps`, which must be the object the app was made with. After a failure the first visit reads it.
 * One line says how it ended.
 */
export function startLandingWarmUp(deps: Deps, limitMs: number = LANDING_WARM_UP_MS): WarmUp {
  const startedAt = performance.now();
  let stop: () => void = () => undefined;
  const stopped = new Promise<WarmReadEnd>((resolve) => {
    stop = () => {
      resolve('stopped');
    };
  });
  const done = warmRead(deps, limitMs, stopped, (own) =>
    exploreFirstSource(deps, deps.env).fill(own, deps.clock.now()),
  ).then((ended) => {
    deps.logger.info('explore.landing_warm_up', {
      outcome: ended === 'lost' ? 'failed' : ended,
      durationMs: Math.round(performance.now() - startedAt),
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
