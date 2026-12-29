import { z } from 'zod';

// The answers of a follow of an account, which adds nobody to a chat.

const FollowerCount = z.number().int().min(0);

/** The answer of E-USR-05; `followerCount` counts as the profile's `counts.followers` does. */
export const FollowUserResponseSchema = z
  .object({
    following: z.literal(true),
    followerCount: FollowerCount,
  })
  .meta({ id: 'FollowUserResponse' });

export type FollowUserResponse = z.infer<typeof FollowUserResponseSchema>;

/** The answer of E-USR-06. */
export const UnfollowUserResponseSchema = z
  .object({
    following: z.literal(false),
    followerCount: FollowerCount,
  })
  .meta({ id: 'UnfollowUserResponse' });

export type UnfollowUserResponse = z.infer<typeof UnfollowUserResponseSchema>;
