import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { userSummaryFixture } from './civic.fixtures.ts';
import {
  AcceptConversationParamsSchema,
  ConversationLastMessageSchema,
  ConversationLookupSchema,
  ConversationStateSchema,
  ConversationViewSchema,
  DeclineConversationParamsSchema,
  DeleteConversationParamsSchema,
  DmPolicySchema,
  GetConversationParamsSchema,
  ListConversationsQuerySchema,
  ListConversationsResponseSchema,
  ListMessagesParamsSchema,
  ListMessagesQuerySchema,
  ListMessagesResponseSchema,
  LookupConversationParamsSchema,
  MarkConversationReadBodySchema,
  MarkConversationReadParamsSchema,
  MessageIdSchema,
  MessageInputSchema,
  MessagePhotoSchema,
  MessageStatusSchema,
  MessageViewSchema,
  RemoveMessageParamsSchema,
  SendMessageBodySchema,
  SendMessageParamsSchema,
  SharedItemSchema,
  SharedTypeSchema,
  StartConversationBodySchema,
  StartConversationResponseSchema,
  StartModeSchema,
  UnreadMessageCountsSchema,
  UpdateConversationBodySchema,
  UpdateConversationParamsSchema,
} from './messages.ts';
import type { ConversationView, MessageView } from './messages.ts';

const ID = '01890a5d-ac96-774b-bcce-b302099a8057';
const OTHER_ID = '01890a5d-ac96-774b-bcce-b302099a8058';
const V4_ID = '9b2c3f4e-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
const UPLOAD_KEY = `incoming/${OTHER_ID}/${ID}.jpg`;

type Issue = { path: PropertyKey[]; code: string; params?: Record<string, unknown> | undefined };

function issues(schema: z.ZodType, value: unknown): Issue[] {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues;
}

function summary(found: Issue[]): { path: string; code: string; field: unknown }[] {
  return found.map((issue) => ({
    path: issue.path.join('.'),
    code: issue.code,
    field: issue.params?.['code'] ?? null,
  }));
}

const conversationView: ConversationView = {
  id: ID,
  other: userSummaryFixture,
  state: 'active',
  muted: false,
  unread: true,
  lastReadId: null,
  otherLastReadId: OTHER_ID,
  canSend: true,
  requestMessagesLeft: null,
  linksClickable: true,
  unverifiedCandidate: false,
  lastMessage: {
    id: OTHER_ID,
    isOwn: false,
    kind: 'text',
    sharedType: null,
    preview: 'hello there',
    hidden: false,
    removed: false,
    createdAt: '2026-12-01T10:00:00.000Z',
  },
  createdAt: '2026-12-01T09:00:00.000Z',
};

const messageView: MessageView = {
  id: ID,
  conversationId: OTHER_ID,
  senderId: userSummaryFixture.id,
  isOwn: true,
  status: 'sent',
  collapsed: false,
  removed: false,
  body: 'hello',
  photo: null,
  shared: null,
  createdAt: '2026-12-01T10:00:00.000Z',
};

