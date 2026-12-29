import { expireJoinIntents, sweepJoinIntents, tellAdded } from '@citizenrun/db';
import type { SweepCounts } from '@citizenrun/db';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

/** A run ends after this long, before the next one is due. */
export const SWEEP_MAX_MS = 50_000;

/**
 * Joins the followers whose join did not happen with their follow. One subject to a transaction; it
 * stops when nothing is due, when its time is over or while joining is paused. A join that has waited
 * for a week is given up, paused or not. Logs numbers only.
 */
export const roomsSweepJoins: JobDefinition<'rooms.sweep-joins'> = {
  name: 'rooms.sweep-joins',
  queue: QUEUE_OPTIONS['rooms.sweep-joins'].queue,
  work: QUEUE_OPTIONS['rooms.sweep-joins'].work,
  async handle(_payload, ctx) {
    const until = ctx.now().getTime() + SWEEP_MAX_MS;
    const total: SweepCounts = { joined: 0, settled: 0, waiting: 0, expired: 0 };
    total.expired = await expireJoinIntents(ctx.db, ctx.now());
    // Asked before each subject, so a run that has begun ends too when joining is paused.
    let open = await ctx.flags.isOn('room_joins_open');
    while (open && !ctx.signal.aborted && ctx.now().getTime() < until) {
      const counts = await sweepJoinIntents(ctx.db, ctx.now());
      if (counts === null) {
        break;
      }
      total.joined += counts.joined;
      total.settled += counts.settled;
      total.waiting += counts.waiting;
      // After the join: hundreds of notices inside it would keep everybody else at the door.
      for (const one of counts.added) {
        await tellAdded(ctx.enqueue, one);
      }
      await ctx.touch();
      open = await ctx.flags.isOn('room_joins_open');
    }
    if (Object.values(total).some((count) => count > 0)) {
      ctx.log.info('rooms.sweep_joins.done', { ...total, open });
    }
  },
};
