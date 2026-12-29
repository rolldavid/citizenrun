import { feedOpen, likes, ownPost, posts, users, visiblePost } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { LikePostResponse, UnlikePostResponse } from '@citizenrun/shared';
import { and, eq, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { checkDailyLimit } from '../limits/daily-limits.ts';
import { requireFeedOpen } from '../moderation/switches.ts';
import { rankedDelta } from '../limits/ranked.ts';

// E-POST-04 and E-POST-05 (INV-30): a like is stored once per user and effective post (the
// original of a repost). The plain counter moves by exactly 1 per row, and the ranked one by
// the ranked test of the like's stored created_at, in the statement that writes the row.

// The original of a repost, read with the post.
const original = alias(posts, 'lk_original');

type Effective = { id: string; authorId: string };

/** The effective post of `postId` when `admit` holds for it, else 404. */
async function effectivePost(db: Db, postId: string, admit: SQL | undefined): Promise<Effective> {
  // index: posts primary key
  const [row] = await db
    .select({
      repostOf: posts.repostOf,
      authorId: posts.authorId,
      originalAuthorId: original.authorId,
    })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .leftJoin(original, eq(original.id, posts.repostOf))
    .where(and(eq(posts.id, postId), admit));
  if (row === undefined) {
    throw new ApiError('not_found');
  }
  if (row.repostOf === null) {
    return { id: postId, authorId: row.authorId };
  }
  if (row.originalAuthorId === null) {
    throw new ApiError('not_found');
  }
  return { id: row.repostOf, authorId: row.originalAuthorId };
}

async function likeCountOf(db: Db | Tx, effectiveId: string): Promise<number> {
  // index: posts primary key
  const [row] = await db.execute<{ like_count: number }>(
    sql`select like_count from posts where id = ${effectiveId}`,
    'objects',
  );
  if (row === undefined) {
    throw new ApiError('not_found');
  }
  return row.like_count;
}

/** E-POST-04. */
export async function likePost(
  deps: Deps,
  viewer: Viewer,
  postId: string,
): Promise<LikePostResponse> {
  requireFeedOpen('posting_paused');
  const viewerId = viewer.userId;
  const now = deps.clock.now();
  const effective = await effectivePost(deps.db, postId, visiblePost(viewerId, posts, users));
  // index: likes primary key
  const [existing] = await deps.db
    .select({ postId: likes.postId })
    .from(likes)
    .where(and(eq(likes.userId, viewerId), eq(likes.postId, effective.id)));
  if (existing !== undefined) {
    return { liked: true, likeCount: await likeCountOf(deps.db, effective.id) };
  }
  const allowed = await checkDailyLimit(deps.db, 'likes', viewer, now);
  if (!allowed.ok) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
  }
  const likeCount = await deps.db.transaction(async (tx) => {
    // index: likes primary key; posts primary key
    const [moved] = await tx.execute<{ like_count: number }>(
      sql`with i as (insert into likes (user_id, post_id, created_at)
                     values (${viewerId}, ${effective.id}, ${now.toISOString()}::timestamptz)
                     on conflict do nothing returning created_at)
          update posts p set like_count = p.like_count + 1,
                 ranked_like_count = p.ranked_like_count + ${rankedDelta(sql`i.created_at`, sql`u.created_at`)}
          from i, users u
          where p.id = ${effective.id} and u.id = ${viewerId}
          returning p.like_count`,
      'objects',
    );
    if (moved === undefined) {
      // Another request stored the like first.
      return likeCountOf(tx, effective.id);
    }
    if (effective.authorId !== viewerId) {
      await enqueueOf(deps)(
        'notify.event',
        { event: 'like', postId: effective.id, actorId: viewerId },
        { tx },
      );
    }
    return moved.like_count;
  });
  return { liked: true, likeCount };
}

/** The viewer likes the post, or the original of a repost. */
function likedBy(viewerId: string): SQL {
  // index: likes primary key
  return sql`exists (select 1 from ${likes} lk_own
    where lk_own.user_id = ${viewerId} and lk_own.post_id = coalesce(${posts.repostOf}, ${posts.id}))`;
}

/** E-POST-05. Without the feed only a post the viewer likes, or their own, is there to take a like from. */
export async function unlikePost(
  deps: Deps,
  viewer: Viewer,
  postId: string,
): Promise<UnlikePostResponse> {
  const viewerId = viewer.userId;
  const effective = await effectivePost(
    deps.db,
    postId,
    or(
      and(visiblePost(viewerId, posts, users), feedOpen() ? undefined : likedBy(viewerId)),
      ownPost(viewerId, posts),
    ),
  );
  const likeCount = await deps.db.transaction(async (tx) => {
    // The take-away runs the ranked test on the like's stored created_at, as the add did.
    // index: likes primary key; posts primary key
    const [moved] = await tx.execute<{ like_count: number }>(
      sql`with d as (delete from likes where user_id = ${viewerId} and post_id = ${effective.id}
                     returning created_at)
          update posts p set like_count = p.like_count - 1,
                 ranked_like_count = p.ranked_like_count - ${rankedDelta(sql`d.created_at`, sql`u.created_at`)}
          from d, users u
          where p.id = ${effective.id} and u.id = ${viewerId}
          returning p.like_count`,
      'objects',
    );
    return moved === undefined ? likeCountOf(tx, effective.id) : moved.like_count;
  });
  return { liked: false, likeCount };
}
