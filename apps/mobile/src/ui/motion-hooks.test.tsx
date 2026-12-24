import { act, render, renderHook, screen } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { GestureResponderEvent, PointerEvent } from 'react-native';
import Animated from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ambientTouch,
  clearOncePerItem,
  EntranceScope,
  motion,
  ReducedMotionOverride,
  useArcProps,
  useBarStyle,
  useDialogEnter,
  useDip,
  useDrift,
  useEntrance,
  useFade,
  useFill,
  useGlowFloat,
  useOncePerItem,
  usePressMotion,
  usePulse,
  useReducedMotion,
  useRise,
  useSettleValue,
  useSheetRise,
  useSlide,
  useSpringScale,
  useStagger,
  useStamp,
} from './motion';
import { opacity } from './tokens';

function under(reduced: boolean) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <ReducedMotionOverride value={reduced}>{children}</ReducedMotionOverride>;
  };
}

/** The fields of a style object the CSS-transition hooks return. */
function fields(style: unknown): Record<string, unknown> {
  if (typeof style !== 'object' || style === null || Array.isArray(style)) {
    throw new Error('expected one style object');
  }
  return style as Record<string, unknown>; // checked to be a plain object just above
}

describe('motion hooks', () => {
  it('the override wins', () => {
    expect(renderHook(() => useReducedMotion(), { wrapper: under(true) }).result.current).toBe(
      true,
    );
    expect(renderHook(() => useReducedMotion(), { wrapper: under(false) }).result.current).toBe(
      false,
    );
  });

  it('the press scales and returns', () => {
    const { result } = renderHook(() => usePressMotion(), { wrapper: under(false) });
    expect(result.current.isPressed).toBe(false);
    act(() => {
      result.current.handlers.onPressIn();
    });
    expect(result.current.isPressed).toBe(true);
    const pressed = fields(result.current.style);
    expect(pressed.transform).toEqual([{ scale: 0.96 }]);
    expect(pressed.transitionDuration).toBe(180);
    expect(pressed.transitionDuration).toBe(motion.duration.press);
    expect(pressed.transitionProperty).toBe('transform');
    // On the entrance curve, in and out.
    expect(String(pressed.transitionTimingFunction)).toBe('cubicBezier(0.2, 0.8, 0.2, 1)');
    expect(result.current.swapsFill).toBe(false);
    act(() => {
      result.current.handlers.onPressOut();
    });
    expect(result.current.isPressed).toBe(false);
    const released = fields(result.current.style);
    expect(released.transform).toEqual([{ scale: 1 }]);
    expect(String(released.transitionTimingFunction)).toBe('cubicBezier(0.2, 0.8, 0.2, 1)');
    expect(released.transitionDuration).toBe(180);
  });

  it('an icon button scales further than a control', () => {
    const control = renderHook(() => usePressMotion('control', true), { wrapper: under(false) });
    expect(fields(control.result.current.style).transform).toEqual([{ scale: 0.96 }]);
    expect(fields(control.result.current.style).transform).toEqual([{ scale: motion.scale.press }]);
    const icon = renderHook(() => usePressMotion('icon', true), { wrapper: under(false) });
    expect(fields(icon.result.current.style).transform).toEqual([{ scale: 0.9 }]);
    expect(fields(icon.result.current.style).transform).toEqual([
      { scale: motion.scale.pressIcon },
    ]);
    // Pressed by hand it is the same scale, and it comes back.
    const pressed = renderHook(() => usePressMotion('icon'), { wrapper: under(false) });
    expect(fields(pressed.result.current.style).transform).toEqual([{ scale: 1 }]);
    act(() => {
      pressed.result.current.handlers.onPressIn();
    });
    expect(fields(pressed.result.current.style).transform).toEqual([{ scale: 0.9 }]);
  });

  it('the press never translates', () => {
    for (const reduced of [false, true]) {
      for (const kind of ['control', 'icon'] as const) {
        for (const forced of [false, true]) {
          const { result } = renderHook(() => usePressMotion(kind, forced), {
            wrapper: under(reduced),
          });
          const drawn = [fields(result.current.style)];
          act(() => {
            result.current.handlers.onPressIn();
          });
          drawn.push(fields(result.current.style));
          act(() => {
            result.current.handlers.onPressOut();
          });
          drawn.push(fields(result.current.style));
          for (const style of drawn) {
            // One entry, a scale: no translate, no rotation.
            const transform = style.transform as Record<string, number>[]; // the hook's own shape
            expect(transform).toHaveLength(1);
            expect(transform.flatMap((entry) => Object.keys(entry))).toEqual(['scale']);
            expect(style.transitionProperty).toBe('transform');
          }
        }
      }
    }
    // The retired tokens are gone with the move.
    expect('press' in motion.distance).toBe(false);
    expect('rotate' in motion).toBe(false);
  });

  it('press motion under reduced motion swaps instead of scaling', () => {
    const { result } = renderHook(() => usePressMotion(), { wrapper: under(true) });
    act(() => {
      result.current.handlers.onPressIn();
    });
    expect(result.current.isPressed).toBe(true);
    expect(fields(result.current.style).transform).toEqual([{ scale: 1 }]);
    expect(result.current.swapsFill).toBe(true);

    const forced = renderHook(() => usePressMotion('control', true), { wrapper: under(true) });
    expect(forced.result.current.isPressed).toBe(true);
    expect(forced.result.current.swapsFill).toBe(true);
    const forcedIcon = renderHook(() => usePressMotion('icon', true), { wrapper: under(true) });
    expect(fields(forcedIcon.result.current.style).transform).toEqual([{ scale: 1 }]);
    expect(forcedIcon.result.current.swapsFill).toBe(true);

    const forcedMoving = renderHook(() => usePressMotion('control', true), {
      wrapper: under(false),
    });
    expect(forcedMoving.result.current.isPressed).toBe(true);
    expect(forcedMoving.result.current.swapsFill).toBe(false);
    expect(fields(forcedMoving.result.current.style).transform).toEqual([{ scale: 0.96 }]);
  });

  it('rise and fade use only transform and opacity', () => {
    const rise = fields(
      renderHook(() => useRise(true, 6, 180), { wrapper: under(false) }).result.current,
    );
    expect(rise.transitionProperty).toEqual(['opacity', 'transform']);
    expect(rise.transitionDuration).toBe(180);
    expect(rise.opacity).toBe(1);
    expect(rise.transform).toEqual([{ translateY: 0 }]);
    const waiting = fields(
      renderHook(() => useRise(false, 6, 180), { wrapper: under(false) }).result.current,
    );
    expect(waiting.opacity).toBe(0);
    expect(waiting.transform).toEqual([{ translateY: 6 }]);

    const reduced = fields(
      renderHook(() => useRise(true, 6, 180), { wrapper: under(true) }).result.current,
    );
    expect(reduced.transitionProperty).toBe('opacity');
    expect(reduced.transitionDuration).toBe(120);
    expect(reduced.transform).toBeUndefined();

    const fade = fields(renderHook(() => useFade(false), { wrapper: under(false) }).result.current);
    expect(fade.opacity).toBe(0);
    expect(fade.transitionDuration).toBe(120);
    expect(fade.transitionProperty).toBe('opacity');
    expect(
      fields(renderHook(() => useFade(true, 150), { wrapper: under(false) }).result.current)
        .transitionDuration,
    ).toBe(150);
  });

  it('a sheet rises by its own height over the sheet duration, and only fades under reduced motion', () => {
    const waiting = fields(
      renderHook(() => useSheetRise(false), { wrapper: under(false) }).result.current,
    );
    expect(waiting.transitionProperty).toBe('transform');
    expect(waiting.transitionDuration).toBe(motion.duration.sheet);
    expect(waiting.transitionDuration).toBe(240);
    expect(waiting.transform).toEqual([{ translateY: '100%' }]);
    expect(waiting.opacity).toBeUndefined();
    const risen = fields(
      renderHook(() => useSheetRise(true), { wrapper: under(false) }).result.current,
    );
    expect(risen.transform).toEqual([{ translateY: '0%' }]);

    for (const shown of [false, true]) {
      const reduced = fields(
        renderHook(() => useSheetRise(shown), { wrapper: under(true) }).result.current,
      );
      expect(reduced.transitionProperty).toBe('opacity');
      expect(reduced.transitionDuration).toBe(120);
      expect(reduced.opacity).toBe(shown ? 1 : 0);
      expect(reduced.transform).toBeUndefined();
    }
  });

  it('once per item', () => {
    clearOncePerItem();
    const firstItem: { id: string | undefined } = { id: 'fixture-1' };
    const { result, rerender } = renderHook(
      ({ id }: { id: string | undefined }) => useOncePerItem('meters', id),
      { initialProps: firstItem },
    );
    expect(result.current.shouldPlay).toBe(true);
    act(() => {
      result.current.markPlayed();
    });
    rerender({ id: 'fixture-1' });
    expect(result.current.shouldPlay).toBe(false);
    // Another kind keeps its own record.
    expect(renderHook(() => useOncePerItem('ring', 'fixture-1')).result.current.shouldPlay).toBe(
      true,
    );
    rerender({ id: undefined });
    expect(result.current.shouldPlay).toBe(false);
    clearOncePerItem();
    rerender({ id: 'fixture-1' });
    expect(result.current.shouldPlay).toBe(true);
  });

  it('worklet hooks mount', () => {
    const notPlayed: { k: number | null } = { k: null };
    for (const reduced of [false, true]) {
      const stamp = renderHook(({ k }: { k: number | null }) => useStamp(k, { scale: 1.08 }), {
        wrapper: under(reduced),
        initialProps: notPlayed,
      });
      stamp.rerender({ k: 1 });
      const spring = renderHook(({ k }: { k: number | null }) => useSpringScale(k, 1.15), {
        wrapper: under(reduced),
        initialProps: notPlayed,
      });
      spring.rerender({ k: 1 });
      const stagger = renderHook(() => useStagger(10, 40, true), { wrapper: under(reduced) });
      expect(typeof stagger.result.current).toBe('function');
      expect(stagger.result.current(9)).toBeDefined();
      const pulse = renderHook(() => usePulse(true), { wrapper: under(reduced) });
      expect(pulse.result.current).toBeDefined();
      const held = renderHook(() => usePulse(true, 'held'), { wrapper: under(reduced) });
      expect(held.result.current).toBeDefined();
      const dip = renderHook(({ play }: { play: boolean }) => useDip(play), {
        wrapper: under(reduced),
        initialProps: { play: false },
      });
      dip.rerender({ play: true });
      expect(dip.result.current).toBeDefined();
      for (const hook of [stamp, spring, stagger, pulse, held, dip]) {
        hook.unmount();
      }
    }
  });
});

