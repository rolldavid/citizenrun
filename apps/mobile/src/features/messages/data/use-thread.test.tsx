import type { ConversationView, MessageView } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { retryThreadQuery, useConversation, useThreadMessages } from './use-thread';

const ID = '01890000-0000-7000-8000-000000005501';
const CONVERSATION_PATH = `/v1/conversations/${ID}`;
const MESSAGES_PATH = `/v1/conversations/${ID}/messages`;

const THREAD: ConversationView = {
  id: ID,
  other: fixtureUser({ id: '01890000-0000-7000-8000-000000005502', handle: 'test_other' }),
  state: 'active',
  muted: false,
  unread: false,
  lastReadId: null,
  otherLastReadId: null,
  canSend: true,
  requestMessagesLeft: null,
  linksClickable: true,
  unverifiedCandidate: false,
  lastMessage: null,
  createdAt: '2026-11-16T11:00:00.000Z',
};

function message(n: number): MessageView {
  return {
    id: `01890000-0000-7000-8000-0000000056${String(n).padStart(2, '0')}`,
    conversationId: ID,
    senderId: THREAD.other.id,
    isOwn: false,
    status: 'sent',
    collapsed: false,
    removed: false,
    body: `fixture ${String(n)}`,
    photo: null,
    shared: null,
    createdAt: '2026-11-16T12:00:00.000Z',
  };
}

let stub: ApiStub;

function answer(
  path: string,
  reply: (request: RecordedRequest, callIndex: number) => StubReply,
): void {
  stub.use([{ method: 'GET', path, reply }]);
}

function requestsTo(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.path === path);
}

async function advance(ms: number): Promise<void> {
  for (let round = 0; round < 12; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(round === 0 ? ms : 0);
    });
  }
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

describe('the thread queries', () => {
  it('retry only a server failure, twice', () => {
    expect(retryThreadQuery(0, new TypeError('Failed to fetch'))).toBe(true);
    expect(retryThreadQuery(2, new TypeError('Failed to fetch'))).toBe(false);
  });

  it('a 404 is the answer at once', async () => {
    answer(CONVERSATION_PATH, () => apiError(404, 'not_found'));
    const hook = renderHookWithClient(() => useConversation(ID));
    await advance(10_000);
    expect(requestsTo(CONVERSATION_PATH)).toHaveLength(1);
    expect(hook.result.current.error?.code).toBe('not_found');
  });

  it('a 5xx is tried twice more', async () => {
    answer(CONVERSATION_PATH, (_request, callIndex) =>
      callIndex < 2 ? apiError(500, 'internal') : json(200, THREAD),
    );
    const hook = renderHookWithClient(() => useConversation(ID));
    await advance(0);
    await advance(10_000);
    await advance(10_000);
    expect(requestsTo(CONVERSATION_PATH)).toHaveLength(3);
    expect(hook.result.current.data).toEqual(THREAD);
  });

  it('idle while there is no conversation', async () => {
    const hook = renderHookWithClient(() => ({
      conversation: useConversation(null),
      messages: useThreadMessages(null),
    }));
    await advance(0);
    expect(stub.requests).toEqual([]);
    expect(hook.result.current.conversation.fetchStatus).toBe('idle');
    expect(hook.result.current.messages.fetchStatus).toBe('idle');
  });

  it('pages older messages by cursor', async () => {
    answer(MESSAGES_PATH, (request) =>
      request.query['cursor'] === undefined
        ? json(200, { items: [message(3), message(2)], nextCursor: 'older' })
        : json(200, { items: [message(1)], nextCursor: null }),
    );
    const hook = renderHookWithClient(() => useThreadMessages(ID));
    await advance(0);
    expect(hook.result.current.hasNextPage).toBe(true);
    await act(async () => {
      await hook.result.current.fetchNextPage();
    });
    await advance(0);
    expect(requestsTo(MESSAGES_PATH).map((request) => request.query)).toEqual([
      {},
      { cursor: 'older' },
    ]);
    expect(hook.result.current.data?.pages.map((page) => page.items.length)).toEqual([2, 1]);
    expect(hook.result.current.hasNextPage).toBe(false);
  });
});
