import { establishedAuthor, feedOpen, posts, users, visiblePost } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { ListOfficePostsQuery, Page, PostView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import type { Viewer } from '../../middleware/session.ts';
import { loadPostViews, postViewContextOf } from '../posts/post-view.ts';

// Posts that tag a civic target (E-OFF-03, E-PPL-02's tagged part): newest first by post id, under
// the block rule and "author active, content live" (visiblePost) and only from accounts at least
// 7 days old (establishedAuthor, CTL-49). ownPost is not applied: an author does not see
// their own held post here.

/** The cursor of a tagged-post list: the last post id of the page (L-cursor). */
export const TaggedPostCursorSchema = z.object({ id: z.uuid() });

const p = alias(posts, 'p');
const au = alias(users, 'au');

/** One page of the posts tagging `(targetType, targetId)` the viewer may see; a bad cursor is 400 `invalid_cursor`. */
export async function listTaggedPosts(
  deps: Deps,
  input: {
    viewerId: string | null;
    targetType: 'office' | 'person';
    targetId: string;
    cursor: string | null;
    limit: number;
    now: Date;
  },
): Promise<Page<PostView>> {
  const db: Db = deps.db;
  const after = input.cursor === null ? null : decodeCursor(TaggedPostCursorSchema, input.cursor);
  // index: post_tags_target
  const rows = await db.execute<{ id: string }>(
    sql`select pt.post_id as id
        from post_tags pt
        join ${posts} ${p} on ${p.id} = pt.post_id
        join ${users} ${au} on ${au.id} = ${p.authorId}
        where pt.target_type = ${input.targetType} and pt.target_id = ${input.targetId}::uuid
          and ${visiblePost(input.viewerId, p, au)} and ${establishedAuthor(au)}
          and (${after?.id ?? null}::uuid is null or pt.post_id < ${after?.id ?? null}::uuid)
        order by pt.post_id desc
        limit ${input.limit + 1}`,
    'objects',
  );
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > input.limit && last !== undefined
      ? encodeCursor(TaggedPostCursorSchema, { id: last.id })
      : null;
  const ids = page.map((row) => row.id);
  const views = await loadPostViews(
    db,
    input.viewerId,
    ids,
    await postViewContextOf(deps, input.now),
  );
  const items = ids.flatMap((id) => {
    const view = views.get(id);
    return view === undefined ? [] : [view];
  });
  return { items, nextCursor };
}

/** E-OFF-03: the posts that tag the office, newest first; 404 `not_found` when no office has the id. */
export async function listOfficePosts(
  deps: Deps,
  viewer: Viewer | null,
  officeId: string,
  query: ListOfficePostsQuery,
): Promise<Page<PostView>> {
  const now = deps.clock.now();
  // index: offices_pkey
  const offices = await deps.db.execute<{ id: string }>(
    sql`select id from offices where id = ${officeId}::uuid`,
    'objects',
  );
  if (offices.length === 0) {
    throw new ApiError('not_found');
  }
  if (!feedOpen()) {
    return { items: [], nextCursor: null };
  }
  return listTaggedPosts(deps, {
    viewerId: viewer?.userId ?? null,
    targetType: 'office',
    targetId: officeId,
    cursor: query.cursor ?? null,
    limit: query.limit,
    now,
  });
}