/** A view that carries the flag dip, as the flag beside a deadline ring does. */
function Dipped({ play }: { play: boolean }): ReactElement {
  return <Animated.View testID="fixture.dip" style={useDip(play)} />;
}

const DIP_STEP_MS = 10;
/** Two frames: a timed run lands on the first frame at or after its end. */
const FRAME_SLACK_MS = 40;

/** The view's opacity at each step of `ms`, a step being shorter than a frame so no frame is missed. */
function watchDip(ms: number): number[] {
  const seen: number[] = [];
  for (let elapsed = 0; elapsed < ms; elapsed += DIP_STEP_MS) {
    act(() => {
      vi.advanceTimersByTime(DIP_STEP_MS);
    });
    const drawn = screen.getByTestId('fixture.dip').style.opacity;
    seen.push(drawn === '' ? 1 : Number(drawn));
  }
  return seen;
}

describe('the flag dip', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('the flag dip runs once and only forward', () => {
    vi.useFakeTimers();
    const half = motion.duration.flagDip / 2;
    const { rerender } = render(<Dipped play={false} />, { wrapper: under(false) });
    // A mount with `play` false plays nothing.
    expect(watchDip(motion.duration.flagDip).every((value) => value === 1)).toBe(true);

    rerender(<Dipped play />);
    const run = watchDip(motion.duration.flagDip + FRAME_SLACK_MS);
    const low = Math.min(...run);
    const turn = run.indexOf(low);
    // Down to the low point and never past it, the turn at the half, then back up to full: one dip.
    expect(low).toBeCloseTo(opacity.skeletonLow, 5);
    expect(Math.abs((turn + 1) * DIP_STEP_MS - half)).toBeLessThanOrEqual(FRAME_SLACK_MS);
    expect(run[0]).toBeLessThan(1);
    for (let index = 1; index < run.length; index += 1) {
      const before = run[index - 1] ?? 1;
      if (index <= turn) {
        expect(run[index], String(index)).toBeLessThanOrEqual(before);
      } else {
        expect(run[index], String(index)).toBeGreaterThanOrEqual(before);
      }
    }
    expect(run.at(-1)).toBe(1);
    expect(watchDip(motion.duration.flagDip).every((value) => value === 1)).toBe(true);

    // The same `play` again starts no second run, and turning it off plays nothing.
    rerender(<Dipped play />);
    expect(watchDip(motion.duration.flagDip).every((value) => value === 1)).toBe(true);
    rerender(<Dipped play={false} />);
    expect(watchDip(motion.duration.flagDip).every((value) => value === 1)).toBe(true);
  });

  it('a mount with the flag dip already on plays nothing, then or on a later render', () => {
    vi.useFakeTimers();
    const { rerender } = render(<Dipped play />, { wrapper: under(false) });
    expect(watchDip(motion.duration.flagDip).every((value) => value === 1)).toBe(true);
    rerender(<Dipped play />);
    expect(watchDip(motion.duration.flagDip).every((value) => value === 1)).toBe(true);
  });

  it('the flag dip is still under reduced motion', () => {
    vi.useFakeTimers();
    const { rerender } = render(<Dipped play={false} />, { wrapper: under(true) });
    rerender(<Dipped play />);
    expect(watchDip(motion.duration.flagDip * 2).every((value) => value === 1)).toBe(true);
  });
});

