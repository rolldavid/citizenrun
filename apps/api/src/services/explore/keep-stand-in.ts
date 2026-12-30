import type { Deps } from '../../deps.ts';
import { warmRead } from '../../lib/warm-read.ts';
import type { WarmReadEnd } from '../../lib/warm-read.ts';
import { visitorOpening } from './explore-grid.ts';
import { keepStandIn } from './stand-in.ts';

/** How often the stand-in for Explore's first page is read again. */
export const STAND_IN_REFRESH_MS = 600_000;
/** The limit of one read, in place of the API's own: nobody waits for it. */
export const STAND_IN_READ_MS = 30_000;

export type StandInKeeper = {
  /** Reads it now, unless a read is under way; never rejects. */
  refresh(): Promise<void>;
  /** Ends the reads, the one under way included. */
  stop(): Promise<void>;
};

/** Reads the stand-in for `deps`, the object the app was made with, now and every ten minutes. */
export function startStandInKeeper(deps: Deps): StandInKeeper {
  let stop: () => void = () => undefined;
  const stopped = new Promise<WarmReadEnd>((resolve) => {
    stop = () => {
      resolve('stopped');
    };
  });
  let reading: Promise<void> | null = null;
  const refresh = (): Promise<void> => {
    reading ??= warmRead(deps, STAND_IN_READ_MS, stopped, async (own) => {
      const now = deps.clock.now();
      keepStandIn(deps, await visitorOpening(own, now), now);
    })
      .then((outcome) => {
        // The one kept before stays.
        if (outcome === 'failed' || outcome === 'lost') {
          deps.logger.warn('explore.stand_in_failed', { outcome });
        }
      })
      .finally(() => {
        reading = null;
      });
    return reading;
  };
  void refresh();
  const timer = setInterval(() => {
    void refresh();
  }, STAND_IN_REFRESH_MS);
  timer.unref();
  return {
    refresh,
    async stop() {
      clearInterval(timer);
      stop();
      await reading;
    },
  };
}
