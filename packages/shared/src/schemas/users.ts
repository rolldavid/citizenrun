import { z } from 'zod';
import { HANDLE_MAX, HANDLE_MIN } from '../policy/handle.ts';
import { LIMITS } from '../policy/limits.ts';
import { MediaSchema, pageSchema } from './common.ts';

// The shapes of the `users` area that embed no office or person shape: `civic.ts` imports this file,
// so an import back from here would read a civic schema before it is defined.

/** The card-sized view of a user, in every list and inside every other shape (L-user-display). */
export const UserSummarySchema = z
  .object({
    id: z.uuid(),
    handle: z.string(),
    name: z.string().nullable(),
    avatar: MediaSchema.nullable(),
    claimedPerson: z.object({ id: z.uuid(), slug: z.string() }).nullable(),
    viewer: z.object({ following: z.boolean() }),
  })
  .meta({ id: 'UserSummary' });

export type UserSummary = z.infer<typeof UserSummarySchema>;

export const USER_POSTS_PAGE_DEFAULT = 24; // E-USR-02
export const BLOCKS_PAGE_DEFAULT = 50; // E-USR-09

/** A user the viewer blocked, with when (E-USR-09); `user.viewer.following` is false. */
export const BlockedUserViewSchema = z
  .object({ user: UserSummarySchema, blockedAt: z.iso.datetime() })
  .meta({ id: 'BlockedUserView' });

export type BlockedUserView = z.infer<typeof BlockedUserViewSchema>;

/** A page of users (E-USR-03). */
export const UserSummaryPageSchema = pageSchema(UserSummarySchema, 'UserSummaryPage');

export type UserSummaryPage = z.infer<typeof UserSummaryPageSchema>;

/** A page of the viewer's blocked users (E-USR-09). */
export const BlockedUserViewPageSchema = pageSchema(BlockedUserViewSchema, 'BlockedUserViewPage');

export type BlockedUserViewPage = z.infer<typeof BlockedUserViewPageSchema>;

/** A handle in a path: trimmed and lower-cased, then only the handle characters (E-USR-01). */
export const HANDLE_PARAM_PATTERN = new RegExp(
  `^[a-z0-9_.]{${String(HANDLE_MIN)},${String(HANDLE_MAX)}}$`,
);

export const HandleParamSchema = z.string().trim().toLowerCase().regex(HANDLE_PARAM_PATTERN);

const HandleParams = { handle: HandleParamSchema };
const UserIdParams = { id: z.uuid() };

/** The path of `GET /v1/users/:handle` (E-USR-01). */
export const GetUserParamsSchema = z.object(HandleParams).meta({ id: 'GetUserParams' });

export type GetUserParams = z.infer<typeof GetUserParamsSchema>;

/** The path of `GET /v1/users/:handle/posts` (E-USR-02). */
export const ListUserPostsParamsSchema = z.object(HandleParams).meta({ id: 'ListUserPostsParams' });

export type ListUserPostsParams = z.infer<typeof ListUserPostsParamsSchema>;

/** The query of E-USR-02: a grid of three columns pages by 24. */
export const ListUserPostsQuerySchema = z
  .object({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(USER_POSTS_PAGE_DEFAULT),
  })
  .meta({ id: 'ListUserPostsQuery' });

export type ListUserPostsQuery = z.infer<typeof ListUserPostsQuerySchema>;

/** The path of `GET /v1/users/:handle/followers` (E-USR-03). */
export const ListUserFollowersParamsSchema = z
  .object(HandleParams)
  .meta({ id: 'ListUserFollowersParams' });

export type ListUserFollowersParams = z.infer<typeof ListUserFollowersParamsSchema>;

/** The query of E-USR-03. */
export const ListUserFollowersQuerySchema = z
  .object({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(LIMITS.followListPage),
  })
  .meta({ id: 'ListUserFollowersQuery' });

export type ListUserFollowersQuery = z.infer<typeof ListUserFollowersQuerySchema>;

/** The path of `GET /v1/users/:handle/following` (E-USR-04). */
export const ListUserFollowingParamsSchema = z
  .object(HandleParams)
  .meta({ id: 'ListUserFollowingParams' });

export type ListUserFollowingParams = z.infer<typeof ListUserFollowingParamsSchema>;

/** The query of E-USR-04. */
export const ListUserFollowingQuerySchema = z
  .object({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(LIMITS.followListPage),
  })
  .meta({ id: 'ListUserFollowingQuery' });

export type ListUserFollowingQuery = z.infer<typeof ListUserFollowingQuerySchema>;

/** The path of `POST /v1/users/:id/follow` (E-USR-05). */
export const FollowUserParamsSchema = z.object(UserIdParams).meta({ id: 'FollowUserParams' });

export type FollowUserParams = z.infer<typeof FollowUserParamsSchema>;

/** The path of `DELETE /v1/users/:id/follow` (E-USR-06). */
export const UnfollowUserParamsSchema = z.object(UserIdParams).meta({ id: 'UnfollowUserParams' });

export type UnfollowUserParams = z.infer<typeof UnfollowUserParamsSchema>;

/** The path of `POST /v1/users/:id/block` (E-USR-07). */
export const BlockUserParamsSchema = z.object(UserIdParams).meta({ id: 'BlockUserParams' });

export type BlockUserParams = z.infer<typeof BlockUserParamsSchema>;

/** The path of `DELETE /v1/users/:id/block` (E-USR-08). */
export const UnblockUserParamsSchema = z.object(UserIdParams).meta({ id: 'UnblockUserParams' });

export type UnblockUserParams = z.infer<typeof UnblockUserParamsSchema>;

/** The query of `GET /v1/me/blocks` (E-USR-09). */
export const ListMyBlocksQuerySchema = z
  .object({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(BLOCKS_PAGE_DEFAULT),
  })
  .meta({ id: 'ListMyBlocksQuery' });

export type ListMyBlocksQuery = z.infer<typeof ListMyBlocksQuerySchema>;

const FollowerCount = z.number().int().min(0);

/** The answer of E-USR-05; `followerCount` counts as the profile's `counts.followers` does. */
export const FollowUserResponseSchema = z
  .object({ following: z.literal(true), followerCount: FollowerCount })
  .meta({ id: 'FollowUserResponse' });

export type FollowUserResponse = z.infer<typeof FollowUserResponseSchema>;

/** The answer of E-USR-06. */
export const UnfollowUserResponseSchema = z
  .object({ following: z.literal(false), followerCount: FollowerCount })
  .meta({ id: 'UnfollowUserResponse' });

export type UnfollowUserResponse = z.infer<typeof UnfollowUserResponseSchema>;

/** The answer of E-USR-07. */
export const BlockUserResponseSchema = z
  .object({ blocked: z.literal(true) })
  .meta({ id: 'BlockUserResponse' });

export type BlockUserResponse = z.infer<typeof BlockUserResponseSchema>;

/** The answer of E-USR-08. */
export const UnblockUserResponseSchema = z
  .object({ blocked: z.literal(false) })
  .meta({ id: 'UnblockUserResponse' });

export type UnblockUserResponse = z.infer<typeof UnblockUserResponseSchema>;