/** A view that carries the stamp of Run, as the content of the button that becomes "Running" does. */
function Stamped({ playKey }: { playKey: number | null }): ReactElement {
  return (
    <Animated.View testID="fixture.stamp" style={useStamp(playKey, { scale: motion.scale.run })} />
  );
}

const STAMP_STEP_MS = 10;
/** Longer than the stamp spring takes to come to rest. */
const STAMP_SETTLED_MS = 1000;

/** The view's transform and opacity at each step of `ms`, as the page holds them. */
function watchStamp(ms: number): { transform: string; opacity: string }[] {
  const seen: { transform: string; opacity: string }[] = [];
  for (let elapsed = 0; elapsed < ms; elapsed += STAMP_STEP_MS) {
    act(() => {
      vi.advanceTimersByTime(STAMP_STEP_MS);
    });
    const { transform, opacity: drawn } = screen.getByTestId('fixture.stamp').style;
    seen.push({ transform, opacity: drawn });
  }
  return seen;
}

/** The scale a transform holds; a transform that is anything but one scale fails the case. */
function scaleOf(transform: string): number {
  const found = /^scale\(([0-9.]+)\)$/.exec(transform);
  if (found?.[1] === undefined) {
    throw new Error(`expected one scale, got "${transform}"`);
  }
  return Number(found[1]);
}

describe('the stamp', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('the run stamp scales in and lands', () => {
    vi.useFakeTimers();
    expect(motion.scale.run).toBe(1.08);
    const { rerender } = render(<Stamped playKey={null} />, { wrapper: under(false) });
    // A mount plays nothing, with no key or with one.
    expect(watchStamp(STAMP_SETTLED_MS).every((frame) => scaleOf(frame.transform) === 1)).toBe(
      true,
    );

    rerender(<Stamped playKey={1} />);
    const run = watchStamp(STAMP_SETTLED_MS);
    const scales = run.map((frame) => scaleOf(frame.transform));
    // It cuts to the run scale and comes down from there: the first frame drawn is the largest.
    expect(scales[0]).toBeGreaterThan(motion.scale.done);
    expect(scales[0]).toBeLessThanOrEqual(motion.scale.run);
    expect(Math.max(...scales)).toBe(scales[0]);
    // It lands at rest on the stamp spring, which is home within the time a rise takes and a frame.
    expect(scales.at(-1)).toBe(1);
    const home = scales.findIndex((scale) => Math.abs(scale - 1) < 0.005);
    expect((home + 1) * STAMP_STEP_MS).toBeLessThanOrEqual(motion.duration.rise + FRAME_SLACK_MS);
    // Scale alone, start to rest: nothing turns, nothing moves and nothing fades.
    for (const frame of run) {
      expect(frame.transform).not.toContain('rotate');
      expect(frame.transform).not.toContain('translate');
      expect(frame.opacity).toBe('');
    }

    // The same key again plays nothing; a new one plays again; none plays nothing.
    rerender(<Stamped playKey={1} />);
    expect(watchStamp(STAMP_SETTLED_MS).every((frame) => scaleOf(frame.transform) === 1)).toBe(
      true,
    );
    rerender(<Stamped playKey={2} />);
    expect(scaleOf(watchStamp(STAMP_STEP_MS)[0]?.transform ?? '')).toBeGreaterThan(
      motion.scale.done,
    );
    expect(scaleOf(watchStamp(STAMP_SETTLED_MS).at(-1)?.transform ?? '')).toBe(1);
    rerender(<Stamped playKey={null} />);
    expect(watchStamp(STAMP_SETTLED_MS).every((frame) => scaleOf(frame.transform) === 1)).toBe(
      true,
    );
  });

  it('a view first drawn with a key does not stamp', () => {
    vi.useFakeTimers();
    render(<Stamped playKey={7} />, { wrapper: under(false) });
    expect(watchStamp(STAMP_SETTLED_MS).every((frame) => scaleOf(frame.transform) === 1)).toBe(
      true,
    );
  });

  it('reduced motion fades instead', () => {
    vi.useFakeTimers();
    expect(motion.duration.fade).toBe(120);
    const { rerender } = render(<Stamped playKey={null} />, { wrapper: under(true) });
    rerender(<Stamped playKey={1} />);
    const run = watchStamp(STAMP_SETTLED_MS);
    // No transform at any frame: the view fades in at its final size.
    for (const frame of run) {
      expect(frame.transform).toBe('');
    }
    const fades = run.map((frame) => Number(frame.opacity));
    // From nothing to full, only upward, over the one short fade.
    expect(Math.min(...fades)).toBeLessThan(0.5);
    const low = fades.indexOf(Math.min(...fades));
    for (let index = low + 1; index < fades.length; index += 1) {
      expect(fades[index], String(index)).toBeGreaterThanOrEqual(fades[index - 1] ?? 0);
    }
    expect(fades.at(-1)).toBe(1);
    const full = fades.findLastIndex((value) => value < 1) + 1;
    expect(Math.abs(full * STAMP_STEP_MS - motion.duration.fade)).toBeLessThanOrEqual(
      FRAME_SLACK_MS,
    );
  });
});

/** Replaces the system's reduced-motion reports with ones the test sends, starting from `atMount`. */
function fakeSystemSetting(atMount: boolean): {
  send: (next: boolean) => void;
  removed: () => number;
  restore: () => void;
} {
  const handlers: ((next: boolean) => void)[] = [];
  let removals = 0;
  const listen = vi
    .spyOn(AccessibilityInfo, 'addEventListener')
    .mockImplementation((event: string, handler: (next: boolean) => void) => {
      if (event === 'reduceMotionChanged') handlers.push(handler);
      return {
        remove: () => {
          removals += 1;
        },
      };
    });
  const query = vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(atMount);
  return {
    send: (next) => {
      for (const handler of handlers) handler(next);
    },
    removed: () => removals,
    restore: () => {
      listen.mockRestore();
      query.mockRestore();
    },
  };
}

