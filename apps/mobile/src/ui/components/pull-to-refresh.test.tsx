import { act, cleanup, screen } from '@testing-library/react';
import { useEffect } from 'react';
import type { JSX } from 'react';
import type { PanGesture, PanGestureActiveEvent } from 'react-native-gesture-handler';
import { makeMutable } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, opacity, radius, rule, size } from '@/ui/tokens';

import { PullToRefresh, usePullGesture } from './pull-to-refresh';
import type { PullToRefreshProps } from './pull-to-refresh';
import { GROUND, PREVIEW, STATES } from './pull-to-refresh.fixtures';
import { Text } from './text';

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

type StateName = keyof typeof STATES;

const STATE_NAMES = ['rest', 'pulling', 'armed', 'refreshing'] as const;

const ALL: Readonly<Record<StateName, PullToRefreshProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const LIVE = 'probe.pull';
/** Longer than a frame: a value set by a worklet is drawn by then. */
const ONE_FRAME_MS = 20;
/** Long enough for any spring here to land. */
const LANDED_MS = 1000;
/** How far the finger travels before the pull starts. */
const SLOP = 8;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function part(testID: string, name: string): HTMLElement {
  return screen.getByTestId(`${testID}-${name}`);
}

/** One number of an element's transform; null when the transform does not hold it. */
function drawn(element: HTMLElement, name: 'translateY' | 'scale'): number | null {
  const found = new RegExp(`${name}\\(([-0-9.e]+)(?:px)?\\)`).exec(element.style.transform);
  return found?.[1] === undefined ? null : Number(found[1]);
}

function opacityOf(element: HTMLElement): number {
  return element.style.opacity === '' ? 1 : Number(element.style.opacity);
}

/** Renders one state of the fixtures, in place of whatever was drawn before. */
function drawState(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<PullToRefresh {...ALL[state]} />, options);
  return screen.getByTestId(ALL[state].testID);
}

