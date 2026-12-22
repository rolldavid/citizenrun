import { blocks, users } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type {
  BlockUserResponse,
  BlockedUserView,
  ListMyBlocksQuery,
  Page,
  UnblockUserResponse,
} from '@citizenrun/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import type { Viewer } from '../../middleware/session.ts';
import { applyBlockToConversations } from '../messages/block.ts';
import { applyBlockCleanup } from './block-cleanup.ts';
import { loadUserSummaries } from './user-summary.ts';

// E-USR-07 to E-USR-09. A block answers the same whether or not the other side blocked first
// (PC3C-39). The viewer's own blocked-accounts list is the one list without the block rule: it
// lists whom the viewer blocked, and never who blocked the viewer.

/** The statuses a user may be blocked in, and listed in the viewer's blocks with. */
const BLOCKABLE = ['active', 'suspended'] as const;

/** The cursor of E-USR-09: the last blocked user's id. */
export const BlocksCursorSchema = z.object({ id: z.uuid() });

/** E-USR-07: blocks the user and removes what the pair shared (L-block-cleanup). */
export async function blockUser(
  deps: Deps,
  viewer: Viewer,
  targetId: string,
  now: Date,
): Promise<BlockUserResponse> {
  if (targetId === viewer.userId) {
    throw new ApiError('cannot_block_self');
  }
  // A deleting user cannot be blocked.
  // index: users_pkey
  const [target] = await deps.db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, targetId), inArray(users.status, BLOCKABLE)));
  if (target === undefined) {
    throw new ApiError('not_found');
  }
  await deps.db.transaction(async (tx) => {
    // index: blocks_pkey
    await tx
      .insert(blocks)
      .values({ blockerId: viewer.userId, blockedId: targetId, createdAt: now })
      .onConflictDoNothing();
    // A repeat runs the clean-up again, which is harmless.
    await applyBlockCleanup(tx, { a: viewer.userId, b: targetId });
  });
  return { blocked: true };
}

/** E-USR-08: removes the viewer's block and refreshes both badges; any status may be unblocked, and nothing removed comes back. */
export async function unblockUser(
  deps: Deps,
  viewer: Viewer,
  targetId: string,
): Promise<UnblockUserResponse> {
  // index: users_pkey
  const [target] = await deps.db.select({ id: users.id }).from(users).where(eq(users.id, targetId));
  if (target === undefined) {
    throw new ApiError('not_found');
  }
  await deps.db.transaction(async (tx) => {
    // index: blocks_pkey
    const removed = await tx.execute<{ one: number }>(
      sql`delete from blocks where blocker_id = ${viewer.userId}::uuid and blocked_id = ${targetId}::uuid
          returning 1 as one`,
      'objects',
    );
    // A repeat that deletes nothing sends nothing.
    if (removed.length > 0) {
      await applyBlockToConversations(tx, {
        blockerId: viewer.userId,
        blockedId: targetId,
        kind: 'unblock',
      });
    }
  });
  return { blocked: false };
}

type BlockRow = { blockedId: string; blockedAt: string };

/** E-USR-09: the users the viewer blocked, active or suspended, by id. */
export async function listMyBlocks(
  deps: Deps,
  viewer: Viewer,
  query: ListMyBlocksQuery,
  now: Date,
): Promise<Page<BlockedUserView>> {
  const cursor = query.cursor === undefined ? null : decodeCursor(BlocksCursorSchema, query.cursor);
  const after = cursor?.id ?? null;
  // index: blocks primary key (blocker prefix)
  const rows = await deps.db.execute<BlockRow>(
    sql`select b.blocked_id as "blockedId",
               to_char(b.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "blockedAt"
        from blocks b join users u on u.id = b.blocked_id
        where b.blocker_id = ${viewer.userId}::uuid and u.status in ('active', 'suspended')
          and (${after}::uuid is null or b.blocked_id > ${after}::uuid)
        order by b.blocked_id
        limit ${query.limit + 1}`,
    'objects',
  );
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > query.limit && last !== undefined
      ? encodeCursor(BlocksCursorSchema, { id: last.blockedId })
      : null;
  const summaries = await loadUserSummaries(
    deps.db,
    viewer.userId,
    page.map((row) => row.blockedId),
    { media: deps.storage.media, now },
  );
  const items = page.flatMap((row): BlockedUserView[] => {
    const summary = summaries.get(row.blockedId);
    // The block ended any follow between the pair.
    return summary === undefined
      ? []
      : [{ user: { ...summary, viewer: { following: false } }, blockedAt: row.blockedAt }];
  });
  return { items, nextCursor };
}