describe('the system setting', () => {
  it('useReducedMotion follows a change of the system setting while the app runs', async () => {
    const system = fakeSystemSetting(false);
    const first = renderHook(() => useReducedMotion());
    const second = renderHook(() => useReducedMotion());
    await act(async () => {
      await Promise.resolve();
    });
    expect(first.result.current).toBe(false);
    act(() => {
      system.send(true);
    });
    expect(first.result.current).toBe(true);
    expect(second.result.current).toBe(true);
    act(() => {
      system.send(false);
    });
    expect(first.result.current).toBe(false);
    first.unmount();
    expect(system.removed()).toBe(0);
    second.unmount();
    expect(system.removed()).toBe(1);
    system.restore();
  });

  it('reads the setting again when a component first listens', async () => {
    const system = fakeSystemSetting(true);
    const hook = renderHook(() => useReducedMotion());
    await act(async () => {
      await Promise.resolve();
    });
    expect(hook.result.current).toBe(true);
    hook.unmount();
    system.restore();
  });

  it('the override wins over a change of the system setting', async () => {
    const system = fakeSystemSetting(false);
    const hook = renderHook(() => useReducedMotion(), { wrapper: under(false) });
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      system.send(true);
    });
    expect(hook.result.current).toBe(false);
    hook.unmount();
    system.restore();
  });
});

/** A frame and a little more: what it takes for a block drawn at its start to be told to enter. */
const ONE_FRAME_MS = 20;
const ENTRANCE_CURVE = 'cubicBezier(0.2, 0.8, 0.2, 1)';

/** The visit a block is drawn in; a test changes `key` and draws again. */
type Visit = { key: string | null };

function inVisit(visit: Visit, reduced = false) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <ReducedMotionOverride value={reduced}>
        <EntranceScope visitKey={visit.key}>{children}</EntranceScope>
      </ReducedMotionOverride>
    );
  };
}

/** A block the entrance leaves alone. */
const RESTING = { opacity: 1, transform: [{ translateY: 0 }] };

function nextFrame(): void {
  act(() => {
    vi.advanceTimersByTime(ONE_FRAME_MS);
  });
}

