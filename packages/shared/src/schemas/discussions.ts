import { z } from 'zod';

// What a page or a follow says about the discussion of an office or a person, and nothing of its
// messages. It names no other member, no count and no time.

/** The kinds of public record that have a discussion. */
export const SubjectKindSchema = z.enum(['office', 'person']);

export type SubjectKind = z.infer<typeof SubjectKindSchema>;

/** The public record a discussion is about, as it is called now. */
export const DiscussionSubjectSchema = z
  .object({
    kind: SubjectKindSchema,
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    /** The place of the office, or of the office the person holds or runs for; null when not known. */
    place: z.string().nullable(),
  })
  .meta({ id: 'DiscussionSubject' });

export type DiscussionSubject = z.infer<typeof DiscussionSubjectSchema>;

/**
 * The viewer's own state in a discussion. `left` offers Rejoin; `closed` takes nobody new and keeps its
 * members reading; `unavailable` gives no reason; `none` offers Discuss.
 */
export const DiscussionStateSchema = z
  .enum([
    'none',
    'joined',
    'left',
    'pending',
    'full',
    'chat_limit',
    'paused',
    'closed',
    'unavailable',
  ])
  .meta({ id: 'DiscussionState' });

export type DiscussionState = z.infer<typeof DiscussionStateSchema>;

/** What a follow and an unfollow say about the chat. `roomId` only of a room the viewer is or was in. */
export const FollowChatSchema = z
  .object({ state: DiscussionStateSchema, roomId: z.uuid().nullable() })
  .meta({ id: 'FollowChat' });

export type FollowChat = z.infer<typeof FollowChatSchema>;
