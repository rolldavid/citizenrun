import { act, renderHook } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { ScrollViewInstance } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stops as native } from './index.native';
import { stops as web } from './index.web';

const PLACES = {
  at: [0, 900, 1800, 2500, 3400],
  down: [700, 1300, 2200, 2900],
  up: [880, 1700, 2400, 3300],
};
const HEIGHT = 800;

/** A page of the browser that scrolls as it is told, and keeps where it was sent. */
function pageAt(top: number): HTMLElement {
  const node = document.createElement('div');
  document.body.append(node);
  Object.defineProperty(node, 'clientHeight', { value: HEIGHT });
  Object.defineProperty(node, 'scrollHeight', { value: 3400 + HEIGHT });
  node.scrollTop = top;
  return node;
}
const scrollOf = (node: HTMLElement) => ({
  current: { getScrollableNode: () => node } as unknown as ScrollViewInstance,
});
function hasPointer(kind: 'coarse' | 'fine'): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) => ({ matches: query === `(pointer: ${kind})` }) as MediaQueryList,
  );
}
function wheel(node: HTMLElement, init: WheelEventInit): WheelEvent {
  const event = new WheelEvent('wheel', { cancelable: true, bubbles: true, ...init });
  node.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
    ],
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('with a wheel or a trackpad', () => {
  function setup(top: number, places: typeof PLACES | null = PLACES) {
    hasPointer('fine');
    const node = pageAt(top);
    const scroll = scrollOf(node);
    const hook = renderHook(() => web.useStops(scroll, places));
    return { node, ...hook };
  }
  const run = (ms: number): void => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };

  it('takes the turn of a wheel to the next step, and the browser moves nothing itself', () => {
    const { node, result } = setup(900);
    expect(result.current).toEqual({ props: {}, marks: null });
    expect(wheel(node, { deltaY: 100 }).defaultPrevented).toBe(true);
    run(2000);
    expect(node.scrollTop).toBe(1800);
  });

  it('counts lines as a browser does that turns by them', () => {
    const { node } = setup(1800);
    wheel(node, { deltaY: -3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    run(2000);
    expect(node.scrollTop).toBe(900);
  });

  it('leaves a pinch and a way to the side to the browser', () => {
    const { node } = setup(900);
    expect(wheel(node, { deltaY: 100, ctrlKey: true }).defaultPrevented).toBe(false);
    expect(wheel(node, { deltaY: 100, shiftKey: true }).defaultPrevented).toBe(false);
    expect(wheel(node, { deltaY: 3, deltaX: 90 }).defaultPrevented).toBe(false);
    run(2000);
    expect(node.scrollTop).toBe(900);
  });

  it.each([
    ['a key', () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }))],
    ['a press', (node: HTMLElement) => node.dispatchEvent(new Event('pointerdown'))],
  ])('gives way to %s', (_, gives) => {
    const { node } = setup(900);
    wheel(node, { deltaY: 100 });
    run(100);
    gives(node);
    const stood = node.scrollTop;
    expect(stood).toBeGreaterThan(900);
    expect(stood).toBeLessThan(1800);
    run(2000);
    expect(node.scrollTop).toBe(stood);
  });

  it('goes no further once somebody else has scrolled', () => {
    const { node } = setup(900);
    wheel(node, { deltaY: 100 });
    run(100);
    node.scrollTop = 3000;
    node.dispatchEvent(new Event('scroll'));
    run(2000);
    expect(node.scrollTop).toBe(3000);
  });

  it('holds the page while a browser scrolls a gesture by itself, and lets it go after', () => {
    const { node } = setup(900);
    wheel(node, { deltaY: 100, cancelable: false });
    expect(node.style.overflowY).toBe('hidden');
    run(2000);
    expect(node.scrollTop).toBe(1800);
    expect(node.style.overflowY).toBe('');
  });

  it('does nothing without steps, and nothing any more once the page is gone', () => {
    const still = setup(900, null);
    expect(still.result.current).toEqual({ props: {}, marks: null });
    expect(wheel(still.node, { deltaY: 100 }).defaultPrevented).toBe(false);
    const gone = setup(900);
    gone.unmount();
    expect(wheel(gone.node, { deltaY: 100 }).defaultPrevented).toBe(false);
  });
});

describe('with a finger in a browser', () => {
  function setup(top: number) {
    hasPointer('coarse');
    const node = pageAt(top);
    const { result } = renderHook(() => web.useStops(scrollOf(node), PLACES));
    const marks = PLACES.at.map(() => {
      const mark = document.createElement('div');
      mark.dataset['testid'] = 'stops.mark';
      node.append(mark);
      return mark;
    });
    const touch = (name: string, fingers: number): void => {
      const event = new Event(name);
      Object.defineProperty(event, 'touches', { value: { length: fingers } });
      node.dispatchEvent(event);
    };
    return {
      node,
      result,
      touch,
      holding: (): number[] =>
        marks.flatMap((mark, index) => (mark.style.scrollSnapAlign === 'none' ? [] : [index])),
    };
  }

  it('has the browser stop at every step', () => {
    const { result } = setup(0);
    const marks = result.current.marks as ReactElement[];
    expect(marks).toHaveLength(PLACES.at.length);
    expect(result.current.props.style).toBeDefined();
  });

  it('lets a finger reach the step before and after, and all of them once the page stands', () => {
    const { node, touch, holding } = setup(1800);
    expect(holding()).toEqual([0, 1, 2, 3, 4]);
    touch('touchstart', 1);
    expect(holding()).toEqual([1, 2, 3]);
    vi.advanceTimersByTime(3000);
    expect(holding()).toEqual([1, 2, 3]);
    touch('touchend', 0);
    vi.advanceTimersByTime(150);
    // The next flick comes while the page still goes on to the step after.
    node.scrollTop = 2300;
    node.dispatchEvent(new Event('scroll'));
    touch('touchstart', 1);
    expect(holding()).toEqual([2, 3, 4]);
    touch('touchend', 0);
    vi.advanceTimersByTime(300);
    expect(holding()).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('on a phone', () => {
  type Drag = Parameters<
    NonNullable<ReturnType<typeof native.useStops>['props']['onScrollEndDrag']>
  >[0];
  const dragged = (y: number): Drag => ({ nativeEvent: { contentOffset: { x: 0, y } } }) as Drag;
  function setup() {
    const scrollTo = vi.fn();
    const scroll = { current: { scrollTo } as unknown as ScrollViewInstance };
    const { result } = renderHook(() => native.useStops(scroll, PLACES));
    const drag = (from: number, to: number): void => {
      result.current.props.onScrollBeginDrag?.(dragged(from));
      result.current.props.onScrollEndDrag?.(dragged(to));
    };
    return { props: result.current.props, scrollTo, drag };
  }

  it('has the scroll view rest at the next step, however strong the flick', () => {
    const { props, scrollTo, drag } = setup();
    expect(props).toMatchObject({
      snapToOffsets: PLACES.at,
      snapToEnd: false,
      disableIntervalMomentum: true,
    });
    drag(900, 1300);
    drag(1800, 1500);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('leads a finger back that has itself gone past the next step', () => {
    const { scrollTo, drag } = setup();
    drag(1800, 2600);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 2500, animated: true });
    drag(2500, 1700);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 1800, animated: true });
    scrollTo.mockClear();
    // Past the last step the page may go to its end.
    drag(2500, 3450);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('scrolls freely without steps', () => {
    const scroll = { current: null };
    const { result } = renderHook(() => native.useStops(scroll, null));
    expect(result.current).toEqual({ props: {}, marks: null });
  });
});
