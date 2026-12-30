import { ApiError } from '@citizenrun/shared';
import type { ConversationView, UnreadMessageCounts } from '@citizenrun/shared';
import {
  getGetConversationQueryKey,
  getGetUnreadMessageCountsQueryKey,
  getListConversationsInfiniteQueryKey,
  getListMessagesInfiniteQueryKey,
} from '@citizenrun/shared/api';
import type { QueryKey } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubMethod, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import type { ChatThread } from './chat-types';
import type { ChatsList } from './chats-list';
import { chatsKeys } from './use-chats';
import { useConversationActions } from './use-conversation-actions';

const ID = '01890000-0000-7000-8000-000000005301';
const MESSAGE = '01890000-0000-7000-8000-000000005302';

const THREAD: ConversationView = {
  id: ID,
  other: fixtureUser({ id: '01890000-0000-7000-8000-000000005303', handle: 'test_other' }),
  state: 'request_incoming',
  muted: false,
  unread: true,
  lastReadId: null,
  otherLastReadId: null,
  canSend: false,
  requestMessagesLeft: null,
  linksClickable: false,
  unverifiedCandidate: false,
  lastMessage: null,
  createdAt: '2026-11-16T11:00:00.000Z',
};

const COUNTS: UnreadMessageCounts = { messages: 1, requests: 1 };

let stub: ApiStub;

function route(method: StubMethod, path: string, reply: StubReply): void {
  stub.use([{ method, path, reply }]);
}

/** The cache as a thread screen holds it: the conversation, its messages, the lists and the counts. */
function seed(): void {
  const client = queryClient.get();
  client.setQueryData(getGetConversationQueryKey(ID), THREAD);
  client.setQueryData(getListMessagesInfiniteQueryKey(ID), {
    pages: [{ items: [], nextCursor: null }],
    pageParams: [undefined],
  });
  client.setQueryData(getListConversationsInfiniteQueryKey(), { pages: [], pageParams: [] });
  client.setQueryData(getGetUnreadMessageCountsQueryKey(), COUNTS);
}

const ROW: ChatThread = {
  kind: 'dm',
  id: ID,
  title: 'Fixture',
  subtitle: null,
  photo: null,
  activityAt: '2026-11-16T11:00:00.000Z',
  preview: null,
  unread: true,
  muted: false,
  subject: null,
  personId: null,
};

function seedInbox(): void {
  queryClient.get().setQueryData<ChatsList>(chatsKeys.list('all'), {
    threads: [ROW],
    nextCursor: null,
    asOf: '2026-11-16T12:00:00.000Z',
    addedByFollowsAt: null,
    joinsOpen: true,
    refreshSeconds: 60,
  });
}

function rows(): readonly ChatThread[] {
  return queryClient.get().getQueryData<ChatsList>(chatsKeys.list('all'))?.threads ?? [];
}

function invalidated(queryKey: QueryKey): boolean | undefined {
  return queryClient.get().getQueryState(queryKey)?.isInvalidated;
}

function cached(queryKey: QueryKey): unknown {
  return queryClient.get().getQueryData(queryKey);
}