describe('MessageInput', () => {
  it('a text message parses', () => {
    expect(MessageInputSchema.parse({ id: ID, body: 'hello' })).toEqual({ id: ID, body: 'hello' });
  });

  it('a photo message parses', () => {
    expect(MessageInputSchema.parse({ id: ID, uploadKey: UPLOAD_KEY })).toEqual({
      id: ID,
      uploadKey: UPLOAD_KEY,
    });
  });

  it('a shared item parses', () => {
    const value = { id: ID, shared: { type: 'office', id: OTHER_ID } };
    expect(MessageInputSchema.parse(value)).toEqual(value);
  });

  it('a photo with text parses', () => {
    const value = { id: ID, body: 'look', uploadKey: UPLOAD_KEY };
    expect(MessageInputSchema.parse(value)).toEqual(value);
  });

  it('a shared item with text parses', () => {
    const value = { id: ID, body: 'look', shared: { type: 'post', id: OTHER_ID } };
    expect(MessageInputSchema.parse(value)).toEqual(value);
  });

  it('nothing to send is body required', () => {
    const expected = [{ path: 'body', code: 'custom', field: 'required' }];
    expect(summary(issues(MessageInputSchema, { id: ID }))).toEqual(expected);
    expect(summary(issues(MessageInputSchema, { id: ID, body: '  ' }))).toEqual(expected);
  });

  it('photo and shared together is shared not_allowed', () => {
    const value = { id: ID, uploadKey: UPLOAD_KEY, shared: { type: 'user', id: OTHER_ID } };
    expect(summary(issues(MessageInputSchema, value))).toEqual([
      { path: 'shared', code: 'custom', field: 'not_allowed' },
    ]);
  });

  it('a NUL in the body is invalid_format', () => {
    expect(summary(issues(MessageInputSchema, { id: ID, body: 'a\u0000b' }))).toEqual([
      { path: 'body', code: 'custom', field: 'invalid_format' },
    ]);
  });

  it('2,001 code points is too_long', () => {
    expect(summary(issues(MessageInputSchema, { id: ID, body: 'a'.repeat(2001) }))).toEqual([
      { path: 'body', code: 'custom', field: 'too_long' },
    ]);
  });

  it('a body over 8,000 units fails before normalising', () => {
    expect(summary(issues(MessageInputSchema, { id: ID, body: 'a'.repeat(8001) }))).toEqual([
      { path: 'body', code: 'too_big', field: null },
    ]);
  });

  it('the id must be a lower-case version 7 uuid', () => {
    for (const id of [V4_ID, ID.toUpperCase(), 'not-a-uuid']) {
      expect(summary(issues(MessageInputSchema, { id, body: 'hi' })), id).toEqual([
        { path: 'id', code: 'invalid_format', field: null },
      ]);
    }
    expect(MessageIdSchema.safeParse(ID).success).toBe(true);
  });

  it('an invalid id with no body reports only the id', () => {
    expect(summary(issues(MessageInputSchema, { id: V4_ID }))).toEqual([
      { path: 'id', code: 'invalid_format', field: null },
    ]);
  });

  it('the upload key must be an incoming key', () => {
    for (const uploadKey of [
      `posts/${OTHER_ID}/${ID}/1080.jpg`,
      `incoming/${OTHER_ID}/${ID}.gif`,
    ]) {
      const found = issues(MessageInputSchema, { id: ID, uploadKey });
      expect(
        found.map((issue) => issue.path.join('.')),
        uploadKey,
      ).toEqual(['uploadKey']);
    }
  });

  it('unknown keys are dropped', () => {
    expect(MessageInputSchema.parse({ id: ID, body: 'hi', extra: 1 })).toEqual({
      id: ID,
      body: 'hi',
    });
  });

  it('the schema keeps the body as sent', () => {
    expect(MessageInputSchema.parse({ id: ID, body: '  hi  ' }).body).toBe('  hi  ');
  });

  it('a send body is a message input', () => {
    expect(summary(issues(SendMessageBodySchema, { id: ID }))).toEqual([
      { path: 'body', code: 'custom', field: 'required' },
    ]);
  });

  it('a start body reports nested paths', () => {
    expect(
      summary(issues(StartConversationBodySchema, { userId: OTHER_ID, message: { id: ID } })),
    ).toEqual([{ path: 'message.body', code: 'custom', field: 'required' }]);
    const both = { id: ID, uploadKey: UPLOAD_KEY, shared: { type: 'post', id: OTHER_ID } };
    expect(
      summary(issues(StartConversationBodySchema, { userId: OTHER_ID, message: both })),
    ).toEqual([{ path: 'message.shared', code: 'custom', field: 'not_allowed' }]);
  });
});

