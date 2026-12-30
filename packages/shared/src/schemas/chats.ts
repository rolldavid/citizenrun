import { z } from 'zod';
import { UNREAD_COUNT_CAP } from '../messages/constants.ts';
import { CHATS_PAGE_DEFAULT, CHATS_PAGE_MAX } from '../rooms/limits.ts';
import { InstantSchema, MediaSchema } from './common.ts';
import { RoomSubjectSchema } from './rooms.ts';

// The one list of a person's chats: direct messages, groups and discussions together, by the time of
// the last message they may see.

export const ChatKindSchema = z.enum(['dm', 'group', 'discussion']).meta({ id: 'ChatKind' });

export type ChatKind = z.infer<typeof ChatKindSchema>;

/** The last message of a thread in one line. */
export const ChatPreviewSchema = z
  .object({
    /** The name of who wrote it; null for the viewer's own and in a direct message. */
    author: z.string().nullable(),
    own: z.boolean(),
    text: z.string().nullable(),
    attachment: z.enum(['photo', 'video', 'file']).nullable(),
    /** It shares a public record or a post and has no text of its own. */
    shared: z.boolean(),
  })
  .meta({ id: 'ChatPreview' });

export type ChatPreview = z.infer<typeof ChatPreviewSchema>;

export const ChatThreadSchema = z
  .object({
    kind: ChatKindSchema,
    id: z.uuid(),
    title: z.string(),
    subtitle: z.string().nullable(),
    photo: MediaSchema.nullable(),
    activityAt: InstantSchema,
    preview: ChatPreviewSchema.nullable(),
    unread: z.boolean(),
    muted: z.boolean(),
    /** Of a discussion only. */
    subject: RoomSubjectSchema.nullable(),
    /** Of a direct message only: the account of the other one. */
    personId: z.uuid().nullable(),
  })
  .meta({ id: 'ChatThread' });

export type ChatThread = z.infer<typeof ChatThreadSchema>;

export const ListChatsQuerySchema = z
  .object({
    filter: z.enum(['all', 'dm', 'group', 'discussion']).default('all'),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(CHATS_PAGE_MAX).default(CHATS_PAGE_DEFAULT),
  })
  .meta({ id: 'ListChatsQuery' });

export type ListChatsQuery = z.infer<typeof ListChatsQuerySchema>;

const RefreshSecondsSchema = z.number().int().min(1);

export const ChatsPageSchema = z
  .object({
    threads: z.array(ChatThreadSchema),
    nextCursor: z.string().max(512).nullable(),
    asOf: InstantSchema,
    /** Something moved after `asOf`: the first page is worth reading again. */
    headChanged: z.boolean(),
    /** When discussions of earlier follows were last added without a word; on the first page only. */
    addedByFollowsAt: InstantSchema.nullable(),
    /** False while nobody is let into a room: chats open soon, or are paused. */
    joinsOpen: z.boolean(),
    /** How often to ask while the list is open; it grows when the server is busy. */
    refreshSeconds: RefreshSecondsSchema,
  })
  .meta({ id: 'ChatsPage' });

export type ChatsPage = z.infer<typeof ChatsPageSchema>;

const CountSchema = z.number().int().min(0).max(UNREAD_COUNT_CAP);

/** Threads with something unread; 100 means 100 or more. Muted rooms do not count. */
export const ChatsUnreadSchema = z
  .object({
    dms: CountSchema,
    groups: CountSchema,
    discussions: CountSchema,
    requests: CountSchema,
    invitations: CountSchema,
    /** Direct messages, groups and discussions together. */
    threads: CountSchema,
    /** A text of a protected chat waits for the device that asks. Not how many, and not in which. */
    waiting: z.boolean(),
    refreshSeconds: RefreshSecondsSchema,
  })
  .meta({ id: 'ChatsUnread' });

export type ChatsUnread = z.infer<typeof ChatsUnreadSchema>;