function actions(conversationId: string | null = ID) {
  return renderHookWithClient(() => useConversationActions(conversationId)).result.current;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (error: unknown) => error,
  );
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  seed();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useConversationActions', () => {
  it('accept patches the conversation', async () => {
    const accepted: ConversationView = {
      ...THREAD,
      state: 'active',
      canSend: true,
      linksClickable: true,
    };
    route('POST', `/v1/conversations/${ID}/accept`, json(200, accepted));
    await actions().accept();
    expect(cached(getGetConversationQueryKey(ID))).toEqual(accepted);
    expect(invalidated(getGetConversationQueryKey(ID))).toBe(false);
    expect(invalidated(getListConversationsInfiniteQueryKey())).toBe(true);
    expect(invalidated(getGetUnreadMessageCountsQueryKey())).toBe(true);
    expect(invalidated(getListMessagesInfiniteQueryKey(ID))).toBe(true);

    route('POST', `/v1/conversations/${ID}/accept`, apiError(403, 'forbidden'));
    const error = await rejection(actions().accept());
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('forbidden');
  });

  it('mute patches the conversation', async () => {
    const muted: ConversationView = { ...THREAD, muted: true };
    route('PATCH', `/v1/conversations/${ID}`, json(200, muted));
    await actions().setMuted(true);
    expect(stub.requests.at(-1)?.body).toEqual({ muted: true });
    expect(cached(getGetConversationQueryKey(ID))).toEqual(muted);
    expect(invalidated(getListConversationsInfiniteQueryKey())).toBe(true);
    expect(invalidated(getGetUnreadMessageCountsQueryKey())).toBe(false);

    route('PATCH', `/v1/conversations/${ID}`, apiError(404, 'not_found'));
    expect(await rejection(actions().setMuted(false))).toBeInstanceOf(ApiError);
    expect(cached(getGetConversationQueryKey(ID))).toEqual(muted);
  });

  it("decline and delete drop the thread's queries", async () => {
    route('POST', `/v1/conversations/${ID}/decline`, { kind: 'empty', status: 204 });
    await actions().decline();
    expect(cached(getGetConversationQueryKey(ID))).toBeUndefined();
    expect(cached(getListMessagesInfiniteQueryKey(ID))).toBeUndefined();
    expect(invalidated(getListConversationsInfiniteQueryKey())).toBe(true);
    expect(invalidated(getGetUnreadMessageCountsQueryKey())).toBe(true);

    queryClient.get().clear();
    seed();
    route('DELETE', `/v1/conversations/${ID}`, { kind: 'empty', status: 204 });
    await actions().deleteConversation();
    expect(cached(getGetConversationQueryKey(ID))).toBeUndefined();
    expect(cached(getListMessagesInfiniteQueryKey(ID))).toBeUndefined();
    expect(invalidated(getListConversationsInfiniteQueryKey())).toBe(true);
    expect(invalidated(getGetUnreadMessageCountsQueryKey())).toBe(true);

    queryClient.get().clear();
    seed();
    route('POST', `/v1/conversations/${ID}/decline`, apiError(409, 'not_a_request'));
    expect(await rejection(actions().decline())).toBeInstanceOf(ApiError);
    expect(cached(getGetConversationQueryKey(ID))).toEqual(THREAD);
  });

  it('the row of the inbox changes with the thread', async () => {
    seedInbox();
    route('POST', `/v1/conversations/${ID}/read`, { kind: 'empty', status: 204 });
    await actions().markRead(MESSAGE);
    expect(rows()).toEqual([{ ...ROW, unread: false }]);
    route('PATCH', `/v1/conversations/${ID}`, json(200, { ...THREAD, muted: true }));
    await actions().setMuted(true);
    expect(rows()).toEqual([{ ...ROW, unread: false, muted: true }]);
    route('DELETE', `/v1/conversations/${ID}`, { kind: 'empty', status: 204 });
    await actions().deleteConversation();
    expect(rows()).toEqual([]);
  });

  it('remove invalidates the thread', async () => {
    route('DELETE', `/v1/messages/${MESSAGE}`, { kind: 'empty', status: 204 });
    await actions().removeMessage(MESSAGE);
    expect(invalidated(getListMessagesInfiniteQueryKey(ID))).toBe(true);
    expect(invalidated(getGetConversationQueryKey(ID))).toBe(true);
    expect(invalidated(getListConversationsInfiniteQueryKey())).toBe(true);

    route('DELETE', `/v1/messages/${MESSAGE}`, apiError(403, 'forbidden'));
    expect(await rejection(actions().removeMessage(MESSAGE))).toBeInstanceOf(ApiError);
  });

  it('read invalidates counts', async () => {
    route('POST', `/v1/conversations/${ID}/read`, { kind: 'empty', status: 204 });
    await actions().markRead(MESSAGE);
    expect(stub.requests.at(-1)?.body).toEqual({ messageId: MESSAGE });
    expect(invalidated(getGetConversationQueryKey(ID))).toBe(true);
    expect(invalidated(getGetUnreadMessageCountsQueryKey())).toBe(true);
    expect(invalidated(getListConversationsInfiniteQueryKey())).toBe(true);
    expect(invalidated(getListMessagesInfiniteQueryKey(ID))).toBe(false);

    route('POST', `/v1/conversations/${ID}/read`, apiError(400, 'invalid_request'));
    expect(await rejection(actions().markRead(MESSAGE))).toBeInstanceOf(ApiError);
  });

  it('does nothing without a conversation', async () => {
    const none = actions(null);
    await none.accept();
    await none.markRead(MESSAGE);
    await none.deleteConversation();
    expect(stub.requests).toEqual([]);
  });
});