describe('list queries and bodies', () => {
  it('list queries take their defaults', () => {
    expect(ListConversationsQuerySchema.parse({})).toEqual({ box: 'inbox', limit: 20 });
    expect(ListMessagesQuerySchema.parse({})).toEqual({ limit: 30 });
    expect(ListConversationsQuerySchema.parse({ box: 'requests', limit: '50' })).toEqual({
      box: 'requests',
      limit: 50,
    });
    for (const schema of [ListConversationsQuerySchema, ListMessagesQuerySchema]) {
      expect(schema.safeParse({ limit: '0' }).success).toBe(false);
      expect(schema.safeParse({ limit: '51' }).success).toBe(false);
      expect(schema.safeParse({ cursor: 'c'.repeat(513) }).success).toBe(false);
      expect(schema.safeParse({ cursor: 'c'.repeat(512) }).success).toBe(true);
    }
    expect(ListConversationsQuerySchema.safeParse({ box: 'all' }).success).toBe(false);
  });

  it('read and mute bodies', () => {
    expect(MarkConversationReadBodySchema.parse({ messageId: ID })).toEqual({ messageId: ID });
    expect(MarkConversationReadBodySchema.safeParse({ messageId: 'x' }).success).toBe(false);
    expect(UpdateConversationBodySchema.parse({ muted: true })).toEqual({ muted: true });
    expect(UpdateConversationBodySchema.safeParse({}).success).toBe(false);
  });
});

describe('response shapes', () => {
  it('a conversation view needs every key', () => {
    expect(ConversationViewSchema.parse(conversationView)).toEqual(conversationView);
    const withoutLastMessage = Object.fromEntries(
      Object.entries(conversationView).filter(([key]) => key !== 'lastMessage'),
    );
    expect(Object.keys(withoutLastMessage)).toHaveLength(12);
    expect(ConversationViewSchema.safeParse(withoutLastMessage).success).toBe(false);
    const empty = { ...conversationView, lastMessage: null };
    expect(ConversationViewSchema.parse(empty)).toEqual(empty);
  });

  it('a request has at most three messages left', () => {
    const outgoing = { ...conversationView, state: 'request_outgoing', requestMessagesLeft: 3 };
    expect(ConversationViewSchema.safeParse(outgoing).success).toBe(true);
    expect(ConversationViewSchema.safeParse({ ...outgoing, requestMessagesLeft: 4 }).success).toBe(
      false,
    );
    expect(ConversationViewSchema.safeParse({ ...outgoing, requestMessagesLeft: -1 }).success).toBe(
      false,
    );
  });

  it('a message view never shows hidden', () => {
    expect(MessageViewSchema.parse(messageView)).toEqual(messageView);
    expect(MessageViewSchema.safeParse({ ...messageView, status: 'hidden' }).success).toBe(false);
  });

  it('each shared item variant parses with null', () => {
    for (const value of [
      { type: 'post', post: null },
      { type: 'office', office: null },
      { type: 'person', person: null },
      { type: 'user', user: null },
    ]) {
      expect(SharedItemSchema.parse(value), value.type).toEqual(value);
    }
    expect(SharedItemSchema.safeParse({ type: 'post', user: null }).success).toBe(false);
    expect(SharedItemSchema.safeParse({ type: 'user', user: userSummaryFixture }).success).toBe(
      true,
    );
  });

  it('unread counts are capped at 100', () => {
    expect(UnreadMessageCountsSchema.parse({ messages: 100, requests: 0 })).toEqual({
      messages: 100,
      requests: 0,
    });
    expect(UnreadMessageCountsSchema.safeParse({ messages: 101, requests: 0 }).success).toBe(false);
    expect(UnreadMessageCountsSchema.safeParse({ messages: 0, requests: -1 }).success).toBe(false);
    expect(UnreadMessageCountsSchema.safeParse({ messages: 0, requests: 101 }).success).toBe(false);
  });

  it('a start answer and a lookup', () => {
    const started = { conversation: conversationView, message: messageView };
    expect(StartConversationResponseSchema.parse(started)).toEqual(started);
    const none = { conversation: null, startMode: 'request' };
    expect(ConversationLookupSchema.parse(none)).toEqual(none);
    expect(ConversationLookupSchema.safeParse({ conversation: null }).success).toBe(false);
    expect(ConversationLookupSchema.safeParse({ ...none, startMode: 'maybe' }).success).toBe(false);
  });
});

