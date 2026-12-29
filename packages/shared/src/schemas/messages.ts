import { z } from 'zod';
import {
  CONVERSATIONS_PAGE_DEFAULT,
  CONVERSATIONS_PAGE_MAX,
  MESSAGE_BODY_MAX_INPUT_UNITS,
  MESSAGES_PAGE_DEFAULT,
  MESSAGES_PAGE_MAX,
  REQUEST_MESSAGES_BEFORE_ANSWER,
  UNREAD_COUNT_CAP,
} from '../messages/constants.ts';
import { MessageBodyError, normalizeMessageBody } from '../messages/content.ts';
import { FILE_NAME_MAX_INPUT_UNITS } from '../rooms/file-name.ts';
import { ChatAttachmentSchema } from './attachments.ts';
import { OfficeSummarySchema, PersonSummarySchema } from './civic.ts';
import { InstantSchema, MediaSchema, pageSchema } from './common.ts';
import { PostViewSchema } from './posts.ts';
import { UserSummarySchema } from './users.ts';

export * from './dm-policy.ts';

// The shapes of the messages area: conversations, messages and their requests and responses.

/** The viewer's view of a conversation's status. */
export const ConversationStateSchema = z
  .enum(['active', 'request_incoming', 'request_outgoing'])
  .meta({ id: 'ConversationState' });

export type ConversationState = z.infer<typeof ConversationStateSchema>;

/** A message's status as the viewer sees it; a stored `hidden` message is returned as `sent`. */
export const MessageStatusSchema = z
  .enum(['processing', 'sent', 'blocked'])
  .meta({ id: 'MessageStatus' });

export type MessageStatus = z.infer<typeof MessageStatusSchema>;

/** What a message can share. */
export const SharedTypeSchema = z
  .enum(['post', 'office', 'person', 'user'])
  .meta({ id: 'SharedType' });

export type SharedType = z.infer<typeof SharedTypeSchema>;

/** What starting a conversation would create (L-message-policy). */
export const StartModeSchema = z
  .enum(['active', 'request', 'not_allowed'])
  .meta({ id: 'StartMode' });

export type StartMode = z.infer<typeof StartModeSchema>;

/** The newest delivered message of a conversation, as its list row shows it. */
export const ConversationLastMessageSchema = z
  .object({
    id: z.uuid(),
    isOwn: z.boolean(),
    kind: z.enum(['text', 'photo', 'shared']),
    sharedType: SharedTypeSchema.nullable(),
    preview: z.string().nullable(),
    /** Set when it carries a video or a file; its `kind` is then `text`. */
    attachment: z.enum(['video', 'file']).optional(),
    hidden: z.boolean(),
    removed: z.boolean(),
    createdAt: InstantSchema,
  })
  .meta({ id: 'ConversationLastMessage' });

export type ConversationLastMessage = z.infer<typeof ConversationLastMessageSchema>;

/** A conversation as the viewer sees it. */
export const ConversationViewSchema = z
  .object({
    id: z.uuid(),
    other: UserSummarySchema,
    state: ConversationStateSchema,
    muted: z.boolean(),
    unread: z.boolean(),
    lastReadId: z.uuid().nullable(),
    otherLastReadId: z.uuid().nullable(),
    canSend: z.boolean(),
    requestMessagesLeft: z.number().int().min(0).max(REQUEST_MESSAGES_BEFORE_ANSWER).nullable(),
    linksClickable: z.boolean(),
    unverifiedCandidate: z.boolean(),
    lastMessage: ConversationLastMessageSchema.nullable(),
    createdAt: InstantSchema,
  })
  .meta({ id: 'ConversationView' });

export type ConversationView = z.infer<typeof ConversationViewSchema>;

/** A message's photo: the thumbnail and the full rendition. */
export const MessagePhotoSchema = z
  .object({ thumb: MediaSchema, full: MediaSchema })
  .meta({ id: 'MessagePhoto' });

export type MessagePhoto = z.infer<typeof MessagePhotoSchema>;

/** A shared item resolved for the viewer; null means it is no longer available. */
export const SharedItemSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('post'), post: PostViewSchema.nullable() }),
    z.object({ type: z.literal('office'), office: OfficeSummarySchema.nullable() }),
    z.object({ type: z.literal('person'), person: PersonSummarySchema.nullable() }),
    z.object({ type: z.literal('user'), user: UserSummarySchema.nullable() }),
  ])
  .meta({ id: 'SharedItem' });

export type SharedItem = z.infer<typeof SharedItemSchema>;

