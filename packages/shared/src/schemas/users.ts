import { z } from 'zod';
import { MediaSchema } from './common.ts';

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
