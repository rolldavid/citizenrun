import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { FollowUserResponseSchema, UnfollowUserResponseSchema } from './follow-user.ts';
import {
  BlockUserResponseSchema,
  BlockedUserViewPageSchema,
  BlockedUserViewSchema,
  GetUserParamsSchema,
  ListMyBlocksQuerySchema,
  ListUserFollowersQuerySchema,
  ListUserFollowingQuerySchema,
  ListUserPostsQuerySchema,
  UnblockUserResponseSchema,
  UserSummarySchema,
} from './users.ts';
import { userSummaryFixture, userSummaryWithAvatarFixture } from './civic.fixtures.ts';

describe('UserSummary', () => {
  it('user summary', () => {
    expect(UserSummarySchema.parse(userSummaryFixture)).toEqual(userSummaryFixture);
    expect(userSummaryFixture.avatar).toBeNull();
    expect(userSummaryFixture.claimedPerson).toBeNull();
    expect(UserSummarySchema.parse(userSummaryWithAvatarFixture)).toEqual(
      userSummaryWithAvatarFixture,
    );
  });

  it('every key is present and the email is never kept', () => {
    const withoutViewer = Object.fromEntries(
      Object.entries(userSummaryFixture).filter(([key]) => key !== 'viewer'),
    );
    expect(UserSummarySchema.safeParse(withoutViewer).success).toBe(false);
    const parsed = UserSummarySchema.parse({ ...userSummaryFixture, email: 'x@example.test' });
    expect(Object.keys(parsed)).not.toContain('email');
    expect(z.globalRegistry.get(UserSummarySchema)?.id).toBe('UserSummary');
  });
});

describe('user requests and answers', () => {
  it('handles in paths', () => {
    expect(GetUserParamsSchema.parse({ handle: ' Jane_Doe ' })).toEqual({ handle: 'jane_doe' });
    expect(GetUserParamsSchema.parse({ handle: 'jane.doe' })).toEqual({ handle: 'jane.doe' });
    for (const handle of ['ab', 'a b', 'a'.repeat(21), 'jane-doe']) {
      expect(GetUserParamsSchema.safeParse({ handle }).success, handle).toBe(false);
    }
    expect(GetUserParamsSchema.safeParse({ handle: 'a'.repeat(20) }).success).toBe(true);
  });

  it('list defaults', () => {
    expect(ListUserPostsQuerySchema.parse({})).toEqual({ limit: 24 });
    expect(ListUserFollowersQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(ListUserFollowingQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(ListMyBlocksQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(ListUserPostsQuerySchema.parse({ limit: '7', cursor: 'abc' })).toEqual({
      limit: 7,
      cursor: 'abc',
    });
    for (const schema of [
      ListUserPostsQuerySchema,
      ListUserFollowersQuerySchema,
      ListUserFollowingQuerySchema,
      ListMyBlocksQuerySchema,
    ]) {
      expect(schema.safeParse({ limit: 51 }).success).toBe(false);
      expect(schema.safeParse({ limit: 0 }).success).toBe(false);
      expect(schema.parse({ sort: 'newest' })).not.toHaveProperty('sort');
    }
  });

  it('follow and block answers', () => {
    expect(FollowUserResponseSchema.parse({ following: true, followerCount: 3 })).toEqual({
      following: true,
      followerCount: 3,
    });
    expect(FollowUserResponseSchema.safeParse({ following: false, followerCount: 3 }).success).toBe(
      false,
    );
    expect(FollowUserResponseSchema.safeParse({ following: true, followerCount: -1 }).success).toBe(
      false,
    );
    expect(
      UnfollowUserResponseSchema.safeParse({ following: false, followerCount: 0 }).success,
    ).toBe(true);
    expect(
      UnfollowUserResponseSchema.safeParse({ following: true, followerCount: 0 }).success,
    ).toBe(false);
    expect(BlockUserResponseSchema.safeParse({ blocked: true }).success).toBe(true);
    expect(BlockUserResponseSchema.safeParse({ blocked: false }).success).toBe(false);
    expect(UnblockUserResponseSchema.safeParse({ blocked: false }).success).toBe(true);
    expect(UnblockUserResponseSchema.safeParse({ blocked: true }).success).toBe(false);
  });

  it('blocked user view', () => {
    const view = { user: userSummaryFixture, blockedAt: '2027-01-15T10:00:00.000Z' };
    expect(BlockedUserViewSchema.parse(view)).toEqual(view);
    expect(BlockedUserViewSchema.safeParse({ ...view, blockedAt: '2027-01-15' }).success).toBe(
      false,
    );
    expect(BlockedUserViewPageSchema.parse({ items: [], nextCursor: null })).toEqual({
      items: [],
      nextCursor: null,
    });
  });
});
