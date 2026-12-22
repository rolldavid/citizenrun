import { z } from 'zod';
import { OfficeSummarySchema, PersonSummarySchema } from './civic.ts';
import { pageSchema } from './common.ts';
import { UserSummarySchema } from './users.ts';

// The shapes of the `users` area that embed an office or person shape. They live apart from
// `users.ts`, which `civic.ts` imports.

export const PROFILE_RUNNING_MAX = 10; // E-USR-01

/** One public, open declaration on a profile (D-482); never a ballot line, plan state or alert flag. */
export const ProfileRunningEntrySchema = z
  .object({
    declarationId: z.uuid(),
    office: OfficeSummarySchema,
    filed: z.boolean(),
  })
  .meta({ id: 'ProfileRunningEntry' });

export type ProfileRunningEntry = z.infer<typeof ProfileRunningEntrySchema>;

const Count = z.number().int().min(0);

/** A user's profile (E-USR-01); issues and location are never part of it. */
export const UserProfileSchema = UserSummarySchema.extend({
  bio: z.string().nullable(),
  link: z.string().nullable(),
  linkDomain: z.string().nullable(),
  counts: z.object({ posts: Count, followers: Count, following: Count }),
  running: z.array(ProfileRunningEntrySchema).max(PROFILE_RUNNING_MAX),
  isSelf: z.boolean(),
  // L-can-message: whether the Message button shows.
  canMessage: z.boolean(),
  // L-help-eligibility: null when the profile user cannot receive offers or is the viewer.
  help: z.object({ available: z.boolean(), offered: z.boolean() }).nullable(),
}).meta({ id: 'UserProfile' });

export type UserProfile = z.infer<typeof UserProfileSchema>;

const FollowedAt = z.iso.datetime();

/** One entry of a following list (E-USR-04): a user, a person or an office. */
export const FollowListItemSchema = z
  .discriminatedUnion('targetType', [
    z.object({ targetType: z.literal('user'), followedAt: FollowedAt, user: UserSummarySchema }),
    z.object({
      targetType: z.literal('person'),
      followedAt: FollowedAt,
      person: PersonSummarySchema,
    }),
    z.object({
      targetType: z.literal('office'),
      followedAt: FollowedAt,
      office: OfficeSummarySchema,
    }),
  ])
  .meta({ id: 'FollowListItem' });

export type FollowListItem = z.infer<typeof FollowListItemSchema>;

/** A page of a following list (E-USR-04). */
export const FollowListItemPageSchema = pageSchema(FollowListItemSchema, 'FollowListItemPage');

export type FollowListItemPage = z.infer<typeof FollowListItemPageSchema>;
