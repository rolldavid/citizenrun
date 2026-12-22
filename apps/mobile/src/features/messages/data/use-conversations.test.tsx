import type { ConversationView } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useConversations } from './use-conversations';

const PATH = '/v1/conversations';

function conversation(n: number): ConversationView {
  return {
    id: `01890000-0000-7000-8000-${String(3300 + n).padStart(12, '0')}`,
    other: fixtureUser({ avatar: null }),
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
    createdAt: '2026-11-16T12:00:00.000Z',
  };
}

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([
    {
      method: 'GET',
      path: PATH,
      reply: (request) => {
        if (request.query.cursor === undefined) {
          return json(200, { items: [conversation(1), conversation(2)], nextCursor: 'cursor-2' });
        }
        if (request.query.cursor === 'cursor-2') {
          return json(200, { items: [conversation(3)], nextCursor: null });
        }
        return apiError(400, 'invalid_cursor');
      },
    },
  ]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useConversations', () => {
  it('asks for the box and pages by cursor', async () => {
    const { result } = renderHookWithClient(() => useConversations('requests'));
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(stub.requests.map((request) => request.query)).toEqual([{ box: 'requests' }]);
    expect(result.current.hasNextPage).toBe(true);

    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => {
      expect(result.current.data?.pages).toHaveLength(2);
    });
    expect(stub.requests.map((request) => request.query)).toEqual([
      { box: 'requests' },
      { box: 'requests', cursor: 'cursor-2' },
    ]);
    expect(result.current.hasNextPage).toBe(false);
    expect(result.current.data?.pages.flatMap((page) => page.items.map((item) => item.id))).toEqual(
      [conversation(1).id, conversation(2).id, conversation(3).id],
    );
  });

  it('asks for the inbox box', async () => {
    const { result } = renderHookWithClient(() => useConversations('inbox'));
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(stub.requests[0]?.query).toEqual({ box: 'inbox' });
  });

  it('asks for nothing while disabled', async () => {
    const { result } = renderHookWithClient(() => useConversations('inbox', { enabled: false }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current.fetchStatus).toBe('idle');
    expect(stub.requests).toEqual([]);
  });
});
