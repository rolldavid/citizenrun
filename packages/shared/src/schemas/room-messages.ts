import { z } from 'zod';
import { MESSAGE_BODY_MAX_INPUT_UNITS } from '../messages/constants.ts';
import { MessageBodyError, normalizeMessageBody } from '../messages/content.ts';
import {
  ROOM_CHANGES_PAGE_MAX,
  ROOM_MESSAGES_PAGE_DEFAULT,
  ROOM_MESSAGES_PAGE_MAX,
} from '../rooms/limits.ts';
import { InstantSchema } from './common.ts';
import { SubjectKindSchema } from './discussions.ts';
import { SharedItemSchema } from './messages.ts';
import { UserSummarySchema } from './users.ts';

// The messages of a room as one member sees them, and what sends, reads and removes them. A position
// is a message's place in the room; a revision counts the changes of the room.

const PositionSchema = z.number().int().min(0);
const RevisionSchema = z.number().int().min(0);

/** What a message carries beside its text. `processing`: not shown to others yet. */
export const ChatAttachmentSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['photo', 'video', 'file']),
    state: z.enum(['processing', 'ready', 'blocked']),
    name: z.string().nullable(),
    contentType: z.string(),
    sizeBytes: z.number().int().min(0),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    durationMs: z.number().int().nullable(),
    blurhash: z.string().nullable(),
  })
  .meta({ id: 'ChatAttachment' });

export type ChatAttachment = z.infer<typeof ChatAttachmentSchema>;

/** The message an answer belongs to. Everything but its id is null when the viewer may not see it. */
export const RoomReplySchema = z
  .object({
    messageId: z.uuid(),
    position: PositionSchema.nullable(),
    author: UserSummarySchema.nullable(),
    /** The first words of its text; null when it has none. */
    text: z.string().nullable(),
  })
  .meta({ id: 'RoomReply' });

export type RoomReply = z.infer<typeof RoomReplySchema>;

/** A message of a room as the viewer sees it. */
export const RoomMessageViewSchema = z
  .object({
    id: z.uuid(),
    /** Null until it has its place in the room: only its author sees such a one. */
    position: PositionSchema.nullable(),
    /** The key it was sent with, for its author only. */
    sendKey: z.uuid().nullable(),
    /** Null for a removed message and for a deleted account. */
    author: UserSummarySchema.nullable(),
    own: z.boolean(),
    sentAt: InstantSchema,
    /** `processing`, `held` and `blocked` are told to its author only. */
    status: z.enum(['processing', 'sent', 'held', 'blocked', 'removed']),
    body: z.string().nullable(),
    replyTo: RoomReplySchema.nullable(),
    attachment: ChatAttachmentSchema.nullable(),
    shared: SharedItemSchema.nullable(),
    canRemove: z.boolean(),
  })
  .meta({ id: 'RoomMessageView' });

export type RoomMessageView = z.infer<typeof RoomMessageViewSchema>;

/** A message to send. The same `sendKey` with the same content is the same message. */
export const RoomMessageInputSchema = z
  .object({
    sendKey: z.uuid(),
    /** The membership the person writes under. */
    epoch: z.number().int().min(1),
    body: z.string().max(MESSAGE_BODY_MAX_INPUT_UNITS).optional(),
    replyToId: z.uuid().optional(),
    uploadId: z.uuid().optional(),
    shared: z.object({ type: SubjectKindSchema, id: z.uuid() }).optional(),
  })
  .check((ctx) => {
    if (ctx.issues.length > 0) {
      return;
    }
    const input = ctx.value;
    const refuse = (path: 'body' | 'shared', code: string): void => {
      ctx.issues.push({ code: 'custom', input, path: [path], message: code, params: { code } });
    };
    let body: string | null = null;
    try {
      body = input.body === undefined ? null : normalizeMessageBody(input.body);
    } catch (error) {
      if (!(error instanceof MessageBodyError)) {
        throw error;
      }
      refuse('body', error.code);
      return;
    }
    if (body === null && input.uploadId === undefined && input.shared === undefined) {
      refuse('body', 'required');
    }
    if (input.uploadId !== undefined && input.shared !== undefined) {
      refuse('shared', 'not_allowed');
    }
  })
  .meta({ id: 'RoomMessageInput' });

