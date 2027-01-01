import type { Me } from '@citizenrun/shared';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { noteOpen, noteSettled, noteWaiting } from '@/lib/private-chats-note';
import {
  heldPrivately,
  privateChatsNow,
  showFailed,
  showPrivateChats,
} from '@/lib/protected-chats';
import { endSession, nameSession } from '@/lib/session-generation';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { privateChats } from '@/test/private-chats';
import { linksFake } from '@/test/platform/links';
import { authFake } from '@/test/platform/auth';
import { storageFake } from '@/test/platform/storage';

import { useReachable } from './use-reachable';

const openPrivateChats = vi.hoisted(() => vi.fn());
vi.mock('../data/open-private-chats', () => ({ openPrivateChats }));

const said = fixtureMe();
const meWith = (enabled: boolean): Me => ({
  ...said,
  flags: { ...said.flags, protectedChats: { enabled, message: null } },
});
const wait = (ms: number): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  authFake.reset();
  storageFake.reset();
  openPrivateChats.mockClear();
  nameSession(said.id);
  noteOpen(said.id);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  endSession();
});

it('makes this browser reachable for whoever is here, away from Chats, once the page is quiet', async () => {
  const fetching = vi.spyOn(queryClient.get(), 'isFetching');
  fetching.mockReturnValue(1);
  renderHook(() => {
    useReachable(meWith(true));
  });
  linksFake.beQuiet();
  await wait(5_000);
  expect(openPrivateChats).not.toHaveBeenCalled();
  expect(privateChatsNow().status).toBe('closed');
  fetching.mockReturnValue(0);
  await wait(5_000);
  expect(openPrivateChats).toHaveBeenCalledExactlyOnceWith(said.id, false);
  // Nobody waits for them: what fails is no error on a page of Chats later.
  expect(heldPrivately().isAhead).toBe(true);
});

it('opens them on any page while a text waits here, also where all else is settled', async () => {
  noteSettled(said.id);
  noteWaiting(said.id, true);
  renderHook(() => {
    useReachable(meWith(true));
  });
  linksFake.beQuiet();
  await wait(5_000);
  expect(openPrivateChats).toHaveBeenCalledExactlyOnceWith(said.id, false);
});

it('tries again after an opening that failed, ever more seldom, and stops once they are open', async () => {
  openPrivateChats.mockImplementation(() => {
    showFailed(() => undefined);
  });
  renderHook(() => {
    useReachable(meWith(true));
  });
  linksFake.beQuiet();
  await wait(1_000);
  expect(openPrivateChats).toHaveBeenCalledTimes(1);
  expect(privateChatsNow().status).toBe('closed');
  await wait(10_000);
  expect(openPrivateChats).toHaveBeenCalledTimes(2);
  await wait(10_000);
  expect(openPrivateChats).toHaveBeenCalledTimes(2);
  openPrivateChats.mockImplementation(() => {
    showPrivateChats({ status: 'open', open: privateChats(said.id) });
  });
  await wait(10_000);
  expect(openPrivateChats).toHaveBeenCalledTimes(3);
  await wait(3_600_000);
  expect(openPrivateChats).toHaveBeenCalledTimes(3);
});

it('tries nothing again once the page is gone', async () => {
  openPrivateChats.mockImplementation(() => {
    showFailed(() => undefined);
  });
  const { unmount } = renderHook(() => {
    useReachable(meWith(true));
  });
  linksFake.beQuiet();
  await wait(1_000);
  unmount();
  await wait(3_600_000);
  expect(openPrivateChats).toHaveBeenCalledTimes(1);
});

const nothing = (): void => undefined;
const CLOSED_TO: readonly [string, Me | null, () => void][] = [
  ['nobody is here', null, nothing],
  ['private chats are not open', meWith(false), nothing],
  [
    'it is settled in this session',
    meWith(true),
    () => {
      noteSettled(said.id);
    },
  ],
  [
    'the script of a sign-in is in the page',
    meWith(true),
    () => {
      authFake.putScripts();
    },
  ],
  [
    'a page of Chats has opened them',
    meWith(true),
    () => {
      showPrivateChats({ status: 'opening' });
    },
  ],
];
it.each(CLOSED_TO)('opens nothing and loads nothing anew where %s', async (_name, me, before) => {
  before();
  renderHook(() => {
    useReachable(me);
  });
  linksFake.beQuiet();
  await wait(5_000);
  expect(openPrivateChats).not.toHaveBeenCalled();
  expect(authFake.calls).toEqual([]);
});
