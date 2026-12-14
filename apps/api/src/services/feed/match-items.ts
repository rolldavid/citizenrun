import type { Db, Tx } from '@citizenrun/db';
import { FeedSnapshotItemSchema, officeIdOfItemKey } from '@citizenrun/shared';
import type { FeedSnapshotItem } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

// E-FEED-02 steps 1 and 2, shared with E-FEED-03: an event names its item by snapshot and
// position (PC3C-36); only the viewer's own snapshots under 24 hours old are read. Another user's
// snapshot, an expired one and a key that is not the item's all fall out here, never as an error
// (R-151). Nothing here is logged: no snapshot id, position or key.

export type SnapshotItemRef = { snapshotId: string; position: number };

export type MatchedItem = {
  snapshotId: string;
  arm: 'rules' | 'model';
  modelVersion: string | null;
  position: number;
  item: FeedSnapshotItem;
};

const ArmSchema = z.enum(['rules', 'model']);

/** The map key of one `(snapshotId, position)` pair: `<snapshotId>:<position>`. */
export function snapshotItemRefKey(ref: SnapshotItemRef): string {
  return `${ref.snapshotId}:${String(ref.position)}`;
}

/** The viewer's stored items at the given positions, from snapshots under 24 hours old; keyed `<snapshotId>:<position>`. */
export async function loadSnapshotItems(
  tx: Tx | Db,
  viewerId: string,
  refs: readonly SnapshotItemRef[],
): Promise<Map<string, MatchedItem>> {
  const distinct = new Map<string, SnapshotItemRef>();
  for (const ref of refs) {
    distinct.set(snapshotItemRefKey(ref), { snapshotId: ref.snapshotId, position: ref.position });
  }
  const matched = new Map<string, MatchedItem>();
  if (distinct.size === 0) {
    return matched;
  }
  const pairs = [...distinct.values()];
  // index: feed_snapshots_pkey
  const rows = await tx.execute<{
    id: string;
    arm: string;
    model_version: string | null;
    position: number | string;
    item: unknown;
  }>(
    sql`select s.id, s.arm, s.model_version, r.position, s.items -> r.position as item
        from unnest(${sql.param(pairs.map((pair) => pair.snapshotId))}::uuid[],
                    ${sql.param(pairs.map((pair) => pair.position))}::int[])
             as r(snapshot_id, position)
        join feed_snapshots s on s.id = r.snapshot_id
        where s.user_id = ${viewerId}::uuid and s.created_at > now() - interval '24 hours'`,
    'objects',
  );
  for (const row of rows) {
    // A position past the end of the snapshot reads a null item.
    if (row.item === null || row.item === undefined) {
      continue;
    }
    const position = Number(row.position);
    // The item was validated when it was stored; a failure here is a fault, so it throws.
    const item = FeedSnapshotItemSchema.parse(row.item);
    matched.set(snapshotItemRefKey({ snapshotId: row.id, position }), {
      snapshotId: row.id,
      arm: ArmSchema.parse(row.arm),
      modelVersion: row.model_version,
      position,
      item,
    });
  }
  return matched;
}

/** Step 2: the key equals the item's, or names an office inside a carousel item. */
export function matchesItem(item: FeedSnapshotItem, itemKey: string): boolean {
  if (item.key === itemKey) {
    return true;
  }
  if (
    item.type === 'issue_spotlight' ||
    item.type === 'paid_offices' ||
    item.type === 'nationwide_story'
  ) {
    const officeId = officeIdOfItemKey(itemKey);
    return officeId !== null && item.ref.office_ids.includes(officeId);
  }
  return false;
}
