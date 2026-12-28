import { act, renderHook } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { AccessibilityInfo } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { TopFoldContext, useFoldOf } from '@/ui/shells/top-fold';

import { useTopAway } from './use-top-away';

const BARS = 96;
const CONTROLS = 68;
// 8 points of ground stay over what is left.
const AWAY = BARS + CONTROLS - 8;

/** A shell whose bars take 96 points. */
function Shell({ children }: { children: ReactNode }): JSX.Element {
  return <TopFoldContext.Provider value={useFoldOf(BARS, 0)}>{children}</TopFoldContext.Provider>;
}

function drawn() {
  return renderHook(
    ({ folds, behind }: { folds: boolean; behind: boolean }) => useTopAway(folds, behind, CONTROLS),
    { wrapper: Shell, initialProps: { folds: true, behind: false } },
  );
}

describe('useTopAway', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('goes as the list is read, and is there again near the top of it', () => {
    const { result } = drawn();
    const scrolled = (offset: number, most = 5000): void => {
      act(() => {
        result.current.onScroll(offset, most);
      });
    };
    expect(result.current.room).toBe(BARS);
    // As far as the top is high the list has nothing to show in its place.
    scrolled(AWAY);
    expect(result.current.distance).toBe(0);
    scrolled(AWAY + 40);
    expect(result.current.distance).toBe(AWAY);
    scrolled(AWAY + 10);
    expect(result.current.distance).toBe(0);
    scrolled(900);
    expect(result.current.distance).toBe(AWAY);
    scrolled(20);
    expect(result.current.distance).toBe(0);
  });

  it('the bounce at the end of a list brings nothing back', () => {
    const { result } = drawn();
    for (const offset of [900, 1000, 1060, 1030, 1000]) {
      act(() => {
        result.current.onScroll(offset, 1000);
      });
    }
    expect(result.current.distance).toBe(AWAY);
  });

  it('under another page the screen keeps its place, and lets the bars go to that page', () => {
    const { result, rerender } = drawn();
    act(() => {
      result.current.onScroll(900, 5000);
    });
    rerender({ folds: true, behind: true });
    expect(result.current).toMatchObject({ room: BARS, reach: BARS, distance: 0 });
    // Nothing moves it from there.
    act(() => {
      result.current.onScroll(1200, 5000);
      result.current.onDrag({ x: 0, y: 0 });
      result.current.onDrag({ x: 0, y: -90 });
    });
    expect(result.current.distance).toBe(0);
    rerender({ folds: true, behind: false });
    expect(result.current).toMatchObject({ room: BARS, reach: 0, distance: 0 });
  });

  it('stays while a screen reader is on, whose cursor could not reach it', async () => {
    const heard: ((on: boolean) => void)[] = [];
    vi.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
    vi.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((name, listener) => {
      if (name === 'screenReaderChanged') heard.push(listener);
      return { remove: vi.fn() };
    });
    const { result } = drawn();
    await act(() => Promise.resolve());
    const read = (offset: number): void => {
      act(() => {
        result.current.onScroll(offset, 5000);
      });
    };
    read(20);
    read(900);
    expect(result.current.distance).toBe(AWAY);
    // Turned on while the top is away: it comes back and stays.
    act(() => {
      heard.forEach((say) => {
        say(true);
      });
    });
    expect(result.current.distance).toBe(0);
    read(1400);
    act(() => {
      result.current.onDrag({ x: 0, y: 0 });
      result.current.onDrag({ x: 0, y: -90 });
    });
    expect(result.current.distance).toBe(0);
    act(() => {
      heard.forEach((say) => {
        say(false);
      });
    });
    read(1900);
    expect(result.current.distance).toBe(AWAY);
  });

  it('stays from the start for a person who has one on', async () => {
    vi.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    vi.spyOn(AccessibilityInfo, 'addEventListener').mockReturnValue({ remove: vi.fn() });
    const { result } = drawn();
    await act(() => Promise.resolve());
    act(() => {
      result.current.onScroll(20, 5000);
      result.current.onScroll(900, 5000);
    });
    expect(result.current.distance).toBe(0);
  });

  it('goes on the web, where no page is told of a screen reader', async () => {
    hapticsFake.setSupported(false);
    vi.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    const { result } = drawn();
    await act(() => Promise.resolve());
    act(() => {
      result.current.onScroll(20, 5000);
      result.current.onScroll(900, 5000);
    });
    expect(result.current.distance).toBe(AWAY);
  });

  it('a screen that does not fold has the bars above it', () => {
    const { result, rerender } = drawn();
    rerender({ folds: false, behind: false });
    expect(result.current).toMatchObject({ room: 0, reach: 0, distance: 0 });
  });
});
