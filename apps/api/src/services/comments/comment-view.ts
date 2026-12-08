import { comments, ownComment, users, visibleComment } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { COMMENT_REPLY_PREVIEW } from '@citizenrun/shared';
import type { CommentView, UserSummary } from '@citizenrun/shared';
import { and, eq, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { ViewCtx } from '../posts/post-view.ts';
import { loadUserSummaries } from '../users/user-summary.ts';

// CommentView: the one builder of the comment shape. It never decides whether a comment may be
// shown: the caller's query applied visibleComment or ownComment. A fixed number of statements
// for any number of rows.

export type CommentRow = {
  id: string;
  postId: string;
  authorId: string;
  parentId: string | null;
  body: string;
  status: 'live' | 'held' | 'pending';
  createdAt: Date;
};

const COMMENT_STATUSES = ['live', 'held', 'pending'] as const;

function isCommentStatus(value: string): value is CommentRow['status'] {
  return (COMMENT_STATUSES as readonly string[]).includes(value);
}

/** A stored comment row as CommentRow; a status no viewer may receive throws. */
export function toCommentRow(row: {
  id: string;
  postId: string;
  authorId: string;
  parentId: string | null;
  body: string;
  status: string;
  createdAt: Date;
}): CommentRow {
  const { status } = row;
  if (!isCommentStatus(status)) {
    throw new Error('A comment row with a status no viewer receives reached the view builder.');
  }
  return { ...row, status };
}

/** The comment and comment-author aliases every comment statement of this area reads. */
export const c = alias(comments, 'c');
export const cu = alias(users, 'cu');

/** The columns of a CommentRow, read from the `c` alias. */
export const COMMENT_ROW_COLUMNS = {
  id: c.id,
  postId: c.postId,
  authorId: c.authorId,
  parentId: c.parentId,
  body: c.body,
  status: c.status,
  createdAt: c.createdAt,
};

type ReplyPreview = { count: number; firstIds: readonly string[] };

async function loadReplyPreviews(
  db: Db | Tx,
  viewerId: string | null,
  parentIds: readonly string[],
): Promise<Map<string, ReplyPreview>> {
  const previews = new Map<string, ReplyPreview>();
  if (parentIds.length === 0) {
    return previews;
  }
  // index: comments_parent
  const rows = await db
    .select({
      parentId: c.parentId,
      n: sql<number>`count(*)::int`,
      firstIds: sql<
        string[]
      >`((array_agg(${c.id} order by ${c.id}))[1:${COMMENT_REPLY_PREVIEW}::int])::text[]`,
    })
    .from(c)
    .innerJoin(cu, eq(cu.id, c.authorId))
    .where(
      and(
        sql`${c.parentId} = any(${sql.param([...parentIds])}::uuid[])`,
        or(visibleComment(viewerId, c, cu), ownComment(viewerId, c)),
      ),
    )
    .groupBy(c.parentId);
  for (const row of rows) {
    if (row.parentId !== null) {
      previews.set(row.parentId, { count: row.n, firstIds: row.firstIds });
    }
  }
  return previews;
}

async function loadRowsById(db: Db | Tx, ids: readonly string[]): Promise<CommentRow[]> {
  if (ids.length === 0) {
    return [];
  }
  // index: comments primary key
  const rows = await db
    .select(COMMENT_ROW_COLUMNS)
    .from(c)
    .where(sql`${c.id} = any(${sql.param([...ids])}::uuid[])`);
  return rows.map(toCommentRow);
}

type CommentBase = Omit<CommentView, 'replies'>;

function baseOf(
  row: CommentRow,
  author: UserSummary,
  input: { viewerId: string | null; postAuthorId: string; replyCount: number },
): CommentBase {
  const { viewerId, postAuthorId } = input;
  return {
    id: row.id,
    postId: row.postId,
    parentId: row.parentId,
    author,
    body: row.body,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    replyCount: input.replyCount,
    // R-138: the comment's author or the post's author.
    viewer: {
      canDelete: viewerId !== null && (row.authorId === viewerId || postAuthorId === viewerId),
    },
  };
}

/** CommentView for each row in order; with withReplies, replyCount and the first two visible replies of each top-level row. A fixed number of statements. */
export async function buildCommentViews(
  db: Db | Tx,
  viewerId: string | null,
  input: { rows: readonly CommentRow[]; postAuthorId: string; withReplies: boolean },
  ctx: ViewCtx,
): Promise<CommentView[]> {
  const { rows, postAuthorId, withReplies } = input;
  if (rows.length === 0) {
    return [];
  }
  const topLevelIds = withReplies
    ? rows.filter((row) => row.parentId === null).map((row) => row.id)
    : [];
  const previews = await loadReplyPreviews(db, viewerId, topLevelIds);
  const replyIds = [...previews.values()].flatMap((preview) => preview.firstIds);
  const replyRows = new Map((await loadRowsById(db, replyIds)).map((row) => [row.id, row]));
  const authorIds = [...rows, ...replyRows.values()].map((row) => row.authorId);
  const authors = await loadUserSummaries(db, viewerId, authorIds, {
    media: ctx.media,
    now: ctx.now,
  });

  const views: CommentView[] = [];
  for (const row of rows) {
    const author = authors.get(row.authorId);
    if (author === undefined) {
      continue;
    }
    const preview = row.parentId === null ? previews.get(row.id) : undefined;
    const replies: CommentView['replies'] = [];
    for (const replyId of preview?.firstIds ?? []) {
      const reply = replyRows.get(replyId);
      const replyAuthor = reply === undefined ? undefined : authors.get(reply.authorId);
      if (reply !== undefined && replyAuthor !== undefined) {
        replies.push({
          ...baseOf(reply, replyAuthor, { viewerId, postAuthorId, replyCount: 0 }),
          replies: [],
        });
      }
    }
    views.push({
      ...baseOf(row, author, { viewerId, postAuthorId, replyCount: preview?.count ?? 0 }),
      replies,
    });
  }
  return views;
}
