import { erasePost, feedOpen, posts, users, visiblePost } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';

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
      // Without the feed nobody but its author is told that a post is there.
      if (!feedOpen()) {
        throw new ApiError('not_found');
      }
      // 403 only for a post the viewer may see; otherwise it does not exist for them.
      // index: posts primary key
      const [visible] = await tx
        .select({ id: posts.id })
        .from(posts)
        .innerJoin(users, eq(users.id, posts.authorId))
        .where(and(eq(posts.id, postId), visiblePost(viewerId, posts, users)));
      throw new ApiError(visible === undefined ? 'not_found' : 'forbidden');
    }
    await erasePost(tx, post, enqueueOf(deps));
  });
}
