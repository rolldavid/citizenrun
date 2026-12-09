import { postMedia, posts, users, visiblePost } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { rankedDelta } from '../limits/ranked.ts';

// E-POST-03 (PC3C-44): the author deletes a post. Media rows, tags, likes, comments and the
// reposts of it cascade; the objects are J-uploads.cleanup's to delete, never the API's.
// Reports about the post stay.

/** E-POST-03. */
export async function deletePost(deps: Deps, viewer: Viewer, postId: string): Promise<void> {
  const viewerId = viewer.userId;
  await deps.db.transaction(async (tx) => {
    // index: posts primary key
    const [post] = await tx
      .select({
        id: posts.id,
        authorId: posts.authorId,
        status: posts.status,
        repostOf: posts.repostOf,
      })
      .from(posts)
      .where(eq(posts.id, postId))
      .for('update');
    if (post === undefined) {
      throw new ApiError('not_found');
    }
    if (post.authorId !== viewerId) {
      // 403 only for a post the viewer may see; otherwise it does not exist for them.
      // index: posts primary key
      const [visible] = await tx
        .select({ id: posts.id })
        .from(posts)
        .innerJoin(users, eq(users.id, posts.authorId))
        .where(and(eq(posts.id, postId), visiblePost(viewerId, posts, users)));
      throw new ApiError(visible === undefined ? 'not_found' : 'forbidden');
    }
    // index: post_media_position_key (post prefix)
    const media = await tx
      .select({ uploadId: postMedia.uploadId })
      .from(postMedia)
      .where(eq(postMedia.postId, postId));
    if (post.status === 'live' && post.repostOf !== null) {
      // A live repost counted toward its original: take back exactly what its insert added.
      // index: posts primary key
      await tx.execute(
        sql`update posts o
            set repost_count = o.repost_count - 1,
                ranked_repost_count = o.ranked_repost_count - ${rankedDelta(sql`r.created_at`, sql`ru.created_at`)}
            from posts r join users ru on ru.id = r.author_id
            where r.id = ${postId} and o.id = r.repost_of`,
      );
    }
    await tx.delete(posts).where(eq(posts.id, postId));
    if (media.length > 0) {
      const uploadIds = media.flatMap((row) => (row.uploadId === null ? [] : [row.uploadId]));
      await enqueueOf(deps)('uploads.cleanup', { scope: 'post', postId, uploadIds }, { tx });
    }
  });
}
