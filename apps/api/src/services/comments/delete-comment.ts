import { eraseComment, feedOpen, ownComment, posts, visibleComment } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { c, cu } from './comment-view.ts';

// E-CMT-03: the comment's author or the post's author deletes a comment and its replies;
// the counters fall by the live rows deleted, the ranked counter by those that pass the ranked
// test against their authors.

/** E-CMT-03: deletes the comment and its replies; 404 when the viewer may not see it, 403 when they may but wrote neither. */
export async function deleteComment(
  deps: Deps,
  viewer: { userId: string },
  commentId: string,
): Promise<void> {
  const viewerId = viewer.userId;
  // index: comments primary key; posts primary key
  const [row] = await deps.db
    .select({
      id: c.id,
      postId: c.postId,
      authorId: c.authorId,
      postAuthorId: posts.authorId,
      visible: sql<boolean>`${visibleComment(viewerId, c, cu)}`,
      own: sql<boolean>`${ownComment(viewerId, c)}`,
    })
    .from(c)
    .innerJoin(cu, eq(cu.id, c.authorId))
    .innerJoin(posts, eq(posts.id, c.postId))
    .where(eq(c.id, commentId));
  if (row === undefined) {
    throw new ApiError('not_found');
  }
  if (row.authorId === viewerId) {
    if (!row.own) {
      throw new ApiError('not_found');
    }
  } else if (row.postAuthorId !== viewerId) {
    // Without the feed nobody but the two authors is told that a comment is there.
    throw new ApiError(feedOpen() && row.visible ? 'forbidden' : 'not_found');
  }

  await eraseComment(deps.db, row);
}