/** A message as the viewer sees it. */
export const MessageViewSchema = z
  .object({
    id: z.uuid(),
    conversationId: z.uuid(),
    senderId: z.uuid(),
    isOwn: z.boolean(),
    status: MessageStatusSchema,
    collapsed: z.boolean(),
    removed: z.boolean(),
    body: z.string().nullable(),
    photo: MessagePhotoSchema.nullable(),
    /** A video or a file; a photo is in `photo`. */
    attachment: ChatAttachmentSchema.nullable().optional(),
    shared: SharedItemSchema.nullable(),
    createdAt: InstantSchema,
  })
  .meta({ id: 'MessageView' });

export type MessageView = z.infer<typeof MessageViewSchema>;

/** A client-generated message id: a lower-case version 7 uuid. Its time window is the service's. */
export const MessageIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

/** A message to send (L-message-content); unknown keys are dropped and the services normalise the body. */
export const MessageInputSchema = z
  .object({
    id: MessageIdSchema,
    body: z.string().max(MESSAGE_BODY_MAX_INPUT_UNITS).optional(),
    uploadKey: z
      .string()
      .regex(/^incoming\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/)
      .optional(),
    /** A video or a file uploaded for `chat`. A photo is sent with `uploadKey`. */
    attachmentUploadId: z.uuid().optional(),
    /** What the sender's device calls the file; of a file only, and tidied before it is stored. */
    fileName: z.string().max(FILE_NAME_MAX_INPUT_UNITS).optional(),
    shared: z.object({ type: SharedTypeSchema, id: z.uuid() }).optional(),
  })
  .check((ctx) => {
    // A property already failed: report only that.
    if (ctx.issues.length > 0) return;
    const input = ctx.value;
    let body: string | null = null;
    if (input.body !== undefined) {
      try {
        body = normalizeMessageBody(input.body);
      } catch (error) {
        if (!(error instanceof MessageBodyError)) throw error;
        ctx.issues.push({
          code: 'custom',
          input,
          path: ['body'],
          message: error.code,
          params: { code: error.code },
        });
        return;
      }
    }
    const uploads = [input.uploadKey, input.attachmentUploadId].filter((one) => one !== undefined);
    if (body === null && uploads.length === 0 && input.shared === undefined) {
      ctx.issues.push({
        code: 'custom',
        input,
        path: ['body'],
        message: 'required',
        params: { code: 'required' },
      });
    }
    if (uploads.length > 1) {
      ctx.issues.push({
        code: 'custom',
        input,
        path: ['attachmentUploadId'],
        message: 'not_allowed',
        params: { code: 'not_allowed' },
      });
    }
    if (uploads.length > 0 && input.shared !== undefined) {
      ctx.issues.push({
        code: 'custom',
        input,
        path: ['shared'],
        message: 'not_allowed',
        params: { code: 'not_allowed' },
      });
    }
  })
  .meta({ id: 'MessageInput' });

export type MessageInput = z.infer<typeof MessageInputSchema>;

/** The body of E-MSG-05. */
export const SendMessageBodySchema = MessageInputSchema.meta({ id: 'SendMessageBody' });

export type SendMessageBody = z.infer<typeof SendMessageBodySchema>;

/** The body of E-MSG-02: the other user and the first message. */
export const StartConversationBodySchema = z
  .object({ userId: z.uuid(), message: MessageInputSchema })
  .meta({ id: 'StartConversationBody' });

export type StartConversationBody = z.infer<typeof StartConversationBodySchema>;

/** The query of E-MSG-01. */
export const ListConversationsQuerySchema = z
  .object({
    box: z.enum(['inbox', 'requests']).default('inbox'),
    cursor: z.string().max(512).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(CONVERSATIONS_PAGE_MAX)
      .default(CONVERSATIONS_PAGE_DEFAULT),
  })
  .meta({ id: 'ListConversationsQuery' });

export type ListConversationsQuery = z.infer<typeof ListConversationsQuerySchema>;

/** The query of E-MSG-04. */
export const ListMessagesQuerySchema = z
  .object({
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(MESSAGES_PAGE_MAX).default(MESSAGES_PAGE_DEFAULT),
  })
  .meta({ id: 'ListMessagesQuery' });

export type ListMessagesQuery = z.infer<typeof ListMessagesQuerySchema>;

/** The body of E-MSG-09: the newest message the viewer has read. */
export const MarkConversationReadBodySchema = z
  .object({ messageId: z.uuid() })
  .meta({ id: 'MarkConversationReadBody' });

export type MarkConversationReadBody = z.infer<typeof MarkConversationReadBodySchema>;