describe('the entrance', () => {
  beforeEach(() => {
    clearOncePerItem();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('a block fades in and rises when its visit opens', () => {
    const { result } = renderHook(() => useEntrance(0), { wrapper: inVisit({ key: 'visit-a' }) });
    const before = fields(result.current);
    expect(before.opacity).toBe(0);
    expect(before.transform).toEqual([{ translateY: 16 }]);
    expect(before.transform).toEqual([{ translateY: motion.distance.entrance }]);
    expect(before.transitionProperty).toEqual(['opacity', 'transform']);
    expect(before.transitionDuration).toBe(600);
    expect(before.transitionDuration).toBe(motion.duration.entrance);
    expect(before.transitionDelay).toBe(80);
    expect(String(before.transitionTimingFunction)).toBe(ENTRANCE_CURVE);

    nextFrame();
    const entered = fields(result.current);
    expect(entered.opacity).toBe(1);
    expect(entered.transform).toEqual([{ translateY: 0 }]);
    // The same transition carries it there.
    expect(entered.transitionProperty).toEqual(['opacity', 'transform']);
    expect(entered.transitionDuration).toBe(600);
    expect(entered.transitionDelay).toBe(80);
  });

  it('each block waits one step more, and the sixth and every later one enter together', () => {
    expect(motion.count.entranceSteps).toBe(6);
    const delays = [0, 1, 2, 3, 4, 5, 6, 7, 20].map((index) => {
      const { result } = renderHook(() => useEntrance(index), {
        wrapper: inVisit({ key: `visit-${String(index)}` }),
      });
      return fields(result.current).transitionDelay;
    });
    expect(delays).toEqual([80, 140, 200, 260, 320, 380, 380, 380, 380]);
    // Six steps and no more, whatever the number of blocks.
    expect(new Set(delays).size).toBe(6);
    expect(Math.max(...(delays as number[]))).toBe(
      motion.duration.entranceDelay +
        (motion.count.entranceSteps - 1) * motion.duration.entranceStagger,
    );
  });

  it('plays once per visit', () => {
    const visit: Visit = { key: 'visit-a' };
    const first = renderHook(() => useEntrance(0), { wrapper: inVisit(visit) });
    expect(fields(first.result.current).opacity).toBe(0);
    nextFrame();
    expect(fields(first.result.current).opacity).toBe(1);

    // Drawn again in the same visit (a scroll, a refresh): it stays where it arrived.
    first.rerender();
    nextFrame();
    expect(fields(first.result.current).opacity).toBe(1);
    expect(fields(first.result.current).transform).toEqual([{ translateY: 0 }]);

    // A block mounted later in the same visit is drawn at rest, with nothing to play.
    const later = renderHook(() => useEntrance(1), { wrapper: inVisit(visit) });
    expect(later.result.current).toEqual(RESTING);
    nextFrame();
    expect(later.result.current).toEqual(RESTING);

    // The screen is left and returned to: the same visit, and nothing enters again.
    first.unmount();
    later.unmount();
    const returned = renderHook(() => useEntrance(0), { wrapper: inVisit(visit) });
    expect(returned.result.current).toEqual(RESTING);
    expect(fields(returned.result.current).transitionProperty).toBeUndefined();

    // Opened again, it is a new visit: a block that stayed mounted starts from before its entrance.
    visit.key = 'visit-b';
    returned.rerender();
    expect(fields(returned.result.current).opacity).toBe(0);
    expect(fields(returned.result.current).transform).toEqual([{ translateY: 16 }]);
    nextFrame();
    expect(fields(returned.result.current).opacity).toBe(1);
    // And only once in that visit too.
    returned.rerender();
    nextFrame();
    expect(fields(returned.result.current).opacity).toBe(1);
    const again = renderHook(() => useEntrance(0), { wrapper: inVisit(visit) });
    expect(again.result.current).toEqual(RESTING);
  });

  it('the end of the session forgets the visits', () => {
    const visit: Visit = { key: 'visit-a' };
    renderHook(() => useEntrance(0), { wrapper: inVisit(visit) }).unmount();
    expect(renderHook(() => useEntrance(0), { wrapper: inVisit(visit) }).result.current).toEqual(
      RESTING,
    );
    clearOncePerItem();
    const fresh = renderHook(() => useEntrance(0), { wrapper: inVisit(visit) });
    expect(fields(fresh.result.current).opacity).toBe(0);
  });

  it('nothing enters with no visit key or outside a scope', () => {
    const noKey = renderHook(() => useEntrance(0), { wrapper: inVisit({ key: null }) });
    expect(noKey.result.current).toEqual(RESTING);
    nextFrame();
    expect(noKey.result.current).toEqual(RESTING);
    const outside = renderHook(() => useEntrance(2), { wrapper: under(false) });
    expect(outside.result.current).toEqual(RESTING);
    nextFrame();
    expect(outside.result.current).toEqual(RESTING);
  });

  it('under reduced motion it is the one short fade: no rise and no stagger', () => {
    for (const index of [0, 3, 9]) {
      const { result } = renderHook(() => useEntrance(index), {
        wrapper: inVisit({ key: `visit-${String(index)}` }, true),
      });
      const before = fields(result.current);
      expect(before.opacity).toBe(0);
      expect(before.transitionProperty).toBe('opacity');
      expect(before.transitionDuration).toBe(120);
      expect(before.transitionDelay).toBeUndefined();
      expect(before.transform).toBeUndefined();
      nextFrame();
      const entered = fields(result.current);
      expect(entered.opacity).toBe(1);
      expect(entered.transform).toBeUndefined();
      expect(entered.transitionDelay).toBeUndefined();
    }
  });
});

/** One number of a view's transform, as the page writes it. */
function drawn(testID: string, part: 'translateX' | 'translateY' | 'scale' | 'scaleX'): number {
  const { transform } = screen.getByTestId(testID).style;
  const found = new RegExp(`${part}\\(([-0-9.e]+)(?:px)?\\)`).exec(transform);
  if (found?.[1] === undefined) {
    throw new Error(`no ${part} in "${transform}"`);
  }
  return Number(found[1]);
}

function run(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** How far the test gradients travel. */
const TRAVEL = { x: -120, y: 30 };
/** What a frame may leave a timed value short of its mark. */
const NEAR = 0.6;

function Drifter(props: { id: string; active?: boolean; surface?: object }): ReactElement {
  return (
    <Animated.View
      testID={props.id}
      style={useDrift(props.active ?? true, TRAVEL, props.surface)}
    />
  );
}

function Floater(props: {
  id: string;
  slow?: boolean;
  active?: boolean;
  surface?: object;
}): ReactElement {
  return (
    <Animated.View
      testID={props.id}
      style={useGlowFloat(props.active ?? true, props.slow ?? false, props.surface)}
    />
  );
}

// The events a root view hears, as far as the touch hold reads them.
function touchEvent(fingersDown: number): GestureResponderEvent {
  return {
    nativeEvent: { touches: Array.from({ length: fingersDown }, () => ({})) },
  } as unknown as GestureResponderEvent; // the handlers read the count of touches and nothing else
}

function pointerEvent(pointerType: 'mouse' | 'pen' | 'touch'): PointerEvent {
  return { nativeEvent: { pointerType } } as unknown as PointerEvent; // the handlers read the kind alone
}

/** Sends the page to the background or brings it back, as a browser does. */
function setPageHidden(hidden: boolean): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

describe('the drift and the glow float', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    act(() => {
      ambientTouch.onTouchCancel?.(touchEvent(0));
    });
    setPageHidden(false);
    vi.useRealTimers();
  });

  it('the gradient moves to its far end and back, without end', () => {
    render(<Drifter id="fixture.drift" />, { wrapper: under(false) });
    expect(drawn('fixture.drift', 'translateX')).toBe(0);
    expect(drawn('fixture.drift', 'translateY')).toBe(0);

    // A quarter of the way in time is less than a quarter of the way there: it eases out of its end.
    run(motion.duration.drift / 4);
    expect(drawn('fixture.drift', 'translateX')).toBeLessThan(0);
    expect(drawn('fixture.drift', 'translateX')).toBeGreaterThan(TRAVEL.x / 4);
    run(motion.duration.drift / 4);
    expect(drawn('fixture.drift', 'translateX')).toBeCloseTo(TRAVEL.x / 2, 0);
    expect(drawn('fixture.drift', 'translateY')).toBeCloseTo(TRAVEL.y / 2, 0);

    run(motion.duration.drift / 2);
    expect(Math.abs(drawn('fixture.drift', 'translateX') - TRAVEL.x)).toBeLessThan(NEAR);
    expect(Math.abs(drawn('fixture.drift', 'translateY') - TRAVEL.y)).toBeLessThan(NEAR);
    // Back the way it came, in the same time, and out again.
    run(motion.duration.drift);
    expect(Math.abs(drawn('fixture.drift', 'translateX'))).toBeLessThan(NEAR);
    expect(Math.abs(drawn('fixture.drift', 'translateY'))).toBeLessThan(NEAR);
    run(motion.duration.drift);
    expect(Math.abs(drawn('fixture.drift', 'translateX') - TRAVEL.x)).toBeLessThan(NEAR);
    expect(motion.duration.drift).toBe(9000);
  });

  it('the loop stops when the surface is not active, and goes on from the frame it held', () => {
    const { rerender } = render(<Drifter id="fixture.drift" />, { wrapper: under(false) });
    run(3000);
    const held = drawn('fixture.drift', 'translateX');
    expect(held).toBeLessThan(0);

    rerender(<Drifter id="fixture.drift" active={false} />);
    run(5000);
    expect(drawn('fixture.drift', 'translateX')).toBe(held);
    run(motion.duration.drift * 2);
    expect(drawn('fixture.drift', 'translateX')).toBe(held);

    rerender(<Drifter id="fixture.drift" />);
    run(ONE_FRAME_MS);
    // No jump back to the start: it goes on from where it stood.
    expect(Math.abs(drawn('fixture.drift', 'translateX') - held)).toBeLessThan(1);
    run(2000);
    expect(drawn('fixture.drift', 'translateX')).toBeLessThan(held - 1);
  });

  it('a surface that was never active stays at its first frame', () => {
    render(<Drifter id="fixture.drift" active={false} />, { wrapper: under(false) });
    run(motion.duration.drift);
    expect(drawn('fixture.drift', 'translateX')).toBe(0);
    expect(drawn('fixture.drift', 'translateY')).toBe(0);
  });

  it('at most two surfaces move at once, and a third starts when one stops', () => {
    const three = (firstActive: boolean, second: boolean): ReactElement => (
      <>
        <Drifter id="fixture.drift-a" active={firstActive} />
        {second ? <Drifter id="fixture.drift-b" /> : null}
        <Drifter id="fixture.drift-c" />
      </>
    );
    const { rerender } = render(three(true, true), { wrapper: under(false) });
    run(3000);
    expect(drawn('fixture.drift-a', 'translateX')).toBeLessThan(0);
    expect(drawn('fixture.drift-b', 'translateX')).toBe(drawn('fixture.drift-a', 'translateX'));
    // The third waits at its first frame.
    expect(drawn('fixture.drift-c', 'translateX')).toBe(0);

    // The first stops: it holds its frame, and the third takes its place.
    rerender(three(false, true));
    const heldA = drawn('fixture.drift-a', 'translateX');
    const atB = drawn('fixture.drift-b', 'translateX');
    run(3000);
    expect(drawn('fixture.drift-a', 'translateX')).toBe(heldA);
    expect(drawn('fixture.drift-b', 'translateX')).toBeLessThan(atB);
    expect(drawn('fixture.drift-c', 'translateX')).toBeLessThan(0);

    // Active again, the first waits its turn behind the two that move.
    rerender(three(true, true));
    run(3000);
    expect(drawn('fixture.drift-a', 'translateX')).toBe(heldA);
    // One of them leaves the screen for good, and the first goes on.
    rerender(three(true, false));
    run(2000);
    expect(drawn('fixture.drift-a', 'translateX')).not.toBe(heldA);
  });

  it('the layers of one surface count as one of the two', () => {
    const first = {};
    const second = {};
    const third = {};
    render(
      <>
        <Drifter id="fixture.drift-a" surface={first} />
        <Floater id="fixture.coral-a" surface={first} />
        <Floater id="fixture.sky-a" surface={first} slow />
        <Drifter id="fixture.drift-b" surface={second} />
        <Floater id="fixture.coral-b" surface={second} />
        <Drifter id="fixture.drift-c" surface={third} />
        <Floater id="fixture.coral-c" surface={third} />
      </>,
      { wrapper: under(false) },
    );
    run(3000);
    for (const moving of [
      'fixture.drift-a',
      'fixture.coral-a',
      'fixture.drift-b',
      'fixture.coral-b',
    ]) {
      expect(drawn(moving, 'translateX'), moving).toBeLessThan(0);
    }
    // The sky glow of the first surface moves too, from its far end.
    expect(drawn('fixture.sky-a', 'scale')).toBeLessThan(motion.scale.glowFloat);
    expect(drawn('fixture.drift-c', 'translateX')).toBe(0);
    expect(drawn('fixture.coral-c', 'translateX')).toBe(0);
    expect(drawn('fixture.coral-c', 'scale')).toBe(1);
  });

  it('the glows float out and back, the sky glow slower and in the other direction', () => {
    const [x, y] = motion.distance.glowFloat;
    render(
      <>
        <Floater id="fixture.coral" />
        <Floater id="fixture.sky" slow />
      </>,
      { wrapper: under(false) },
    );
    // The coral glow starts at rest, the sky glow at the far end.
    expect(drawn('fixture.coral', 'translateX')).toBe(0);
    expect(drawn('fixture.coral', 'translateY')).toBe(0);
    expect(drawn('fixture.coral', 'scale')).toBe(1);
    expect(drawn('fixture.sky', 'translateX')).toBe(x);
    expect(drawn('fixture.sky', 'translateY')).toBe(y);
    expect(drawn('fixture.sky', 'scale')).toBe(motion.scale.glowFloat);

    run(motion.duration.glowFloat);
    expect(Math.abs(drawn('fixture.coral', 'translateX') - x)).toBeLessThan(NEAR);
    expect(Math.abs(drawn('fixture.coral', 'translateY') - y)).toBeLessThan(NEAR);
    expect(drawn('fixture.coral', 'scale')).toBeCloseTo(motion.scale.glowFloat, 2);
    // The sky glow is not there yet: its cycle is the slow one.
    expect(drawn('fixture.sky', 'scale')).toBeGreaterThan(1.001);

    run(motion.duration.glowFloatSlow - motion.duration.glowFloat);
    expect(Math.abs(drawn('fixture.sky', 'translateX'))).toBeLessThan(NEAR);
    expect(Math.abs(drawn('fixture.sky', 'translateY'))).toBeLessThan(NEAR);
    expect(drawn('fixture.sky', 'scale')).toBeCloseTo(1, 2);

    run(motion.duration.glowFloat * 2 - motion.duration.glowFloatSlow);
    expect(Math.abs(drawn('fixture.coral', 'translateX'))).toBeLessThan(NEAR);
    expect(drawn('fixture.coral', 'scale')).toBeCloseTo(1, 2);
    expect([x, y]).toEqual([-16, 14]);
    expect(motion.duration.glowFloat).toBe(7000);
    expect(motion.duration.glowFloatSlow).toBe(9000);
  });

  it('nothing drifts or floats under reduced motion', () => {
    const [x, y] = motion.distance.glowFloat;
    render(
      <>
        <Drifter id="fixture.drift" />
        <Floater id="fixture.coral" />
        <Floater id="fixture.sky" slow />
      </>,
      { wrapper: under(true) },
    );
    for (const elapsed of [0, 1000, motion.duration.drift, motion.duration.drift * 3]) {
      run(elapsed);
      // Each stands at its first frame.
      expect(drawn('fixture.drift', 'translateX'), String(elapsed)).toBe(0);
      expect(drawn('fixture.drift', 'translateY'), String(elapsed)).toBe(0);
      expect(drawn('fixture.coral', 'translateX'), String(elapsed)).toBe(0);
      expect(drawn('fixture.coral', 'scale'), String(elapsed)).toBe(1);
      expect(drawn('fixture.sky', 'translateX'), String(elapsed)).toBe(x);
      expect(drawn('fixture.sky', 'translateY'), String(elapsed)).toBe(y);
      expect(drawn('fixture.sky', 'scale'), String(elapsed)).toBe(motion.scale.glowFloat);
    }
  });

  it('a surface under reduced motion takes no place from one that moves', () => {
    render(
      <>
        <ReducedMotionOverride value>
          <Drifter id="fixture.still-a" />
          <Drifter id="fixture.still-b" />
        </ReducedMotionOverride>
        <Drifter id="fixture.drift" />
      </>,
      { wrapper: under(false) },
    );
    run(3000);
    expect(drawn('fixture.still-a', 'translateX')).toBe(0);
    expect(drawn('fixture.still-b', 'translateX')).toBe(0);
    expect(drawn('fixture.drift', 'translateX')).toBeLessThan(0);
  });

  it('a held touch holds the frame until it is let go', () => {
    render(<Drifter id="fixture.drift" />, { wrapper: under(false) });
    run(2000);
    act(() => {
      ambientTouch.onTouchStart?.(touchEvent(1));
    });
    const held = drawn('fixture.drift', 'translateX');
    expect(held).toBeLessThan(0);
    run(4000);
    expect(drawn('fixture.drift', 'translateX')).toBe(held);

    // A second finger down and up again: one is still held.
    act(() => {
      ambientTouch.onTouchStart?.(touchEvent(2));
      ambientTouch.onTouchEnd?.(touchEvent(1));
    });
    run(2000);
    expect(drawn('fixture.drift', 'translateX')).toBe(held);

    act(() => {
      ambientTouch.onTouchEnd?.(touchEvent(0));
    });
    run(2000);
    expect(drawn('fixture.drift', 'translateX')).toBeLessThan(held);
  });

  it('a mouse press holds it too, and a cancelled touch lets it go', () => {
    render(<Drifter id="fixture.drift" />, { wrapper: under(false) });
    run(2000);
    act(() => {
      ambientTouch.onPointerDown?.(pointerEvent('mouse'));
    });
    const held = drawn('fixture.drift', 'translateX');
    run(3000);
    expect(drawn('fixture.drift', 'translateX')).toBe(held);
    // A finger's pointer events say nothing: its touch events have the word.
    act(() => {
      ambientTouch.onPointerUp?.(pointerEvent('touch'));
    });
    run(1000);
    expect(drawn('fixture.drift', 'translateX')).toBe(held);
    act(() => {
      ambientTouch.onPointerUp?.(pointerEvent('mouse'));
    });
    run(2000);
    const released = drawn('fixture.drift', 'translateX');
    expect(released).toBeLessThan(held);

    // A pressed pointer that leaves the view is let go: its release would not be heard there.
    act(() => {
      ambientTouch.onPointerDown?.(pointerEvent('pen'));
    });
    const heldByPen = drawn('fixture.drift', 'translateX');
    run(1000);
    expect(drawn('fixture.drift', 'translateX')).toBe(heldByPen);
    act(() => {
      ambientTouch.onPointerLeave?.(pointerEvent('pen'));
    });
    run(1000);
    const moved = drawn('fixture.drift', 'translateX');
    expect(moved).toBeLessThan(heldByPen);

    act(() => {
      ambientTouch.onPointerDown?.(pointerEvent('touch'));
    });
    run(1000);
    expect(drawn('fixture.drift', 'translateX')).toBeLessThan(moved);
    act(() => {
      ambientTouch.onTouchStart?.(touchEvent(1));
    });
    const heldAgain = drawn('fixture.drift', 'translateX');
    run(1000);
    expect(drawn('fixture.drift', 'translateX')).toBe(heldAgain);
    act(() => {
      ambientTouch.onTouchCancel?.(touchEvent(0));
    });
    run(1000);
    expect(drawn('fixture.drift', 'translateX')).not.toBe(heldAgain);
  });

  it('the loop stops while the app is in the background', () => {
    render(
      <>
        <Drifter id="fixture.drift" />
        <Floater id="fixture.coral" />
      </>,
      { wrapper: under(false) },
    );
    run(2000);
    setPageHidden(true);
    const held = drawn('fixture.drift', 'translateX');
    const heldGlow = drawn('fixture.coral', 'scale');
    expect(held).toBeLessThan(0);
    run(6000);
    expect(drawn('fixture.drift', 'translateX')).toBe(held);
    expect(drawn('fixture.coral', 'scale')).toBe(heldGlow);

    setPageHidden(false);
    run(2000);
    expect(drawn('fixture.drift', 'translateX')).toBeLessThan(held);
    expect(drawn('fixture.coral', 'scale')).toBeGreaterThan(heldGlow);
  });
});

