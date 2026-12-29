import { focusManager } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext, useNow } from './now';
import type { NextChange } from './now';

const FIXED = new Date('2026-11-15T17:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

describe('useNow and its override', () => {
  it('answers the override', () => {
    vi.setSystemTime(new Date('2027-03-05T12:00:00.000Z'));
    const given = new Date('2026-11-20T09:30:00.000Z');
    function Wrapper({ children }: { children: ReactNode }): JSX.Element {
      return <NowOverrideContext.Provider value={given}>{children}</NowOverrideContext.Provider>;
    }
    const { result } = renderHook(() => useNow(), { wrapper: Wrapper });

    expect(result.current).toBe(given);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('answers the clock without one', () => {
    vi.setSystemTime(FIXED);
    const { result } = renderHook(() => useNow());

    expect(result.current.toISOString()).toBe(FIXED.toISOString());
    // Without an override the midnight timer runs as before.
    expect(vi.getTimerCount()).toBe(1);
  });

  it('moves at the instant nextChange names, without focus or midnight', () => {
    vi.setSystemTime(new Date('2026-11-20T22:59:59.000Z'));
    const boundary = new Date('2026-11-20T23:00:00.000Z');
    const nextChange: NextChange = (at) => (at < boundary ? boundary : null);
    const { result } = renderHook(() => useNow(nextChange));

    expect(result.current.toISOString()).toBe('2026-11-20T22:59:59.000Z');
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(result.current.toISOString()).toBe('2026-11-20T22:59:59.000Z');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.toISOString()).toBe('2026-11-20T23:00:00.000Z');
  });

  it('moves at once when new data brings a boundary the shown time has passed', () => {
    vi.setSystemTime(new Date('2026-11-20T21:00:00.000Z'));
    const { result, rerender } = renderHook(({ next }) => useNow(next), {
      initialProps: { next: undefined as NextChange | undefined },
    });
    // The clock moves on with no timer due: the shown time stays where it was.
    vi.setSystemTime(new Date('2026-11-20T23:30:00.000Z'));
    rerender({ next: undefined });
    expect(result.current.toISOString()).toBe('2026-11-20T21:00:00.000Z');

    const boundary = new Date('2026-11-20T23:00:00.000Z');
    rerender({ next: (at: Date) => (at < boundary ? boundary : null) });
    expect(result.current.toISOString()).toBe('2026-11-20T23:30:00.000Z');
  });
});

describe('the one clock of the app', () => {
  const at = (iso: string): NextChange => {
    const boundary = new Date(iso);
    return (now) => (now < boundary ? boundary : null);
  };

  it('waits on one timer for every part, and an instant one names moves all of them', () => {
    vi.setSystemTime(new Date('2026-11-20T22:59:59.000Z'));
    const late = renderHook(() => useNow(at('2026-11-20T23:30:00.000Z')));
    const early = renderHook(() => useNow(at('2026-11-20T23:00:00.000Z')));
    const plain = renderHook(() => useNow());
    expect(vi.getTimerCount()).toBe(1);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    for (const { result } of [late, early, plain]) {
      expect(result.current.toISOString()).toBe('2026-11-20T23:00:00.000Z');
    }
    act(() => {
      vi.advanceTimersByTime(1_800_000);
    });
    expect(plain.result.current.toISOString()).toBe('2026-11-20T23:30:00.000Z');
  });

  it('stands still at an instant that left the screen before it came', () => {
    vi.setSystemTime(new Date('2026-11-20T22:59:59.000Z'));
    const stays = renderHook(() => useNow());
    const leaves = renderHook(() => useNow(at('2026-11-20T23:00:00.000Z')));
    leaves.unmount();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(stays.result.current.toISOString()).toBe('2026-11-20T22:59:59.000Z');
    expect(vi.getTimerCount()).toBe(1);
  });

  it('looks again every few minutes, so a timer the device held back is never late for long', () => {
    vi.setSystemTime(new Date('2026-11-20T20:00:00.000Z'));
    const { result } = renderHook(() => useNow(at('2026-11-20T23:00:00.000Z')));
    act(() => {
      vi.advanceTimersByTime(600_000);
    });
    // Nothing has changed: what is shown stands still.
    expect(result.current.toISOString()).toBe('2026-11-20T20:00:00.000Z');
    expect(vi.getTimerCount()).toBe(1);
    // The device slept past the boundary, with the window in front all the while.
    vi.setSystemTime(new Date('2026-11-21T01:00:00.000Z'));
    act(() => {
      vi.advanceTimersByTime(300_000);
    });
    expect(result.current.toISOString()).toBe('2026-11-21T01:05:00.000Z');
  });

  it('sets the timer again when the window comes back, however late the old one was', () => {
    vi.setSystemTime(new Date('2026-11-20T20:00:00.000Z'));
    const { result } = renderHook(() => useNow(at('2026-11-20T23:00:00.000Z')));
    // The device slept for two hours and a half: its timer did not run.
    vi.setSystemTime(new Date('2026-11-20T22:30:00.000Z'));
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(result.current.toISOString()).toBe('2026-11-20T22:30:00.000Z');
    act(() => {
      vi.advanceTimersByTime(1_800_000);
    });
    expect(result.current.toISOString()).toBe('2026-11-20T23:00:00.000Z');
  });
});
