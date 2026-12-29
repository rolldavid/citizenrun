import { legalHolds, notifyCounterparts, uploads } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { eq, inArray } from 'drizzle-orm';
import { listKeys } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import {
  buildMessageSnapshot,
  buildUserSnapshot,
  collectHoldObjects,
  collectMessageObjects,
  copyAndVerify,
  holdPrefix,
  markOriginalHeld,
  recordHold,
  removeHeldMessage,
  removeHeldRoomMessage,
  removeHoldTarget,
} from './hold-steps.ts';
import type { HeldMessage, HoldItem, HoldRemoval } from './hold-steps.ts';

// J-legal.hold (D-281): material preserved under a legal duty. The item leaves every surface
// first, in its own transaction, so it is gone even while the copy takes minutes; each object is
// copied into `legal` and verified before it leaves `media`; the hold row, the silent suspension,
// the audit row and the jobs follow in one transaction. A message is read unmasked and removed
// through the message-body module, and its text reaches the snapshot and nothing else. Nothing
// waits for the owner's NCMEC registration or a hash-matching service (D-415 row 11).

export const LEGAL_HOLD_DAYS = 365; // D-075

// The upload id of each original among the keys, by key.
async function originalsByKey(db: Db, uploadIds: readonly string[]): Promise<Map<string, string>> {
  if (uploadIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({ id: uploads.id, key: uploads.key })
    .from(uploads)
    .where(inArray(uploads.id, [...uploadIds]));
  return new Map(rows.map((row) => [row.key, row.id]));
}

// The uploads whose originals an earlier attempt already moved into the hold.
async function heldUploadIds(db: Db, originalKeys: readonly string[]): Promise<string[]> {
  if (originalKeys.length === 0) {
    return [];
  }
  const rows = await db
    .select({ id: uploads.id })
    .from(uploads)
    .where(inArray(uploads.key, [...originalKeys]));
  return rows.map((row) => row.id);
}

/**
 * J-legal.hold: without the `legal` bucket it throws before touching anything; a hold row that
 * exists means done. Otherwise step 2 removes the item, step 3 collects its objects, step 4 copies
 * and verifies each (one at a time, touching the job after each), step 5 snapshots the account and
 * step 6 writes the hold. Logs ids and counts only, never a key or a message's text.
 */
export const legalHoldJob: JobDefinition<'legal.hold'> = {
  name: 'legal.hold',
  queue: QUEUE_OPTIONS['legal.hold'].queue,
  work: QUEUE_OPTIONS['legal.hold'].work,
  async handle(payload, ctx) {
    const legal = ctx.storage.legal;
    if (legal === null) {
      throw new Error('legal bucket not configured');
    }
    const { holdId } = payload;
    // Step 1.
    const [existing] = await ctx.db
      .select({ id: legalHolds.id })
      .from(legalHolds)
      .where(eq(legalHolds.id, holdId));
    if (existing !== undefined) {
      ctx.log.info('legal.hold.exists', { holdId });
      return;
    }
    const target: HoldItem = { type: payload.targetType, id: payload.targetId };
    const now = ctx.now();

    // Step 2: before any copy. A message is read before its removal, so its text survives it.
    let removal: HoldRemoval;
    let message: HeldMessage | null = null;
    if (target.type === 'message' || target.type === 'room_message') {
      const removed = await ctx.db.transaction((tx) =>
        target.type === 'message'
          ? removeHeldMessage(tx, target.id)
          : removeHeldRoomMessage(tx, target.id, now),
      );
      removal = removed.removal;
      message = removed.message;
    } else {
      removal = await ctx.db.transaction((tx) => removeHoldTarget(tx, target, now));
    }

    // Steps 3 and 4.
    const collected =
      target.type === 'message' || target.type === 'room_message'
        ? await collectMessageObjects(ctx, holdId, message)
        : await collectHoldObjects(ctx.db, ctx.storage.media, target);
    const originals = await originalsByKey(ctx.db, collected.uploadIds);
    for (const key of collected.keys) {
      const result = await copyAndVerify(ctx, holdId, key);
      const uploadId = originals.get(key);
      if (uploadId !== undefined && result !== 'missing') {
        await markOriginalHeld(ctx.db, uploadId, now);
      }
      await ctx.touch();
    }
    // The hold's keys as `legal` holds them, so a retry after a partial copy still names every
    // object an earlier attempt moved.
    const prefix = holdPrefix(holdId);
    const objectKeys: string[] = [];
    for await (const item of listKeys(legal, prefix, ctx.signal)) {
      objectKeys.push(item.key);
    }
    objectKeys.sort();

    // Step 5.
    const moved = await heldUploadIds(
      ctx.db,
      objectKeys.map((key) => key.slice(prefix.length)),
    );
    const uploadIds = [...new Set([...collected.uploadIds, ...moved])];
    const snapshot =
      target.type === 'message' || target.type === 'room_message'
        ? await buildMessageSnapshot(ctx.db, removal.userId, uploadIds, message)
        : await buildUserSnapshot(ctx.db, removal.userId, uploadIds, target);

    // Step 6. The account it suspends hides its conversations, so their other members refetch
    // their counts in the same transaction (E-12, D-467); the account itself is told nothing.
    await ctx.db.transaction(async (tx) => {
      const { suspendedUserId } = await recordHold(tx, ctx.enqueue, {
        payload,
        target,
        removal,
        snapshot,
        objectKeys,
        days: LEGAL_HOLD_DAYS,
        now,
      });
      if (suspendedUserId !== null) {
        await notifyCounterparts(tx, suspendedUserId, ctx.enqueue);
      }
    });

    // Step 7.
    ctx.log.info('legal.hold.done', { holdId, objectCount: objectKeys.length });
  },
};
