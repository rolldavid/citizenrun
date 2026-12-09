import type { BlockedUserView } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { BLOCKED_PAGE_SIZE, useMyBlockPages } from './blocked-queries';

const BLOCKED_AT = '2027-01-10T12:00:00.000Z';

function blocked(index: number): BlockedUserView {
  return {
    user: fixtureUser({
      id: `01890000-0000-7000-8000-00000000080${String(index)}`,
      handle: `test_blocked_${String(index)}`,
    }),
    blockedAt: BLOCKED_AT,
  };
}

let stub: ApiStub;

function answerPages(next: StubReply): void {
  stub.use([
    {
      method: 'GET',
      path: '/v1/me/blocks',
      reply: (request) =>
        request.query['cursor'] === undefined
          ? json(200, { items: [blocked(1), blocked(2)], nextCursor: 'fixture-cursor' })
          : next,
    },
  ]);
}

/** Holds every later-page request until the returned function is called. */
function holdNextPages(): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input instanceof Request ? input.url : input).includes('cursor=')) await gate;
    return stubbed(input, init);
  });
  return release;
}

function pageRequests() {
  return stub.requests.filter((request) => request.path === '/v1/me/blocks');
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useMyBlockPages', () => {
  it("lists the viewer's blocks", async () => {
    answerPages(json(200, { items: [blocked(3)], nextCursor: null }));
    const hook = renderHookWithClient(() => useMyBlockPages());
    expect(hook.result.current.status).toBe('loading');

    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(BLOCKED_PAGE_SIZE).toBe(50);
    expect(pageRequests().map((request) => [request.method, request.query])).toEqual([
      ['GET', { limit: '50' }],
    ]);
    expect(hook.result.current.items.map((view) => view.user.handle)).toEqual([
      'test_blocked_1',
      'test_blocked_2',
    ]);

    const release = holdNextPages();
    act(() => {
      hook.result.current.onEndReached();
    });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('loadingMore');
    });
    // A second press while the page is in flight asks nothing more.
    act(() => {
      hook.result.current.onEndReached();
    });
    release();
    await waitFor(() => {
      expect(hook.result.current.status).toBe('end');
    });
    expect(pageRequests().map((request) => request.query)).toEqual([
      { limit: '50' },
      { limit: '50', cursor: 'fixture-cursor' },
    ]);
    expect(hook.result.current.items.map((view) => view.user.handle)).toEqual([
      'test_blocked_1',
      'test_blocked_2',
      'test_blocked_3',
    ]);

    // The end asks nothing more.
    act(() => {
      hook.result.current.onEndReached();
    });
    expect(pageRequests()).toHaveLength(2);
  });

  it('a failed next page keeps the first and can be retried', async () => {
    answerPages(apiError(500, 'internal'));
    const hook = renderHookWithClient(() => useMyBlockPages());
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });

    act(() => {
      hook.result.current.onEndReached();
    });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('moreFailed');
    });
    expect(hook.result.current.items).toHaveLength(2);
    expect(hook.result.current.source.status).toBe('success');

    answerPages(json(200, { items: [], nextCursor: null }));
    act(() => {
      hook.result.current.onRetryMore();
    });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('end');
    });
    expect(pageRequests()).toHaveLength(3);
  });
});
