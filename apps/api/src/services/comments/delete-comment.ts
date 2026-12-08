import { ownComment, posts, visibleComment } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { rankedDelta } from '../limits/ranked.ts';
import { c, cu } from './comment-view.ts';

// E-CMT-03: the comment's author or the post's author deletes a comment and its replies (R-138);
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
    throw new ApiError(row.visible ? 'forbidden' : 'not_found');
  }

  // index: comments primary key; comments_parent
  await deps.db.execute(
    sql`with del as (
          delete from comments where id = ${row.id} or parent_id = ${row.id}
          returning status, author_id, created_at
        ),
        s as (
          select count(*) filter (where d.status = 'live')::int as live,
                 coalesce(sum(${rankedDelta(sql`d.created_at`, sql`u.created_at`)})
                   filter (where d.status = 'live'), 0)::int as ranked
          from del d join users u on u.id = d.author_id
        )
        update posts p
        set comment_count = p.comment_count - s.live,
            ranked_comment_count = p.ranked_comment_count - s.ranked
        from s
        where p.id = ${row.postId} and s.live > 0`,
  );
}
