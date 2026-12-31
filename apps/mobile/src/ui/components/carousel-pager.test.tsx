import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { size, space } from '@/ui/tokens';

import { CarouselPagerButtons, useHoverOrFocusWithin } from './carousel-pager';
import { ListSideRoomProvider } from './list-side-room';
import { Pressable } from './pressable';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const ROOT = 'probe.carousel';
const PAGE = 'probe.carousel-page';
const PREVIOUS = 'probe.carousel-previous';
const NEXT = 'probe.carousel-next';

type ProbeProps = {
  count?: number;
  start?: number;
  /** The item the carousel shows: another one starts with no focus counted. */
  item?: string;
  /** False takes the buttons away, as a narrow window does. */
  buttons?: boolean;
  onMove?: (index: number) => void;
};

/**
 * A carousel as its two parts are meant to be held: a root that hears the pointer, a page that
 * takes focus, and the pager buttons, which move the page they are told.
 */
function Probe({
  count = 3,
  start = 0,
  item = 'first',
  buttons = true,
  onMove,
}: ProbeProps): JSX.Element {
  const within = useHoverOrFocusWithin(item);
  const [index, setIndex] = useState(start);
  return (
    <View testID={ROOT} {...within.rootProps}>
      <Pressable
        role="button"
        label="The page in view"
        onFocusChange={within.onFocusChange}
        testID={PAGE}
      >
        <View />
      </Pressable>
      {buttons ? (
        <CarouselPagerButtons
          index={index}
          count={count}
          onMove={(next) => {
            onMove?.(next);
            setIndex(next);
          }}
          visible={within.visible}
          onFocusChange={within.onFocusChange}
          testID={ROOT}
        />
      ) : null}
    </View>
  );
}

function draw(props: ProbeProps = {}, options: RenderWithProvidersOptions = {}) {
  cleanup();
  return renderWithProviders(<Probe {...props} />, options);
}

/** A mouse pointer entering or leaving the carousel's root. The enter comes with an over, as a page sends it. */
function point(name: 'onPointerEnter' | 'onPointerLeave'): void {
  const root = screen.getByTestId(ROOT);
  if (name === 'onPointerEnter') {
    fireEvent.pointerEnter(root);
  } else {
    fireEvent.pointerLeave(root);
  }
}

/** The strip a pager button stands in, which is shown or hidden: the nearest box that says so. */
function placeOf(button: HTMLElement): HTMLElement {
  let node = button.parentElement;
  while (node !== null && node.style.opacity === '') {
    node = node.parentElement;
  }
  if (node === null) {
    throw new Error('the pager button has no place');
  }
  return node;
}

function places(): HTMLElement[] {
  return [placeOf(screen.getByTestId(PREVIOUS)), placeOf(screen.getByTestId(NEXT))];
}

/** True when both strips are shown and take a pointer; false when both are hidden and take none. */
function shown(): boolean {
  const states = places().map((place) => `${place.style.opacity} ${place.style.pointerEvents}`);
  if (states.every((state) => state === '1 auto')) return true;
  if (states.every((state) => state === '0 none')) return false;
  throw new Error(`the two buttons differ: ${states.join(', ')}`);
}

function focus(testID: string): void {
  act(() => {
    screen.getByTestId(testID).focus();
  });
}

function blur(testID: string): void {
  act(() => {
    screen.getByTestId(testID).blur();
  });
}

