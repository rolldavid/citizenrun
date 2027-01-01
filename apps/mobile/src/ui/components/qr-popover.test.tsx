import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, radius, size, space } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { QrPopover } from './qr-popover';
import type { QrPopoverProps } from './qr-popover';
import { GROUND, PREVIEW, STATES } from './qr-popover.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// The code loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('the code loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['open', 'loading'] as const;

const ALL: Readonly<Record<StateName, QrPopoverProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const ANCHOR = 'probe.anchor';
/** Where the cases stand the anchor: clear of every edge of the window. */
const MIDDLE = { x: 600, y: 200, width: 120, height: 36 };
/** A height for what the popover holds, as the page would measure it: the code and room for its line. */
const CONTENT_HIGH = size.qrCode + space.x8;

beforeEach(() => {
  vi.useFakeTimers();
  setViewport(1440, 900);
});

afterEach(() => {
  vi.useRealTimers();
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** A popover and the button it stands by. */
function Anchored({ props }: { props: QrPopoverProps }): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  return (
    <>
      <View ref={anchor} testID={ANCHOR} />
      <QrPopover {...props} anchor={anchor} />
    </>
  );
}

/**
 * Tells the popover how tall all it holds is, as the page does. jsdom lays nothing out, so the
 * handler the page keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function layOut(surface: HTMLElement, height: number): void {
  const content = [...surface.querySelectorAll('*')].find(
    (element) => typeof Reflect.get(element, '__reactLayoutHandler') === 'function',
  );
  if (content === undefined) {
    throw new Error('the popover listens for no layout');
  }
  const handler: unknown = Reflect.get(content, '__reactLayoutHandler');
  const width = Number.parseFloat(surface.style.width);
  act(() => {
    Reflect.apply(handler as () => void, content, [
      { nativeEvent: { layout: { x: 0, y: 0, width, height } } },
    ]);
  });
}

/** Stands the anchor in the window and gives the popover the height of what it holds. */
function place(testID: string): HTMLElement {
  const anchor = screen.getByTestId(ANCHOR);
  anchor.getBoundingClientRect = () => new DOMRect(MIDDLE.x, MIDDLE.y, MIDDLE.width, MIDDLE.height);
  // The page answers the measure of the anchor on the next turn.
  act(() => {
    vi.advanceTimersByTime(1);
  });
  const surface = screen.getByTestId(testID);
  layOut(surface, CONTENT_HIGH);
  return surface;
}

/** Renders one popover by its anchor, in place of whatever was drawn before, placed and faded in. */
function draw(props: QrPopoverProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<Anchored props={props} />, options);
  place(props.testID);
  act(() => {
    vi.advanceTimersByTime(motion.duration.fade);
  });
  return screen.getByTestId(props.testID);
}

/** The column the popover holds: the code, or what stands for it, and the badges. */
function columnOf(surface: HTMLElement): HTMLElement {
  const code =
    within(surface).queryByTestId('probe.code') ??
    within(surface).queryByRole('img') ??
    within(surface).getByRole('progressbar');
  const column = code.parentElement;
  if (column === null) {
    throw new Error('the popover holds no column');
  }
  return column;
}

