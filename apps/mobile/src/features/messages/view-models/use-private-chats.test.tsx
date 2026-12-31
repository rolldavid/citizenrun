import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { heldPrivately, privateChatsNow } from '@/lib/protected-chats';
import { endSession, readSessionPersonWith } from '@/lib/session-generation';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub } from '@/test/api-stub';

import { usePrivateChatsHere } from './use-private-chats';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const code = vi.hoisted((): { fail: (() => void) | null } => ({ fail: null }));
vi.mock('../data/open-private-chats', async () => {
  await new Promise<void>((_, reject) => {
    code.fail = () => {
      reject(new Error('the code did not arrive'));
    };
  });
  return {};
});

beforeEach(() => {
  installApiStub([]);
  configureTestApiClient();
  readSessionPersonWith(() => ({ id: fixtureMe().id, signedInAt: '2026-11-16T12:00:00.000Z' }));
});
afterEach(() => {
  cleanup();
  readSessionPersonWith(() => null);
  vi.unstubAllGlobals();
});

it('says nothing in the next session of code that did not arrive in this one', async () => {
  const me = fixtureMe();
  const flags = { ...me.flags, protectedChats: { enabled: true, message: null } };
  writeMeToCache(queryClient.get(), { ...me, flags });
  const { unmount } = renderHook(() => usePrivateChatsHere(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient.get()}>{children}</QueryClientProvider>
    ),
  });
  await vi.waitFor(() => {
    expect(code.fail).not.toBeNull();
  });
  expect(privateChatsNow().status).toBe('opening');
  const before = heldPrivately();
  unmount();
  act(() => {
    endSession();
  });
  await act(async () => {
    code.fail?.();
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  });
  expect(heldPrivately()).not.toBe(before);
  expect(privateChatsNow().status).toBe('closed');
});
