import { feedOpen, ownPost, posts, users, visiblePost } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { ListUserPostsQuery, Page, PostView } from '@citizenrun/shared';
import { and, desc, eq, isNotNull, lt, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import type { Viewer } from '../../middleware/session.ts';
import { loadPostViews, postViewContextOf } from '../posts/post-view.ts';
import { resolveVisibleUser } from './resolve-user.ts';

// E-USR-02: a user's grid: their posts and what they shared. A repost appears in feeds only (PC3C-17).
// The author also sees their own processing, held and failed posts (ownPost).

/** The cursor of E-USR-02: the last post's id. */
export const UserPostsCursorSchema = z.object({ id: z.uuid() });

const p = alias(posts, 'p');
const au = alias(users, 'au');

/** E-USR-02: one page of the user's posts, newest first. */
export async function listUserPosts(
  deps: Deps,
  viewer: Viewer | null,
  handle: string,
  query: ListUserPostsQuery,
  now: Date,
): Promise<Page<PostView>> {
  const cursor =
    query.cursor === undefined ? null : decodeCursor(UserPostsCursorSchema, query.cursor);
  const viewerId = viewer?.userId ?? null;
  const user = await resolveVisibleUser(deps.db, viewerId, handle);
  if (user === null) {
    throw new ApiError('not_found');
  }
  // Without the feed a grid is its author's alone, who can still delete from it, shares included.
  const feed = feedOpen();
  if (!feed && viewerId !== user.id) {
    return { items: [], nextCursor: null };
  }
  // While sharing is closed the grid holds the posts alone, as before.
  const sharesOpen = !feed || (await flagsOf(deps).isOn('shares_open'));
  // index: posts_author
  const rows = await deps.db
    .select({ id: p.id })
    .from(p)
    .innerJoin(au, eq(au.id, p.authorId))
    .where(
      and(
        eq(p.authorId, user.id),
        // A repost is someone else's post; a share is the user's own (D-1160).
        sharesOpen
          ? or(eq(p.kind, 'post'), eq(p.kind, 'share'), isNotNull(p.sharedOfficeId))
          : eq(p.kind, 'post'),
        or(visiblePost(viewerId, p, au), ownPost(viewerId, p)),
        cursor === null ? undefined : lt(p.id, cursor.id),
      ),
    )
    .orderBy(desc(p.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > query.limit && last !== undefined
      ? encodeCursor(UserPostsCursorSchema, { id: last.id })
      : null;
  const views = await loadPostViews(
    deps.db,
    viewerId,
    page.map((row) => row.id),
    await postViewContextOf(deps, now),
  );
  const items = page.flatMap((row) => {
    const view = views.get(row.id);
    return view === undefined ? [] : [view];
  });
  return { items, nextCursor };
}
