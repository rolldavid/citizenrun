import { z } from 'zod';
import { FollowChatSchema } from './discussions.ts';

// The answers of a follow of an account. The app reads them as types only, so no page carries what a
// chat is described with.

const FollowerCount = z.number().int().min(0);

/**
 * The answer of E-USR-05; `followerCount` counts as the profile's `counts.followers` does. `chat` only
 * for the owner of a candidate page: whether its discussion was added.
 */
export const FollowUserResponseSchema = z
  .object({
    following: z.literal(true),
    followerCount: FollowerCount,
    chat: FollowChatSchema.optional(),
  })
  .meta({ id: 'FollowUserResponse' });

export type FollowUserResponse = z.infer<typeof FollowUserResponseSchema>;

/** The answer of E-USR-06. `chat` as after a follow: an unfollow leaves the chat as it is. */
export const UnfollowUserResponseSchema = z
  .object({
    following: z.literal(false),
    followerCount: FollowerCount,
    chat: FollowChatSchema.optional(),
  })
  .meta({ id: 'UnfollowUserResponse' });

export type UnfollowUserResponse = z.infer<typeof UnfollowUserResponseSchema>;
