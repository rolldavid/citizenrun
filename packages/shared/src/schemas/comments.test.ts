import type { z } from 'zod';
import { describe, expect, it } from 'vitest';
import {
  CommentViewSchema,
  CreateCommentBodySchema,
  ListCommentsQuerySchema,
  ListRepliesQuerySchema,
} from './comments.ts';
import { userSummaryFixture } from './civic.fixtures.ts';

const POST_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fd1';
const COMMENT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fd2';

function reply(index: number) {
  return {
    id: `0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fe${String(index)}`,
    postId: POST_ID,
    parentId: COMMENT_ID,
    author: userSummaryFixture,
    body: 'Fixture reply.',
    status: 'live',
    createdAt: '2027-01-15T10:05:00.000Z',
    replyCount: 0,
    replies: [],
    viewer: { canDelete: false },
  };
}

const COMMENT = {
  id: COMMENT_ID,
  postId: POST_ID,
  parentId: null,
  author: userSummaryFixture,
  body: 'Fixture comment.',
  status: 'live',
  createdAt: '2027-01-15T10:00:00.000Z',
  replyCount: 5,
  replies: [reply(1), reply(2)],
  viewer: { canDelete: true },
};

function codesOf(result: z.ZodSafeParseResult<unknown>): unknown[] {
  return result.success
    ? []
    : result.error.issues.map((issue) =>
        issue.code === 'custom' ? issue.params?.['code'] : issue.code,
      );
}

describe('CommentView', () => {
  it('a comment with two replies', () => {
    expect(CommentViewSchema.parse(COMMENT)).toEqual(COMMENT);
    expect(
      CommentViewSchema.safeParse({ ...COMMENT, replies: [reply(1), reply(2), reply(3)] }).success,
    ).toBe(false);
    expect(
      CommentViewSchema.safeParse({ ...COMMENT, replies: [{ ...reply(1), replies: [reply(2)] }] })
        .success,
    ).toBe(false);
    expect(CommentViewSchema.safeParse({ ...COMMENT, status: 'removed' }).success).toBe(false);
  });

  it("a reply's own replies are always empty", () => {
    expect(CommentViewSchema.safeParse({ ...COMMENT, replies: [reply(1)] }).success).toBe(true);
    for (const nested of [[null], ['x'], [{}], [reply(2)]]) {
      expect(
        CommentViewSchema.safeParse({ ...COMMENT, replies: [{ ...reply(1), replies: nested }] })
          .success,
      ).toBe(false);
    }
  });
});

describe('comment requests', () => {
  it('comment body', () => {
    expect(CreateCommentBodySchema.parse({ body: 'a'.repeat(1000) }).body).toHaveLength(1000);
    expect(codesOf(CreateCommentBodySchema.safeParse({ body: 'a'.repeat(1001) }))).toEqual([
      'too_long',
    ]);
    expect(codesOf(CreateCommentBodySchema.safeParse({ body: '   ' }))).toEqual(['too_short']);
    expect(CreateCommentBodySchema.parse({ body: ' hi ', parentId: null })).toEqual({
      body: 'hi',
      parentId: null,
    });
    expect(CreateCommentBodySchema.parse({ body: 'hi' })).toEqual({ body: 'hi' });
    expect(CreateCommentBodySchema.safeParse({ body: 'hi', parentId: 'x' }).success).toBe(false);
    expect(CreateCommentBodySchema.safeParse({ parentId: COMMENT_ID }).success).toBe(false);
  });

  it('query defaults', () => {
    expect(ListCommentsQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(ListRepliesQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(ListRepliesQuerySchema.safeParse({ limit: 51 }).success).toBe(false);
  });
});
