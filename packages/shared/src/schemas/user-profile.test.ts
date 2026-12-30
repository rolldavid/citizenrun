import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import {
  FollowListItemPageSchema,
  FollowListItemSchema,
  PROFILE_RUNNING_MAX,
  ProfileRunningEntrySchema,
  UserProfileSchema,
} from './user-profile.ts';
import * as follow from './follow-user.ts';
import * as users from './users.ts';
import * as profile from './user-profile.ts';
import * as createPost from './create-post.ts';
import * as posts from './posts.ts';
import * as comments from './comments.ts';
import * as safety from './safety.ts';
import { ExportFileSocialSectionsSchema } from './export-file.ts';
import * as me from './me.ts';
import {
  FIXTURE_IDS,
  officeSummaryFixture,
  personSummaryFixture,
  userSummaryFixture,
  userSummaryWithAvatarFixture,
} from './civic.fixtures.ts';

const ENTRY_IDS = [
  '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fa1',
  '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fa2',
  '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fa3',
];

function entry(declarationId: string) {
  return { declarationId, office: officeSummaryFixture, filed: false };
}

const PROFILE = {
  ...userSummaryWithAvatarFixture,
  bio: 'Fixture bio.',
  link: 'https://example.test/fixture',
  linkDomain: 'example.test',
  counts: { posts: 4, followers: 12, following: 3 },
  running: ENTRY_IDS.map(entry),
  isSelf: false,
  canMessage: true,
  help: { available: true, offered: false },
};

const FOLLOWED_AT = '2027-01-15T10:00:00.000Z';