describe('CarouselPagerButtons', () => {
  it('draws two named buttons outside the box, and none for one page', () => {
    draw({ start: 1 });
    const previous = screen.getByRole('button', { name: 'Previous' });
    const next = screen.getByRole('button', { name: 'Next' });
    expect(previous.getAttribute('data-testid')).toBe(PREVIOUS);
    expect(next.getAttribute('data-testid')).toBe(NEXT);
    // Each strip starts at the box's edge and goes outward, as high as the box: never over it.
    const room = size.buttonSmall + space.x2;
    const [before, after] = places();
    expect(before?.style.left).toBe(`${String(-room)}px`);
    expect(after?.style.right).toBe(`${String(-room)}px`);
    for (const place of places()) {
      expect(place.style.position).toBe('absolute');
      expect(place.style.width).toBe(`${String(room)}px`);
      expect(place.style.top).toBe('0px');
      expect(place.style.bottom).toBe('0px');
      expect(place.style.justifyContent).toBe('center');
    }
    // Hidden, they stay in the Tab order, so the keyboard reaches them.
    expect(shown()).toBe(false);
    expect(previous.getAttribute('tabindex')).toBe('0');
    expect(next.getAttribute('tabindex')).toBe('0');
    // One page has nowhere to go.
    draw({ count: 1 });
    expect(screen.queryByTestId(PREVIOUS)).toBeNull();
    expect(screen.queryByTestId(NEXT)).toBeNull();
  });

  it('asks the list it stands in for the room of its buttons', () => {
    const asked: number[] = [];
    const inList = (props: ProbeProps): void => {
      cleanup();
      asked.length = 0;
      renderWithProviders(
        <ListSideRoomProvider
          onAsk={(room) => {
            asked.push(room);
          }}
        >
          <Probe {...props} />
        </ListSideRoomProvider>,
      );
    };
    // A button, the gap between it and the box, and the reach of its press target past its edge.
    inList({});
    expect(asked).toEqual([size.buttonSmall + space.x2 + (size.target - size.buttonSmall) / 2]);
    // Never more than the gap a feed column keeps beside itself.
    expect(asked[0]).toBeLessThanOrEqual(size.columnGap);
    // One page has no buttons, and a carousel drawn without them asks for nothing.
    inList({ count: 1 });
    expect(asked).toEqual([]);
    inList({ buttons: false });
    expect(asked).toEqual([]);
    // Outside a list there is no one to ask.
    expect(() => draw({})).not.toThrow();
  });

  it('each button asks for the page beside the one in view, and is off at its end', () => {
    const onMove = vi.fn<(index: number) => void>();
    draw({ onMove });
    const previous = screen.getByTestId(PREVIOUS);
    const next = screen.getByTestId(NEXT);
    expect(previous.getAttribute('aria-disabled')).toBe('true');
    expect(next.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(previous);
    expect(onMove).not.toHaveBeenCalled();
    fireEvent.click(next);
    expect(onMove.mock.calls).toEqual([[1]]);
    expect(previous.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(next);
    expect(onMove.mock.calls).toEqual([[1], [2]]);
    expect(next.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(next);
    expect(onMove).toHaveBeenCalledTimes(2);
    fireEvent.click(previous);
    expect(onMove.mock.calls).toEqual([[1], [2], [1]]);
  });

  it('shows on hover and on focus within', () => {
    draw({ start: 1 });
    expect(shown()).toBe(false);
    // Under a pointer.
    point('onPointerEnter');
    expect(shown()).toBe(true);
    point('onPointerLeave');
    expect(shown()).toBe(false);
    // With focus on the page in view, and on either button: both show, in the same frame.
    for (const part of [PAGE, PREVIOUS, NEXT]) {
      focus(part);
      expect(shown(), part).toBe(true);
      blur(part);
      expect(shown(), part).toBe(false);
    }
    // Focus that goes from one part to the next keeps them shown the whole way.
    focus(PAGE);
    focus(PREVIOUS);
    expect(shown()).toBe(true);
    focus(NEXT);
    expect(shown()).toBe(true);
    // A pointer that leaves while focus is inside changes nothing, and neither does the reverse.
    point('onPointerEnter');
    point('onPointerLeave');
    expect(shown()).toBe(true);
    point('onPointerEnter');
    blur(NEXT);
    expect(shown()).toBe(true);
    point('onPointerLeave');
    expect(shown()).toBe(false);
  });

  it('hides when both end', () => {
    draw({ start: 1 });
    point('onPointerEnter');
    focus(NEXT);
    expect(shown()).toBe(true);
    // The pointer alone has gone: focus still holds them.
    point('onPointerLeave');
    expect(shown()).toBe(true);
    // The focus too.
    blur(NEXT);
    expect(shown()).toBe(false);

    // A button that is turned off at its end while it has the focus holds them no longer, though
    // nothing tells the page it lost the focus.
    focus(NEXT);
    fireEvent.click(screen.getByTestId(NEXT));
    expect(screen.getByTestId(NEXT).getAttribute('aria-disabled')).toBe('true');
    expect(shown()).toBe(false);
    // When the page then says so, nothing is counted twice: focus elsewhere shows and hides them.
    blur(NEXT);
    expect(shown()).toBe(false);
    focus(PAGE);
    expect(shown()).toBe(true);
    blur(PAGE);
    expect(shown()).toBe(false);
  });

  it('buttons that go while one has the focus hold nothing', () => {
    const view = draw({ start: 1 });
    focus(PREVIOUS);
    expect(shown()).toBe(true);
    // A narrow window takes the buttons away; a wide one brings them back, hidden.
    view.rerender(<Probe start={1} buttons={false} />);
    expect(screen.queryByTestId(PREVIOUS)).toBeNull();
    view.rerender(<Probe start={1} buttons={true} />);
    expect(shown()).toBe(false);
  });

  it('another item starts with no focus counted', () => {
    const view = draw({ start: 1 });
    focus(PAGE);
    expect(shown()).toBe(true);
    // The cell is handed another item: what was counted for the last one is forgotten.
    view.rerender(<Probe start={1} item="second" />);
    expect(shown()).toBe(false);
    // The part that still had the focus then loses it: the count does not go under nothing.
    blur(PAGE);
    expect(shown()).toBe(false);
    focus(NEXT);
    expect(shown()).toBe(true);
    blur(NEXT);
    expect(shown()).toBe(false);
  });

  it('shows where it is drawn anew under a pointer that rests', () => {
    const drawn = (key: string): JSX.Element => (
      <View testID="probe.around">
        <Probe key={key} start={1} />
      </View>
    );
    cleanup();
    const view = renderWithProviders(drawn('first'));
    point('onPointerEnter');
    expect(shown()).toBe(true);
    view.rerender(drawn('second'));
    // The page tells no leave of what has gone, and says that the pointer comes from the box round it.
    fireEvent.pointerOver(screen.getByTestId(PAGE), {
      relatedTarget: screen.getByTestId('probe.around'),
    });
    expect(shown()).toBe(true);
    point('onPointerLeave');
    expect(shown()).toBe(false);
  });

  it('shows and hides by a cut, under reduced motion too', () => {
    for (const reducedMotion of [false, true]) {
      draw({ start: 1 }, { reducedMotion });
      point('onPointerEnter');
      for (const place of places()) {
        expect(place.style.transition).toBe('');
        expect(place.style.animationName).toBe('');
        expect(place.style.transform).toBe('');
      }
      expect(shown()).toBe(true);
    }
  });
});
