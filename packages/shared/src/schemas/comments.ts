import { z } from 'zod';
import { LIMITS } from '../policy/limits.ts';
import { pageSchema } from './common.ts';
import { requiredText } from './text-input.ts';
import { UserSummarySchema } from './users.ts';

// The shapes and request schemas of the `comments` area.

export const COMMENT_REPLY_PREVIEW = 2; // E-CMT-01
export const COMMENTS_PAGE_DEFAULT = 20; // E-CMT-01

// The keys every comment has; a reply carries no replies of its own.
const COMMENT_FIELDS = {
  id: z.uuid(),
  postId: z.uuid(),
  parentId: z.uuid().nullable(),
  author: UserSummarySchema,
  body: z.string(),
  status: z.enum(['live', 'held', 'pending']),
  createdAt: z.iso.datetime(),
};

const CommentViewer = z.object({ canDelete: z.boolean() });

const CommentReplySchema = z.object({
  ...COMMENT_FIELDS,
  replyCount: z.number().int().min(0),
  replies: z.array(z.unknown()).max(0),
  viewer: CommentViewer,
});

/** A comment with its reply count and, in a post's list, its first replies (E-CMT-01). */
export const CommentViewSchema = z
  .object({
    ...COMMENT_FIELDS,
    replyCount: z.number().int().min(0),
    replies: z.array(CommentReplySchema).max(COMMENT_REPLY_PREVIEW),
    viewer: CommentViewer,
  })
  .meta({ id: 'CommentView' });

export type CommentView = z.infer<typeof CommentViewSchema>;

/** A page of comments or replies (E-CMT-01, E-CMT-04). */
export const CommentViewPageSchema = pageSchema(CommentViewSchema, 'CommentViewPage');

export type CommentViewPage = z.infer<typeof CommentViewPageSchema>;

const IdParams = { id: z.uuid() };

const CommentsQuery = {
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(COMMENTS_PAGE_DEFAULT),
};

/** The path of `GET /v1/posts/:id/comments` (E-CMT-01): a post, a repost or an office share. */
export const ListCommentsParamsSchema = z.object(IdParams).meta({ id: 'ListCommentsParams' });

export type ListCommentsParams = z.infer<typeof ListCommentsParamsSchema>;

/** The query of E-CMT-01. */
export const ListCommentsQuerySchema = z.object(CommentsQuery).meta({ id: 'ListCommentsQuery' });

export type ListCommentsQuery = z.infer<typeof ListCommentsQuerySchema>;

/** The path of `POST /v1/posts/:id/comments` (E-CMT-02). */
export const CreateCommentParamsSchema = z.object(IdParams).meta({ id: 'CreateCommentParams' });

export type CreateCommentParams = z.infer<typeof CreateCommentParamsSchema>;

/** The body of E-CMT-02; whether the parent may take a reply is the service's to check. */
export const CreateCommentBodySchema = z
  .object({
    body: requiredText(LIMITS.commentChars),
    parentId: z.uuid().nullable().optional(),
  })
  .meta({ id: 'CreateCommentBody' });

export type CreateCommentBody = z.infer<typeof CreateCommentBodySchema>;

/** The path of `DELETE /v1/comments/:id` (E-CMT-03). */
export const DeleteCommentParamsSchema = z.object(IdParams).meta({ id: 'DeleteCommentParams' });

export type DeleteCommentParams = z.infer<typeof DeleteCommentParamsSchema>;

/** The path of `GET /v1/comments/:id/replies` (E-CMT-04): a top-level comment. */
export const ListRepliesParamsSchema = z.object(IdParams).meta({ id: 'ListRepliesParams' });

export type ListRepliesParams = z.infer<typeof ListRepliesParamsSchema>;

/** The query of E-CMT-04. */
export const ListRepliesQuerySchema = z.object(CommentsQuery).meta({ id: 'ListRepliesQuery' });

export type ListRepliesQuery = z.infer<typeof ListRepliesQuerySchema>;