function Bar(props: { play: boolean; to: number; kind: 'ring' | 'meter' }): ReactElement {
  return (
    <Animated.View
      testID="fixture.bar"
      style={useBarStyle(useFill(props.play, props.to, props.kind))}
    />
  );
}

describe('the fills', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('a ring fills from nothing to its value after its delay, fast at first', () => {
    render(<Bar play to={0.4} kind="ring" />, { wrapper: under(false) });
    expect(drawn('fixture.bar', 'scaleX')).toBe(0);
    expect(screen.getByTestId('fixture.bar').style.transformOrigin).toBe('left center');
    // Nothing until the delay is over.
    run(motion.duration.ringFillDelay - ONE_FRAME_MS);
    expect(drawn('fixture.bar', 'scaleX')).toBe(0);
    // Half the time in, it is most of the way: the entrance curve.
    run(ONE_FRAME_MS + motion.duration.ringFill / 2);
    expect(drawn('fixture.bar', 'scaleX')).toBeGreaterThan(0.4 * 0.8);
    expect(drawn('fixture.bar', 'scaleX')).toBeLessThan(0.4);
    run(motion.duration.ringFill / 2 + FRAME_SLACK_MS);
    expect(drawn('fixture.bar', 'scaleX')).toBe(0.4);
    run(motion.duration.ringFill);
    expect(drawn('fixture.bar', 'scaleX')).toBe(0.4);
    expect([motion.duration.ringFill, motion.duration.ringFillDelay]).toEqual([1200, 400]);
  });

  it('a meter fills over its own time after its own delay', () => {
    render(<Bar play to={0.75} kind="meter" />, { wrapper: under(false) });
    expect(drawn('fixture.bar', 'scaleX')).toBe(0);
    run(motion.duration.meterFillDelay - ONE_FRAME_MS);
    expect(drawn('fixture.bar', 'scaleX')).toBe(0);
    run(ONE_FRAME_MS + motion.duration.meterFill - 3 * ONE_FRAME_MS);
    expect(drawn('fixture.bar', 'scaleX')).toBeLessThan(0.75);
    expect(drawn('fixture.bar', 'scaleX')).toBeGreaterThan(0.7);
    run(3 * ONE_FRAME_MS + FRAME_SLACK_MS);
    expect(drawn('fixture.bar', 'scaleX')).toBe(0.75);
    expect([motion.duration.meterFill, motion.duration.meterFillDelay]).toEqual([900, 500]);
  });

  it('under reduced motion the fill draws its value at once', () => {
    for (const kind of ['ring', 'meter'] as const) {
      const view = render(<Bar play to={0.4} kind={kind} />, { wrapper: under(true) });
      expect(drawn('fixture.bar', 'scaleX'), kind).toBe(0.4);
      for (const elapsed of [ONE_FRAME_MS, 400, 2000]) {
        run(elapsed);
        expect(drawn('fixture.bar', 'scaleX'), kind).toBe(0.4);
      }
      const { result } = renderHook(() => useFill(true, 0.4, kind), { wrapper: under(true) });
      expect(result.current.get()).toBe(0.4);
      view.unmount();
    }
  });

  it('a fill that does not play is at its value', () => {
    render(<Bar play={false} to={0.4} kind="ring" />, { wrapper: under(false) });
    expect(drawn('fixture.bar', 'scaleX')).toBe(0.4);
    run(motion.duration.ringFillDelay + motion.duration.ringFill);
    expect(drawn('fixture.bar', 'scaleX')).toBe(0.4);
  });

  it('a value that changes after the fill began is set, with no second fill', () => {
    const { rerender } = render(<Bar play to={0.4} kind="ring" />, { wrapper: under(false) });
    run(motion.duration.ringFillDelay + motion.duration.ringFill + FRAME_SLACK_MS);
    expect(drawn('fixture.bar', 'scaleX')).toBe(0.4);
    rerender(<Bar play to={0.7} kind="ring" />);
    run(ONE_FRAME_MS);
    expect(drawn('fixture.bar', 'scaleX')).toBe(0.7);
    run(motion.duration.ringFill);
    expect(drawn('fixture.bar', 'scaleX')).toBe(0.7);
  });

  it('the arc props mount for a ring, moving or still', () => {
    for (const reduced of [false, true]) {
      const arc = renderHook(() => useArcProps(useFill(true, 0.4, 'ring'), 100), {
        wrapper: under(reduced),
      });
      expect(arc.result.current).toBeDefined();
      arc.unmount();
    }
  });
});

