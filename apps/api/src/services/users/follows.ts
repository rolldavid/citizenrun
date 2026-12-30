import { follows, users, visibleUser } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { FollowUserResponse, UnfollowUserResponse } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { checkDailyLimit, countInTurn } from '../limits/daily-limits.ts';
import { followerCount } from './profile.ts';
import { ownedPersonId } from './resolve-user.ts';

// E-USR-05 and E-USR-06: user follows, idempotent by the follows primary key. A new follow raises
// the `follow` notification; an unfollow ends the follow of the user and of the person they own
// (PC3C-38). It has nothing to do with a chat: only a follow of the person adds the discussion of the
// page the user owns.

const t = alias(users, 't');

/** E-USR-05: follows the user; a follow that exists answers the current state without counting. */
export async function followUser(
  deps: Deps,
  viewer: Viewer,
  targetId: string,
  now: Date,
): Promise<FollowUserResponse> {
  if (targetId === viewer.userId) {
    throw new ApiError('cannot_follow_self');
  }
  // index: users_pkey
  const [target] = await deps.db
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.id, targetId), visibleUser(viewer.userId, t)));
  if (target === undefined) {
    throw new ApiError('not_found');
  }
  await deps.db.transaction(async (tx) => {
    // The same follow, sent twice, counts once.
    await countInTurn(tx, viewer.userId);
    // index: follows_pkey
    const [existing] = await tx
      .select({ followerId: follows.followerId })
      .from(follows)
      .where(
        and(
          eq(follows.followerId, viewer.userId),
          eq(follows.targetType, 'user'),
          eq(follows.targetId, targetId),
        ),
      );
    if (existing !== undefined) {
      return;
    }
    const allowed = await checkDailyLimit(tx, 'follows', viewer, now);
    if (!allowed.ok) {
      throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
    }
    const inserted = await tx
      .insert(follows)
      .values({ followerId: viewer.userId, targetType: 'user', targetId, createdAt: now })
      .onConflictDoNothing()
      .returning({ followerId: follows.followerId });
    if (inserted.length > 0) {
      await enqueueOf(deps)(
        'notify.event',
        { event: 'follow', followerId: viewer.userId, targetType: 'user', targetId },
        { tx },
      );
    }
  });
  return { following: true, followerCount: await followerCount(deps.db, targetId) };
}

/** E-USR-06: ends the follow of the user and of the person they own; any status may be unfollowed. */
export async function unfollowUser(
  deps: Deps,
  viewer: Viewer,
  targetId: string,
): Promise<UnfollowUserResponse> {
  // index: users_pkey
  const [target] = await deps.db.select({ id: users.id }).from(users).where(eq(users.id, targetId));
  if (target === undefined) {
    throw new ApiError('not_found');
  }
  const personId = await ownedPersonId(deps.db, targetId);
  // index: follows_pkey
  await deps.db.execute(
    sql`delete from follows
        where follower_id = ${viewer.userId}::uuid
          and ((target_type = 'user' and target_id = ${targetId}::uuid)
            or (target_type = 'person' and target_id = ${personId}::uuid))`,
  );
  return { following: false, followerCount: await followerCount(deps.db, targetId) };
}
