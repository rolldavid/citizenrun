import { ownPost, posts, users, visiblePost } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { PostView } from '@citizenrun/shared';
import { and, eq, or } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { loadPostViews } from './post-view.ts';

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
  const ctx = { ...civicReadContextOf(deps), now };
  // index: posts primary key
  const [admitted] = await deps.db
    .select({ id: posts.id })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(
      and(eq(posts.id, postId), or(visiblePost(viewerId, posts, users), ownPost(viewerId, posts))),
    );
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