describe('UserProfile', () => {
  it('profile parses its fixtures', () => {
    expect(UserProfileSchema.parse(PROFILE)).toEqual(PROFILE);
    expect(PROFILE.claimedPerson).not.toBeNull();
    const bare = {
      ...userSummaryFixture,
      bio: null,
      link: null,
      linkDomain: null,
      counts: { posts: 0, followers: 0, following: 0 },
      running: [],
      isSelf: true,
      canMessage: false,
      help: null,
    };
    expect(UserProfileSchema.parse(bare)).toEqual(bare);
    const eleven = Array.from({ length: PROFILE_RUNNING_MAX + 1 }, () =>
      entry(FIXTURE_IDS.declaration),
    );
    expect(UserProfileSchema.safeParse({ ...PROFILE, running: eleven }).success).toBe(false);
    // `canMessage` is a key of the profile: it is kept, and the profile needs it.
    expect(UserProfileSchema.parse({ ...PROFILE, canMessage: false })).toHaveProperty(
      'canMessage',
      false,
    );
    const withoutCanMessage = Object.fromEntries(
      Object.entries(PROFILE).filter(([key]) => key !== 'canMessage'),
    );
    expect(UserProfileSchema.safeParse(withoutCanMessage).success).toBe(false);
    expect(UserProfileSchema.safeParse({ ...PROFILE, canMessage: 'yes' }).success).toBe(false);
    // The keys follow 03c's order: canMessage right after isSelf, then help.
    expect(Object.keys(UserProfileSchema.shape).slice(-3)).toEqual([
      'isSelf',
      'canMessage',
      'help',
    ]);
    // `help` is always present: null or both flags.
    const withoutHelp = Object.fromEntries(
      Object.entries(PROFILE).filter(([key]) => key !== 'help'),
    );
    expect(UserProfileSchema.safeParse(withoutHelp).success).toBe(false);
    expect(UserProfileSchema.safeParse({ ...PROFILE, help: { available: true } }).success).toBe(
      false,
    );
    expect(UserProfileSchema.parse({ ...PROFILE, help: null }).help).toBeNull();
    expect(UserProfileSchema.safeParse({ ...PROFILE, linkDomain: undefined }).success).toBe(false);
  });

  it('running entries carry nothing private', () => {
    expect(Object.keys(ProfileRunningEntrySchema.shape)).toEqual([
      'declarationId',
      'office',
      'filed',
    ]);
    const parsed = ProfileRunningEntrySchema.parse({
      ...entry(FIXTURE_IDS.declaration),
      ballotLine: 'party:zzmarker',
      planState: { steps: [] },
    });
    expect(parsed).not.toHaveProperty('ballotLine');
    expect(parsed).not.toHaveProperty('planState');
    expect(JSON.stringify(parsed)).not.toContain('zzmarker');
  });

  it('follow list items by type', () => {
    const items = [
      { targetType: 'user', followedAt: FOLLOWED_AT, user: userSummaryFixture },
      { targetType: 'person', followedAt: FOLLOWED_AT, person: personSummaryFixture },
      { targetType: 'office', followedAt: FOLLOWED_AT, office: officeSummaryFixture },
    ];
    for (const item of items) {
      expect(FollowListItemSchema.parse(item), item.targetType).toEqual(item);
    }
    expect(
      FollowListItemSchema.safeParse({
        targetType: 'office',
        followedAt: FOLLOWED_AT,
        user: userSummaryFixture,
      }).success,
    ).toBe(false);
    expect(FollowListItemPageSchema.parse({ items, nextCursor: 'abc' }).items).toHaveLength(3);
  });

  it('component ids equal type names', () => {
    const named: Record<string, z.ZodType> = {
      BlockedUserView: users.BlockedUserViewSchema,
      UserSummaryPage: users.UserSummaryPageSchema,
      BlockedUserViewPage: users.BlockedUserViewPageSchema,
      GetUserParams: users.GetUserParamsSchema,
      ListUserPostsParams: users.ListUserPostsParamsSchema,
      ListUserPostsQuery: users.ListUserPostsQuerySchema,
      ListUserFollowersParams: users.ListUserFollowersParamsSchema,
      ListUserFollowersQuery: users.ListUserFollowersQuerySchema,
      ListUserFollowingParams: users.ListUserFollowingParamsSchema,
      ListUserFollowingQuery: users.ListUserFollowingQuerySchema,
      FollowUserParams: users.FollowUserParamsSchema,
      UnfollowUserParams: users.UnfollowUserParamsSchema,
      BlockUserParams: users.BlockUserParamsSchema,
      UnblockUserParams: users.UnblockUserParamsSchema,
      ListMyBlocksQuery: users.ListMyBlocksQuerySchema,
      FollowUserResponse: follow.FollowUserResponseSchema,
      UnfollowUserResponse: follow.UnfollowUserResponseSchema,
      BlockUserResponse: users.BlockUserResponseSchema,
      UnblockUserResponse: users.UnblockUserResponseSchema,
      ProfileRunningEntry: profile.ProfileRunningEntrySchema,
      UserProfile: profile.UserProfileSchema,
      FollowListItem: profile.FollowListItemSchema,
      FollowListItemPage: profile.FollowListItemPageSchema,
      TagRef: posts.TagRefSchema,
      PostMedia: posts.PostMediaSchema,
      PostView: posts.PostViewSchema,
      PostViewPage: posts.PostViewPageSchema,
      CreatePostBody: createPost.CreatePostBodySchema,
      GetPostParams: posts.GetPostParamsSchema,
      DeletePostParams: posts.DeletePostParamsSchema,
      LikePostParams: posts.LikePostParamsSchema,
      UnlikePostParams: posts.UnlikePostParamsSchema,
      RemoveMyTagParams: posts.RemoveMyTagParamsSchema,
      LikePostResponse: posts.LikePostResponseSchema,
      UnlikePostResponse: posts.UnlikePostResponseSchema,
      CommentView: comments.CommentViewSchema,
      CommentViewPage: comments.CommentViewPageSchema,
      ListCommentsParams: comments.ListCommentsParamsSchema,
      ListCommentsQuery: comments.ListCommentsQuerySchema,
      CreateCommentParams: comments.CreateCommentParamsSchema,
      CreateCommentBody: comments.CreateCommentBodySchema,
      DeleteCommentParams: comments.DeleteCommentParamsSchema,
      ListRepliesParams: comments.ListRepliesParamsSchema,
      ListRepliesQuery: comments.ListRepliesQuerySchema,
      ReportReason: safety.ReportReasonSchema,
      ReportInput: safety.ReportInputSchema,
      CreateReportResponse: safety.CreateReportResponseSchema,
      FlagState: me.FlagStateSchema,
      KillSwitches: me.KillSwitchesSchema,
    };
    for (const [name, schema] of Object.entries(named)) {
      expect(z.globalRegistry.get(schema)?.id, name).toBe(name);
    }
    // The pieces that are spread into other shapes carry no component id of their own.
    expect(z.globalRegistry.get(me.MeSocialFieldsSchema)?.id).toBeUndefined();
    expect(z.globalRegistry.get(ExportFileSocialSectionsSchema)?.id).toBeUndefined();
  });
});
