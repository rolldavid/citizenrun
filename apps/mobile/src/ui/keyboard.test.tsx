import { act, renderHook } from '@testing-library/react';
import { Keyboard } from 'react-native';
import type { KeyboardEvent } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useKeyboardPutAway } from './keyboard';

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

/** Longer than one keyboard takes to follow another. */
const LATER = 400;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function hear(on = true): {
  onAway: ReturnType<typeof vi.fn>;
  view: ReturnType<typeof pageView>;
  size: (width: number, height: number) => void;
} {
  const view = pageView();
  const onAway = vi.fn();
  renderHook(() => {
    useKeyboardPutAway(on, onAway);
  });
  const size = (width: number, height: number): void => {
    Object.assign(view, { width, height });
    act(() => {
      view.dispatchEvent(new Event('resize'));
    });
  };
  return { onAway, view, size };
}

it('a keyboard of a browser that came up and went is one put away', () => {
  const { onAway, size } = hear();
  size(390, 384);
  size(390, 420);
  vi.advanceTimersByTime(LATER);
  expect(onAway).not.toHaveBeenCalled();
  size(390, 714);
  vi.advanceTimersByTime(LATER);
  expect(onAway).toHaveBeenCalledTimes(1);
});

it('and not one that another takes the place of', () => {
  const { onAway, size } = hear();
  size(390, 384);
  size(390, 714);
  vi.advanceTimersByTime(100);
  size(390, 420);
  vi.advanceTimersByTime(LATER);
  expect(onAway).not.toHaveBeenCalled();
  size(390, 714);
  vi.advanceTimersByTime(LATER);
  expect(onAway).toHaveBeenCalledTimes(1);
});

it('a keyboard that is up while the phone is turned is put away the same', () => {
  const { onAway, size } = hear();
  size(390, 384);
  vi.stubGlobal('innerHeight', 390);
  size(714, 180);
  vi.stubGlobal('innerHeight', 714);
  size(390, 384);
  vi.advanceTimersByTime(LATER);
  expect(onAway).not.toHaveBeenCalled();
  size(390, 714);
  vi.advanceTimersByTime(LATER);
  expect(onAway).toHaveBeenCalledTimes(1);
});

it("a browser's own bars, a phone that is turned and a last keyboard on its way out are none", () => {
  const { onAway, size } = hear();
  size(390, 650);
  size(390, 714);
  vi.stubGlobal('innerHeight', 390);
  size(714, 390);
  vi.stubGlobal('innerHeight', 714);
  size(390, 714);
  vi.advanceTimersByTime(LATER);
  expect(onAway).not.toHaveBeenCalled();
});

it('a keyboard on its way out as the typing begins is not the one of these words', () => {
  const view = pageView();
  view.height = 384;
  const onAway = vi.fn();
  renderHook(() => {
    useKeyboardPutAway(true, onAway);
  });
  for (const height of [500, 714]) {
    view.height = height;
    act(() => {
      view.dispatchEvent(new Event('resize'));
    });
  }
  vi.advanceTimersByTime(LATER);
  expect(onAway).not.toHaveBeenCalled();
});

it('nothing is heard while nobody types', () => {
  const { onAway, size } = hear(false);
  size(390, 384);
  size(390, 714);
  vi.advanceTimersByTime(LATER);
  expect(onAway).not.toHaveBeenCalled();
});

it("a phone's app hears its keyboard go, once it was up", () => {
  const heard = new Map<string, (event: KeyboardEvent) => void>();
  const event: KeyboardEvent = {
    duration: 0,
    easing: 'keyboard',
    endCoordinates: { screenX: 0, screenY: 0, width: 0, height: 0 },
  };
  vi.spyOn(Keyboard, 'addListener').mockImplementation((name, listener) => {
    heard.set(name, listener);
    return {
      remove: () => {
        heard.delete(name);
      },
    };
  });
  const onAway = vi.fn();
  renderHook(() => {
    useKeyboardPutAway(true, onAway);
  });
  heard.get('keyboardDidHide')?.(event);
  vi.advanceTimersByTime(LATER);
  expect(onAway).not.toHaveBeenCalled();
  heard.get('keyboardDidShow')?.(event);
  heard.get('keyboardDidHide')?.(event);
  heard.get('keyboardDidShow')?.(event);
  vi.advanceTimersByTime(LATER);
  expect(onAway).not.toHaveBeenCalled();
  heard.get('keyboardDidHide')?.(event);
  vi.advanceTimersByTime(LATER);
  expect(onAway).toHaveBeenCalledTimes(1);
});
