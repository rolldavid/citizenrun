import { legalHolds, recordSystemAdminAction } from '@citizenrun/db';
import { and, eq, sql } from 'drizzle-orm';
import { deletePrefix } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import { holdPrefix } from './hold-steps.ts';

// J-legal.destroy (D-281, D-075): the admin's destroy action, after a law-enforcement request or
// at expiry. The held objects are deleted, the snapshot and keys cleared; the row itself is kept.

/**
 * J-legal.destroy: a hold that is not active is left alone. Otherwise every object under
 * `holds/<hold id>/` in `legal` is deleted in batches of 1,000 (touching the job after each), then
 * one transaction marks the hold destroyed and writes its `legal_hold.destroy` audit row. Logs ids
 * and counts only.
 */
export const legalDestroyJob: JobDefinition<'legal.destroy'> = {
  name: 'legal.destroy',
  queue: QUEUE_OPTIONS['legal.destroy'].queue,
  work: QUEUE_OPTIONS['legal.destroy'].work,
  async handle(payload, ctx) {
    const legal = ctx.storage.legal;
    if (legal === null) {
      throw new Error('legal bucket not configured');
    }
    const { holdId, adminId } = payload;
    const [hold] = await ctx.db
      .select({ status: legalHolds.status })
      .from(legalHolds)
      .where(eq(legalHolds.id, holdId));
    if (hold?.status !== 'active') {
      ctx.log.info('legal.destroy.skipped', { holdId });
      return;
    }
    const objectCount = await deletePrefix(legal, holdPrefix(holdId), {
      signal: ctx.signal,
      afterBatch: () => ctx.touch(),
    });
    const now = ctx.now();
    await ctx.db.transaction(async (tx) => {
      const destroyed = await tx
        .update(legalHolds)
        .set({
          status: 'destroyed',
          destroyedAt: now,
          userSnapshot: null,
          objectKeys: sql`'{}'::text[]`,
        })
        .where(and(eq(legalHolds.id, holdId), eq(legalHolds.status, 'active')))
        .returning({ id: legalHolds.id });
      if (destroyed.length === 0) {
        return;
      }
      await recordSystemAdminAction(tx, {
        adminId,
        action: 'legal_hold.destroy',
        target: { type: 'legal_hold', id: holdId },
      });
    });
    ctx.log.info('legal.destroy.done', { holdId, objectCount });
  },
};
