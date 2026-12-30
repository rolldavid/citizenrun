import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { chatsMark } from '@/lib/realtime/chats-mark';
import { liveKeys } from '@/lib/realtime/query-keys';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { CHATS_UNREAD_KEY, askAgainAfter, useChatsUnread } from './use-chats-unread';

const PATH = '/v1/chats/unread';
const COUNTS = {
  dms: 2,
  groups: 1,
  discussions: 4,
  requests: 3,
  invitations: 1,
  threads: 7,
  refreshSeconds: 30,
};

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([{ method: 'GET', path: PATH, reply: json(200, COUNTS) }]);
  configureTestApiClient();
});

afterEach(() => {
  chatsMark.setInChats(false);
  chatsMark.forget();
  vi.unstubAllGlobals();
});

it('counts the chats with something new, and neither requests nor invitations', async () => {
  const { result } = renderHookWithClient(() => useChatsUnread(true, false));
  expect(result.current).toBe(0);
  await waitFor(() => {
    expect(result.current).toBe(7);
  });
  expect(stub.requests).toHaveLength(1);
});

it('the cap of 100 passes through', async () => {
  // The visual layer draws "99+".
  stub.use([{ method: 'GET', path: PATH, reply: json(200, { ...COUNTS, threads: 100 }) }]);
  const { result } = renderHookWithClient(() => useChatsUnread(true, false));
  await waitFor(() => {
    expect(result.current).toBe(100);
  });
});

it('asks nothing while nobody with an account is here, and counts nothing then', async () => {
  const { result, client } = renderHookWithClient(() => useChatsUnread(false, false));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(stub.requests).toEqual([]);
  client.setQueryData(CHATS_UNREAD_KEY, COUNTS);
  await waitFor(() => {
    expect(result.current).toBe(0);
  });
});

it('shows that something waits in a private chat, and the number where there is one', async () => {
  const waits = { ...COUNTS, threads: 0, waiting: true };
  stub.use([{ method: 'GET', path: PATH, reply: json(200, waits) }]);
  const { result, client } = renderHookWithClient(() => useChatsUnread(true, false));
  await waitFor(() => {
    expect(result.current).toBe('some');
  });
  act(() => {
    client.setQueryData(CHATS_UNREAD_KEY, { ...waits, threads: 7 });
  });
  await waitFor(() => {
    expect(result.current).toBe(7);
  });
});

it('shows no mark in Chats, nor after them for what waited before', async () => {
  const waits = { ...COUNTS, threads: 0, waiting: true };
  stub.use([{ method: 'GET', path: PATH, reply: json(200, waits) }]);
  let isInChats = false;
  const { result, rerender } = renderHookWithClient(() => useChatsUnread(true, isInChats));
  await waitFor(() => {
    expect(result.current).toBe('some');
  });
  for (const next of [true, false]) {
    isInChats = next;
    rerender();
    expect(result.current).toBe(0);
  }
});

it('keeps the last number while a read fails', async () => {
  const { result, client } = renderHookWithClient(() => useChatsUnread(true, false));
  await waitFor(() => {
    expect(result.current).toBe(7);
  });
  stub.use([{ method: 'GET', path: PATH, reply: apiError(503, 'unavailable') }]);
  void client.invalidateQueries({ queryKey: CHATS_UNREAD_KEY });
  await waitFor(() => {
    expect(stub.requests.length).toBeGreaterThan(1);
  });
  expect(result.current).toBe(7);
});

it('asks again as often as the server says, each app a fifth sooner or later', () => {
  expect(askAgainAfter({ refreshSeconds: 30 }, 0)).toBe(24_000);
  expect(askAgainAfter({ refreshSeconds: 30 }, 500)).toBe(30_000);
  expect(askAgainAfter({ refreshSeconds: 300 }, 999)).toBeCloseTo(359_880);
  expect(askAgainAfter(undefined, 500)).toBe(60_000);
});

it('stands under the key that every page and the live connection read again', () => {
  expect(CHATS_UNREAD_KEY).toEqual(liveKeys.chatsUnread());
});
