import { ApiError } from '@citizenrun/shared';
import type { ConversationLookup } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { fetchConversationLookup, useConversationLookup } from './use-conversation-lookup';

const USER = '01890000-0000-7000-8000-000000003401';
const PATH = `/v1/conversations/with/${USER}`;
const NEW_PAIR: ConversationLookup = { conversation: null, startMode: 'request' };

let stub: ApiStub;

function answer(reply: StubReply | ((callIndex: number) => StubReply)): void {
  stub.use([
    {
      method: 'GET',
      path: PATH,
      reply: (_request, callIndex) => (typeof reply === 'function' ? reply(callIndex) : reply),
    },
  ]);
}

async function settle(promise: Promise<unknown>): Promise<unknown> {
  const outcome = promise.then(
    (value) => ({ ok: true, value }),
    (error: unknown) => ({ ok: false, error }),
  );
  // Each retry waits on TanStack's own back-off timer.
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
  }
  return outcome;
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchConversationLookup', () => {
  it('lookup is never cached', async () => {
    answer(json(200, NEW_PAIR));
    const client = queryClient.get();
    await expect(fetchConversationLookup(client, USER)).resolves.toEqual(NEW_PAIR);
    await expect(fetchConversationLookup(client, USER)).resolves.toEqual(NEW_PAIR);
    expect(stub.requests.map((request) => request.path)).toEqual([PATH, PATH]);
  });

  it('does not retry a 404', async () => {
    answer(apiError(404, 'not_found'));
    const error: unknown = await fetchConversationLookup(queryClient.get(), USER).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('not_found');
    expect(stub.requests).toHaveLength(1);
  });

  it('retries a 503 once before it answers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    answer((callIndex) => (callIndex === 0 ? apiError(503, 'unavailable') : json(200, NEW_PAIR)));
    const outcome = await settle(fetchConversationLookup(queryClient.get(), USER));
    expect(outcome).toEqual({ ok: true, value: NEW_PAIR });
    expect(stub.requests).toHaveLength(2);
  });

  it('gives up after two retries of a server failure', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    answer(apiError(503, 'unavailable'));
    const outcome = await settle(fetchConversationLookup(queryClient.get(), USER));
    expect(outcome).toMatchObject({ ok: false });
    expect(stub.requests).toHaveLength(3);
  });
});

describe('useConversationLookup', () => {
  it('asks for nothing while the user is null', async () => {
    answer(json(200, NEW_PAIR));
    const { result } = renderHookWithClient(() => useConversationLookup(null));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current.fetchStatus).toBe('idle');
    expect(result.current.data).toBeUndefined();
    expect(stub.requests).toEqual([]);
  });

  it('answers the lookup for a user', async () => {
    answer(json(200, NEW_PAIR));
    const { result } = renderHookWithClient(() => useConversationLookup(USER));
    await waitFor(() => {
      expect(result.current.data).toEqual(NEW_PAIR);
    });
    expect(stub.requests.map((request) => request.path)).toEqual([PATH]);
  });
});