describe('QrPopover', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        const surface = draw(props, { theme });
        const name = `${state} ${theme}`;
        // A popover as wide as the token says, padded as a card: the surface on the overlay shadow.
        expect(surface.style.width, name).toBe(`${String(size.qrPopover)}px`);
        expect(surface.style.backgroundColor, name).toBe(written(color[theme].surface));
        expect(surface.style.borderRadius, name).toBe(`${String(radius.card)}px`);
        expect(surface.style.boxShadow, name).toBe(drawnShadow(theme, 'overlay'));
        expect(surface.style.opacity, name).toBe('1');
        const column = columnOf(surface);
        expect(column.parentElement?.style.padding, name).toBe(`${String(space.x6)}px`);
        expect(column.style.alignItems, name).toBe('center');
        expect(column.style.gap, name).toBe(`${String(space.x4)}px`);
        // What to do with a code is said to a screen reader alone.
        expect(surface.textContent, name).not.toContain(props.label);
        // Under its button, their left edges in line, the gap of a popover between them.
        expect(surface.style.top, name).toBe(`${String(MIDDLE.y + MIDDLE.height + space.x2)}px`);
        expect(surface.style.left, name).toBe(`${String(MIDDLE.x)}px`);
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the two states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.qr-popover-${state}`);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(ALL[state].open, state).toBe(true);
      expect(ALL[state].label, state).toBe(STATES.open.label);
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const surface = draw(ALL[state]);
      // A dialog named by what to do with the code.
      expect(screen.getByRole('dialog', { name: ALL[state].label }), state).toBe(surface);
      expect(surface.getAttribute('data-testid'), state).toBe(ALL[state].testID);
      expect(screen.getByTestId(`${ALL[state].testID}-backdrop`), state).toBeDefined();
    }
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    const surface = draw({ ...STATES.open, onClose });
    // A press inside it leaves it open.
    fireEvent.click(surface);
    fireEvent.click(within(surface).getByRole('img'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    // And a press outside it closes it too.
    fireEvent.click(screen.getByTestId(`${STATES.open.testID}-backdrop`));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('holds the code and the badges in order', () => {
    const surface = draw({
      ...STATES.open,
      qr: <View testID="probe.code" />,
      badges: <View testID="probe.badges" />,
    });
    const column = columnOf(surface);
    const code = within(surface).getByTestId('probe.code');
    const badges = within(surface).getByTestId('probe.badges');
    expect([...column.children]).toEqual([code, badges]);

    // Badges that draw nothing leave no place under the code.
    const bare = draw(STATES.open);
    const bareColumn = columnOf(bare);
    expect([...bareColumn.children]).toEqual([within(bare).getByRole('img')]);
    expect(within(bare).queryByRole('link')).toBeNull();
  });

  it('the open state holds a real code', () => {
    const surface = draw(STATES.open);
    const code = within(surface).getByRole('img', {
      name: 'QR code that opens the app on your phone',
    });
    expect(code.style.width).toBe(`${String(size.qrCode)}px`);
    expect(code.querySelectorAll('path')).toHaveLength(1);
    expect(code.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 33 33');
  });

  it('the loading state shows the skeleton block', () => {
    const surface = draw(STATES.loading);
    const waiting = within(surface).getByRole('progressbar');
    expect(waiting.getAttribute('aria-busy')).toBe('true');
    expect(waiting.style.width).toBe(`${String(size.qrCode)}px`);
    const block = waiting.querySelector<HTMLElement>('[style*="height"]');
    expect(block?.style.height).toBe(`${String(size.qrCode)}px`);
    expect(block?.style.backgroundColor).toBe(written(color.light.skeleton));
    // No code yet.
    expect(within(surface).queryByRole('img')).toBeNull();
    expect(surface.querySelector('svg')).toBeNull();
    expect(columnOf(surface).children[0]?.contains(waiting)).toBe(true);
  });

  it('respects reduced motion', () => {
    cleanup();
    const view = renderWithProviders(<Anchored props={STATES.open} />, { reducedMotion: true });
    const surface = place(STATES.open.testID);
    // The fade it already is: opacity alone, and nothing moves or grows.
    expect(surface.style.opacity).toBe('0');
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade);
    });
    expect(surface.style.opacity).toBe('1');
    expect(surface.style.transform).toBe('');
    expect(surface.style.animationName).toBe('');
    view.rerender(<Anchored props={{ ...STATES.open, open: false }} />);
    expect(surface.style.opacity).toBe('0');
    expect(surface.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade);
    });
    expect(screen.queryByTestId(STATES.open.testID)).toBeNull();
  });

  it('a closed popover draws nothing', () => {
    cleanup();
    renderWithProviders(<Anchored props={{ ...STATES.open, open: false }} />);
    expect(screen.queryByTestId(STATES.open.testID)).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });
});