describe('component ids', () => {
  it('every shape carries its id', () => {
    const shapes: [string, z.ZodType][] = [
      ['ConversationState', ConversationStateSchema],
      ['MessageStatus', MessageStatusSchema],
      ['SharedType', SharedTypeSchema],
      ['DmPolicy', DmPolicySchema],
      ['StartMode', StartModeSchema],
      ['ConversationLastMessage', ConversationLastMessageSchema],
      ['ConversationView', ConversationViewSchema],
      ['MessagePhoto', MessagePhotoSchema],
      ['SharedItem', SharedItemSchema],
      ['MessageView', MessageViewSchema],
      ['MessageInput', MessageInputSchema],
      ['SendMessageBody', SendMessageBodySchema],
      ['StartConversationBody', StartConversationBodySchema],
      ['ListConversationsQuery', ListConversationsQuerySchema],
      ['ListMessagesQuery', ListMessagesQuerySchema],
      ['MarkConversationReadBody', MarkConversationReadBodySchema],
      ['UpdateConversationBody', UpdateConversationBodySchema],
      ['StartConversationResponse', StartConversationResponseSchema],
      ['UnreadMessageCounts', UnreadMessageCountsSchema],
      ['ConversationLookup', ConversationLookupSchema],
    ];
    expect(shapes).toHaveLength(20);
    for (const [name, schema] of shapes) {
      expect(z.globalRegistry.get(schema)?.id, name).toBe(name);
    }
    expect(z.globalRegistry.get(MessageIdSchema)?.id).toBeUndefined();
  });

  it('the policy enums hold their values', () => {
    expect(DmPolicySchema.options).toEqual(['everyone', 'following', 'none']);
    expect(StartModeSchema.options).toEqual(['active', 'request', 'not_allowed']);
  });
});

describe('params and pages', () => {
  it('a non-uuid path id is refused', () => {
    const idParams: [string, z.ZodType][] = [
      ['GetConversationParams', GetConversationParamsSchema],
      ['ListMessagesParams', ListMessagesParamsSchema],
      ['SendMessageParams', SendMessageParamsSchema],
      ['AcceptConversationParams', AcceptConversationParamsSchema],
      ['DeclineConversationParams', DeclineConversationParamsSchema],
      ['MarkConversationReadParams', MarkConversationReadParamsSchema],
      ['UpdateConversationParams', UpdateConversationParamsSchema],
      ['DeleteConversationParams', DeleteConversationParamsSchema],
      ['RemoveMessageParams', RemoveMessageParamsSchema],
    ];
    for (const [name, schema] of idParams) {
      expect(schema.safeParse({ id: ID }).success, name).toBe(true);
      expect(schema.safeParse({ id: 'not-a-uuid' }).success, name).toBe(false);
      expect(schema.safeParse({ id: `${ID}0` }).success, name).toBe(false);
      expect(schema.safeParse({}).success, name).toBe(false);
      expect(z.globalRegistry.get(schema)?.id, name).toBe(name);
    }
    expect(LookupConversationParamsSchema.safeParse({ userId: ID }).success).toBe(true);
    expect(LookupConversationParamsSchema.safeParse({ userId: 'me' }).success).toBe(false);
    expect(LookupConversationParamsSchema.safeParse({ id: ID }).success).toBe(false);
  });

  it('a conversation page has items and a nullable cursor', () => {
    const page = { items: [conversationView], nextCursor: 'abc' };
    expect(ListConversationsResponseSchema.parse(page)).toEqual(page);
    expect(ListConversationsResponseSchema.safeParse({ items: [], nextCursor: null }).success).toBe(
      true,
    );
    expect(ListConversationsResponseSchema.safeParse({ items: [] }).success).toBe(false);
    expect(
      ListConversationsResponseSchema.safeParse({ items: [messageView], nextCursor: null }).success,
    ).toBe(false);
    expect(z.globalRegistry.get(ListConversationsResponseSchema)?.id).toBe('ConversationViewPage');
  });

  it('a message page has items and a nullable cursor', () => {
    const page = { items: [messageView], nextCursor: null };
    expect(ListMessagesResponseSchema.parse(page)).toEqual(page);
    expect(ListMessagesResponseSchema.safeParse({ items: [], nextCursor: 'x' }).success).toBe(true);
    expect(ListMessagesResponseSchema.safeParse({ nextCursor: null }).success).toBe(false);
    expect(
      ListMessagesResponseSchema.safeParse({ items: [conversationView], nextCursor: null }).success,
    ).toBe(false);
    expect(z.globalRegistry.get(ListMessagesResponseSchema)?.id).toBe('MessageViewPage');
  });
});