function Slid(props: { offset: number; how: 'press' | 'snap' }): ReactElement {
  return <Animated.View testID="fixture.slide" style={useSlide(props.offset, props.how)} />;
}

describe('the slides and the dialog', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a thumb slides to its offset as a timed change', () => {
    const slid = fields(
      renderHook(() => useSlide(22, 'press'), { wrapper: under(false) }).result.current,
    );
    expect(slid.transform).toEqual([{ translateX: 22 }]);
    expect(slid.transitionProperty).toBe('transform');
    expect(slid.transitionDuration).toBe(motion.duration.press);
    expect(String(slid.transitionTimingFunction)).toBe(ENTRANCE_CURVE);
    // Under reduced motion it jumps: the offset, and nothing that takes time.
    const jumped = fields(
      renderHook(() => useSlide(22, 'press'), { wrapper: under(true) }).result.current,
    );
    expect(jumped).toEqual({ transform: [{ translateX: 22 }] });
  });

  it('a chosen cell springs to its offset, and jumps under reduced motion', () => {
    vi.useFakeTimers();
    const moving = render(<Slid offset={0} how="snap" />, { wrapper: under(false) });
    expect(drawn('fixture.slide', 'translateX')).toBe(0);
    // Nothing plays on mount.
    run(200);
    expect(drawn('fixture.slide', 'translateX')).toBe(0);
    moving.rerender(<Slid offset={80} how="snap" />);
    run(2 * ONE_FRAME_MS);
    expect(drawn('fixture.slide', 'translateX')).toBeGreaterThan(0);
    expect(drawn('fixture.slide', 'translateX')).toBeLessThan(80);
    run(1000);
    expect(drawn('fixture.slide', 'translateX')).toBe(80);
    moving.unmount();

    const still = render(<Slid offset={0} how="snap" />, { wrapper: under(true) });
    still.rerender(<Slid offset={80} how="snap" />);
    run(ONE_FRAME_MS);
    expect(drawn('fixture.slide', 'translateX')).toBe(80);
  });

  it('a dialog fades and grows from the press scale, and only fades under reduced motion', () => {
    const waiting = fields(
      renderHook(() => useDialogEnter(false), { wrapper: under(false) }).result.current,
    );
    expect(waiting.opacity).toBe(0);
    expect(waiting.transform).toEqual([{ scale: motion.scale.press }]);
    expect(waiting.transitionProperty).toEqual(['opacity', 'transform']);
    expect(waiting.transitionDuration).toBe(motion.duration.fade);
    expect((waiting.transitionTimingFunction as unknown[]).map(String)).toEqual([
      'cubicBezier(0.2, 0, 0, 1)',
      ENTRANCE_CURVE,
    ]);
    const shown = fields(
      renderHook(() => useDialogEnter(true), { wrapper: under(false) }).result.current,
    );
    expect(shown.opacity).toBe(1);
    expect(shown.transform).toEqual([{ scale: 1 }]);

    for (const open of [false, true]) {
      const reduced = fields(
        renderHook(() => useDialogEnter(open), { wrapper: under(true) }).result.current,
      );
      expect(reduced.transitionProperty).toBe('opacity');
      expect(reduced.transitionDuration).toBe(120);
      expect(reduced.opacity).toBe(open ? 1 : 0);
      expect(reduced.transform).toBeUndefined();
    }
  });
});

