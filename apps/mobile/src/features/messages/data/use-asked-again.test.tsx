import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ChatView, OpenChats } from '@/lib/protected-chats';
import { FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { privateChats } from '@/test/private-chats';

import { useAskedAgain } from './use-sealed-chats';

const MINUTE_MS = 60_000;
type Reason = ChatView['waitsFor'][number]['reason'];
type Shown = { reasons: readonly Reason[]; isInFront: boolean };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('asks once a minute while somebody looks at a text for a person without a device', () => {
  const open: OpenChats = privateChats(FIXTURE_USER_ID);
  const sync = vi.spyOn(open.chats, 'sync').mockResolvedValue(null);
  const shown: Shown = { reasons: ['no_protected_device'], isInFront: true };
  const { rerender } = renderHook(
    ({ reasons, isInFront }: Shown) => {
      const waitsFor = reasons.map((reason) => ({ reason, account: null }));
      useAskedAgain(open, { waitsFor }, isInFront);
    },
    { initialProps: shown },
  );
  const wait = (minutes: number): void => {
    act(() => {
      vi.advanceTimersByTime(minutes * MINUTE_MS);
    });
  };
  wait(2);
  expect(sync).toHaveBeenCalledTimes(2);
  rerender({ reasons: ['no_protected_device'], isInFront: false });
  wait(2);
  rerender({ reasons: ['lists_missing'], isInFront: true });
  wait(2);
  rerender({ reasons: [], isInFront: true });
  wait(2);
  expect(sync).toHaveBeenCalledTimes(2);
});
