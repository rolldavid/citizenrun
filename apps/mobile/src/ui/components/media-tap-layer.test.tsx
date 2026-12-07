import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { cloneElement, createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { gesture } from '@/ui/tokens';

import { MediaBoxContext, MediaTapLayer } from './media-tap-layer';
import type { MediaBoxContextValue, MediaTapLayerProps } from './media-tap-layer';

// The router: `push` is recorded, and the link stand-in does what the router's link does, handing
// `href` and the link role to its one child, so a case sees the anchor a browser would get.
const router = vi.hoisted(() => ({ push: vi.fn<(href: string) => void>() }));

vi.mock('expo-router', () => ({
  Link: (props: { href: string; children: ReactElement }): ReactElement =>
    cloneElement(props.children, {
      href: props.href,
      role: 'link',
    } as Record<string, unknown>), // the child's props are not known to the stand-in
  useRouter: (): { push: (href: string) => void } => router,
}));

// The gesture library draws nothing in jsdom. The stand-ins keep what each tap gesture is made
// with, so a case can read it and run it.
const taps = vi.hoisted(() => ({ made: [] as Record<string, unknown>[] }));

vi.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: (props: { children: ReactNode }): ReactElement =>
    createElement('div', { 'data-gesture-root': '' }, props.children),
  GestureDetector: (props: { children: ReactNode; touchAction?: string }): ReactElement =>
    createElement('div', { 'data-touch-action': props.touchAction }, props.children),
  useTapGesture: (config: Record<string, unknown>): object => {
    taps.made.push(config);
    return {};
  },
}));

const TEST_ID = 'probe.media';
const PICTURE = 'probe.picture';

const NO_BOX: MediaBoxContextValue = { href: null, onDoubleTap: null, onOpen: null, testID: null };

/** Renders one layer over a picture, in a box that says `box`, in place of whatever was drawn before. */
function draw(
  box: Partial<MediaBoxContextValue> = {},
  props: Partial<MediaTapLayerProps> = {},
): { unmount: () => void } {
  cleanup();
  const view = renderWithProviders(
    <MediaBoxContext value={{ ...NO_BOX, ...box }}>
      <MediaTapLayer label="Photo by Dana Okafor" testID={TEST_ID} {...props}>
        <View testID={PICTURE} />
      </MediaTapLayer>
    </MediaBoxContext>,
  );
  return { unmount: view.unmount };
}

