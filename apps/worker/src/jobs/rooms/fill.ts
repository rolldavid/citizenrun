import { RoomMovedError, fillStep, stopFill } from '@citizenrun/db';
import type { FillStep } from '@citizenrun/db';
import type { JobContext } from '../../context.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

/** Follows handled by one run of the job, and the steps it may take for them. */
export const FILL_BATCH_FOLLOWS = 500;
const FILL_BATCH_STEPS = 200;
/** The rest between two runs, for the live app. */
const PAUSE_SECONDS = 1;
/** A load can join or part a person while a step looks at them; the step is then done again. */
const TRIES = 3;

async function step(ctx: JobContext): Promise<FillStep> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fillStep(ctx.db, ctx.now());
    } catch (error) {
      if (!(error instanceof RoomMovedError) || attempt === TRIES) {
        throw error;
      }
    }
  }
}

/**
 * Adds the people whose follows are older than the discussions, a batch at a time, and queues itself
 * again until the run has ended or was stopped. Joining switched off stops it as a pause does; a dry
 * run, which adds nobody, goes on. Logs numbers only.
 */
export const roomsFill: JobDefinition<'rooms.fill'> = {
  name: 'rooms.fill',
  queue: QUEUE_OPTIONS['rooms.fill'].queue,
  work: QUEUE_OPTIONS['rooms.fill'].work,
  async handle(_payload, ctx) {
    if (
      !(await ctx.flags.isOn('room_joins_open')) &&
      (await stopFill(ctx.db, { status: 'paused', now: ctx.now(), mode: 'run' })) !== null
    ) {
      ctx.log.info('rooms.fill.paused', { reason: 'joins_closed' });
      return;
    }
    let follows = 0;
    let state: FillStep['state'] = 'more';
    try {
      for (let n = 0; n < FILL_BATCH_STEPS && follows < FILL_BATCH_FOLLOWS; n += 1) {
        ctx.signal.throwIfAborted();
        const done = await step(ctx);
        follows += done.follows;
        state = done.state;
        if (state !== 'more') {
          break;
        }
      }
    } catch (error) {
      if (ctx.job.isFinalAttempt && !ctx.signal.aborted) {
        await stopFill(ctx.db, { status: 'failed', now: ctx.now() });
      }
      throw error;
    }
    if (state === 'more') {
      await ctx.enqueue('rooms.fill', {}, { startAfter: PAUSE_SECONDS });
    }
    if (state !== 'idle') {
      ctx.log.info('rooms.fill.done', { follows, more: state === 'more' });
    }
  },
};