function run(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** What a worklet sends the JS thread arrives as a job of its own, after the code that asked. */
async function answer(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

/** The pull's pan, as the scroll view inside it finds it. */
const found: { pan: PanGesture | null } = { pan: null };

function record(pan: PanGesture | null): void {
  found.pan = pan;
}

/** What stands inside a pull, reporting the pan it finds: a scroll view hands it to the library. */
function Inside(): JSX.Element {
  const pan = usePullGesture();
  useEffect(() => {
    record(pan);
  }, [pan]);
  return <Text role="body">County Clerk</Text>;
}

function pan(): PanGesture {
  if (found.pan === null) {
    throw new Error('no pull is drawn');
  }
  return found.pan;
}

/** A pan event with the finger `translationY` below where it went down. */
function at(translationY: number): PanGestureActiveEvent {
  return {
    handlerTag: 1,
    numberOfPointers: 1,
    translationX: 0,
    translationY,
    changeX: 0,
    changeY: 0,
    velocityX: 0,
    velocityY: 0,
    x: 0,
    y: translationY,
    absoluteX: 0,
    absoluteY: translationY,
  } as PanGestureActiveEvent; // the fields the pull reads, and the place of the finger
}

function activate(translationY: number): void {
  act(() => {
    pan().config.onActivate?.(at(translationY));
  });
}

function move(translationY: number): void {
  const update = pan().config.onUpdate;
  if (typeof update !== 'function') {
    throw new Error('the pull has no update worklet');
  }
  act(() => {
    update(at(translationY));
    vi.advanceTimersByTime(ONE_FRAME_MS);
  });
}

async function release(canceled = false): Promise<void> {
  act(() => {
    pan().config.onDeactivate?.({ ...at(0), canceled });
  });
  await answer();
}

type LiveProps = { onRefresh: () => void; refreshing: boolean; scrollOffset: SharedValue<number> };

function live({ onRefresh, refreshing, scrollOffset }: LiveProps): JSX.Element {
  return (
    <PullToRefresh
      onRefresh={onRefresh}
      refreshing={refreshing}
      scrollOffset={scrollOffset}
      testID={LIVE}
    >
      <Inside />
    </PullToRefresh>
  );
}

/** How far the live pull's content is drawn down. */
function pulled(): number | null {
  return drawn(part(LIVE, 'content'), 'translateY');
}

afterEach(() => {
  found.pan = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('PullToRefresh', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const textScale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const root = drawState(state, { theme, textScale });
          const name = `${state} ${theme} ${String(textScale)}`;
          const { testID } = ALL[state];
          // The root clips what is pulled past its top, and fills the room it is given.
          expect(root.style.overflow, name).toMatch(/hidden/);
          expect(root.style.flexGrow, name).toBe('1');
          // The band is as high as the farthest pull; the square is the indicator's size, outlined
          // in the rule color with nothing inside but its check.
          expect(part(testID, 'band').style.height, name).toBe(`${String(size.pullMax)}px`);
          const square = part(testID, 'square').firstElementChild;
          if (!(square instanceof HTMLElement)) {
            throw new Error('the indicator draws no square');
          }
          expect(square.style.width, name).toBe(`${String(size.pullIndicator)}px`);
          expect(square.style.height, name).toBe(`${String(size.pullIndicator)}px`);
          expect(square.style.borderTopWidth, name).toBe(`${String(rule.control)}px`);
          expect(square.style.borderTopColor, name).toBe(written(color[theme].rule));
          expect(square.style.borderTopLeftRadius, name).toBe(`${String(radius.small)}px`);
          expect(square.style.backgroundColor, name).toBe('');
          expect(square.querySelectorAll('svg'), name).toHaveLength(1);
          // The list is drawn inside it.
          expect(part(testID, 'content').textContent, name).toContain('County Clerk');
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the four states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.rest.previewDistance).toBe(0);
    expect(STATES.pulling.previewDistance).toBe(32);
    expect(STATES.armed.previewDistance).toBe(size.pullThreshold);
    expect(STATES.refreshing.previewDistance).toBe(size.pullThreshold);
    expect(STATES.refreshing.refreshing).toBe(true);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const root = drawState(state);
      // It has neither: a screen reader refreshes through the list's own action, and reads the
      // list inside as if nothing stood round it.
      for (const element of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        if (part(ALL[state].testID, 'band').contains(element)) continue;
        expect(element.getAttribute('role'), state).toBeNull();
        expect(element.getAttribute('aria-label'), state).toBeNull();
        expect(element.getAttribute('aria-hidden'), state).toBeNull();
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const root = drawState(state);
      const { testID } = ALL[state];
      expect(testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(testID);
      // Its parts derive theirs with a hyphen, and nothing else carries one.
      const ids = [...root.querySelectorAll('[data-testid]')].map((element) =>
        element.getAttribute('data-testid'),
      );
      expect(ids, state).toEqual([
        `${testID}-band`,
        `${testID}-indicator`,
        `${testID}-square`,
        `${testID}-check`,
        `${testID}-content`,
      ]);
    }
  });

  it('respects reduced motion', () => {
    vi.useFakeTimers();
    for (const state of STATE_NAMES) {
      const { testID } = ALL[state];
      drawState(state, { reducedMotion: true });
      // Nothing scales and nothing pulses: the square is at full strength through a whole pulse.
      for (let elapsed = 0; elapsed < motion.duration.pulse; elapsed += 100) {
        run(100);
        expect(drawn(part(testID, 'check'), 'scale'), state).toBeNull();
        expect(opacityOf(part(testID, 'square')), state).toBe(1);
      }
      // The content still stands where the pull left it.
      expect(drawn(part(testID, 'content'), 'translateY'), state).toBe(ALL[state].previewDistance);
    }
  });

  it('the indicator is hidden', () => {
    for (const state of STATE_NAMES) {
      drawState(state);
      const band = part(ALL[state].testID, 'band');
      expect(band.getAttribute('aria-hidden'), state).toBe('true');
      expect(band.contains(part(ALL[state].testID, 'indicator')), state).toBe(true);
      // A press goes through it to the list.
      expect(window.getComputedStyle(band).pointerEvents, state).toBe('none');
      // No name is given to the check or the square.
      expect(band.querySelectorAll('[aria-label], [role]'), state).toHaveLength(0);
    }
  });

  it('preview distances', () => {
    const expected: Readonly<Record<StateName, readonly [number, number]>> = {
      rest: [0, 0],
      pulling: [32, 0.5],
      armed: [64, 1],
      refreshing: [64, 1],
    };
    for (const state of STATE_NAMES) {
      const { testID } = ALL[state];
      drawState(state);
      const [distance, scale] = expected[state];
      expect(drawn(part(testID, 'content'), 'translateY'), state).toBe(distance);
      expect(drawn(part(testID, 'check'), 'scale'), state).toBe(scale);
      // The band's lower edge is the content's upper edge, and the square stands in the middle of
      // the room between that edge and the top.
      const band = drawn(part(testID, 'band'), 'translateY') ?? Number.NaN;
      const place = drawn(part(testID, 'indicator'), 'translateY') ?? Number.NaN;
      expect(band + size.pullMax, state).toBe(distance);
      expect(band + place + size.pullIndicator / 2, state).toBe(distance / 2);
      expect(opacityOf(part(testID, 'check')), state).toBe(1);
      // With nothing pulled the band is not drawn, whether or not the list clips it.
      expect(opacityOf(part(testID, 'band')), state).toBe(distance === 0 ? 0 : 1);
    }
  });

  it('a preview follows its distance', () => {
    vi.useFakeTimers();
    const { rerender } = renderWithProviders(<PullToRefresh {...STATES.rest} />);
    expect(drawn(part(STATES.rest.testID, 'content'), 'translateY')).toBe(0);
    rerender(<PullToRefresh {...STATES.rest} previewDistance={size.pullMax} />);
    run(ONE_FRAME_MS);
    expect(drawn(part(STATES.rest.testID, 'content'), 'translateY')).toBe(size.pullMax);
    // Past the threshold the check is whole and no larger.
    expect(drawn(part(STATES.rest.testID, 'check'), 'scale')).toBe(1);
  });

  it('reduced motion shows the check at the threshold', () => {
    drawState('pulling', { reducedMotion: true });
    const short = part(STATES.pulling.testID, 'check');
    expect(opacityOf(short)).toBe(0);
    expect(drawn(short, 'scale')).toBeNull();
    for (const state of ['armed', 'refreshing'] as const) {
      drawState(state, { reducedMotion: true });
      const whole = part(STATES[state].testID, 'check');
      expect(opacityOf(whole), state).toBe(1);
      expect(drawn(whole, 'scale'), state).toBeNull();
    }
    drawState('rest', { reducedMotion: true });
    expect(opacityOf(part(STATES.rest.testID, 'check'))).toBe(0);
  });

  it('refreshing pulses only after a pull', () => {
    vi.useFakeTimers();
    const watch = (testID: string): number[] => {
      const seen: number[] = [];
      for (let elapsed = 0; elapsed < motion.duration.pulse; elapsed += 100) {
        run(100);
        seen.push(opacityOf(part(testID, 'square')));
      }
      return seen;
    };
    // Held open after a pull, with the refresh running: the square and its check pulse as one.
    drawState('refreshing');
    const pulsing = watch(STATES.refreshing.testID);
    expect(Math.min(...pulsing)).toBeLessThan(1);
    expect(Math.min(...pulsing)).toBeGreaterThanOrEqual(opacity.skeletonLow - 0.001);
    expect(
      part(STATES.refreshing.testID, 'square').contains(part(STATES.refreshing.testID, 'check')),
    ).toBe(true);

    // Armed and not refreshing: still.
    drawState('armed');
    expect(new Set(watch(STATES.armed.testID))).toEqual(new Set([1]));

    // A refresh that did not come from a pull: no pulse, and no band in view.
    cleanup();
    renderWithProviders(<PullToRefresh {...STATES.refreshing} previewDistance={0} />);
    const { testID } = STATES.refreshing;
    expect(new Set(watch(testID))).toEqual(new Set([1]));
    expect(drawn(part(testID, 'content'), 'translateY')).toBe(0);
    expect(drawn(part(testID, 'band'), 'translateY')).toBe(-size.pullMax);
  });

  it('a preview attaches no gesture, and a live pull hands its pan to the scroll view inside', () => {
    renderWithProviders(
      <PullToRefresh {...STATES.pulling}>
        <Inside />
      </PullToRefresh>,
    );
    expect(found.pan).toBeNull();
    cleanup();
    renderWithProviders(
      live({ onRefresh: () => undefined, refreshing: false, scrollOffset: makeMutable(0) }),
    );
    expect(found.pan).not.toBeNull();
    // Downward only, after the slop; an upward drag is the list's.
    expect(pan().config.activeOffsetYEnd).toBe(SLOP);
    expect(pan().config.failOffsetYStart).toBe(-SLOP);
    expect(pan().config.enabled).toBe(true);
    // At rest nothing shows.
    expect(pulled()).toBe(0);
    expect(drawn(part(LIVE, 'band'), 'translateY')).toBe(-size.pullMax);
    expect(opacityOf(part(LIVE, 'band'))).toBe(0);
  });

  it('the content follows the finger at half speed up to the farthest pull', () => {
    vi.useFakeTimers();
    renderWithProviders(
      live({ onRefresh: () => undefined, refreshing: false, scrollOffset: makeMutable(0) }),
    );
    activate(SLOP);
    move(SLOP + 64);
    expect(pulled()).toBe(32);
    expect(drawn(part(LIVE, 'check'), 'scale')).toBe(0.5);
    move(SLOP + 128);
    expect(pulled()).toBe(size.pullThreshold);
    expect(drawn(part(LIVE, 'check'), 'scale')).toBe(1);
    move(SLOP + 1000);
    expect(pulled()).toBe(size.pullMax);
    expect(drawn(part(LIVE, 'check'), 'scale')).toBe(1);
    // Back above where it started: the content never goes above its place.
    move(-200);
    expect(pulled()).toBe(0);
  });

  it('the haptic plays once when the threshold is crossed, and not on the way back', async () => {
    vi.useFakeTimers();
    // The shortest gap between haptics is kept across cases; a case that ran before this one
    // played its haptic at most seconds away on its own fake clock, so an hour on, none is near.
    vi.setSystemTime(Date.now() + 60 * 60 * 1000);
    renderWithProviders(
      live({ onRefresh: () => undefined, refreshing: false, scrollOffset: makeMutable(0) }),
    );
    activate(SLOP);
    move(SLOP + 100);
    await answer();
    expect(hapticsFake.calls).toEqual([]);
    move(SLOP + 128);
    await answer();
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'light' }]);
    // Back under the threshold and over it again, in the same gesture: nothing more.
    move(SLOP + 60);
    move(SLOP + 190);
    await answer();
    expect(hapticsFake.calls).toHaveLength(1);
    await release();
    run(LANDED_MS);
    await answer();

    // The next gesture has its own.
    vi.setSystemTime(Date.now() + 1000);
    activate(SLOP);
    move(SLOP + 130);
    await answer();
    expect(hapticsFake.calls).toHaveLength(2);
  });

  it('let go past the threshold it refreshes once, holds the band open, and returns when the refresh ends', async () => {
    vi.useFakeTimers();
    const onRefresh = vi.fn();
    const scrollOffset = makeMutable(0);
    const view = renderWithProviders(live({ onRefresh, refreshing: false, scrollOffset }));
    activate(SLOP);
    move(SLOP + 180);
    expect(pulled()).toBe(90);
    expect(onRefresh).not.toHaveBeenCalled();
    await release();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    // The caller's refresh starts.
    view.rerender(live({ onRefresh, refreshing: true, scrollOffset }));
    run(LANDED_MS);
    // Held at the threshold for as long as the refresh runs, and no second pull meanwhile.
    expect(pulled()).toBe(size.pullThreshold);
    expect(pan().config.enabled).toBe(false);
    run(5 * LANDED_MS);
    expect(pulled()).toBe(size.pullThreshold);
    // The square waits on the loading pulse.
    const seen: number[] = [];
    for (let elapsed = 0; elapsed < motion.duration.pulse; elapsed += 100) {
      run(100);
      seen.push(opacityOf(part(LIVE, 'square')));
    }
    expect(Math.min(...seen)).toBeLessThan(1);

    // The refresh ends: the content returns, and the pull can be made again.
    view.rerender(live({ onRefresh, refreshing: false, scrollOffset }));
    run(LANDED_MS);
    await answer();
    expect(pulled()).toBe(0);
    expect(pan().config.enabled).toBe(true);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(opacityOf(part(LIVE, 'square'))).toBe(1);
  });

  it('a refresh that ends at once still shows the square landing', async () => {
    vi.useFakeTimers();
    const onRefresh = vi.fn();
    renderWithProviders(live({ onRefresh, refreshing: false, scrollOffset: makeMutable(0) }));
    activate(SLOP);
    move(SLOP + 128);
    await release();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    // The caller never said it was refreshing. The band stays for the time the square takes to land.
    run(motion.duration.rise - ONE_FRAME_MS);
    expect(pulled()).toBe(size.pullThreshold);
    expect(pan().config.enabled).toBe(false);
    run(LANDED_MS);
    await answer();
    expect(pulled()).toBe(0);
    expect(pan().config.enabled).toBe(true);
  });

  it('let go short of the threshold it returns and refreshes nothing', async () => {
    vi.useFakeTimers();
    const onRefresh = vi.fn();
    renderWithProviders(live({ onRefresh, refreshing: false, scrollOffset: makeMutable(0) }));
    activate(SLOP);
    move(SLOP + 100);
    expect(pulled()).toBe(50);
    await release();
    run(2 * ONE_FRAME_MS);
    // On its way back on a spring.
    expect(pulled()).toBeLessThan(50);
    expect(pulled()).toBeGreaterThan(0);
    run(LANDED_MS);
    expect(pulled()).toBe(0);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(pan().config.enabled).toBe(true);
    expect(hapticsFake.calls).toEqual([]);
  });

  it('a gesture the system takes away refreshes nothing', async () => {
    vi.useFakeTimers();
    const onRefresh = vi.fn();
    renderWithProviders(live({ onRefresh, refreshing: false, scrollOffset: makeMutable(0) }));
    activate(SLOP);
    move(SLOP + 180);
    await release(true);
    run(LANDED_MS);
    expect(pulled()).toBe(0);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('a pull starts only at the top of the list', () => {
    vi.useFakeTimers();
    const scrollOffset = makeMutable(240);
    renderWithProviders(live({ onRefresh: () => undefined, refreshing: false, scrollOffset }));
    // The list is scrolled down: a downward drag scrolls it, and nothing is pulled.
    activate(SLOP);
    move(SLOP + 200);
    expect(pulled()).toBe(0);
    // The same drag brings the list to its top: the pull starts from where the finger is then.
    act(() => {
      scrollOffset.set(0);
    });
    move(SLOP + 240);
    expect(pulled()).toBe(0);
    move(SLOP + 240 + 64);
    expect(pulled()).toBe(32);
  });

  it('under reduced motion the content returns without a spring', async () => {
    vi.useFakeTimers();
    const onRefresh = vi.fn();
    renderWithProviders(live({ onRefresh, refreshing: false, scrollOffset: makeMutable(0) }), {
      reducedMotion: true,
    });
    activate(SLOP);
    move(SLOP + 100);
    expect(pulled()).toBe(50);
    await release();
    run(ONE_FRAME_MS);
    expect(pulled()).toBe(0);
    // Past the threshold it is held there at once, and the check is simply there.
    activate(SLOP);
    move(SLOP + 190);
    expect(opacityOf(part(LIVE, 'check'))).toBe(1);
    await release();
    run(ONE_FRAME_MS);
    expect(pulled()).toBe(size.pullThreshold);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});