export type RoomMessageInput = z.infer<typeof RoomMessageInputSchema>;

const positionParam = z.coerce.number().int().min(0).optional();

/** One of `before`, `after` and `around`, or none for the newest messages. */
export const ListRoomMessagesQuerySchema = z
  .object({
    before: positionParam,
    after: positionParam,
    around: positionParam,
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(ROOM_MESSAGES_PAGE_MAX)
      .default(ROOM_MESSAGES_PAGE_DEFAULT),
  })
  .check((ctx) => {
    const { before, after, around } = ctx.value;
    if ([before, after, around].filter((position) => position !== undefined).length > 1) {
      ctx.issues.push({
        code: 'custom',
        input: ctx.value,
        path: ['after'],
        message: 'not_allowed',
        params: { code: 'not_allowed' },
      });
    }
  })
  .meta({ id: 'ListRoomMessagesQuery' });

export type ListRoomMessagesQuery = z.infer<typeof ListRoomMessagesQuerySchema>;

export const RoomMessagesPageSchema = z
  .object({
    /** By rising position. */
    messages: z.array(RoomMessageViewSchema),
    /** The viewer's own without a position yet; on the page of the newest messages only. */
    pending: z.array(RoomMessageViewSchema),
    hasBefore: z.boolean(),
    hasAfter: z.boolean(),
    /** What to ask `before` and `after` with for the next page; null without one. */
    before: PositionSchema.nullable(),
    after: PositionSchema.nullable(),
    /** Where to go on asking for changes. */
    revision: RevisionSchema,
  })
  .meta({ id: 'RoomMessagesPage' });

export type RoomMessagesPage = z.infer<typeof RoomMessagesPageSchema>;

export const ListRoomChangesQuerySchema = z
  .object({
    after: z.coerce.number().int().min(0),
    /** The membership the pages were read under: another one now means they are read again. */
    epoch: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(ROOM_CHANGES_PAGE_MAX).default(ROOM_CHANGES_PAGE_MAX),
  })
  .meta({ id: 'ListRoomChangesQuery' });

export type ListRoomChangesQuery = z.infer<typeof ListRoomChangesQuerySchema>;

export const RoomChangesSchema = z
  .object({
    changed: z.array(RoomMessageViewSchema),
    /** Messages the viewer could see before and may not see now. */
    removedIds: z.array(z.uuid()),
    revision: RevisionSchema,
    /** Ask again at once with `revision`. */
    more: z.boolean(),
    /** Too much has changed: read the newest page again. Nothing else is in the answer then. */
    reset: z.boolean(),
  })
  .meta({ id: 'RoomChanges' });

export type RoomChanges = z.infer<typeof RoomChangesSchema>;

export const RoomMessageParamsSchema = z.object({ id: z.uuid() }).meta({ id: 'RoomMessageParams' });

export type RoomMessageParams = z.infer<typeof RoomMessageParamsSchema>;

export const ReadRoomBodySchema = z
  .strictObject({ epoch: z.number().int().min(1), position: PositionSchema })
  .meta({ id: 'ReadRoomBody' });

export type ReadRoomBody = z.infer<typeof ReadRoomBodySchema>;

export const ReadRoomResponseSchema = z
  .object({ position: PositionSchema })
  .meta({ id: 'ReadRoomResponse' });

export type ReadRoomResponse = z.infer<typeof ReadRoomResponseSchema>;

export const UpdateRoomMemberBodySchema = z
  .strictObject({ muted: z.boolean() })
  .meta({ id: 'UpdateRoomMemberBody' });

export type UpdateRoomMemberBody = z.infer<typeof UpdateRoomMemberBodySchema>;