/** The body of E-MSG-10. */
export const UpdateConversationBodySchema = z
  .object({ muted: z.boolean() })
  .meta({ id: 'UpdateConversationBody' });

export type UpdateConversationBody = z.infer<typeof UpdateConversationBodySchema>;

/** The answer of E-MSG-02. */
export const StartConversationResponseSchema = z
  .object({ conversation: ConversationViewSchema, message: MessageViewSchema })
  .meta({ id: 'StartConversationResponse' });

export type StartConversationResponse = z.infer<typeof StartConversationResponseSchema>;

/** The message badges (L-unread-count); 100 means 100 or more. */
export const UnreadMessageCountsSchema = z
  .object({
    messages: z.number().int().min(0).max(UNREAD_COUNT_CAP),
    requests: z.number().int().min(0).max(UNREAD_COUNT_CAP),
  })
  .meta({ id: 'UnreadMessageCounts' });

export type UnreadMessageCounts = z.infer<typeof UnreadMessageCountsSchema>;

/** The answer of E-MSG-13: the pair's conversation, or what starting one would create. */
export const ConversationLookupSchema = z
  .object({
    conversation: ConversationViewSchema.nullable(),
    startMode: StartModeSchema.nullable(),
  })
  .meta({ id: 'ConversationLookup' });

export type ConversationLookup = z.infer<typeof ConversationLookupSchema>;

/** One page of E-MSG-01. */
export const ListConversationsResponseSchema = pageSchema(
  ConversationViewSchema,
  'ConversationViewPage',
);

export type ListConversationsResponse = z.infer<typeof ListConversationsResponseSchema>;

/** One page of E-MSG-04, newest first. */
export const ListMessagesResponseSchema = pageSchema(MessageViewSchema, 'MessageViewPage');

export type ListMessagesResponse = z.infer<typeof ListMessagesResponseSchema>;

// The path parameters: a conversation id, a message id or a user id.
const ConversationIdParams = { id: z.uuid() };

/** The path of E-MSG-03. */
export const GetConversationParamsSchema = z
  .object(ConversationIdParams)
  .meta({ id: 'GetConversationParams' });

export type GetConversationParams = z.infer<typeof GetConversationParamsSchema>;

/** The path of E-MSG-04. */
export const ListMessagesParamsSchema = z
  .object(ConversationIdParams)
  .meta({ id: 'ListMessagesParams' });

export type ListMessagesParams = z.infer<typeof ListMessagesParamsSchema>;

/** The path of E-MSG-05. */
export const SendMessageParamsSchema = z
  .object(ConversationIdParams)
  .meta({ id: 'SendMessageParams' });

export type SendMessageParams = z.infer<typeof SendMessageParamsSchema>;

/** The path of E-MSG-07. */
export const AcceptConversationParamsSchema = z
  .object(ConversationIdParams)
  .meta({ id: 'AcceptConversationParams' });

export type AcceptConversationParams = z.infer<typeof AcceptConversationParamsSchema>;

/** The path of E-MSG-08. */
export const DeclineConversationParamsSchema = z
  .object(ConversationIdParams)
  .meta({ id: 'DeclineConversationParams' });

export type DeclineConversationParams = z.infer<typeof DeclineConversationParamsSchema>;

/** The path of E-MSG-09. */
export const MarkConversationReadParamsSchema = z
  .object(ConversationIdParams)
  .meta({ id: 'MarkConversationReadParams' });

export type MarkConversationReadParams = z.infer<typeof MarkConversationReadParamsSchema>;

/** The path of E-MSG-10. */
export const UpdateConversationParamsSchema = z
  .object(ConversationIdParams)
  .meta({ id: 'UpdateConversationParams' });

export type UpdateConversationParams = z.infer<typeof UpdateConversationParamsSchema>;

/** The path of E-MSG-11. */
export const DeleteConversationParamsSchema = z
  .object(ConversationIdParams)
  .meta({ id: 'DeleteConversationParams' });

export type DeleteConversationParams = z.infer<typeof DeleteConversationParamsSchema>;

/** The path of E-MSG-06: the message. */
export const RemoveMessageParamsSchema = z
  .object({ id: z.uuid() })
  .meta({ id: 'RemoveMessageParams' });

export type RemoveMessageParams = z.infer<typeof RemoveMessageParamsSchema>;

/** The path of E-MSG-13: the other user. */
export const LookupConversationParamsSchema = z
  .object({ userId: z.uuid() })
  .meta({ id: 'LookupConversationParams' });

export type LookupConversationParams = z.infer<typeof LookupConversationParamsSchema>;
