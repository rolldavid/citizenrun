import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ChatsSecret, SECRET_KEPT_MS } from '@/platform/passkey/chats-secret';
import { chatsPasskey } from '@/test/chats-passkey';

import type { ChatsPasskey } from './chats-passkey';
import { askWithSignIn, useOpening } from './chats-unlock';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('asks for as long as the secret is good, which began before it was asked', () => {
  const way = chatsPasskey({ hasPasskey: true });
  const secret = new ChatsSecret({ type: 'asked', id: 'a name' });
  const open = vi.fn<ChatsPasskey['open']>();
  vi.advanceTimersByTime(SECRET_KEPT_MS - 1_000);
  const { result } = renderHook(() => useOpening(way, 'somebody', true));
  expect(result.current.isAsked).toBe(false);
  act(() => {
    askWithSignIn(way, secret, open);
  });
  expect(result.current.isAsked).toBe(true);
  act(() => {
    vi.advanceTimersByTime(1_000);
  });
  expect(result.current).toMatchObject({ isAsked: false, state: 'resting' });
  expect(secret.take()).toBeNull();
  // One that is too old already is not asked about.
  act(() => {
    askWithSignIn(way, secret, open);
  });
  expect(result.current.isAsked).toBe(false);
  expect(open).not.toHaveBeenCalled();
});
