import { getListMyBlocksInfiniteQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Outcome } from '@/lib/view-models/query';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useUnblockUser } from './use-unblock-user';

const BELL_ID = '01890000-0000-7000-8000-000000000702';
const DIAZ_ID = '01890000-0000-7000-8000-000000000704';

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([
    { method: 'DELETE', path: `/v1/users/${BELL_ID}/block`, reply: json(200, { blocked: false }) },
    { method: 'DELETE', path: `/v1/users/${DIAZ_ID}/block`, reply: json(200, { blocked: false }) },
  ]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Holds every request until the returned function is called. */
function holdRequests(): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    await gate;
    return stubbed(input, init);
  });
  return release;
}

describe('useUnblockUser', () => {
  it('unblocks one at a time', async () => {
    const release = holdRequests();
    const hook = renderHookWithClient(() => useUnblockUser());
    hook.client.setQueryData(getListMyBlocksInfiniteQueryKey(), {
      pages: [{ items: [], nextCursor: null }],
      pageParams: [undefined],
    });

    let first: Promise<Outcome<void>> = Promise.resolve({ ok: true, value: undefined });
    let second: Promise<Outcome<void>> = first;
    act(() => {
      first = hook.result.current.unblock(BELL_ID);
    });
    expect(hook.result.current.pendingId).toBe(BELL_ID);
    act(() => {
      second = hook.result.current.unblock(DIAZ_ID);
    });
    await expect(second).resolves.toEqual({ ok: false, failure: { kind: 'aborted' } });

    release();
    let answer: Outcome<void> | null = null;
    await act(async () => {
      answer = await first;
    });
    expect(answer).toEqual({ ok: true, value: undefined });
    expect(hook.result.current.pendingId).toBeNull();
    expect(stub.requests.map((request) => request.path)).toEqual([`/v1/users/${BELL_ID}/block`]);
    expect(
      hook.client
        .getQueryCache()
        .getAll()
        .every((query) => query.state.isInvalidated),
    ).toBe(true);

    // Once the first answered, the next one goes.
    await act(async () => {
      answer = await hook.result.current.unblock(DIAZ_ID);
    });
    expect(answer).toEqual({ ok: true, value: undefined });
    expect(stub.requests).toHaveLength(2);
  });

  it('sends DELETE to the user block path', async () => {
    const hook = renderHookWithClient(() => useUnblockUser());

    await act(async () => {
      await hook.result.current.unblock(BELL_ID);
    });

    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    expect(stub.requests[0]).toMatchObject({
      method: 'DELETE',
      path: `/v1/users/${BELL_ID}/block`,
    });
  });
});
