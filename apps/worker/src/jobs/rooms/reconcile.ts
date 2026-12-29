import { reconcileSeats } from '@citizenrun/db';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

/**
 * Compares the number of people each room counts with its memberships, every night, and sets a wrong
 * one right. More than none is worth a look: only an account that a version without rooms deleted
 * should leave one.
 */
export const roomsReconcile: JobDefinition<'rooms.reconcile'> = {
  name: 'rooms.reconcile',
  queue: QUEUE_OPTIONS['rooms.reconcile'].queue,
  work: QUEUE_OPTIONS['rooms.reconcile'].work,
  async handle(_payload, ctx) {
    const repaired = await reconcileSeats(ctx.db, ctx.signal);
    ctx.log.info('rooms.reconcile.done', { repaired });
  },
};
