import type {
  ConversationLookup,
  ConversationView,
  MessageView,
  StartConversationResponse,
} from '@citizenrun/shared';
import {
  getGetConversationQueryKey,
  getListConversationsInfiniteQueryKey,
  getListMessagesInfiniteQueryKey,
  getLookupConversationQueryKey,
} from '@citizenrun/shared/api';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useLocalSends } from './use-send-message';
import type { LocalSend } from './use-send-message';
import { useStartConversation } from './use-start-conversation';

const CONVERSATION = '01890000-0000-7000-8000-000000005101';
const OTHER = fixtureUser({ id: '01890000-0000-7000-8000-000000005102', handle: 'test_other' });
const VIEWER = '01890000-0000-7000-8000-000000005103';
const MESSAGE_ID = '019a89f6-2000-7000-8000-000000005104';
const START = '/v1/conversations';

const THREAD: ConversationView = {
  id: CONVERSATION,
  other: OTHER,
  state: 'request_outgoing',
  muted: false,
  unread: false,
  lastReadId: MESSAGE_ID,
  otherLastReadId: null,
  canSend: true,
  requestMessagesLeft: 2,
  linksClickable: false,
  unverifiedCandidate: false,
  lastMessage: null,
  createdAt: '2025-11-16T00:00:00.000Z',
};

const MESSAGE: MessageView = {
  id: MESSAGE_ID,
  conversationId: CONVERSATION,
  senderId: VIEWER,
  isOwn: true,
  status: 'sent',
  collapsed: false,
  removed: false,
  body: 'fixture hello',
  photo: null,
  shared: null,
  createdAt: '2025-11-16T00:00:00.000Z',
};

const ANSWER: StartConversationResponse = { conversation: THREAD, message: MESSAGE };

const FIRST: LocalSend = {
  conversationId: null,
  recipientId: OTHER.id,
  input: { id: MESSAGE_ID, body: 'fixture hello' },
  local: { attachment: null, sharing: null },
};

let stub: ApiStub;

function answer(reply: (callIndex: number) => StubReply): void {
  stub.use([{ method: 'POST', path: START, reply: (_request, callIndex) => reply(callIndex) }]);
}

function sent(): unknown[] {
  return stub.requests.filter((request) => request.path === START).map((request) => request.body);
}

async function flush(): Promise<void> {
  for (let round = 0; round < 12; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await flush();
}

function render() {
  return renderHookWithClient(() => ({
    starter: useStartConversation(),
    local: useLocalSends({ conversationId: null, recipientId: OTHER.id }),
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useStartConversation', () => {
  it('seeds the thread and the lookup', async () => {
    const client = queryClient.get();
    client.setQueryData(getListConversationsInfiniteQueryKey(), { pages: [], pageParams: [] });
    client.setQueryData<ConversationLookup>(getLookupConversationQueryKey(OTHER.id), {
      conversation: null,
      startMode: 'request',
    });
    answer(() => json(201, ANSWER));
    const hook = render();
    act(() => {
      hook.result.current.starter.start(FIRST);
    });
    await flush();

    expect(sent()).toEqual([
      { userId: OTHER.id, message: { id: MESSAGE_ID, body: 'fixture hello' } },
    ]);
    expect(client.getQueryData(getGetConversationQueryKey(CONVERSATION))).toEqual(THREAD);
    expect(client.getQueryData(getListMessagesInfiniteQueryKey(CONVERSATION))).toEqual({
      pages: [{ items: [MESSAGE], nextCursor: null }],
      pageParams: [undefined],
    });
    expect(client.getQueryData(getLookupConversationQueryKey(OTHER.id))).toEqual({
      conversation: THREAD,
      startMode: null,
    });
    expect(client.getQueryState(getListConversationsInfiniteQueryKey())?.isInvalidated).toBe(true);
    expect(hook.result.current.local).toEqual([]);
  });

  it('a thread already cached gets the message once', async () => {
    const client = queryClient.get();
    const older: MessageView = { ...MESSAGE, id: '019a89f6-1000-7000-8000-000000005105' };
    client.setQueryData(getListMessagesInfiniteQueryKey(CONVERSATION), {
      pages: [{ items: [older], nextCursor: null }],
      pageParams: [undefined],
    });
    answer(() => json(200, ANSWER));
    const hook = render();
    act(() => {
      hook.result.current.starter.start(FIRST);
    });
    await flush();
    expect(client.getQueryData(getListMessagesInfiniteQueryKey(CONVERSATION))).toEqual({
      pages: [{ items: [MESSAGE, older], nextCursor: null }],
      pageParams: [undefined],
    });
  });

  it('same retry rules', async () => {
    answer((callIndex) => (callIndex === 0 ? apiError(503, 'unavailable') : json(200, ANSWER)));
    const hook = render();
    act(() => {
      hook.result.current.starter.start(FIRST);
    });
    await flush();
    expect(sent()).toHaveLength(1);
    await advance(999);
    expect(sent()).toHaveLength(1);
    await advance(1);
    await advance(1);
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toEqual(sent()[0]);
    expect(hook.result.current.local).toEqual([]);
  });

  it('a refusal stays as a failed send until retried with the same id', async () => {
    answer(() => apiError(403, 'messages_not_allowed'));
    const hook = render();
    act(() => {
      hook.result.current.starter.start(FIRST);
    });
    await flush();
    await advance(10_000);
    expect(sent()).toHaveLength(1);
    expect(hook.result.current.local).toEqual([
      expect.objectContaining({ status: 'error', errorCode: 'messages_not_allowed' }),
    ]);

    answer(() => json(200, ANSWER));
    act(() => {
      hook.result.current.starter.retry(MESSAGE_ID);
    });
    await flush();
    await advance(1);
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toEqual(sent()[0]);
    expect(hook.result.current.local).toEqual([]);
  });
});