/** The answer of a worklet reaches the JS thread as a job of its own, after the code that asked. */
async function answer(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('the settle value', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('settle value mounts', () => {
    for (const reduced of [false, true]) {
      const { result, rerender, unmount } = renderHook(() => useSettleValue(0), {
        wrapper: under(reduced),
      });
      expect(result.current.value.get()).toBe(0);
      expect(typeof result.current.settle).toBe('function');
      // The same worklet for the life of the component: a gesture holds on to it.
      const { settle, value } = result.current;
      rerender();
      expect(result.current.settle).toBe(settle);
      expect(result.current.value).toBe(value);
      unmount();
    }
    // It starts where it is told to.
    expect(renderHook(() => useSettleValue(64)).result.current.value.get()).toBe(64);
  });

  it('a settle asked for as the component goes does not run on after it', () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useSettleValue(0), { wrapper: under(false) });
    const { settle, value } = result.current;
    act(() => {
      scheduleOnUI(settle, 64, 'snap');
    });
    unmount();
    vi.advanceTimersByTime(ONE_FRAME_MS * 4);
    const stopped = value.get();
    vi.advanceTimersByTime(ONE_FRAME_MS * 20);
    expect(value.get()).toBe(stopped);
  });

  it('settle under reduced motion is immediate', async () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    const { result } = renderHook(() => useSettleValue(0), { wrapper: under(true) });
    act(() => {
      scheduleOnUI(result.current.settle, 64, 'snap', onDone);
      // The call reaches the worklet on the next frame, and the answer comes back after it.
      vi.advanceTimersByTime(ONE_FRAME_MS);
    });
    expect(result.current.value.get()).toBe(64);
    await answer();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(64);
    // Called from a worklet it is set in the same breath, with no frame between.
    act(() => {
      result.current.settle(0, 'snap');
    });
    expect(result.current.value.get()).toBe(0);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('settles on the named spring and reports once it has landed', async () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    const { result } = renderHook(() => useSettleValue(96), { wrapper: under(false) });
    act(() => {
      result.current.settle(0, 'snap', onDone);
      vi.advanceTimersByTime(2 * ONE_FRAME_MS);
    });
    // On its way: a spring, not a jump.
    expect(result.current.value.get()).toBeLessThan(96);
    expect(result.current.value.get()).toBeGreaterThan(0);
    expect(onDone).not.toHaveBeenCalled();
    run(1000);
    await answer();
    expect(result.current.value.get()).toBe(0);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(0);
  });

  it('a settle that is interrupted reports nothing', async () => {
    vi.useFakeTimers();
    const first = vi.fn();
    const second = vi.fn();
    const third = vi.fn();
    const { result } = renderHook(() => useSettleValue(96), { wrapper: under(false) });
    act(() => {
      result.current.settle(0, 'snap', first);
      vi.advanceTimersByTime(2 * ONE_FRAME_MS);
    });
    // A later settle takes over from where the value is.
    act(() => {
      result.current.settle(64, 'standard', second);
    });
    run(2000);
    await answer();
    expect(result.current.value.get()).toBe(64);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledWith(64);
    // A gesture that writes the value stops the spring, and nothing is reported.
    act(() => {
      result.current.settle(0, 'snap', third);
      vi.advanceTimersByTime(2 * ONE_FRAME_MS);
      result.current.value.set(40);
    });
    run(2000);
    await answer();
    expect(result.current.value.get()).toBe(40);
    expect(third).not.toHaveBeenCalled();
  });
});
