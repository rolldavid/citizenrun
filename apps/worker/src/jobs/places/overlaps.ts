import { prepareOverlapRuns, recomputeOverlaps, selectDueOverlaps } from '@citizenrun/db';
import type { JobContext } from '../../context.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

// J-places.overlaps (D-1087): keeps, for every county, city and township, the districts its
// residents can be in. A load that changes no boundary leaves nothing due. It reads and writes
// geometry tables only, one district per transaction, so a stop loses at most one district's work.

export type OverlapsOptions = {
  /** Districts read as due at a time. */
  batchSize: number;
  /** A run stops after this long and queues the next. */
  budgetMs: number;
  /** More changed districts than this and the places are worked out again as a whole. */
  resetAbove: number;
};

const DEFAULTS: OverlapsOptions = { batchSize: 200, budgetMs: 30 * 60_000, resetAbove: 3000 };
const TOUCH_EVERY = 10;

/** Works through what is due until nothing is left or the time is up; returns the count and whether more is due. */
async function work(
  ctx: JobContext,
  options: OverlapsOptions,
): Promise<{ done: number; more: boolean }> {
  const started = performance.now();
  let done = 0;
  for (;;) {
    const due = await selectDueOverlaps(ctx.db, options.batchSize);
    if (due.length === 0) {
      return { done, more: false };
    }
    for (const district of due) {
      if (ctx.signal.aborted) {
        throw new RetryableJobError('shutdown');
      }
      if (performance.now() - started > options.budgetMs) {
        return { done, more: true };
      }
      await ctx.db.transaction((tx) => recomputeOverlaps(tx, district));
      done += 1;
      if (done % TOUCH_EVERY === 0) {
        await ctx.touch();
      }
    }
  }
}

/** A J-places.overlaps definition (tests pass a smaller batch and budget). */
export function createPlacesOverlapsJob(
  options: Partial<OverlapsOptions> = {},
): JobDefinition<'places.overlaps'> {
  const settings = { ...DEFAULTS, ...options };
  return {
    name: 'places.overlaps',
    queue: QUEUE_OPTIONS['places.overlaps'].queue,
    work: QUEUE_OPTIONS['places.overlaps'].work,
    async handle(_payload, ctx) {
      const started = performance.now();
      await prepareOverlapRuns(ctx.db, settings.resetAbove);
      await ctx.touch();
      const { done, more } = await work(ctx, settings);
      if (more) {
        await ctx.enqueue('places.overlaps', {});
      }
      ctx.log.info('places.overlaps.done', {
        districts: done,
        more,
        durationMs: Math.round(performance.now() - started),
      });
    },
  };
}

export const placesOverlapsJob: JobDefinition<'places.overlaps'> = createPlacesOverlapsJob();
