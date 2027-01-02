import { act } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ChatOnScreen, OpenChats } from '@/lib/protected-chats';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { useChatInFront } from './use-chat-in-front';

const HERE: ChatOnScreen = { kind: 'dm', chat: 'a-chat', person: 'a-person' };
const inFront = vi.fn<OpenChats['chats']['inFront']>(() => Promise.resolve(null));
const show = (chat: ChatOnScreen | null) =>
  renderHookWithClient(
    (now: ChatOnScreen | null) => {
      useChatInFront({ inFront }, now);
    },
    { initialProps: chat },
  );
const pass = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  inFront.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  queryClientFake.setOnline(true);
  queryClientFake.setFocused(true);
});

it('says so when the chat comes onto the screen, and each half minute while it stays', () => {
  const { unmount } = show(HERE);
  expect(inFront.mock.calls).toEqual([[{ chat: HERE }]]);
  pass(29_000);
  expect(inFront).toHaveBeenCalledTimes(1);
  pass(1_000);
  expect(inFront).toHaveBeenCalledTimes(2);
  pass(60_000);
  expect(inFront).toHaveBeenCalledTimes(4);
  unmount();
  pass(60_000);
  expect(inFront).toHaveBeenCalledTimes(4);
});

it('says nothing without a chat, behind another app, or without a connection, and begins again after that', () => {
  const { rerender } = show(null);
  pass(60_000);
  expect(inFront).not.toHaveBeenCalled();
  rerender(HERE);
  expect(inFront).toHaveBeenCalledTimes(1);
  act(() => {
    queryClientFake.setFocused(false);
  });
  pass(60_000);
  expect(inFront).toHaveBeenCalledTimes(1);
  act(() => {
    queryClientFake.setFocused(true);
  });
  expect(inFront).toHaveBeenCalledTimes(2);
  act(() => {
    queryClientFake.setOnline(false);
  });
  pass(60_000);
  expect(inFront).toHaveBeenCalledTimes(2);
  act(() => {
    queryClientFake.setOnline(true);
  });
  expect(inFront).toHaveBeenCalledTimes(3);
});

it('goes on when the chats do not answer', () => {
  inFront.mockRejectedValueOnce(new Error('offline'));
  show(HERE);
  pass(30_000);
  expect(inFront).toHaveBeenCalledTimes(2);
});
