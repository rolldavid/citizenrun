import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureFeedOffice, fixtureFeedUser, userSuggestion } from '@/lib/optimistic-feed.fixtures';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useAsideSuggestions, useDeadlinesNearYou } from './use-aside';

const OFFICES_PATH = '/v1/offices';
const SUGGESTIONS_PATH = '/v1/suggestions';
const OFFICE = fixtureFeedOffice(40);
const SUGGESTION = userSuggestion(fixtureFeedUser(41));

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([
    {
      method: 'GET',
      path: OFFICES_PATH,
      reply: json(200, { items: [OFFICE], nextCursor: null, total: 1 }),
    },
    {
      method: 'GET',
      path: SUGGESTIONS_PATH,
      reply: json(200, { items: [SUGGESTION], nextCursor: null }),
    },
  ]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useDeadlinesNearYou', () => {
  it("deadlines use the right column's query", async () => {
    const hook = renderHookWithClient(() => useDeadlinesNearYou(true));
    expect(hook.result.current).toEqual({ status: 'loading', items: [], errorCode: null });

    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });

    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({ method: 'GET', path: OFFICES_PATH });
    expect(stub.requests[0]?.query).toEqual({
      scope: 'mine',
      sort: 'deadline',
      deadlineWithin: '45',
      limit: '5',
    });
    expect(hook.result.current.items).toEqual([OFFICE]);
    expect(hook.result.current.errorCode).toBeNull();
  });

  it('reports a refusal as an error with its code', async () => {
    stub.use([{ method: 'GET', path: OFFICES_PATH, reply: apiError(400, 'invalid_request') }]);
    const hook = renderHookWithClient(() => useDeadlinesNearYou(true));

    await waitFor(() => {
      expect(hook.result.current.status).toBe('error');
    });
    expect(hook.result.current.items).toEqual([]);
    expect(hook.result.current.errorCode).toBe('invalid_request');
  });
});

describe('useAsideSuggestions', () => {
  it('suggestions ask for three', async () => {
    const hook = renderHookWithClient(() => useAsideSuggestions(true));

    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });

    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({ method: 'GET', path: SUGGESTIONS_PATH });
    expect(stub.requests[0]?.query).toEqual({ limit: '3' });
    expect(hook.result.current.items).toEqual([SUGGESTION]);
  });
});

describe('the right column while it is not shown', () => {
  it('nothing is requested while disabled', async () => {
    const hook = renderHookWithClient(
      ({ enabled }: { enabled: boolean }) => ({
        deadlines: useDeadlinesNearYou(enabled),
        suggestions: useAsideSuggestions(enabled),
      }),
      { initialProps: { enabled: false } },
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(stub.requests).toEqual([]);
    expect(hook.result.current.deadlines.status).toBe('loading');
    expect(hook.result.current.suggestions.status).toBe('loading');

    hook.rerender({ enabled: true });
    await waitFor(() => {
      expect(stub.requests).toHaveLength(2);
    });
  });
});
