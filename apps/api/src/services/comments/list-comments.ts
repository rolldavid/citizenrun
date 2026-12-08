import { ownComment, visibleComment } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { CommentView, ListCommentsQuery, ListRepliesQuery, Page } from '@citizenrun/shared';
import { and, eq, gt, isNull, or } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { COMMENT_ROW_COLUMNS, buildCommentViews, c, cu, toCommentRow } from './comment-view.ts';
import type { CommentRow } from './comment-view.ts';
import { postForReading } from './post-access.ts';

// E-CMT-01 and E-CMT-04: top-level comments with two reply previews, and the replies of one
// comment, oldest first and paged by id (PC3C-22).

/** The cursor of both lists: the last returned comment's id. */
export const CommentCursorSchema = z.object({ id: z.uuid() });

function afterCursor(cursor: string | undefined): string | null {
  return cursor === undefined ? null : decodeCursor(CommentCursorSchema, cursor).id;
}

/** The rows of one page: `where` and visibility, after the cursor, by id, one row past the limit. */
async function pageRows(
  db: Db | Tx,
  viewerId: string | null,
  where: SQL,
  after: string | null,
  limit: number,
): Promise<CommentRow[]> {
  const rows = await db
    .select(COMMENT_ROW_COLUMNS)
    .from(c)
    .innerJoin(cu, eq(cu.id, c.authorId))
    .where(
      and(
        where,
        or(visibleComment(viewerId, c, cu), ownComment(viewerId, c)),
        after === null ? undefined : gt(c.id, after),
      ),
    )
    .orderBy(c.id)
    .limit(limit + 1);
  return rows.map(toCommentRow);
}

async function toPage(
  deps: Deps,
  viewerId: string | null,
  rows: readonly CommentRow[],
  input: { postAuthorId: string; withReplies: boolean; limit: number },
): Promise<Page<CommentView>> {
  const shown = rows.slice(0, input.limit);
  const items = await buildCommentViews(
    deps.db,
    viewerId,
    { rows: shown, postAuthorId: input.postAuthorId, withReplies: input.withReplies },
    { ...civicReadContextOf(deps), now: deps.clock.now() },
  );
  const last = shown.at(-1);
  const nextCursor =
    rows.length > input.limit && last !== undefined
      ? encodeCursor(CommentCursorSchema, { id: last.id })
      : null;
  return { items, nextCursor };
}

/** E-CMT-01: one page of a post's top-level comments, each with its reply count and first replies. */
export async function listComments(
  deps: Deps,
  viewer: { userId: string } | null,
  postId: string,
  query: ListCommentsQuery,
): Promise<Page<CommentView>> {
  const viewerId = viewer?.userId ?? null;
  const after = afterCursor(query.cursor);
  const post = await postForReading(deps.db, viewerId, postId);
  if (post === null) {
    throw new ApiError('not_found');
  }
  // index: comments_post
  const rows = await pageRows(
    deps.db,
    viewerId,
    and(eq(c.postId, post.id), isNull(c.parentId)) ?? eq(c.postId, post.id),
    after,
    query.limit,
  );
  return toPage(deps, viewerId, rows, {
    postAuthorId: post.authorId,
    withReplies: true,
    limit: query.limit,
  });
}

/** E-CMT-04: one page of the replies to a top-level comment; a reply's id is 404. */
export async function listReplies(
  deps: Deps,
  viewer: { userId: string } | null,
  commentId: string,
  query: ListRepliesQuery,
): Promise<Page<CommentView>> {
  const viewerId = viewer?.userId ?? null;
  const after = afterCursor(query.cursor);
  // index: comments primary key
  const [parent] = await deps.db
    .select({ id: c.id, postId: c.postId, parentId: c.parentId })
    .from(c)
    .innerJoin(cu, eq(cu.id, c.authorId))
    .where(and(eq(c.id, commentId), or(visibleComment(viewerId, c, cu), ownComment(viewerId, c))));
  if (parent === undefined || parent.parentId !== null) {
    throw new ApiError('not_found');
  }
  const post = await postForReading(deps.db, viewerId, parent.postId);
  if (post === null) {
    throw new ApiError('not_found');
  }
  // index: comments_parent
  const rows = await pageRows(deps.db, viewerId, eq(c.parentId, parent.id), after, query.limit);
  return toPage(deps, viewerId, rows, {
    postAuthorId: post.authorId,
    withReplies: false,
    limit: query.limit,
  });
}
