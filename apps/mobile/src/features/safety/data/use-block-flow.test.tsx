import { getGetUserQueryKey, getListUserPostsInfiniteQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureUser, fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { useBlockFlow } from './use-block-flow';

const BELL = fixtureUser({
  id: '01890000-0000-7000-8000-000000000702',
  handle: 'test_bell',
  name: 'Bell Fixture',
});
const TARGET = { userId: BELL.id, handle: BELL.handle };
const BLOCK_PATH = `/v1/users/${BELL.id}/block`;

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function reply(answer: StubReply): void {
  stub.use([{ method: 'POST', path: BLOCK_PATH, reply: answer }]);
}

function mount(onBlocked?: (userId: string) => void) {
  const hook = renderHookWithClient(() =>
    useBlockFlow(onBlocked === undefined ? undefined : { onBlocked }),
  );
  hook.client.setQueryData(getGetUserQueryKey(BELL.handle), fixtureUserProfile());
  hook.client.setQueryData(getListUserPostsInfiniteQueryKey(BELL.handle), {
    pages: [{ items: [], nextCursor: null }],
    pageParams: [undefined],
  });
  hook.client.setQueryData(['/v1/me'], { id: 'fixture' });
  return hook;
}

type Hook = ReturnType<typeof mount>;

function openAndConfirm(hook: Hook): void {
  act(() => {
    hook.result.current.onOpen(TARGET);
  });
  expect(hook.result.current.target).toEqual(TARGET);
  act(() => {
    hook.result.current.onConfirm();
  });
}

function invalidated(hook: Hook): boolean[] {
  return hook.client
    .getQueryCache()
    .getAll()
    .map((query) => query.state.isInvalidated);
}

describe('useBlockFlow', () => {
  it('blocks after confirming', async () => {
    reply(json(200, { blocked: true }));
    const blocked: string[] = [];
    const hook = mount((userId) => blocked.push(userId));

    openAndConfirm(hook);
    expect(hook.result.current.status).toBe('sending');

    await waitFor(() => {
      expect(hook.result.current.status).toBe('done');
    });
    expect(hook.result.current.target).toBeNull();
    expect(blocked).toEqual([BELL.id]);
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({ method: 'POST', path: BLOCK_PATH });
    // Every cached query is marked stale, none is dropped.
    expect(invalidated(hook)).toEqual([true, true, true]);
    expect(hook.client.getQueryData(['/v1/me'])).toEqual({ id: 'fixture' });
  });

  it('stays open on failure', async () => {
    reply(apiError(500, 'internal'));
    const blocked: string[] = [];
    const hook = mount((userId) => blocked.push(userId));

    openAndConfirm(hook);

    await waitFor(() => {
      expect(hook.result.current.status).toBe('error');
    });
    expect(hook.result.current.target).toEqual(TARGET);
    expect(blocked).toEqual([]);
    expect(invalidated(hook)).toEqual([false, false, false]);
  });

  it('nothing happens offline', async () => {
    queryClientFake.setOnline(false);
    reply(json(200, { blocked: true }));
    const hook = mount();

    openAndConfirm(hook);
    await act(async () => {
      await Promise.resolve();
    });

    expect(stub.requests).toEqual([]);
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.target).toEqual(TARGET);
  });

  it('closing after done returns to idle', async () => {
    reply(json(200, { blocked: true }));
    const hook = mount();

    openAndConfirm(hook);
    await waitFor(() => {
      expect(hook.result.current.status).toBe('done');
    });
    act(() => {
      hook.result.current.onClose();
    });

    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.target).toBeNull();
  });
});
