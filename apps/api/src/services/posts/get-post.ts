import { feedOpen, ownPost, posts, users, visiblePost } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { PostView } from '@citizenrun/shared';
import { and, eq, isNull, or } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { loadPostViews, postViewContextOf } from './post-view.ts';

// E-POST-02 (PC3C-20): one post, logged out or signed in. Anyone but the author sees it only when
// visiblePost holds; the author also sees their processing, held and failed posts, and a removed
// notice of a removed one.

/** E-POST-02. */
export async function getPost(
  deps: Deps,
  viewer: Viewer | null,
  postId: string,
): Promise<PostView> {
  const viewerId = viewer?.userId ?? null;
  const now = deps.clock.now();
  // Without the feed a post is its author's alone, who can still delete it; a repost shows another's.
  const admits = feedOpen()
    ? or(visiblePost(viewerId, posts, users), ownPost(viewerId, posts))
    : and(ownPost(viewerId, posts), isNull(posts.repostOf));
  const ctx = await postViewContextOf(deps, now);
  // index: posts primary key
  const [admitted] = await deps.db
    .select({ id: posts.id })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(and(eq(posts.id, postId), admits));
  if (admitted !== undefined) {
    const view = (await loadPostViews(deps.db, viewerId, [admitted.id], ctx)).get(admitted.id);
    if (view === undefined) {
      throw new ApiError('not_found');
    }
    return view;
  }
  if (viewerId !== null) {
    // index: posts primary key
    const [row] = await deps.db
      .select({ id: posts.id, authorId: posts.authorId, status: posts.status })
      .from(posts)
      .where(eq(posts.id, postId));
    if (row !== undefined && row.authorId === viewerId && row.status === 'removed') {
      const view = (await loadPostViews(deps.db, viewerId, [row.id], ctx)).get(row.id);
      if (view !== undefined) {
        // The removed notice: the caption, and no media or tag (INV-42).
        return { ...view, status: 'removed', media: [], tags: [] };
      }
    }
  }
  throw new ApiError('not_found');
}