function press(testID: string = TEST_ID): void {
  fireEvent.click(screen.getByTestId(testID));
}

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  router.push.mockClear();
  taps.made = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe('MediaTapLayer', () => {
  it('a link without a double tap is an anchor', () => {
    const onOpen = vi.fn();
    draw({ href: '/p/1', onOpen });
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    const [link] = links as [HTMLElement];
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('/p/1');
    expect(link.getAttribute('aria-label')).toBe('Photo by Dana Okafor');
    expect(link.getAttribute('data-testid')).toBe(TEST_ID);
    expect(screen.queryByRole('button')).toBeNull();
    // The picture is inside the one press target.
    expect(link.contains(screen.getByTestId(PICTURE))).toBe(true);
    // Pressing does not wait: the report runs at once, beside the address being followed, and
    // the router is not asked. jsdom follows no address, so the press stops at the anchor here.
    link.addEventListener('click', (event) => {
      event.preventDefault();
    });
    press();
    expect(onOpen).toHaveBeenCalledTimes(1);
    wait(1000);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    // No gesture is made for a box that only goes somewhere.
    expect(taps.made).toHaveLength(0);
  });

  it('a single action with no link is a button', () => {
    const onSingle = vi.fn();
    draw({}, { onSingle });
    const button = screen.getByRole('button', { name: 'Photo by Dana Okafor' });
    expect(button.getAttribute('data-testid')).toBe(TEST_ID);
    expect(screen.queryByRole('link')).toBeNull();
    press();
    expect(onSingle).toHaveBeenCalledTimes(1);
    press();
    expect(onSingle).toHaveBeenCalledTimes(2);
  });

  it('two quick presses are a double tap', () => {
    const onDoubleTap = vi.fn();
    draw({ href: '/p/1', onDoubleTap });
    // A link by role, with no address of its own: it goes through the router after the window.
    const link = screen.getByRole('link', { name: 'Photo by Dana Okafor' });
    expect(link.getAttribute('href')).toBeNull();
    press();
    wait(100);
    press();
    expect(onDoubleTap).toHaveBeenCalledTimes(1);
    wait(1000);
    expect(onDoubleTap).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    // The same with a single action of the layer's own.
    const onSingle = vi.fn();
    draw({ onDoubleTap }, { onSingle });
    press();
    wait(100);
    press();
    wait(1000);
    expect(onDoubleTap).toHaveBeenCalledTimes(2);
    expect(onSingle).not.toHaveBeenCalled();
  });

  it('one press navigates after the window', () => {
    const onDoubleTap = vi.fn();
    draw({ href: '/p/1', onDoubleTap });
    press();
    wait(gesture.doubleTapMs - 1);
    expect(gesture.doubleTapMs).toBe(250);
    expect(router.push).not.toHaveBeenCalled();
    wait(1);
    expect(router.push.mock.calls).toEqual([['/p/1']]);
    expect(onDoubleTap).not.toHaveBeenCalled();
    // A press after the window starts another one.
    press();
    wait(gesture.doubleTapMs);
    expect(router.push).toHaveBeenCalledTimes(2);
  });

  it('onOpen runs before the delayed navigation', () => {
    const onOpen = vi.fn();
    draw({ href: '/p/1', onDoubleTap: vi.fn(), onOpen });
    press();
    wait(gesture.doubleTapMs - 1);
    expect(onOpen).not.toHaveBeenCalled();
    wait(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(router.push.mock.calls).toEqual([['/p/1']]);
    expect(onOpen.mock.invocationCallOrder[0]).toBeLessThan(
      router.push.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('only a double tap is no control', async () => {
    const onDoubleTap = vi.fn();
    draw({ onDoubleTap });
    // The gesture library arrives after the pictures, which are drawn at once.
    expect(screen.getByTestId(PICTURE)).toBeDefined();
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    const layer = screen.getByTestId(TEST_ID);
    expect(layer.getAttribute('tabindex')).toBeNull();
    expect(layer.contains(screen.getByTestId(PICTURE))).toBe(true);
    // One gesture: two taps inside the window. The browser's own double-tap zoom is off, and the
    // page under it still scrolls.
    expect(taps.made).toHaveLength(1);
    expect(taps.made[0]).toMatchObject({ numberOfTaps: 2, maxDelay: gesture.doubleTapMs });
    expect(layer.querySelector('[data-touch-action]')?.getAttribute('data-touch-action')).toBe(
      'manipulation',
    );
    const activate = taps.made[0]?.['onActivate'];
    if (typeof activate !== 'function') {
      throw new Error('the gesture has nothing to run');
    }
    activate();
    expect(onDoubleTap).toHaveBeenCalledTimes(1);
    // With neither a link, a single action nor a double tap: the pictures alone.
    taps.made = [];
    draw();
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(taps.made).toHaveLength(0);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByTestId(TEST_ID).contains(screen.getByTestId(PICTURE))).toBe(true);
  });

  it('the box id wins', () => {
    draw({ href: '/p/1', testID: 'feed.item-media' });
    expect(screen.getByTestId('feed.item-media').getAttribute('role')).toBe('link');
    expect(screen.queryByTestId(TEST_ID)).toBeNull();
    // And for a button, and where the layer is no control.
    draw({ testID: 'feed.item-media' }, { onSingle: vi.fn() });
    expect(screen.getByTestId('feed.item-media').getAttribute('role')).toBe('button');
    draw({ testID: 'feed.item-media' });
    expect(screen.getByTestId('feed.item-media')).toBeDefined();
    expect(screen.queryByTestId(TEST_ID)).toBeNull();
  });

  it('unmount clears the timer', () => {
    const onDoubleTap = vi.fn();
    const onOpen = vi.fn();
    const link = draw({ href: '/p/1', onDoubleTap, onOpen });
    press();
    link.unmount();
    wait(1000);
    expect(onOpen).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    const onSingle = vi.fn();
    const button = draw({ onDoubleTap }, { onSingle });
    press();
    button.unmount();
    wait(1000);
    expect(onSingle).not.toHaveBeenCalled();
    expect(onDoubleTap).not.toHaveBeenCalled();
  });

  it('reports focus on its press target', () => {
    const onFocusChange = vi.fn();
    draw({ href: '/p/1' }, { onFocusChange });
    const link = screen.getByTestId(TEST_ID);
    act(() => {
      link.focus();
    });
    expect(onFocusChange.mock.calls).toEqual([[true]]);
    act(() => {
      link.blur();
    });
    expect(onFocusChange.mock.calls).toEqual([[true], [false]]);
  });
});
