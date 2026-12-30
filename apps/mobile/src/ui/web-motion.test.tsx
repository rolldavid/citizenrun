import { act, render, screen } from '@testing-library/react';
import { Profiler, useImperativeHandle } from 'react';
import type { ComponentType, ReactElement, Ref } from 'react';
import { StyleSheet } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as own from '../../web-build/motion';

const library = await import('react-native-reanimated');

// The web build runs its own motion in place of the library's. The two are driven here by the same
// frames, and a value has to be at the same place in both.

const FRAME_MS = 1000 / 60;
let frames: FrameRequestCallback[] = [];
let time = 1000;

beforeEach(() => {
  frames = [];
  time = 1000;
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  vi.spyOn(performance, 'now').mockImplementation(() => time);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** One frame of the page, and what waits behind it. */
async function frame(ms = FRAME_MS): Promise<void> {
  time += ms;
  const due = frames;
  frames = [];
  await act(async () => {
    for (const each of due) each(time);
    await Promise.resolve();
  });
}

type Kit = typeof own;
type Value = own.SharedValue<number>;
type Story = (kit: Kit, value: Value, told: (what: string) => void) => (() => void)[];

/** Where a value is at every frame of a story, and what was told: each step comes ten frames after the last. */
async function played(kit: Kit, story: Story): Promise<{ places: number[]; told: string[] }> {
  frames = [];
  time = 1000;
  const value = kit.makeMutable(0);
  const told: string[] = [];
  const places: number[] = [];
  for (const step of story(kit, value, (what) => told.push(what))) {
    step();
    for (let count = 0; count < 10; count += 1) {
      await frame();
      places.push(value.get());
    }
  }
  for (let count = 0; count < 120; count += 1) {
    await frame();
    places.push(value.get());
  }
  return { places, told };
}

const SPRING = { damping: 18, stiffness: 220, mass: 1 };
const HARD = { damping: 44, stiffness: 1000, mass: 1 };

const STORIES: Record<string, Story> = {
  'a curve': ({ withTiming, Easing }, value, told) => [
    () => {
      value.set(
        withTiming(100, { duration: 240, easing: Easing.bezierFn(0.2, 0, 0, 1) }, (finished) => {
          told(`ended ${String(finished)}`);
        }),
      );
    },
  ],
  'a curve turned back halfway': ({ withTiming }, value, told) => [
    () => {
      value.set(
        withTiming(100, { duration: 300 }, (finished) => {
          told(`first ${String(finished)}`);
        }),
      );
    },
    () => {
      value.set(
        withTiming(0, { duration: 300 }, (finished) => {
          told(`second ${String(finished)}`);
        }),
      );
    },
  ],
  'the same curve asked for twice': ({ withTiming }, value) => [
    () => {
      value.set(withTiming(100, { duration: 300 }));
    },
    () => {
      value.set(withTiming(100, { duration: 300 }));
    },
  ],
  'a spring': ({ withSpring }, value, told) => [
    () => {
      value.set(
        withSpring(300, SPRING, (finished) => {
          told(`ended ${String(finished)}`);
        }),
      );
    },
  ],
  'a hard spring': ({ withSpring }, value) => [
    () => {
      value.set(withSpring(1, HARD));
    },
  ],
  'a spring sent further, then back': ({ withSpring }, value) => [
    () => {
      value.set(withSpring(100, SPRING));
    },
    () => {
      value.set(withSpring(300, SPRING));
    },
    () => {
      value.set(withSpring(0, SPRING));
    },
  ],
  'a value taken by hand out of a motion': ({ withSpring }, value) => [
    () => {
      value.set(withSpring(100, SPRING));
    },
    () => {
      value.set(40);
    },
  ],
  'a motion to where the value is': ({ withTiming }, value, told) => [
    () => {
      value.set(
        withTiming(0, { duration: 300 }, (finished) => {
          told(`ended ${String(finished)}`);
        }),
      );
    },
  ],
  'a wait, then a spring': ({ withDelay, withSpring }, value) => [
    () => {
      value.set(withDelay(80, withSpring(50, SPRING)));
    },
  ],
  'one after the other': ({ withSequence, withTiming, withSpring }, value, told) => [
    () => {
      value.set(
        withSequence(
          withTiming(10, { duration: 60 }, () => {
            told('first');
          }),
          withSpring(4, SPRING, () => {
            told('second');
          }),
        ),
      );
    },
  ],
  'again and again': ({ withRepeat, withTiming }, value, told) => [
    () => {
      value.set(
        withRepeat(withTiming(10, { duration: 100 }), 3, false, (finished) => {
          told(`ended ${String(finished)}`);
        }),
      );
    },
  ],
};

type MovingProps = { updater: () => Record<string, unknown>; style?: unknown };

describe('the motion of the web build', () => {
  for (const [name, story] of Object.entries(STORIES)) {
    it(`moves as the library does: ${name}`, async () => {
      const there = await played(library as unknown as Kit, story);
      const here = await played(own, story);
      expect(here.told).toEqual(there.told);
      expect(here.places).toHaveLength(there.places.length);
      for (const [index, place] of here.places.entries()) {
        expect(place, `frame ${String(index)}`).toBeCloseTo(there.places[index] ?? NaN, 3);
      }
      expect(new Set(here.places).size).toBeGreaterThan(name.endsWith('is') ? 0 : 1);
    });
  }

  it('stops a value where it is', async () => {
    const value = own.makeMutable(0);
    const ended = vi.fn();
    value.set(own.withTiming(100, { duration: 300 }, ended));
    for (let count = 0; count < 5; count += 1) await frame();
    const stopped = value.get();
    own.cancelAnimation(value);
    for (let count = 0; count < 5; count += 1) await frame();
    expect(stopped).toBeGreaterThan(0);
    expect(value.get()).toBe(stopped);
    expect(ended).toHaveBeenCalledExactlyOnceWith(false);
  });
});

const styles = StyleSheet.create({ box: { flexGrow: 1, opacity: 0.5 }, over: { opacity: 0.25 } });

describe('a view of the web build that moves', () => {
  const Box = own.default.View as unknown as ComponentType<Record<string, unknown>>;
  const box = (): HTMLElement => screen.getByTestId('box');

  /** A box whose style `updater` works out from values. */
  function Moving({ updater, style, ...rest }: MovingProps): ReactElement {
    const live = own.useAnimatedStyle(updater);
    return <Box testID="box" style={[styles.box, live, style]} {...rest} />;
  }

  it('writes a value to the page at each frame and draws nothing again', async () => {
    const value = own.makeMutable(0);
    const drawn = vi.fn();
    const updater = (): Record<string, unknown> => ({ transform: [{ translateY: value.get() }] });
    render(
      <Profiler id="box" onRender={drawn}>
        <Moving updater={updater} />
      </Profiler>,
    );
    const classes = box().className;
    expect(box().style.transform).toBe('translateY(0px)');
    value.set(own.withTiming(100, { duration: 100 }));
    for (let count = 0; count < 3; count += 1) await frame();
    expect(value.get()).toBeGreaterThan(0);
    expect(value.get()).toBeLessThan(100);
    expect(box().style.transform).toBe(`translateY(${String(value.get())}px)`);
    for (let count = 0; count < 10; count += 1) await frame();
    expect(box().style.transform).toBe('translateY(100px)');
    expect(drawn).toHaveBeenCalledTimes(1);
    // What stands still keeps the classes of the page.
    expect(box().className).toBe(classes);
    expect(getComputedStyle(box()).flexGrow).toBe('1');
  });

  it('follows the values its style reads now, and no other', async () => {
    const side = own.makeMutable('left');
    const left = own.makeMutable(1);
    const right = own.makeMutable(2);
    const updater = vi.fn(() => ({ left: side.get() === 'left' ? left.get() : right.get() }));
    render(<Moving updater={updater} />);
    expect(box().style.left).toBe('1px');
    side.set('right');
    await frame();
    expect(box().style.left).toBe('2px');
    updater.mockClear();
    left.set(7);
    await frame();
    expect(updater).not.toHaveBeenCalled();
    // Two values that change together are one change of the page.
    side.set('left');
    left.set(8);
    await frame();
    expect(updater).toHaveBeenCalledTimes(1);
    expect(box().style.left).toBe('8px');
  });

  it('takes a style off again, and leaves alone what a later style decides', async () => {
    const shown = own.makeMutable(1);
    const updater = (): Record<string, unknown> =>
      shown.get() === 1 ? { opacity: 1, width: 40 } : { opacity: 0 };
    const { rerender } = render(<Moving updater={updater} />);
    expect(box().style.opacity).toBe('1');
    expect(box().style.width).toBe('40px');
    shown.set(0);
    await frame();
    expect(box().style.opacity).toBe('0');
    expect(box().style.width).toBe('');
    rerender(<Moving updater={updater} style={styles.over} />);
    shown.set(1);
    await frame();
    expect(getComputedStyle(box()).opacity).toBe('0.25');
    expect(box().style.width).toBe('40px');
  });

  it('writes a transition as the page reads it', () => {
    render(
      <Box
        testID="box"
        style={{
          opacity: 1,
          transitionProperty: ['opacity', 'transform'],
          transitionDuration: [120, 240],
          transitionTimingFunction: own.cubicBezier(0.2, 0, 0, 1),
        }}
      />,
    );
    expect(box().style.transitionProperty).toBe('opacity, transform');
    expect(box().style.transitionDuration).toBe('120ms, 240ms');
    expect(box().style.transitionTimingFunction).toBe('cubic-bezier(0.2, 0, 0, 1)');
  });

  it('takes a value itself in its style, hands on its ref and lets go when it leaves', async () => {
    const width = own.makeMutable(10);
    const ref = vi.fn();
    const { unmount } = render(<Box testID="box" ref={ref} style={{ width }} />);
    const node = box();
    expect(ref).toHaveBeenCalledExactlyOnceWith(node);
    expect(node.style.width).toBe('10px');
    width.set(20);
    await frame();
    expect(node.style.width).toBe('20px');
    unmount();
    expect(ref).toHaveBeenLastCalledWith(null);
    width.set(30);
    await frame();
    expect(node.style.width).toBe('20px');
  });

  it('gives a drawing its moving props through its own handle', async () => {
    const dash = own.makeMutable(5);
    const setNativeProps = vi.fn();
    function Shape({ ref, dashOffset }: { ref?: Ref<unknown>; dashOffset?: number }): ReactElement {
      useImperativeHandle(ref, () => ({ setNativeProps }));
      return <span data-testid="shape">{String(dashOffset)}</span>;
    }
    const Moved = own.default.createAnimatedComponent(Shape) as unknown as ComponentType<
      Record<string, unknown>
    >;
    const props = (): Record<string, unknown> => ({ dashOffset: dash.get() });
    function Drawing(): ReactElement {
      return <Moved animatedProps={own.useAnimatedProps(props)} />;
    }
    render(<Drawing />);
    expect(screen.getByTestId('shape').textContent).toBe('5');
    dash.set(6);
    await frame();
    expect(setNativeProps).toHaveBeenLastCalledWith({ style: { dashOffset: 6 } });
  });
});
