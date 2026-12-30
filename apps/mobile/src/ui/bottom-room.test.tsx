import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Keyboard } from 'react-native';
import type { KeyboardEvent } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useBottomRoom } from './bottom-room';

// The web build of the library, as its own tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);

/** What a browser shows of the page: 390 by 714, as an iPhone's does with its bars. */
function pageView(): EventTarget & { width: number; height: number; scale: number } {
  const view = Object.assign(new EventTarget(), {
    width: 390,
    height: 714,
    offsetTop: 0,
    scale: 1,
  });
  vi.stubGlobal('visualViewport', view);
  vi.stubGlobal('innerHeight', 714);
  return view;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the room under a bar at the foot of a screen', () => {
  /** A phone with a home indicator. */
  const INSETS = { top: 59, right: 0, bottom: 34, left: 0 };

  function room(typing: boolean): { result: { current: number }; type: (on: boolean) => void } {
    const { result, rerender } = renderHook((on: boolean) => useBottomRoom(on), {
      initialProps: typing,
      wrapper: ({ children }: { children: ReactNode }) => (
        <SafeAreaInsetsContext.Provider value={INSETS}>{children}</SafeAreaInsetsContext.Provider>
      ),
    });
    return { result, type: rerender };
  }

  function keyboard(height: number): KeyboardEvent {
    return {
      duration: 0,
      easing: 'keyboard',
      endCoordinates: { screenX: 0, screenY: 844 - height, width: 390, height },
    };
  }

  it('in the app it is the safe area, and none of it while a keyboard lies over that', () => {
    const heard = new Map<string, (event: KeyboardEvent) => void>();
    vi.spyOn(Keyboard, 'addListener').mockImplementation((name, listener) => {
      heard.set(name, listener);
      return { remove: () => undefined };
    });
    const { result } = room(true);
    expect(result.current).toBe(34);
    act(() => {
      heard.get('keyboardWillShow')?.(keyboard(336));
    });
    expect(result.current).toBe(0);
    act(() => {
      heard.get('keyboardWillHide')?.(keyboard(0));
    });
    expect(result.current).toBe(34);
    // Android sends the second pair alone.
    act(() => {
      heard.get('keyboardDidShow')?.(keyboard(280));
    });
    expect(result.current).toBe(0);
    act(() => {
      heard.get('keyboardDidHide')?.(keyboard(0));
    });
    expect(result.current).toBe(34);
  });

  it("in a browser it is the keyboard's, never both, and the page stays in its place", () => {
    const view = pageView();
    const scrollTo = vi.fn(() => {
      Object.assign(view, { offsetTop: 0 });
    });
    vi.stubGlobal('scrollTo', scrollTo);
    const { result, type } = room(false);
    const move = (change: object): void => {
      Object.assign(view, change);
      act(() => {
        view.dispatchEvent(new Event('resize'));
      });
    };
    expect(result.current).toBe(34);
    type(true);
    expect(result.current).toBe(34);
    // The keyboard comes, and the browser moves the page up with it.
    move({ height: 414, offsetTop: 300 });
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    move({});
    expect(result.current).toBe(300);
    move({ height: 714 });
    expect(result.current).toBe(34);
    // A page somebody has zoomed into is theirs to move.
    scrollTo.mockClear();
    move({ height: 357, offsetTop: 100, scale: 2 });
    expect(scrollTo).not.toHaveBeenCalled();
    expect(result.current).toBe(34);
  });
});
